import { computed, reactive, ref, watch } from "vue";

import { isTauri, onEventSocketOpen, onSessionTitleChanged, onWorkspaceTabs, type SessionTitleChange } from "../api/transport";
import { pruneComposerDrafts, removeComposerDraft } from "./composer-drafts";
import { forgetClosedTab, rememberClosedTab, takeClosedTab } from "./closed-tabs";
import { forgetChatScroll, pruneChatScrollPositions } from "./chat-scroll-memory";
import { removeImageAttachments } from "../composables/useImageAttachments";
import { pruneComposerHistory, removeComposerHistory, rememberSentMessage } from "./composer-history";
import { randomUuid } from "./uuid";
import {
  answerPermission,
  answerUserQuestion,
  deleteSession as requestDeleteSession,
  interruptSession,
  liveSessions,
  listLocalCommands,
  listSessions,
  renameSessionTitle as requestRenameSessionTitle,
  sendUserMessage,
  sessionHistory,
  setPermissionMode as requestPermissionMode,
  setModel as requestSetModel,
  startSession,
  stopBackgroundTask,
  stopSession,
  unwatchSession,
  watchSession,
  type LiveSessionInfo,
  type SessionEventEnvelope,
  type SessionHistory,
  type WireImage,
} from "../api/sessions";
import { describeError } from "../api/call";
import {
  workspaceAddTab,
  workspaceRemoveTab,
  workspaceRenameTab,
  workspaceReplaceTabs,
  workspaceTabs,
  type WorkspaceTab,
} from "../api/workspace";
import { runShellCommand as requestShellCommand, type ShellCommandResult } from "../api/shell";
import {
  DEFAULT_MODEL_VALUE,
  findModelOption,
  findModelOptionByResolved,
  modelCatalog,
  modelPresetForNewSession,
  setDefaultModel,
} from "./models";
import {
  deriveSessionTitle,
  NEW_SESSION_TITLE,
  reconcileCustomTitles,
  sessionDisplayTitle,
  setCustomSessionTitle,
  takeLegacyCustomTitles,
  UNTITLED_SESSION,
} from "./session-titles";
import type { ContextBreakdown, DisplayMessage, HistoryItem, SessionMeta, SessionTab } from "../types";
import {
  describeTaskNotification,
  isApiErrorMessage,
  parseInterruptMessage,
  parseLocalCommandOutput,
  parseSetModelOutput,
  parseTaskNotification,
} from "./notifications";
import { nextPermissionMode } from "./permission-modes";
import { applySessionEvent } from "./session-events";
import {
  forgetSessionModel,
  rememberSessionModel,
  rememberedSessionModel,
} from "./session-models";
import {
  applyLocalCommands,
  formatSlashCommand,
  isSlashCommandInput,
  normalizeCommandText,
  parseLocalSlashCommand,
  parseSlashCommandMessage,
  type LocalSlashCommand,
} from "./slash-commands";
import { formatContextReport, formatModelReport } from "./local-command-replies";
import { orderCompactBlock } from "./compact-summary";
import { mergeHistoryAndLive } from "./history-merge";
import { applyTaskToolResult, applyTaskToolUse } from "./task-tracker";
import { loadHomeDir } from "./home-dir";
import { isShellCommandInput, shellCommandOf, formatShellContext, parseBashHistoryMessage, type BashHistoryEntry } from "./shell-commands";
import {
  activateSettingsTab,
  deactivateSettingsTab,
  settingsTabActive,
  settingsTabOpen,
} from "./settings-tab";

/** Последний каталог новой сессии: им предзаполняется окно создания. */
export const LAST_NEW_SESSION_CWD_KEY = "onto.last-cwd";
const MAX_RECENT_SESSIONS = 50;

/** Открытые вкладки, активная вкладка и список последних сессий. */
export const tabs = reactive<SessionTab[]>([]);
export const activeTabId = ref<string | null>(null);
export const recentSessions = ref<SessionMeta[]>([]);
export const sessionsRefreshing = ref(false);
/** Ошибка последнего обновления списка сессий: прежний список при этом цел. */
export const sessionsRefreshError = ref<string | null>(null);
export const newSessionDialogOpen = ref(false);

export const activeTab = computed(
  () => tabs.find((tab) => tab.id === activeTabId.value) ?? null,
);
/** Вкладка, ждущая подтверждения включения режима "без подтверждений". */
export const bypassConfirmTabId = ref<string | null>(null);

/** Событие процесса сессии из ее канала. */
function handleSessionEvent(message: SessionEventEnvelope): void {
  const tab = tabs.find((candidate) => candidate.id === message.sessionId);
  if (!tab) return;
  // Событие пришло от живого процесса (его могло запустить другое
  // устройство): вкладка перестает быть спящей, даже если процесс
  // запускала не она.
  if (message.payload.kind !== "session_exited") tab.running = true;
  applySessionEvent(tab, message.payload);
  // Ход завершен: обновляем список, чтобы подтянуть ai-title и время.
  if (message.payload.kind === "result") void refreshRecentSessions();
}

/** Подписка на события сессии: в окне это канал Tauri, в браузере - общий
 *  WebSocket вкладки. Повторный вызов подменяет подписчика живого процесса
 *  и заново шлет initialize-handshake. */
function startSessionWithEvents(
  request: Parameters<typeof startSession>[0],
): Promise<void> {
  return startSession(request, handleSessionEvent);
}

let initialSyncComplete = false;
/** Сокет открылся, пока шла начальная загрузка: догоняем пропущенное сразу после нее. */
let reconnectResyncPending = false;

/** Восстановление рабочего пространства и подписка на события при старте. */
export async function initSessionManager(): Promise<void> {
  // Запоминаем активную вкладку до подписки на рассылку: вкладка из чужой
  // рассылки могла бы перезаписать память раньше восстановления списка.
  const rememberedActiveTab = readRememberedActiveTab();
  // Общий список вкладок с хоста: что открыто на основной машине или
  // добавлено другим устройством, зеркалится во всех окнах.
  onWorkspaceTabs(applyWorkspaceTabs);
  onSessionTitleChanged(applySessionTitleChange);
  // Переподключение WebSocket (сон телефона, обрыв сети): заново следим за
  // вкладками, подписываемся на живые процессы и догоняем пропущенное.
  // Если сокет открылся во время начальной загрузки, откладываем resync до нее:
  // подписки и история первого прохода могли не успеть за это соединение.
  onEventSocketOpen(() => {
    if (!initialSyncComplete) {
      reconnectResyncPending = true;
      return;
    }
    void resyncAfterReconnect();
  });
  await migrateLegacySessionTitles();
  await refreshRecentSessions();
  await restoreWorkspaceTabs(rememberedActiveTab);
  await restoreLiveSessions();
  initialSyncComplete = true;
  if (reconnectResyncPending) {
    reconnectResyncPending = false;
    void resyncAfterReconnect();
  }
  void loadLocalCommands();
  // Каталог моделей приходит с первым initialize: вкладки, открытые до него,
  // получают выбор по истории или модель по умолчанию, чтобы шапка не врала.
  watch(modelCatalog, applyModelPresetsWhenCatalogLoads);
}

/** Старые ручные имена из localStorage один раз уезжают в общее хранилище хоста. */
async function migrateLegacySessionTitles(): Promise<void> {
  const legacy = takeLegacyCustomTitles();
  const entries = Object.entries(legacy);
  if (entries.length === 0) return;
  for (const [sessionId, title] of entries) setCustomSessionTitle(sessionId, title);
  await Promise.all(
    entries.map(([sessionId, title]) =>
      requestRenameSessionTitle(sessionId, title).catch(() => undefined),
    ),
  );
}

/** Общее имя сессии изменилось на любом устройстве: обновляем все списки. */
function applySessionTitleChange(change: SessionTitleChange): void {
  const title = change.title.trim();
  if (!title) return;
  setCustomSessionTitle(change.id, title);
  const tab = tabs.find((candidate) => candidate.id === change.id);
  if (tab) tab.title = title;
  const recent = recentSessions.value.find((session) => session.id === change.id);
  if (recent) recent.title = title;
}

/** Каталог догрузился: вкладки без выбора восстанавливают его по истории,
 *  а известному выбору достраивается имя модели для шапки. */
function applyModelPresetsWhenCatalogLoads(): void {
  for (const tab of tabs) {
    if (!tab.modelChoice) {
      restoreModelChoice(tab);
      continue;
    }
    if (tab.model) continue;
    const chosen = findModelOption(tab.modelChoice);
    if (chosen?.resolvedModel) tab.model = chosen.resolvedModel;
  }
}

/** Дополняет каталог подсказок скиллами и командами из ~/.claude и проекта. */
async function loadLocalCommands(cwd?: string): Promise<void> {
  try {
    applyLocalCommands(await listLocalCommands(cwd));
  } catch {
    // Локальный скан не критичен: останется кэш или запасной список.
  }
}

/** Обновляет список последних сессий из хранилища Claude Code. */
let refreshInFlight: Promise<void> | null = null;
let refreshQueued = false;
let lastFocusRefreshAt = Date.now();
const FOCUS_REFRESH_INTERVAL_MS = 10_000;

/**
 * Окно снова в фокусе (вернулись из терминала или с другого приложения):
 * подтягиваем новые сессии, но не чаще раза в 10 секунд, чтобы переключение
 * окон не дергало диск и бэкенд.
 */
export function refreshRecentSessionsOnFocus(): void {
  const now = Date.now();
  if (now - lastFocusRefreshAt < FOCUS_REFRESH_INTERVAL_MS) return;
  lastFocusRefreshAt = now;
  void refreshRecentSessions();
}

export async function refreshRecentSessions(): Promise<void> {
  if (refreshInFlight) {
    refreshQueued = true;
    return refreshInFlight;
  }
  const run = async (): Promise<void> => {
    do {
      refreshQueued = false;
      sessionsRefreshing.value = true;
      try {
        const sessions = await listSessions(MAX_RECENT_SESSIONS);
        // Бэкенд уже подставил общие ручные имена: подтягиваем к ним зеркало.
        reconcileCustomTitles(sessions);
        recentSessions.value = sessions;
        sessionsRefreshError.value = null;
        syncOpenTabTitles(sessions);
      } catch (error) {
        // Сбой обновления не должен выглядеть как пропавшая история:
        // прежний список остается, а сайдбар показывает ошибку с повтором.
        sessionsRefreshError.value = describeError(error);
      } finally {
        sessionsRefreshing.value = false;
      }
    } while (refreshQueued);
  };
  refreshInFlight = run().finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

/** Заголовки открытых вкладок следуют за списком хоста: ручное имя из
 *  общего хранилища или ai-title из транскрипта. */
function syncOpenTabTitles(sessions: SessionMeta[]): void {
  for (const meta of sessions) {
    const tab = tabs.find((candidate) => candidate.id === meta.id);
    if (!tab) continue;
    const title = meta.title;
    if (!title || title === UNTITLED_SESSION || title === tab.title) continue;
    tab.title = title;
    if (tab.pinned) syncTabTitleToWorkspace(tab);
  }
}

/**
 * Открывает сессию для просмотра: грузит историю, но не запускает процесс
 * и не закрепляет вкладку - это происходит при первом сообщении.
 * Временная вкладка предыдущего просмотра при этом закрывается.
 */
export async function openSession(meta: SessionMeta): Promise<void> {
  const existing = tabs.find((tab) => tab.id === meta.id);
  if (existing) {
    activateTab(existing.id);
    return;
  }
  await closePreviewTabs();
  const tab = createTab({
    id: meta.id,
    // В старых транскриптах cwd может отсутствовать: берем домашний каталог.
    cwd: meta.cwd || (await loadHomeDir()) || ".",
    title: sessionDisplayTitle(meta.id, meta.title),
    hasTranscript: true,
  });
  // Сначала подписка на события, потом история: живое сообщение, пришедшее
  // во время чтения истории, не потеряется.
  await waitForTabWatch(tab.id);
  await loadHistory(tab);
  // Сессия может быть живой (идет ход на другом устройстве): подписываемся
  // на ее события, чтобы видеть живой поток, а не только историю с диска.
  await attachIfLive(tab);
  void loadLocalCommands(tab.cwd);
}

/** Создает вкладку новой сессии; процесс стартует при первом сообщении. */
export async function createSession(cwd: string): Promise<void> {
  await closePreviewTabs();
  try {
    localStorage.setItem(LAST_NEW_SESSION_CWD_KEY, cwd);
  } catch {
    // Переполнение хранилища не критично: каталог не запомнится.
  }
  const preset = modelPresetForNewSession();
  createTab({
    id: randomUuid(),
    cwd,
    title: NEW_SESSION_TITLE,
    hasTranscript: false,
    modelChoice: preset?.value,
  });
  newSessionDialogOpen.value = false;
  void loadLocalCommands(cwd);
}

/** Переключает активную вкладку; брошенный просмотр закрывается. */
export function activateTab(id: string): void {
  deactivateSettingsTab();
  // Зеленую/красную точку «ход завершен» снимаем, как только вкладку увидели.
  const previous = tabs.find((candidate) => candidate.id === activeTabId.value);
  if (previous?.outcome) previous.outcome = null;
  activeTabId.value = id;
  rememberActiveTab(id);
  const current = tabs.find((candidate) => candidate.id === id);
  if (current?.outcome) current.outcome = null;
  void closePreviewTabs(id);
}

/** Переключает на соседнюю по кругу вкладку (Alt+Стрелки), включая настройки. */
export function activateAdjacentTab(step: number): void {
  // null - вкладка настроек: она всегда последняя в полосе вкладок.
  const slots: (string | null)[] = tabs.map((tab) => tab.id);
  if (settingsTabOpen.value) slots.push(null);
  if (slots.length < 2) return;
  const currentId = settingsTabActive.value ? null : activeTabId.value;
  const currentIndex = slots.indexOf(currentId);
  if (currentIndex < 0) return;
  const next = slots[(currentIndex + step + slots.length) % slots.length];
  if (next === null) activateSettingsTab();
  else if (next !== undefined) activateTab(next);
}

/** Ручное переименование сессии: сайдбар, вкладка и шапка обновляются разом
 *  и на всех устройствах: имя сохраняется на хосте и рассылается клиентам. */
export function renameSession(sessionId: string, title: string): void {
  const trimmed = title.trim();
  if (!trimmed) return;
  setCustomSessionTitle(sessionId, trimmed);
  const tab = tabs.find((candidate) => candidate.id === sessionId);
  if (tab) tab.title = trimmed;
  const recent = recentSessions.value.find((session) => session.id === sessionId);
  if (recent) recent.title = trimmed;
  // Хост передаст имя Claude Code (или запишет custom-title в транскрипт).
  void requestRenameSessionTitle(sessionId, trimmed).catch(() => {
    // Сессия еще не сохранена или сервер недоступен: имя останется локальным.
  });
}

/** Удаляет сессию с диска: закрывает вкладку и обновляет список. */
export async function removeSession(sessionId: string): Promise<void> {
  if (tabs.some((tab) => tab.id === sessionId)) {
    await closeTab(sessionId);
  }
  // Процесс мог остаться живым после закрытия вкладки (закрытие вкладки
  // сессию не останавливает): перед удалением файла гасим его явно.
  await stopSession(sessionId).catch(() => {
    // Процесс уже завершился сам.
  });
  await requestDeleteSession(sessionId);
  forgetSessionModel(sessionId);
  forgetClosedTab(sessionId);
  await refreshRecentSessions();
}

/**
 * Перечитывает транскрипт сессии с диска: подхватывает изменения, если
 * сессию параллельно продолжили в терминале. Во время хода не трогаем,
 * чтобы не сбить живой стрим и ожидающие разрешения.
 */
export async function reloadSession(tabId: string): Promise<boolean> {
  const tab = tabs.find((candidate) => candidate.id === tabId);
  if (!tab) return false;
  if (tab.busy) return true;
  tab.streamingText = null;
  tab.streamingThinking = null;
  tab.pendingPermission = null;
  const loaded = await loadHistory(tab);
  await refreshRecentSessions();
  return loaded;
}

/** Убирает сообщение из очереди до отправки (кнопка «×» в панели очереди). */
export function removeQueuedMessage(tabId: string, messageId: string): void {
  const tab = tabs.find((candidate) => candidate.id === tabId);
  if (!tab) return;
  tab.queued = tab.queued.filter((message) => message.id !== messageId);
}

/**
 * Вкладки-просмотры (не закрепленные) существуют, только пока активны:
 * при переходе в другую вкладку или открытии другой сессии закрываются.
 * Черновик, история и вложения такой вкладки остаются за ней: вернувшись
 * в сессию из списка, пользователь продолжит с того же места.
 */
async function closePreviewTabs(keepId?: string): Promise<void> {
  const stale = tabs.filter((tab) => !tab.pinned && tab.id !== keepId);
  for (const tab of stale) {
    await closeTab(tab.id, true);
  }
}

/** Закрывает вкладку: убирает ее из общего списка и отписывает клиента от
 *  событий сессии (процесс остановится, если этот клиент был последним
 *  подписчиком). */
export async function closeTab(id: string, preserveLocalState = false): Promise<void> {
  const closed = tabs.find((tab) => tab.id === id);
  if (!closed) return;
  const pinned = closed.pinned;
  // Автозакрытие просмотра и пустые новые сессии не считаются закрытыми:
  // Ctrl+Shift+T возвращает только то, что было настоящей вкладкой.
  if (
    !preserveLocalState &&
    (closed.hasTranscript || recentSessions.value.some((session) => session.id === id))
  ) {
    rememberClosedTab({ id: closed.id, cwd: closed.cwd, title: closed.title, pinned });
  }
  if (!isTauri() && hostWorkspaceIds.has(id)) {
    // Удаленное устройство закрывает вкладку только у себя: список хоста
    // не меняется, вкладка скрыта здесь, пока хост сам ее не уберет.
    hostWorkspaceIds.delete(id);
    locallyClosedHostIds.add(id);
  }
  removeTabLocally(id, preserveLocalState);
  if (pinned && isTauri()) {
    // Закрепленная вкладка уходит из общего списка: остальные устройства
    // закроют ее у себя по рассылке рабочего пространства.
    const removal = workspaceRemoveTab(id).catch(() => {});
    pendingWorkspaceRemovals.set(id, removal);
    void removal.finally(() => {
      if (pendingWorkspaceRemovals.get(id) === removal) pendingWorkspaceRemovals.delete(id);
    });
  }
  try {
    // Закрытие вкладки - не остановка сессии: просто отписываемся от событий.
    await unwatchSession(id);
  } catch {
    // Процесс уже мог завершиться сам; вкладку все равно убираем.
  }
}

/** Снятия закрепленных вкладок из общего пространства, которые еще идут. */
const pendingWorkspaceRemovals = new Map<string, Promise<unknown>>();

/** Ctrl+Shift+T: возвращает последнюю закрытую вкладку. Закрепленная снова
 *  становится закрепленной и возвращается в общий список устройств. */
export async function reopenClosedTab(): Promise<void> {
  const snapshot = takeClosedTab();
  if (!snapshot) return;
  const existing = tabs.find((tab) => tab.id === snapshot.id);
  if (existing) {
    activateTab(existing.id);
    return;
  }
  const recent = recentSessions.value.find((session) => session.id === snapshot.id);
  const meta: SessionMeta = recent ?? {
    id: snapshot.id,
    cwd: snapshot.cwd,
    title: snapshot.title,
    lastUpdatedMs: Date.now(),
  };
  try {
    await openSession(meta);
    if (!snapshot.pinned) return;
    // Сначала дожидаемся снятия из пространства: иначе рассылка могла бы
    // прийти раньше добавления и тут же закрыть восстановленную вкладку.
    await pendingWorkspaceRemovals.get(snapshot.id)?.catch(() => {});
    pinSessionTab(snapshot.id);
  } catch {
    // Не вышло открыть: снимок остается в стеке до следующей попытки.
    rememberClosedTab(snapshot);
  }
}

/** Есть ли еще вкладка с таким id: лента проверяет это при размонтировании,
 *  чтобы закрытая вкладка не сохранила позицию чтения. */
export function hasOpenTab(tabId: string): boolean {
  return tabs.some((tab) => tab.id === tabId);
}

/** "/clear": CLI начинает новый транскрипт с другим id сессии. */
function isClearCommand(text: string): boolean {
  return /^\/clear\s*$/i.test(text.trim());
}

/**
 * Чистка контекста: CLI завел бы новый файл со своим id, и вкладка осталась
 * бы привязана к старому транскрипту. Поэтому открываем новую сессию в том
 * же каталоге сами и закрываем старую вкладку.
 */
async function clearToNewSession(tab: SessionTab): Promise<void> {
  const cwd = tab.cwd;
  const modelChoice = tab.modelChoice;
  await closeTab(tab.id);
  // /clear заводит новую сессию: старый процесс больше не нужен.
  await stopSession(tab.id).catch(() => {
    // Процесс уже завершился сам.
  });
  createTab({
    id: randomUuid(),
    cwd,
    title: NEW_SESSION_TITLE,
    hasTranscript: false,
    modelChoice,
  });
  newSessionDialogOpen.value = false;
  void loadLocalCommands(cwd);
}

/** Отправляет сообщение; локальная копия появляется сразу, до ответа Claude. */
export async function sendMessage(tabId: string, text: string, images: string[] = []): Promise<void> {
  const tab = tabs.find((candidate) => candidate.id === tabId);
  if (!tab) return;
  if (isClearCommand(text)) {
    await clearToNewSession(tab);
    return;
  }
  if (images.length === 0 && isShellCommandInput(text)) {
    await runShellCommandInTab(tab, shellCommandOf(text));
    return;
  }
  if (images.length === 0) {
    const localCommand = parseLocalSlashCommand(text);
    if (localCommand && shouldRunSlashCommandLocally(localCommand, tab)) {
      await runLocalSlashCommandInTab(tab, localCommand);
      return;
    }
  }
  const uuid = randomUuid();
  const messageImages = images.length > 0 ? images : undefined;
  const isCommand = images.length === 0 && isSlashCommandInput(text);
  tab.outcome = null;
  if (tab.busy) {
    // Claude еще отвечает: сообщение встает в очередь (как в терминале) и
    // попадет в историю, когда CLI реально до него дойдет (эхо по uuid).
    tab.queued.push({ id: uuid, text, images: messageImages });
  } else if (isCommand) {
    // Чип команды показываем сразу: CLI пришлет свой command-name уже
    // после результата, и дубль внизу чата не нужен.
    const label = normalizeCommandText(text);
    tab.messages.push({ id: uuid, kind: "command", text: label, timestampMs: Date.now() });
    tab.pendingCommands.push(label);
  } else {
    tab.messages.push({
      id: uuid,
      kind: "user",
      text,
      images: messageImages,
      timestampMs: Date.now(),
    });
    applyDerivedTitle(tab, text);
  }
  tab.busy = true;
  tab.turnStartedAt = Date.now();
  try {
    await ensureProcess(tab);
    await sendUserMessage(tabId, uuid, text, images.map(toWireImage));
    rememberSentMessage(tabId, text);
    tab.hasTranscript = true;
    pinTab(tab);
  } catch (error) {
    tab.busy = false;
    tab.turnStartedAt = undefined;
    tab.queued = tab.queued.filter((message) => message.id !== uuid);
    tab.messages.push({
      id: `error-${uuid}`,
      kind: "assistant",
      text: describeError(error),
      isError: true,
      timestampMs: Date.now(),
    });
  }
}

/**
 * Id ошибки API, которую можно повторить: она последняя в ленте, ход не
 * идет, а прямо перед ней стоит реплика пользователя (ее и переотправим).
 */
export function retryableApiErrorId(tab: SessionTab): string | null {
  if (tab.busy) return null;
  const last = tab.messages.at(-1);
  if (!last || last.kind !== "assistant" || !last.isError || !isApiErrorMessage(last.text)) return null;
  const previous = tab.messages.at(-2);
  if (!previous || previous.kind !== "user") return null;
  if (!previous.text.trim() && (previous.images?.length ?? 0) === 0) return null;
  return last.id;
}

/**
 * Повтор последней реплики после ошибки API: старый пузырь и баннер ошибки
 * заменяются одной новой отправкой, чтобы в ленте не было дубля. Повторное
 * нажатие отсекается проверкой busy и исчезнувшим id ошибки.
 */
export async function retryApiError(tabId: string): Promise<void> {
  const tab = tabs.find((candidate) => candidate.id === tabId);
  if (!tab || !retryableApiErrorId(tab)) return;
  const userMessage = tab.messages.at(-2);
  if (!userMessage) return;
  tab.messages.splice(tab.messages.length - 2, 2);
  await sendMessage(tab.id, userMessage.text, userMessage.images ?? []);
}

/**
 * Локальные слеш-команды Onto выполняет сама, как "!"-шелл: без очереди и
 * без ожидания конца хода. /context на холостом ходу отдаем CLI - там
 * подробная разбивка по категориям, а сводка нужна, пока ход идет.
 */
function shouldRunSlashCommandLocally(command: LocalSlashCommand, tab: SessionTab): boolean {
  if (command.name === "/context") return tab.busy;
  return true;
}

async function runLocalSlashCommandInTab(tab: SessionTab, command: LocalSlashCommand): Promise<void> {
  const pushChip = (): void => {
    tab.messages.push({
      id: `local-command-${randomUuid()}`,
      kind: "command",
      text: normalizeCommandText(command.raw),
      timestampMs: Date.now(),
    });
  };
  const pushAnswer = (text: string): void => {
    tab.messages.push({
      id: `local-answer-${randomUuid()}`,
      kind: "assistant",
      text,
      timestampMs: Date.now(),
    });
  };
  if (command.name === "/context") {
    pushChip();
    pushAnswer(formatContextReport(tab));
    return;
  }
  if (command.name === "/model") {
    pushChip();
    if (!command.args) {
      pushAnswer(formatModelReport(tab));
      return;
    }
    const wasRunning = tab.running;
    await changeModel(tab.id, command.args);
    // Пока процесс жив, CLI сам пришлет "Модель сессии: ..." после set_model;
    // если сессия еще не запущена, подтверждаем выбор сами.
    if (!wasRunning && tab.model) {
      pushAnswer(`Модель сессии: ${tab.model}`);
    }
    return;
  }
}

/**
 * Shell-команда из строки ввода с "!": выполняется локально в каталоге
 * сессии, команда и вывод показываются в ленте, а затем уходят в контекст
 * сессии - Claude видит их и отвечает, как в shell-режиме терминала.
 */
async function runShellCommandInTab(tab: SessionTab, command: string): Promise<void> {
  tab.messages.push({
    id: `shell-cmd-${randomUuid()}`,
    kind: "shell_command",
    text: command,
    timestampMs: Date.now(),
  });
  tab.messages.push({
    id: `shell-out-${randomUuid()}`,
    kind: "shell",
    text: "",
    streaming: true,
    timestampMs: Date.now(),
  });
  const output = tab.messages[tab.messages.length - 1];
  if (!output) return;
  let result: ShellCommandResult;
  try {
    result = await requestShellCommand(tab.cwd, command);
  } catch (error) {
    output.text = describeError(error);
    output.isError = true;
    output.streaming = false;
    return;
  }
  output.text = formatShellOutput(result);
  output.exitCode = result.exitCode ?? undefined;
  output.isError = result.exitCode !== 0;
  output.streaming = false;
  await sendShellContextToClaude(tab, command, result);
}

/** stdout и stderr подряд; пустые потоки не добавляют лишних строк. */
function formatShellOutput(result: ShellCommandResult): string {
  return [result.stdout.trimEnd(), result.stderr.trimEnd()]
    .filter((part) => part.length > 0)
    .join("\n");
}

/**
 * Отправляет команду и вывод в процесс Claude. Пользовательского пузыря
 * нет: команда и вывод уже показаны в ленте. Если ход уже идет, запись
 * скрыто встает в очередь, чтобы статус не гас между ходами.
 */
async function sendShellContextToClaude(
  tab: SessionTab,
  command: string,
  result: ShellCommandResult,
): Promise<void> {
  const uuid = randomUuid();
  const wasBusy = tab.busy;
  tab.outcome = null;
  tab.busy = true;
  tab.turnStartedAt = Date.now();
  if (wasBusy) tab.queued.push({ id: uuid, text: "", hidden: true });
  try {
    await ensureProcess(tab);
    await sendUserMessage(tab.id, uuid, formatShellContext(command, result), []);
    tab.hasTranscript = true;
    applyDerivedTitle(tab, command);
    pinTab(tab);
  } catch (error) {
    tab.busy = false;
    tab.turnStartedAt = undefined;
    tab.queued = tab.queued.filter((message) => message.id !== uuid);
    pushError(tab, describeError(error));
  }
}

/** Первое сообщение новой сессии дает ей короткое имя из первых слов. */
function applyDerivedTitle(tab: SessionTab, text: string): void {
  if (tab.title !== NEW_SESSION_TITLE) return;
  const title = deriveSessionTitle(text);
  if (title) tab.title = title;
}

/** Запрос уже ответили (возможно, с другого устройства): это не ошибка. */
const NO_PENDING_PERMISSION_ERROR = "Нет ожидающего запроса разрешения";

/** Отвечает на запрос разрешения кнопкой Allow или Deny. */
export async function resolvePermission(tabId: string, allow: boolean): Promise<void> {
  const tab = tabs.find((candidate) => candidate.id === tabId);
  if (!tab) return;
  tab.pendingPermission = null;
  try {
    await answerPermission(tabId, allow);
  } catch (error) {
    const message = describeError(error);
    if (!message.includes(NO_PENDING_PERMISSION_ERROR)) pushError(tab, message);
  }
}

/** Отправляет ответы на вопросы Claude (AskUserQuestion). */
export async function resolveQuestion(
  tabId: string,
  answers: Record<string, string>,
): Promise<void> {
  const tab = tabs.find((candidate) => candidate.id === tabId);
  if (!tab) return;
  tab.pendingPermission = null;
  try {
    await answerUserQuestion(tabId, answers);
  } catch (error) {
    const message = describeError(error);
    if (!message.includes(NO_PENDING_PERMISSION_ERROR)) pushError(tab, message);
  }
}

/**
 * Одобряет план (ExitPlanMode) и переводит сессию в выбранный режим -
 * как в терминале, где после плана спрашивают про auto-accept или auto mode.
 */
export async function approvePlan(tabId: string, mode: string): Promise<void> {
  await resolvePermission(tabId, true);
  await setPermissionMode(tabId, mode);
}

/** Прерывает текущий ход: interrupt плюс остановка живых задач хода.
 *  Один interrupt CLI может отложить до конца хода, поэтому добиваем
 *  задачу stop_task: инструмент умирает сразу, и ход завершается.
 *  Ошибки stop_task не показываем: после interrupt задача уже мертва,
 *  и отказ остановить ее не меняет исход. */
export async function interrupt(tabId: string): Promise<void> {
  await interruptSession(tabId);
  const tab = tabs.find((candidate) => candidate.id === tabId);
  if (!tab) return;
  const taskIds = [...(tab.toolTaskIds ?? [])];
  await Promise.all(
    taskIds.map(async (taskId) => {
      try {
        await stopBackgroundTask(tabId, taskId);
      } catch {
        // Уже остановлена CLI или не существует: не о чем сообщать.
      }
    }),
  );
}

/** Останавливает фоновый процесс сессии кнопкой «Выключить». */
export async function stopBackgroundProcess(tabId: string, taskId: string): Promise<void> {
  const tab = tabs.find((candidate) => candidate.id === tabId);
  if (!tab) return;
  try {
    await stopBackgroundTask(tabId, taskId);
  } catch (error) {
    pushError(tab, describeError(error));
  }
}

/** Убирает из списка завершенные фоновые процессы; активные остаются. */
export function clearFinishedBackgroundTasks(tabId: string): void {
  const tab = tabs.find((candidate) => candidate.id === tabId);
  if (!tab) return;
  tab.backgroundTasks = tab.backgroundTasks.filter((task) => task.status === "running");
}

/** Запускает процесс сессии заранее (например, чтобы получить список моделей). */
export async function warmUpSession(tabId: string): Promise<void> {
  const tab = tabs.find((candidate) => candidate.id === tabId);
  if (!tab) return;
  await ensureProcess(tab);
  // Повторный start_session для уже живого процесса заставляет Rust заново
  // прислать initialize-handshake (каталог команд и моделей может быть
  // потерян, например, после перезагрузки окна).
  await startSessionWithEvents({
    sessionId: tab.id,
    cwd: tab.cwd,
    resume: tab.hasTranscript,
    model: startModelFlag(tab),
    allowBypassPermissions: tab.allowBypassPermissions === true,
  });
}

/**
 * Переключает модель сессии (аналог /model). Пока процесс не запущен,
 * выбор запоминается и уйдет в --model при старте: будить процесс ради
 * смены модели не нужно. Выбор становится моделью по умолчанию для новых.
 */
export async function changeModel(tabId: string, value: string): Promise<void> {
  const tab = tabs.find((candidate) => candidate.id === tabId);
  if (!tab) return;
  const option = findModelOption(value);
  const previousModel = tab.model;
  const previousChoice = tab.modelChoice;
  const previousSwitch = tab.modelSwitchWhileBusy;
  tab.modelChoice = value;
  if (option?.resolvedModel) tab.model = option.resolvedModel;
  // CLI применяет смену со следующего хода: текущий доиграет на старой модели.
  if (tab.busy) tab.modelSwitchWhileBusy = true;
  if (option) setDefaultModel(option);
  rememberSessionModel(tabId, value);
  if (!tab.running) return;
  try {
    await requestSetModel(tabId, value);
  } catch (error) {
    tab.model = previousModel;
    tab.modelChoice = previousChoice;
    tab.modelSwitchWhileBusy = previousSwitch;
    if (previousChoice) rememberSessionModel(tabId, previousChoice);
    else forgetSessionModel(tabId);
    pushError(tab, describeError(error));
  }
}

/** Переключает режим разрешений; процесс стартует при необходимости. */
export async function setPermissionMode(tabId: string, mode: string): Promise<void> {
  const tab = tabs.find((candidate) => candidate.id === tabId);
  if (!tab) return;
  if (mode === "bypassPermissions" && !tab.allowBypassPermissions) {
    // CLI отклонит переключение, если процесс не запущен с флагом
    // --allow-dangerously-skip-permissions: сначала спрашиваем пользователя.
    if (tab.busy && tab.running) {
      pushError(
        tab,
        "Режим без подтверждений нельзя включить во время ответа: дождитесь завершения хода",
      );
      return;
    }
    bypassConfirmTabId.value = tab.id;
    return;
  }
  const previous = tab.permissionMode;
  try {
    await ensureProcess(tab);
    tab.pendingPermissionMode = { mode, previous };
    tab.permissionMode = mode;
    await requestPermissionMode(tabId, mode);
  } catch (error) {
    tab.permissionMode = previous;
    tab.pendingPermissionMode = undefined;
    pushError(tab, describeError(error));
  }
}

export function cancelBypassConfirm(): void {
  bypassConfirmTabId.value = null;
}

/**
 * Пользователь подтвердил режим "без подтверждений": флаг CLI задается
 * только при старте процесса, поэтому сессию перезапускаем с resume и
 * сразу просим CLI включить режим. Диалог сессии сохраняется в транскрипте.
 */
export async function confirmBypassMode(): Promise<void> {
  const tabId = bypassConfirmTabId.value;
  bypassConfirmTabId.value = null;
  if (!tabId) return;
  const tab = tabs.find((candidate) => candidate.id === tabId);
  if (!tab) return;
  if (tab.busy && tab.running) {
    pushError(
      tab,
      "Режим без подтверждений нельзя включить во время ответа: дождитесь завершения хода",
    );
    return;
  }
  if (tab.running) {
    try {
      await stopSession(tab.id);
    } catch {
      // Процесса уже нет: новый запуск все равно поднимет сессию.
    }
    tab.running = false;
  }
  tab.allowBypassPermissions = true;
  try {
    await ensureProcess(tab);
  } catch (error) {
    tab.allowBypassPermissions = false;
    pushError(tab, describeError(error));
    return;
  }
  const previous = tab.permissionMode;
  tab.pendingPermissionMode = { mode: "bypassPermissions", previous };
  tab.permissionMode = "bypassPermissions";
  try {
    await requestPermissionMode(tab.id, "bypassPermissions");
  } catch (error) {
    tab.permissionMode = previous;
    tab.pendingPermissionMode = undefined;
    pushError(tab, describeError(error));
  }
}

/** Циклическое переключение по Shift+Tab, как в терминале. */
export async function cyclePermissionMode(tabId: string): Promise<void> {
  const tab = tabs.find((candidate) => candidate.id === tabId);
  if (!tab) return;
  await setPermissionMode(tabId, nextPermissionMode(tab.permissionMode));
}

function createTab(init: {
  id: string;
  cwd: string;
  title: string;
  hasTranscript: boolean;
  pinned?: boolean;
  modelChoice?: string;
  /** Фоновая вкладка с другого устройства не перехватывает фокус. */
  activate?: boolean;
}): SessionTab {
  const preset = modelPresetForNewSession();
  const saved = init.modelChoice ? null : rememberedSessionModel(init.id);
  const chosenValue =
    init.modelChoice ?? saved?.value ?? (init.hasTranscript ? undefined : preset?.value);
  const chosen = chosenValue ? findModelOption(chosenValue) : undefined;
  // Новая сессия запоминает выбор сразу: иначе после перезапуска вкладка
  // поднимется без модели, и CLI возьмет свою модель по умолчанию.
  if (chosenValue && !saved) rememberSessionModel(init.id, chosenValue);
  const tab: SessionTab = reactive({
    id: init.id,
    cwd: init.cwd,
    title: init.title,
    pinned: init.pinned ?? false,
    hasTranscript: init.hasTranscript,
    running: false,
    busy: false,
    messages: [],
    historyOffset: null,
    queued: [],
    pendingCommands: [],
    streamingText: null,
    streamingThinking: null,
    tasks: [],
    backgroundTasks: [],
    toolTaskIds: [],
    pendingPermission: null,
    outcome: null,
    model: chosen?.resolvedModel ?? saved?.resolvedModel ?? preset?.resolvedModel,
    modelChoice: chosenValue,
  });
  tabs.push(tab);
  if (init.activate !== false) {
    activeTabId.value = tab.id;
    rememberActiveTab(tab.id);
    deactivateSettingsTab();
  }
  // Вкладка следит за сессией, даже пока процесс не запущен: если его
  // запустит другое устройство, события придут и в нее.
  void watchTab(tab.id);
  return tab;
}

/** Значение флага --model для запуска; "default" - модель CLI по умолчанию. */
function startModelFlag(tab: SessionTab): string | undefined {
  return tab.modelChoice && tab.modelChoice !== DEFAULT_MODEL_VALUE ? tab.modelChoice : undefined;
}

/** Запускает процесс Claude для вкладки, если он еще не запущен. */
async function ensureProcess(tab: SessionTab): Promise<void> {
  if (tab.running) return;
  tab.running = true;
  // Процесс без --model поднимется с моделью CLI по умолчанию (не с той,
  // что в шапке), поэтому выбор модели обязан быть восстановлен до старта.
  if (!tab.modelChoice) restoreModelChoice(tab);
  // "default" - это модель CLI по умолчанию, флаг --model ей не нужен.
  const model = startModelFlag(tab);
  try {
    await startSessionWithEvents({
      sessionId: tab.id,
      cwd: tab.cwd,
      resume: tab.hasTranscript,
      model,
      allowBypassPermissions: tab.allowBypassPermissions === true,
    });
    // --resume поднимает CLI с его собственной запомненной моделью и может
    // проигнорировать --model: явно ставим модель сессии, пока первое
    // сообщение еще не обработано. Неудача не роняет сессию.
    if (model) {
      try {
        await requestSetModel(tab.id, model);
      } catch {
        // Модель останется той, с которой CLI поднялся.
      }
    }
  } catch (error) {
    tab.running = false;
    throw error;
  }
}

/** Вкладка становится постоянной только после первого отправленного
 *  сообщения и попадает в общий список, который видят все устройства:
 *  сессия, начатая с телефона, тоже должна появиться на основной машине. */
/** Закрепляет вкладку-просмотр по кнопке: переход на другую ее не закроет. */
export function pinSessionTab(id: string): void {
  const tab = tabs.find((candidate) => candidate.id === id);
  if (tab) pinTab(tab);
}

function pinTab(tab: SessionTab): void {
  if (tab.pinned) return;
  tab.pinned = true;
  pendingWorkspaceAdds.add(tab.id);
  void workspaceAddTab({ id: tab.id, cwd: tab.cwd, title: tab.title })
    .catch(() => {
      // Сервер недоступен: вкладка останется закрепленной на этом устройстве.
    })
    .finally(() => pendingWorkspaceAdds.delete(tab.id));
}

/** Имя вкладки в общем списке следует за переименованием или ai-title. */
function syncTabTitleToWorkspace(tab: SessionTab): void {
  // Удаленное устройство не переименовывает вкладки хоста.
  if (!isTauri()) return;
  void workspaceRenameTab(tab.id, tab.title).catch(() => {
    // Общий список обновится при следующем изменении или переподключении.
  });
}

function pushError(tab: SessionTab, text: string): void {
  tab.messages.push({
    id: `error-${randomUuid()}`,
    kind: "assistant",
    text,
    isError: true,
    timestampMs: Date.now(),
  });
}

async function loadHistory(
  tab: SessionTab,
  options: { allowMissing?: boolean } = {},
): Promise<boolean> {
  const liveStart = tab.messages.length;
  try {
    const history = await sessionHistory(tab.id);
    const fromDisk = orderCompactBlock(history.items.flatMap((item, index) => toDisplayMessages(item, index)));
    applyHistoryTimings(fromDisk);
    // Пока читалась история, вкладка могла получить живые события (ход с
    // другого устройства): склеиваем их со снимком с диска без дублей.
    const liveMessages = tab.messages.slice(liveStart);
    tab.messages = mergeHistoryAndLive(fromDisk, liveMessages);
    tab.historyOffset = history.earlierOffset ?? null;
    // Контекст последнего вызова модели с диска: виден сразу при открытии.
    if (history.contextUsed) {
      tab.contextUsed = history.contextUsed;
      if (history.contextModel) tab.contextModel = history.contextModel;
      tab.contextBreakdown = historyBreakdown(history);
    }
    // Сессия без сохраненного выбора: восстанавливаем модель по истории.
    if (!tab.modelChoice) restoreModelChoice(tab, history.contextModel);
    // Фоновые процессы живут только в рамках живого процесса CLI: из
    // истории старые задачи не тянем, чтобы не копить мертвый груз.
    tab.tasks = [];
    // Задачи восстанавливаются тем же трекером, что обрабатывает живой стрим.
    for (const item of history.items) {
      if (item.kind === "tool_use") {
        applyTaskToolUse(tab, item.toolUseId, item.name, item.input);
      }
      if (item.kind === "tool_result") {
        applyTaskToolResult(tab, item.toolUseId, item.text);
      }
    }
    for (const message of liveMessages) {
      if (message.kind === "tool_use") {
        applyTaskToolUse(tab, message.toolUseId, message.toolName ?? message.text, message.input);
      }
      if (message.kind === "tool_result") {
        applyTaskToolResult(tab, message.toolUseId, message.text);
      }
    }
    return true;
  } catch (error) {
    // Вкладка из списка хоста может быть новой сессией, транскрипт которой
    // CLI еще не успел создать: живые события наполнят ленту сами.
    const missingNewTranscript =
      options.allowMissing === true &&
      describeError(error).includes("Сессия не найдена в хранилище");
    // Сбой чтения не стирает прежнюю переписку: при первой загрузке
    // показываем ошибку в ленте, при перечитывании - ошибку у шапки.
    if (!missingNewTranscript && tab.messages.length === 0) {
      pushError(tab, "Не удалось прочитать историю сессии с диска");
    }
    return false;
  }
}

/** Догружает более раннюю страницу истории с диска и кладет ее в начало
 *  ленты. Массив меняется на месте, чтобы лента не сбросилась вниз. */
export async function loadEarlierHistory(tab: SessionTab): Promise<number> {
  const offset = tab.historyOffset;
  if (offset === undefined || offset === null) return 0;
  try {
    const history = await sessionHistory(tab.id, offset);
    const idPrefix = `before-${offset}-`;
    const older = orderCompactBlock(
      history.items.flatMap((item, index) => toDisplayMessages(item, index, idPrefix)),
    );
    applyHistoryTimings(older);
    tab.historyOffset = history.earlierOffset ?? null;
    if (older.length === 0) return 0;
    tab.messages.unshift(...older);
    return older.length;
  } catch {
    return 0;
  }
}

/** Разбивка контекста последнего вызова из истории: после сжатия ее нет,
 *  свежая появится со следующим вызовом модели. */
function historyBreakdown(history: SessionHistory): ContextBreakdown | undefined {
  if (
    history.contextInput === undefined &&
    history.contextCacheRead === undefined &&
    history.contextCacheCreation === undefined
  ) {
    return undefined;
  }
  return {
    input: history.contextInput ?? 0,
    cacheRead: history.contextCacheRead ?? 0,
    cacheCreation: history.contextCacheCreation ?? 0,
  };
}

/** Последняя смена модели командой /model в истории, если она есть. */
function historyModelChoice(tab: SessionTab): { value: string; resolvedModel: string } | undefined {
  let found: { value: string; resolvedModel: string } | undefined;
  for (const message of tab.messages) {
    if (message.kind !== "notification" && message.kind !== "command_output") continue;
    const notice = parseSetModelOutput(message.text);
    if (!notice) continue;
    const option =
      (notice.value ? findModelOption(notice.value) : undefined) ??
      findModelOptionByResolved(notice.resolved ?? notice.value ?? "");
    if (option) found = { value: option.value, resolvedModel: option.resolvedModel };
  }
  return found;
}

/**
 * Восстанавливает выбор модели сессии, когда его нет в localStorage:
 * по последней команде /model в истории, затем по модели последнего вызова
 * с диска, затем по модели по умолчанию. Выбор запоминается, чтобы следующее
 * открытие подняло сессию с той же моделью, а не с моделью CLI по умолчанию.
 */
function restoreModelChoice(tab: SessionTab, actualModel = tab.contextModel): void {
  if (tab.modelChoice) return;
  const choice =
    historyModelChoice(tab) ??
    (actualModel ? findModelOptionByResolved(actualModel) : undefined) ??
    modelPresetForNewSession();
  if (!choice) return;
  tab.modelChoice = choice.value;
  tab.model = choice.resolvedModel;
  rememberSessionModel(tab.id, choice.value);
}

/**
 * Длительности из транскрипта: инструмент - разница меток tool_use и
 * tool_result, размышления - пауза от предыдущего события до thinking-строки.
 */
function applyHistoryTimings(messages: DisplayMessage[]): void {
  let previousTimestamp: number | undefined;
  const toolStarts = new Map<string, number>();
  const toolUses = new Map<string, DisplayMessage>();
  for (const message of messages) {
    const timestamp = message.timestampMs;
    if (
      message.kind === "thinking" &&
      message.durationMs === undefined &&
      timestamp !== undefined &&
      previousTimestamp !== undefined
    ) {
      const gap = timestamp - previousTimestamp;
      if (gap > 0) message.durationMs = gap;
    }
    if (message.kind === "tool_use" && message.toolUseId && timestamp !== undefined) {
      toolStarts.set(message.toolUseId, timestamp);
      toolUses.set(message.toolUseId, message);
    }
    if (message.kind === "tool_result" && message.toolUseId && timestamp !== undefined) {
      const start = toolStarts.get(message.toolUseId);
      const use = toolUses.get(message.toolUseId);
      if (start !== undefined && use && use.durationMs === undefined) {
        use.durationMs = Math.max(0, timestamp - start);
      }
    }
    if (timestamp !== undefined) previousTimestamp = timestamp;
  }
}

/** "data:image/png;base64,..." -> { mediaType, data } для бэкенда. */
function toWireImage(dataUrl: string): WireImage {
  const match = /^data:([^;]+);base64,(.*)$/.exec(dataUrl);
  return match
    ? { mediaType: match[1] ?? "image/png", data: match[2] ?? "" }
    : { mediaType: "image/png", data: dataUrl };
}

/** История: обычная запись - одно сообщение, bash-режим - чип и вывод. */
function toDisplayMessages(item: HistoryItem, index: number, idPrefix = ""): DisplayMessage[] {
  if (item.kind === "user") {
    const bash = parseBashHistoryMessage(item.text);
    if (bash) return bashEntryToMessages(bash, item.timestampMs ?? undefined, index, idPrefix);
  }
  return [toDisplayMessage(item, index, idPrefix)];
}

function bashEntryToMessages(
  entry: BashHistoryEntry,
  timestampMs: number | undefined,
  index: number,
  idPrefix = "",
): DisplayMessage[] {
  const messages: DisplayMessage[] = [];
  if (entry.command !== undefined) {
    messages.push({
      id: `${idPrefix}history-${index}-bash-command`,
      kind: "shell_command",
      text: entry.command,
      timestampMs,
    });
  }
  if (entry.hasOutput) {
    const text = [entry.stdout.trimEnd(), entry.stderr.trimEnd()]
      .filter((part) => part.length > 0)
      .join("\n");
    messages.push({
      id: `${idPrefix}history-${index}-bash-output`,
      kind: "shell",
      text,
      exitCode: entry.exitCode,
      isError: entry.exitCode !== undefined && entry.exitCode !== 0,
      timestampMs,
    });
  }
  return messages;
}

function toDisplayMessage(item: HistoryItem, index: number, idPrefix = ""): DisplayMessage {
  const timestampMs = item.timestampMs ?? undefined;
  switch (item.kind) {
    case "user": {
      const notification = parseTaskNotification(item.text);
      if (notification) {
        return {
          id: `${idPrefix}history-${index}`,
          kind: "notification",
          text: describeTaskNotification(notification),
          timestampMs,
        };
      }
      const command = parseSlashCommandMessage(item.text);
      if (command) {
        return {
          id: `${idPrefix}history-${index}`,
          kind: "command",
          text: formatSlashCommand(command),
          timestampMs,
        };
      }
      const localOutput = parseLocalCommandOutput(item.text);
      if (localOutput !== null) {
        return { id: `${idPrefix}history-${index}`, kind: "command_output", text: localOutput, timestampMs };
      }
      const interrupted = parseInterruptMessage(item.text);
      if (interrupted) {
        return { id: `${idPrefix}history-${index}`, kind: "notification", text: interrupted, timestampMs };
      }
      if (isApiErrorMessage(item.text)) {
        return { id: `${idPrefix}history-${index}`, kind: "assistant", text: item.text, isError: true, timestampMs };
      }
      const images = item.images ?? [];
      const text = images.length > 0 ? stripImagePlaceholders(item.text) : item.text;
      return {
        // uuid из транскрипта совпадает с uuid живого эха: сообщение не
        // задваивается, если эхо пришло после загрузки истории.
        id: item.uuid ?? `${idPrefix}history-${index}`,
        kind: "user",
        text,
        images: images.length > 0 ? images : undefined,
        origin: item.origin,
        timestampMs,
      };
    }
    case "assistant":
      return {
        id: `${idPrefix}history-${index}`,
        kind: "assistant",
        text: item.text,
        // Ошибка API в транскрипте - обычная assistant-строка: помечаем.
        isError: isApiErrorMessage(item.text) || undefined,
        timestampMs,
      };
    case "command_output":
      return { id: `${idPrefix}history-${index}`, kind: "command_output", text: item.text, timestampMs };
    case "compact_summary":
      return {
        id: `${idPrefix}history-${index}`,
        kind: "compact_summary",
        text: item.text,
        compactStats: item.compactStats,
        timestampMs,
      };
    case "thinking":
      return { id: `${idPrefix}history-${index}`, kind: "thinking", text: item.text, timestampMs };
    case "tool_use":
      return {
        id: `${idPrefix}history-${index}`,
        kind: "tool_use",
        text: item.name,
        toolName: item.name,
        input: item.input,
        toolUseId: item.toolUseId ?? undefined,
        timestampMs,
      };
    case "tool_result":
      return {
        id: `${idPrefix}history-${index}`,
        kind: "tool_result",
        text: item.text,
        isError: item.isError,
        toolUseId: item.toolUseId ?? undefined,
        timestampMs,
      };
  }
}

/** Транскрипт вставляет "[Image #1]" в текст рядом с картинками: они лишние. */
function stripImagePlaceholders(text: string): string {
  return text
    .replace(/[ \t]*\[Image #\d+\][ \t]*/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Ключ старого localStorage: вкладки жили только в окне до общего списка. */
const LEGACY_TABS_KEY = "onto.open-tabs";
/** Активная вкладка окна/браузера: после перезагрузки открывается она же. */
const ACTIVE_TAB_KEY = "onto.active-tab";

function rememberActiveTab(id: string | null): void {
  try {
    if (id) localStorage.setItem(ACTIVE_TAB_KEY, id);
    else localStorage.removeItem(ACTIVE_TAB_KEY);
  } catch {
    // Переполнение хранилища не критично: вкладка просто не запомнится.
  }
}

function readRememberedActiveTab(): string | null {
  try {
    return localStorage.getItem(ACTIVE_TAB_KEY);
  } catch {
    return null;
  }
}
/** Вкладки, чье добавление в общий список еще в пути: рассылка от другого
 *  устройства, пришедшая раньше ответа, не должна их закрывать. */
const pendingWorkspaceAdds = new Set<string>();
/** Вкладки, пришедшие из общего списка хоста: веб-клиент их зеркалит, но
 *  добавления и закрытия на этом устройстве в список хоста не уходят. */
const hostWorkspaceIds = new Set<string>();
/** Вкладки хоста, закрытые на этом устройстве: скрыты, пока хост сам не
 *  уберет их из рабочего пространства. */
const locallyClosedHostIds = new Set<string>();
/** Подписки вкладок на события сессии: по ним ждем готовности перед чтением
 *  истории, чтобы живые события не потерялись. */
const tabWatchPromises = new Map<string, Promise<void>>();
/** Повторы сорвавшейся подписки: без них вкладка молча остается без событий. */
const tabWatchRetries = new Map<string, number>();
const TAB_WATCH_RETRY_MS = 2000;

/** Вкладка следит за событиями сессии, даже пока процесса нет. */
function watchTab(tabId: string): Promise<void> {
  let promise: Promise<void>;
  promise = watchSession(tabId, handleSessionEvent)
    .then(() => {
      clearTabWatchRetry(tabId);
    })
    .catch(() => {
      scheduleTabWatchRetry(tabId);
    })
    .finally(() => {
      if (tabWatchPromises.get(tabId) === promise) tabWatchPromises.delete(tabId);
    });
  tabWatchPromises.set(tabId, promise);
  return promise;
}

function scheduleTabWatchRetry(tabId: string): void {
  if (tabWatchRetries.has(tabId)) return;
  const timer = window.setTimeout(() => {
    tabWatchRetries.delete(tabId);
    if (tabs.some((tab) => tab.id === tabId)) void watchTab(tabId);
  }, TAB_WATCH_RETRY_MS);
  tabWatchRetries.set(tabId, timer);
}

function clearTabWatchRetry(tabId: string): void {
  const timer = tabWatchRetries.get(tabId);
  if (timer === undefined) return;
  window.clearTimeout(timer);
  tabWatchRetries.delete(tabId);
}

function waitForTabWatch(tabId: string): Promise<void> {
  return tabWatchPromises.get(tabId) ?? watchTab(tabId);
}

async function watchOpenTabs(): Promise<void> {
  await Promise.all(tabs.map((tab) => watchTab(tab.id)));
}

/**
 * Восстанавливает вкладки общего рабочего пространства с хоста. При первом
 * запуске после обновления переносит туда закрепленные вкладки старого окна
 * из localStorage: локальная машина ведущая, что в ней - то и на клиентах.
 */
async function restoreWorkspaceTabs(rememberedActiveTab: string | null): Promise<void> {
  let remote: WorkspaceTab[];
  try {
    remote = await workspaceTabs();
  } catch {
    return;
  }
  const legacy = readLegacyTabs();
  const localLegacy: WorkspaceTab[] = [];
  if (legacy.length > 0) {
    if (isTauri()) {
      if (remote.length === 0) {
        try {
          remote = await workspaceReplaceTabs(legacy);
        } catch {
          remote = legacy;
        }
      }
    } else {
      // Браузер на другом устройстве не меняет пространство хоста: старые
      // вкладки этого браузера остаются его собственными вкладками.
      for (const entry of legacy) {
        if (!remote.some((item) => item.id === entry.id)) localLegacy.push(entry);
      }
    }
    localStorage.removeItem(LEGACY_TABS_KEY);
  }
  const restored = remote.map((entry) => {
    if (!isTauri()) hostWorkspaceIds.add(entry.id);
    // Рассылка рабочего пространства могла создать вкладку раньше, чем
    // завершилась стартовая загрузка списка: дубль не создаем.
    const existing = tabs.find((tab) => tab.id === entry.id);
    if (existing) return existing;
    return createTab({
      id: entry.id,
      cwd: entry.cwd,
      title: sessionDisplayTitle(entry.id, entry.title),
      hasTranscript: true,
      pinned: true,
      activate: false,
    });
  });
  for (const entry of localLegacy) {
    if (tabs.some((tab) => tab.id === entry.id)) continue;
    restored.push(
      createTab({
        id: entry.id,
        cwd: entry.cwd,
        title: sessionDisplayTitle(entry.id, entry.title),
        hasTranscript: true,
        pinned: true,
        activate: false,
      }),
    );
  }
  pruneComposerDrafts(new Set(tabs.map((tab) => tab.id)));
  pruneComposerHistory(new Set(tabs.map((tab) => tab.id)));
  pruneChatScrollPositions(new Set(tabs.map((tab) => tab.id)));
  const initialTab = restored.find((tab) => tab.id === rememberedActiveTab) ?? restored[0];
  activeTabId.value = initialTab?.id ?? null;
  rememberActiveTab(activeTabId.value);
  // Подписка раньше истории: иначе живое сообщение, пришедшее во время ее
  // чтения, потерялось бы. Истории грузятся параллельно.
  await Promise.all(restored.map((tab) => waitForTabWatch(tab.id)));
  await Promise.all(restored.map((tab) => loadHistory(tab, { allowMissing: true })));
}

/** Закрепленные вкладки окна из старого localStorage (до общего списка). */
function readLegacyTabs(): WorkspaceTab[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(LEGACY_TABS_KEY) ?? "[]") as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((item) => {
      const candidate = item as { id?: unknown; cwd?: unknown; title?: unknown };
      if (typeof candidate.id !== "string" || typeof candidate.cwd !== "string") return [];
      return [
        {
          id: candidate.id,
          cwd: candidate.cwd,
          title: typeof candidate.title === "string" ? candidate.title : "",
        },
      ];
    });
  } catch {
    return [];
  }
}

/** Догоняет список вкладок хоста после переподключения WebSocket. */
async function refreshWorkspaceTabs(): Promise<void> {
  try {
    applyWorkspaceTabs(await workspaceTabs());
  } catch {
    // Сервер недоступен: список обновится при следующем переподключении.
  }
}

/**
 * Зеркалит общий список вкладок с хоста: вкладки с других устройств
 * появляются, закрытые где-то еще - убираются, имена обновляются.
 * Фоновые вкладки не перехватывают активность.
 */
function applyWorkspaceTabs(remote: WorkspaceTab[]): void {
  if (!isTauri()) {
    applyRemoteWorkspaceTabs(remote);
    return;
  }
  const remoteIds = new Set(remote.map((entry) => entry.id));
  for (const tab of [...tabs]) {
    if (!tab.pinned || remoteIds.has(tab.id) || pendingWorkspaceAdds.has(tab.id)) continue;
    removeTabLocally(tab.id);
    void unwatchSession(tab.id).catch(() => {
      // Сессия уже завершилась или процесс остановлен другим клиентом.
    });
  }
  for (const entry of remote) {
    const existing = tabs.find((tab) => tab.id === entry.id);
    if (existing) {
      mergeWorkspaceTab(existing, entry);
      continue;
    }
    const tab = createTab({
      id: entry.id,
      cwd: entry.cwd,
      title: sessionDisplayTitle(entry.id, entry.title),
      hasTranscript: true,
      pinned: true,
      // Вкладка хоста становится активной, только если на этом устройстве
      // ничего не открыто: иначе она не перехватывает фокус.
      activate: activeTabId.value === null,
    });
    void prepareWorkspaceTab(tab);
  }
}

/**
 * Веб-клиент только зеркалит вкладки хоста. Локальные вкладки рассылка не
 * трогает; закрытая здесь вкладка хоста скрывается, пока хост сам не уберет
 * ее из пространства или не откроет заново.
 */
function applyRemoteWorkspaceTabs(remote: WorkspaceTab[]): void {
  const remoteIds = new Set(remote.map((entry) => entry.id));
  for (const id of [...locallyClosedHostIds]) {
    if (!remoteIds.has(id)) locallyClosedHostIds.delete(id);
  }
  for (const tab of [...tabs]) {
    if (!hostWorkspaceIds.has(tab.id) || remoteIds.has(tab.id)) continue;
    hostWorkspaceIds.delete(tab.id);
    // Вкладка ушла из пространства хоста: закрываем ее только у себя,
    // не останавливая сессию на хосте.
    removeTabLocally(tab.id);
    void unwatchSession(tab.id).catch(() => {
      // Сессия уже завершилась или процесс остановлен другим клиентом.
    });
  }
  for (const entry of remote) {
    if (locallyClosedHostIds.has(entry.id)) continue;
    hostWorkspaceIds.add(entry.id);
    const existing = tabs.find((tab) => tab.id === entry.id);
    if (existing) {
      mergeWorkspaceTab(existing, entry);
      continue;
    }
    const tab = createTab({
      id: entry.id,
      cwd: entry.cwd,
      title: sessionDisplayTitle(entry.id, entry.title),
      hasTranscript: true,
      pinned: true,
      activate: activeTabId.value === null,
    });
    void prepareWorkspaceTab(tab);
  }
}

/** Обновляет уже открытую вкладку данными из списка хоста. */
function mergeWorkspaceTab(tab: SessionTab, entry: WorkspaceTab): void {
  tab.pinned = true;
  if (!tab.cwd) tab.cwd = entry.cwd;
  const nextTitle = sessionDisplayTitle(entry.id, entry.title);
  if (nextTitle && tab.title !== nextTitle) {
    tab.title = nextTitle;
  }
}

/** Подписка, история и подключение к живому процессу для вкладки из списка
 *  хоста: подписка идет раньше истории, чтобы не потерять живые события. */
async function prepareWorkspaceTab(tab: SessionTab): Promise<void> {
  await waitForTabWatch(tab.id);
  await loadHistory(tab, { allowMissing: true });
  await attachIfLive(tab);
}

/** Убирает вкладку из локального списка; отписку от событий сессии
 *  каждый вызывающий делает сам (она не останавливает процесс). */
function removeTabLocally(id: string, preserveLocalState = false): void {
  const index = tabs.findIndex((tab) => tab.id === id);
  if (index < 0) return;
  tabs.splice(index, 1);
  if (!preserveLocalState) {
    forgetChatScroll(id);
    removeComposerDraft(id);
    removeComposerHistory(id);
    removeImageAttachments(id);
  }
  if (activeTabId.value === id) {
    activeTabId.value = tabs[Math.min(index, tabs.length - 1)]?.id ?? null;
    rememberActiveTab(activeTabId.value);
  }
}

let resyncInFlight: Promise<void> | null = null;

/**
 * После обрыва связи: события, пришедшие пока сокет молчал, в ленту не
 * попадут, поэтому перечитываем историю с диска и сверяем очередь.
 */
async function resyncAfterReconnect(): Promise<void> {
  if (resyncInFlight) return resyncInFlight;
  resyncInFlight = (async () => {
    const existingIds = new Set(tabs.map((tab) => tab.id));
    await watchOpenTabs();
    await restoreLiveSessions();
    await refreshWorkspaceTabs();
    const existing = tabs.filter((tab) => existingIds.has(tab.id));
    await Promise.all(existing.map((tab) => resyncTabHistory(tab)));
    await refreshRecentSessions();
  })().finally(() => {
    resyncInFlight = null;
  });
  return resyncInFlight;
}

/** Склеивает ленту с историей с диска: пропущенные ходы и эхо очереди
 *  восстанавливаются, живые и локальные сообщения не теряются. */
async function resyncTabHistory(tab: SessionTab): Promise<void> {
  const liveStart = tab.messages.length;
  try {
    const history = await sessionHistory(tab.id);
    const fromDisk = orderCompactBlock(
      history.items.flatMap((item, index) => toDisplayMessages(item, index)),
    );
    applyHistoryTimings(fromDisk);
    // Старый снимок ленты заменяет история с диска, а живые события,
    // пришедшие пока читалась история, доклеиваются без дублей.
    const liveMessages = tab.messages.slice(liveStart);
    tab.messages = mergeHistoryAndLive(fromDisk, liveMessages);
    tab.historyOffset = history.earlierOffset ?? null;
    if (history.contextUsed) {
      tab.contextUsed = history.contextUsed;
      if (history.contextModel) tab.contextModel = history.contextModel;
      tab.contextBreakdown = historyBreakdown(history);
    }
    // Очередь обрабатывается по порядку: если uuid из нее уже есть в
    // истории, оно и все более ранние (склеенная пачка) обработаны.
    const historyUuids = new Set(
      history.items.flatMap((item) => (item.kind === "user" && item.uuid ? [item.uuid] : [])),
    );
    let processed = -1;
    tab.queued.forEach((message, index) => {
      if (historyUuids.has(message.id)) processed = index;
    });
    if (processed >= 0) tab.queued = tab.queued.slice(processed + 1);
    // Чипы команд, уже попавшие в историю, подтверждены: их эхо не ждем.
    const diskCommands = new Set(
      fromDisk.flatMap((message) =>
        message.kind === "command" ? [normalizeCommandText(message.text)] : [],
      ),
    );
    if (diskCommands.size > 0) {
      tab.pendingCommands = tab.pendingCommands.filter(
        (label) => !diskCommands.has(normalizeCommandText(label)),
      );
    }
  } catch {
    // Сеть снова пропала или транскрипта еще нет: живое состояние сохраняем.
  }
}

let restoreLiveInFlight: Promise<void> | null = null;

/**
 * После перезагрузки окна (например, возврат кнопкой "назад") или
 * переподключения WebSocket процессы Claude в бэкенде живы: возвращаем
 * вкладкам признак запущенного процесса и статус идущего хода, иначе
 * вкладка выглядит серой, хотя ответ идет.
 */
async function restoreLiveSessions(): Promise<void> {
  if (restoreLiveInFlight) return restoreLiveInFlight;
  restoreLiveInFlight = attachLiveSessions().finally(() => {
    restoreLiveInFlight = null;
  });
  return restoreLiveInFlight;
}

async function attachLiveSessions(): Promise<void> {
  let live: LiveSessionInfo[];
  try {
    live = await liveSessions();
  } catch {
    return;
  }
  const liveById = new Map(live.map((info) => [info.sessionId, info]));
  for (const tab of tabs) {
    const info = liveById.get(tab.id);
    if (!info) {
      // Процесс завершился, пока связи не было (например, приложение на
      // хосте перезапустили): снимаем устаревший статус живой сессии, иначе
      // вкладка не сможет запустить новый процесс.
      if (tab.running) applySessionEvent(tab, { kind: "session_exited" });
      continue;
    }
    try {
      await attachLiveTab(tab, info);
    } catch {
      // Процесс мог завершиться между снимком live_sessions и подключением.
    }
  }
}

/** Открытая сессия уже жива (ход идет или процесс запущен другим
 *  устройством): подписываемся на события и показываем статус хода. */
async function attachIfLive(tab: SessionTab): Promise<void> {
  let live: LiveSessionInfo[];
  try {
    live = await liveSessions();
  } catch {
    return;
  }
  const info = live.find((candidate) => candidate.sessionId === tab.id);
  if (!info) return;
  try {
    await attachLiveTab(tab, info);
  } catch {
    // Процесс мог завершиться между снимком live_sessions и подключением.
  }
}

/** Возвращает вкладке статус живого процесса и подписывает ее на события.
 *  Подписчик привязан к окну или вкладке браузера: повторный start_session
 *  подменяет подписчика живого процесса и шлет initialize заново. */
function attachLiveTab(tab: SessionTab, info: LiveSessionInfo): Promise<void> {
  tab.running = true;
  tab.allowBypassPermissions = info.allowBypassPermissions;
  if (info.busySinceMs !== null) {
    tab.busy = true;
    tab.turnStartedAt = info.busySinceMs;
    tab.outcome = null;
  } else {
    // Процесс жив, но хода нет: завершение хода могло пройти без нас
    // (обрыв связи), иначе вкладка навсегда останется со спиннером.
    tab.busy = false;
    tab.turnStartedAt = undefined;
    tab.streamingText = null;
    tab.streamingThinking = null;
    tab.thinkingTokens = 0;
    tab.pendingPermission = null;
  }
  return startSessionWithEvents({
    sessionId: tab.id,
    cwd: tab.cwd,
    resume: true,
    model: startModelFlag(tab),
    allowBypassPermissions: tab.allowBypassPermissions === true,
  });
}
