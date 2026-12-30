// Транспорт API: в окне Tauri команды идут через IPC, в обычном браузере -
// через встроенный веб-сервер Onto (HTTP-команды и WebSocket событий).
// Остальной код вызывает одни и те же типизированные обертки из src/lib/api.

import { Channel, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { ref } from "vue";

import { randomUuid } from "../modules/uuid";
import type { AutonomyState } from "../types";
import type { RemoteClientInfo } from "./clients";
import type { SessionEventEnvelope } from "./sessions";
import type { WorkspaceTab } from "./workspace";

/** Приложение открыто в окне Tauri, а не в обычном браузере. */
export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/** Идентификатор вкладки браузера: связывает HTTP-команды с WebSocket. */
const CLIENT_ID = randomUuid();
const CLIENT_HEADER = "x-onto-client";
const SOCKET_CONNECT_TIMEOUT_MS = 8000;
const RECONNECT_MIN_MS = 500;
const RECONNECT_MAX_MS = 5000;

/** WebSocket событий подключен (в окне Tauri всегда true). */
export const eventSocketConnected = ref(isTauri());

/** Событие сессии из стартового запроса: раздача по sessionId. */
type SessionEventHandler = (envelope: SessionEventEnvelope) => void;
const sessionHandlers = new Map<string, SessionEventHandler>();
/** Слушатели открытия сокета: переподписка на живые сессии после обрыва. */
const openListeners = new Set<() => void>();
/** Слушатель общего списка вкладок (последний зарегистрированный). */
type WorkspaceListener = (tabs: WorkspaceTab[]) => void;
let workspaceListener: WorkspaceListener | null = null;
/** Изменение общего имени сессии: одинаково для окна и веб-клиентов. */
export interface SessionTitleChange {
  id: string;
  title: string;
}
type SessionTitleListener = (change: SessionTitleChange) => void;
let sessionTitleListener: SessionTitleListener | null = null;
/** Снимок состояния автопилота (одинаков для окна и веб-клиентов). */
type AutonomyListener = (states: AutonomyState[]) => void;
let autonomyListener: AutonomyListener | null = null;

let socket: WebSocket | null = null;
let socketReadyPromise: Promise<void> | null = null;
let resolveReady: (() => void) | null = null;
let rejectReady: ((error: Error) => void) | null = null;
let reconnectTimer: number | undefined;
let reconnectDelayMs = RECONNECT_MIN_MS;
let reloadingForAuth = false;
/** Дольше этого вкладка пробыла в фоне - сокету пора переподключиться. */
const FORCE_RECONNECT_HIDDEN_MS = 5000;

/** Сессия входа истекла (код перевыпущен, cookie удалена): к экрану входа. */
function expireSession(): void {
  if (reloadingForAuth) return;
  reloadingForAuth = true;
  window.location.reload();
}

/** HTTP-команда веб-сервера: POST /api/command/<имя> с JSON-аргументами. */
export async function webRpc<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const response = await fetch(`/api/command/${encodeURIComponent(command)}`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", [CLIENT_HEADER]: CLIENT_ID },
    body: JSON.stringify(args ?? {}),
  });
  if (response.status === 401) {
    expireSession();
    throw new Error("Требуется вход");
  }
  const payload = (await response.json().catch(() => null)) as
    | { result?: T; error?: string }
    | null;
  if (!response.ok || payload === null || typeof payload.error === "string") {
    throw new Error(payload?.error ?? `Ошибка сервера (${response.status})`);
  }
  return payload.result as T;
}

/** Подписка на события сессии: старт процесса или подключение к живому. */
export interface SessionStartPayload {
  sessionId: string;
  cwd: string;
  resume: boolean;
  model?: string;
  allowBypassPermissions?: boolean;
  autonomyGuard?: boolean;
}

export async function startSessionTransport(
  request: SessionStartPayload,
  onEvent: SessionEventHandler,
): Promise<void> {
  if (isTauri()) {
    const events = new Channel<SessionEventEnvelope>();
    events.onmessage = onEvent;
    return invoke<void>("start_session", { request, events });
  }
  // Сокет должен быть открыт до команды: сервер привязывает подписку к
  // соединению вкладки, а события могут прийти уже во время ответа.
  await ensureEventSocket();
  sessionHandlers.set(request.sessionId, onEvent);
  try {
    await webRpc<void>("start_session", { request });
  } catch (error) {
    if (sessionHandlers.get(request.sessionId) === onEvent) {
      sessionHandlers.delete(request.sessionId);
    }
    throw error;
  }
}

/** Вкладка следит за сессией, даже пока процесса нет: если его запустит
 *  окно или другое устройство, события придут в этот обработчик. */
export async function watchSessionTransport(
  sessionId: string,
  onEvent: SessionEventHandler,
): Promise<void> {
  if (isTauri()) {
    const events = new Channel<SessionEventEnvelope>();
    events.onmessage = onEvent;
    return invoke<void>("watch_session", { sessionId, events });
  }
  await ensureEventSocket();
  sessionHandlers.set(sessionId, onEvent);
  try {
    await webRpc<void>("watch_session", { sessionId });
  } catch (error) {
    // Подписка не состоялась: не оставляем обработчик, иначе он выглядит
    // живым, а сервер о нем не знает. Повторную подписку сделает ретрай.
    if (sessionHandlers.get(sessionId) === onEvent) {
      sessionHandlers.delete(sessionId);
    }
    throw error;
  }
}

/** Подписка на общий список вкладок: окну Tauri событие шлет бэкенд,
 *  браузеру - сообщение WebSocket. Возвращает функцию отписки. */
export function onWorkspaceTabs(listener: WorkspaceListener): () => void {
  workspaceListener = listener;
  if (!isTauri()) {
    return () => {
      if (workspaceListener === listener) workspaceListener = null;
    };
  }
  let disposed = false;
  let unlisten: (() => void) | null = null;
  void listen<WorkspaceTab[]>("workspace-tabs", (event) => {
    if (!disposed) listener(event.payload);
  }).then((stop) => {
    if (disposed) stop();
    else unlisten = stop;
  });
  return () => {
    disposed = true;
    unlisten?.();
    if (workspaceListener === listener) workspaceListener = null;
  };
}

/** Подписка на изменения общих имен сессий: окну событие шлет бэкенд,
 *  браузеру - сообщение WebSocket. Возвращает функцию отписки. */
export function onSessionTitleChanged(listener: SessionTitleListener): () => void {
  sessionTitleListener = listener;
  if (!isTauri()) {
    return () => {
      if (sessionTitleListener === listener) sessionTitleListener = null;
    };
  }
  let disposed = false;
  let unlisten: (() => void) | null = null;
  void listen<SessionTitleChange>("session-title-changed", (event) => {
    if (!disposed) listener(event.payload);
  }).then((stop) => {
    if (disposed) stop();
    else unlisten = stop;
  });
  return () => {
    disposed = true;
    unlisten?.();
    if (sessionTitleListener === listener) sessionTitleListener = null;
  };
}

/** Подписка на изменения автопилота: окну событие шлет бэкенд, браузеру -
 *  сообщение WebSocket. Возвращает функцию отписки. */
export function onAutonomyState(listener: AutonomyListener): () => void {
  autonomyListener = listener;
  if (!isTauri()) {
    return () => {
      if (autonomyListener === listener) autonomyListener = null;
    };
  }
  let disposed = false;
  let unlisten: (() => void) | null = null;
  void listen<AutonomyState[]>("autonomy-state", (event) => {
    if (!disposed) listener(event.payload);
  }).then((stop) => {
    if (disposed) stop();
    else unlisten = stop;
  });
  return () => {
    disposed = true;
    unlisten?.();
    if (autonomyListener === listener) autonomyListener = null;
  };
}

/** Подписка на список удаленных клиентов. Нужна только окну хоста:
 *  в браузере подписка пустая (индикатор там не показывается). */
export function onRemoteClients(listener: (clients: RemoteClientInfo[]) => void): () => void {
  if (!isTauri()) return () => {};
  let disposed = false;
  let unlisten: (() => void) | null = null;
  void listen<RemoteClientInfo[]>("remote-clients", (event) => {
    if (!disposed) listener(event.payload);
  }).then((stop) => {
    if (disposed) stop();
    else unlisten = stop;
  });
  return () => {
    disposed = true;
    unlisten?.();
  };
}

/** Байты голосовой модели или VAD для tinyasr. */
export async function fetchModelBytes(name: string): Promise<ArrayBuffer> {
  if (isTauri()) return invoke<ArrayBuffer>("load_model_bytes", { name });
  const response = await fetch(`/api/models/${encodeURIComponent(name)}`, {
    credentials: "same-origin",
  });
  if (response.status === 401) {
    expireSession();
    throw new Error("Требуется вход");
  }
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(payload?.error ?? "Не удалось загрузить модель");
  }
  return response.arrayBuffer();
}

/** Состояние входа в веб-версии по cookie. */
export async function fetchAuthStatus(): Promise<boolean> {
  try {
    const response = await fetch("/api/auth/status", { credentials: "same-origin" });
    if (!response.ok) return false;
    const payload = (await response.json()) as { authenticated?: boolean };
    return payload.authenticated === true;
  } catch {
    return false;
  }
}

/** Обмен кода доступа на cookie-сессию. */
export async function loginWithToken(
  token: string,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const response = await fetch("/api/auth/login", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    });
    if (response.ok) return { ok: true };
    const payload = (await response.json().catch(() => null)) as { error?: string } | null;
    return { ok: false, error: payload?.error ?? "Не удалось войти" };
  } catch (error) {
    return { ok: false, error: `Сервер недоступен: ${String(error)}` };
  }
}

/** Выход на этом устройстве: cookie снимается и сервер забывает сессию. */
export async function logoutWeb(): Promise<void> {
  try {
    await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" });
  } catch {
    // Сервер мог быть уже недоступен: локальную страницу все равно обновляем.
  }
  window.location.reload();
}

/** Подписка на открытие сокета событий (переподключение после обрыва). */
export function onEventSocketOpen(listener: () => void): () => void {
  openListeners.add(listener);
  return () => openListeners.delete(listener);
}

/** Поднимает сокет событий веб-версии; в окне Tauri ничего не делает. */
export function initEventSocket(): void {
  if (isTauri()) return;
  if (!socket) connectSocket();
  window.addEventListener("online", () => {
    // Сменилась сеть (Wi-Fi и мобильная): старый сокет мог остаться
    // полуживым, поэтому переподключаемся, а не ждем обрыва.
    if (socket && socket.readyState === WebSocket.OPEN) reconnectSocketNow();
    else retryNow();
  });
  let hiddenAt = 0;
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      hiddenAt = Date.now();
      return;
    }
    const hiddenMs = hiddenAt === 0 ? 0 : Date.now() - hiddenAt;
    hiddenAt = 0;
    if (hiddenMs >= FORCE_RECONNECT_HIDDEN_MS && socket?.readyState === WebSocket.OPEN) {
      // После сна вкладки сокет мог не заметить обрыв: переподключаемся,
      // а на открытии клиенты догонят пропущенное (resyncAfterReconnect).
      reconnectSocketNow();
      return;
    }
    retryNow();
  });
}

function socketUrl(): string {
  const scheme = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${scheme}//${window.location.host}/api/ws?client=${encodeURIComponent(CLIENT_ID)}`;
}

/** Сообщение сокета с общим списком вкладок (в отличие от события сессии). */
function isWorkspaceMessage(message: unknown): message is { workspace: WorkspaceTab[] } {
  return typeof message === "object" && message !== null && "workspace" in message;
}

/** Сообщение сокета с новым общим именем сессии. */
function isSessionTitleMessage(message: unknown): message is { sessionTitle: SessionTitleChange } {
  return typeof message === "object" && message !== null && "sessionTitle" in message;
}

/** Сообщение сокета со снимком автопилота. */
function isAutonomyMessage(message: unknown): message is { autonomy: AutonomyState[] } {
  return typeof message === "object" && message !== null && "autonomy" in message;
}

function connectSocket(): void {
  if (isTauri() || socket) return;
  const current = new WebSocket(socketUrl());
  socket = current;
  current.onopen = () => {
    if (socket !== current) return;
    reconnectDelayMs = RECONNECT_MIN_MS;
    eventSocketConnected.value = true;
    const resolve = resolveReady;
    resolveReady = null;
    rejectReady = null;
    resolve?.();
    for (const listener of openListeners) listener();
  };
  current.onmessage = (event) => {
    if (socket !== current) return;
    let message: unknown;
    try {
      message = JSON.parse(String(event.data));
    } catch {
      return;
    }
    if (isWorkspaceMessage(message)) {
      workspaceListener?.(message.workspace);
      return;
    }
    if (isSessionTitleMessage(message)) {
      sessionTitleListener?.(message.sessionTitle);
      return;
    }
    if (isAutonomyMessage(message)) {
      autonomyListener?.(message.autonomy);
      return;
    }
    const envelope = message as SessionEventEnvelope;
    sessionHandlers.get(envelope.sessionId)?.(envelope);
  };
  current.onclose = () => handleSocketClosed(current);
}

function handleSocketClosed(closed: WebSocket): void {
  if (socket !== closed) return;
  socket = null;
  eventSocketConnected.value = false;
  const reject = rejectReady;
  resolveReady = null;
  rejectReady = null;
  socketReadyPromise = null;
  reject?.(new Error("Нет соединения с сервером"));
  scheduleReconnect();
}

/** Принудительно заменяет сокет новым: старый мог зависнуть полуживым. */
function reconnectSocketNow(): void {
  if (isTauri()) return;
  const previous = socket;
  socket = null;
  socketReadyPromise = null;
  const reject = rejectReady;
  resolveReady = null;
  rejectReady = null;
  reject?.(new Error("Переподключение к серверу"));
  if (previous) {
    try {
      previous.close();
    } catch {
      // Соединение уже закрыто: новый сокет все равно откроется.
    }
  }
  reconnectDelayMs = RECONNECT_MIN_MS;
  connectSocket();
}

function scheduleReconnect(): void {
  if (reconnectTimer !== undefined) return;
  const delay = reconnectDelayMs;
  reconnectDelayMs = Math.min(reconnectDelayMs * 2, RECONNECT_MAX_MS);
  reconnectTimer = window.setTimeout(() => {
    reconnectTimer = undefined;
    connectSocket();
  }, delay);
}

/** Сеть вернулась или вкладка проснулась: пробуем подключиться сразу. */
function retryNow(): void {
  if (socket) return;
  if (reconnectTimer !== undefined) {
    window.clearTimeout(reconnectTimer);
    reconnectTimer = undefined;
  }
  reconnectDelayMs = RECONNECT_MIN_MS;
  connectSocket();
}

/** Сокет открыт (или откроется в пределах таймаута попытки). */
function ensureEventSocket(): Promise<void> {
  if (isTauri()) return Promise.resolve();
  if (socket?.readyState === WebSocket.OPEN) return Promise.resolve();
  if (!socket) connectSocket();
  socketReadyPromise ??= new Promise<void>((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
    window.setTimeout(() => {
      // Ждем именно эту попытку: успешный onopen обнуляет rejectReady.
      if (rejectReady !== reject) return;
      rejectReady = null;
      resolveReady = null;
      socketReadyPromise = null;
      reject(new Error("Нет соединения с сервером"));
    }, SOCKET_CONNECT_TIMEOUT_MS);
  });
  return socketReadyPromise;
}
