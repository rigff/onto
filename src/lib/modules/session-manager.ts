import { computed, reactive, ref, watch } from "vue";
import { Channel } from "@tauri-apps/api/core";

import {
  answerPermission,
  answerUserQuestion,
  deleteSession as requestDeleteSession,
  interruptSession,
  liveSessions,
  listLocalCommands,
  listSessions,
  sendUserMessage,
  sessionHistory,
  setPermissionMode as requestPermissionMode,
  setModel as requestSetModel,
  startSession,
  stopBackgroundTask,
  stopSession,
  type SessionEventEnvelope,
  type WireImage,
} from "../api/sessions";
import { describeError } from "../api/call";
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
  customSessionTitle,
  deriveSessionTitle,
  NEW_SESSION_TITLE,
  sessionDisplayTitle,
  setCustomSessionTitle,
  UNTITLED_SESSION,
} from "./session-titles";
import type { DisplayMessage, HistoryItem, SessionMeta, SessionTab } from "../types";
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
import { applyTaskToolResult, applyTaskToolUse } from "./task-tracker";
import { loadHomeDir } from "./home-dir";
import { isShellCommandInput, shellCommandOf, formatShellContext, parseBashHistoryMessage, type BashHistoryEntry } from "./shell-commands";
import {
  activateSettingsTab,
  deactivateSettingsTab,
  settingsTabActive,
  settingsTabOpen,
} from "./settings-tab";

const TABS_STORAGE_KEY = "onto.open-tabs";
/** Последний каталог новой сессии: им предзаполняется окно создания. */
export const LAST_NEW_SESSION_CWD_KEY = "onto.last-cwd";
const MAX_RECENT_SESSIONS = 50;

/** Открытые вкладки, активная вкладка и список последних сессий. */
export const tabs = reactive<SessionTab[]>([]);
export const activeTabId = ref<string | null>(null);
export const recentSessions = ref<SessionMeta[]>([]);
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
  applySessionEvent(tab, message.payload);
  // Ход завершен: обновляем список, чтобы подтянуть ai-title и время.
  if (message.payload.kind === "result") void refreshRecentSessions();
}

/** Канал событий создается на каждый start_session: повторный вызов
 *  подменяет канал живого процесса и заново шлет initialize-handshake. */
function startSessionWithEvents(
  request: Parameters<typeof startSession>[0],
): Promise<void> {
  const events = new Channel<SessionEventEnvelope>();
  events.onmessage = handleSessionEvent;
  return startSession(request, events);
}

/** Восстановление вкладок и подписка на события процессов при старте. */
export async function initSessionManager(): Promise<void> {
  await refreshRecentSessions();
  await restoreTabs();
  await restoreLiveSessions();
  void loadLocalCommands();
  // Каталог моделей приходит с первым initialize: вкладки, открытые до него,
  // получают выбор по истории или модель по умолчанию, чтобы шапка не врала.
  watch(modelCatalog, applyModelPresetsWhenCatalogLoads);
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

export async function refreshRecentSessions(): Promise<void> {
  if (refreshInFlight) {
    refreshQueued = true;
    return refreshInFlight;
  }
  const run = async (): Promise<void> => {
    do {
      refreshQueued = false;
      try {
        const sessions = await listSessions(MAX_RECENT_SESSIONS);
        recentSessions.value = sessions;
        syncOpenTabTitles(sessions);
      } catch {
        recentSessions.value = [];
      }
    } while (refreshQueued);
  };
  refreshInFlight = run().finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

/** Заголовки открытых вкладок следуют за ai-title из транскрипта. */
function syncOpenTabTitles(sessions: SessionMeta[]): void {
  for (const meta of sessions) {
    const tab = tabs.find((candidate) => candidate.id === meta.id);
    if (!tab || customSessionTitle(meta.id)) continue;
    const title = meta.title;
    if (!title || title === UNTITLED_SESSION || title === tab.title) continue;
    tab.title = title;
    if (tab.pinned) persistTabs();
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
  await loadHistory(tab);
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
    id: crypto.randomUUID(),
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

/** Ручное переименование сессии: сайдбар, вкладка и шапка обновляются разом. */
export function renameSession(sessionId: string, title: string): void {
  const trimmed = title.trim();
  if (!trimmed) return;
  setCustomSessionTitle(sessionId, trimmed);
  const tab = tabs.find((candidate) => candidate.id === sessionId);
  if (tab) {
    tab.title = trimmed;
    persistTabs();
  }
}

/** Удаляет сессию с диска: закрывает вкладку и обновляет список. */
export async function removeSession(sessionId: string): Promise<void> {
  if (tabs.some((tab) => tab.id === sessionId)) {
    // Сначала останавливаем процесс, потом удаляем файл транскрипта.
    await closeTab(sessionId);
  }
  await requestDeleteSession(sessionId);
  forgetSessionModel(sessionId);
  await refreshRecentSessions();
}

/**
 * Перечитывает транскрипт сессии с диска: подхватывает изменения, если
 * сессию параллельно продолжили в терминале. Во время хода не трогаем,
 * чтобы не сбить живой стрим и ожидающие разрешения.
 */
export async function reloadSession(tabId: string): Promise<void> {
  const tab = tabs.find((candidate) => candidate.id === tabId);
  if (!tab || tab.busy) return;
  tab.streamingText = null;
  tab.streamingThinking = null;
  tab.pendingPermission = null;
  await loadHistory(tab);
  await refreshRecentSessions();
}

/**
 * Вкладки-просмотры (не закрепленные) существуют, только пока активны:
 * при переходе в другую вкладку или открытии другой сессии закрываются.
 */
async function closePreviewTabs(keepId?: string): Promise<void> {
  const stale = tabs.filter((tab) => !tab.pinned && tab.id !== keepId);
  for (const tab of stale) {
    await closeTab(tab.id);
  }
}

/** Закрывает вкладку и останавливает её процесс. */
export async function closeTab(id: string): Promise<void> {
  const index = tabs.findIndex((tab) => tab.id === id);
  if (index < 0) return;
  const [closed] = tabs.splice(index, 1);
  if (activeTabId.value === id) {
    activeTabId.value = tabs[Math.min(index, tabs.length - 1)]?.id ?? null;
  }
  if (closed?.running) {
    try {
      await stopSession(id);
    } catch {
      // Процесс уже мог завершиться сам; вкладку все равно убираем.
    }
  }
  persistTabs();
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
  createTab({
    id: crypto.randomUUID(),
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
  const uuid = crypto.randomUUID();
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
      id: `local-command-${crypto.randomUUID()}`,
      kind: "command",
      text: normalizeCommandText(command.raw),
      timestampMs: Date.now(),
    });
  };
  const pushAnswer = (text: string): void => {
    tab.messages.push({
      id: `local-answer-${crypto.randomUUID()}`,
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
  if (command.name === "/rename") {
    pushChip();
    if (!command.args) {
      pushAnswer(`Текущее имя сессии: **${tab.title}**. Новое: \`/rename <имя>\`.`);
      return;
    }
    renameSession(tab.id, command.args);
    pushAnswer(`Сессия переименована: **${command.args}**.`);
  }
}

/**
 * Shell-команда из строки ввода с "!": выполняется локально в каталоге
 * сессии, команда и вывод показываются в ленте, а затем уходят в контекст
 * сессии - Claude видит их и отвечает, как в shell-режиме терминала.
 */
async function runShellCommandInTab(tab: SessionTab, command: string): Promise<void> {
  tab.messages.push({
    id: `shell-cmd-${crypto.randomUUID()}`,
    kind: "shell_command",
    text: command,
    timestampMs: Date.now(),
  });
  tab.messages.push({
    id: `shell-out-${crypto.randomUUID()}`,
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
  const uuid = crypto.randomUUID();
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

/** Отвечает на запрос разрешения кнопкой Allow или Deny. */
export async function resolvePermission(tabId: string, allow: boolean): Promise<void> {
  const tab = tabs.find((candidate) => candidate.id === tabId);
  if (!tab) return;
  tab.pendingPermission = null;
  try {
    await answerPermission(tabId, allow);
  } catch (error) {
    pushError(tab, describeError(error));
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
    pushError(tab, describeError(error));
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
  activeTabId.value = tab.id;
  deactivateSettingsTab();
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

/** Вкладка становится постоянной только после первого отправленного сообщения. */
function pinTab(tab: SessionTab): void {
  if (tab.pinned) return;
  tab.pinned = true;
  persistTabs();
}

function pushError(tab: SessionTab, text: string): void {
  tab.messages.push({
    id: `error-${crypto.randomUUID()}`,
    kind: "assistant",
    text,
    isError: true,
    timestampMs: Date.now(),
  });
}

async function loadHistory(tab: SessionTab): Promise<void> {
  try {
    const history = await sessionHistory(tab.id);
    tab.messages = history.items.flatMap(toDisplayMessages);
    applyHistoryTimings(tab.messages);
    // Контекст последнего вызова модели с диска: виден сразу при открытии.
    if (history.contextUsed) {
      tab.contextUsed = history.contextUsed;
      tab.contextModel = history.contextModel;
      if (
        history.contextInput !== undefined ||
        history.contextCacheRead !== undefined ||
        history.contextCacheCreation !== undefined
      ) {
        tab.contextBreakdown = {
          input: history.contextInput ?? 0,
          cacheRead: history.contextCacheRead ?? 0,
          cacheCreation: history.contextCacheCreation ?? 0,
        };
      }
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
  } catch {
    tab.messages = [];
  }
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
function toDisplayMessages(item: HistoryItem, index: number): DisplayMessage[] {
  if (item.kind === "user") {
    const bash = parseBashHistoryMessage(item.text);
    if (bash) return bashEntryToMessages(bash, item.timestampMs ?? undefined, index);
  }
  return [toDisplayMessage(item, index)];
}

function bashEntryToMessages(
  entry: BashHistoryEntry,
  timestampMs: number | undefined,
  index: number,
): DisplayMessage[] {
  const messages: DisplayMessage[] = [];
  if (entry.command !== undefined) {
    messages.push({
      id: `history-${index}-bash-command`,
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
      id: `history-${index}-bash-output`,
      kind: "shell",
      text,
      exitCode: entry.exitCode,
      isError: entry.exitCode !== undefined && entry.exitCode !== 0,
      timestampMs,
    });
  }
  return messages;
}

function toDisplayMessage(item: HistoryItem, index: number): DisplayMessage {
  const timestampMs = item.timestampMs ?? undefined;
  switch (item.kind) {
    case "user": {
      const notification = parseTaskNotification(item.text);
      if (notification) {
        return {
          id: `history-${index}`,
          kind: "notification",
          text: describeTaskNotification(notification),
          timestampMs,
        };
      }
      const command = parseSlashCommandMessage(item.text);
      if (command) {
        return {
          id: `history-${index}`,
          kind: "command",
          text: formatSlashCommand(command),
          timestampMs,
        };
      }
      const localOutput = parseLocalCommandOutput(item.text);
      if (localOutput !== null) {
        return { id: `history-${index}`, kind: "command_output", text: localOutput, timestampMs };
      }
      const interrupted = parseInterruptMessage(item.text);
      if (interrupted) {
        return { id: `history-${index}`, kind: "notification", text: interrupted, timestampMs };
      }
      if (isApiErrorMessage(item.text)) {
        return { id: `history-${index}`, kind: "assistant", text: item.text, isError: true, timestampMs };
      }
      const images = item.images ?? [];
      const text = images.length > 0 ? stripImagePlaceholders(item.text) : item.text;
      return {
        id: `history-${index}`,
        kind: "user",
        text,
        images: images.length > 0 ? images : undefined,
        timestampMs,
      };
    }
    case "assistant":
      return {
        id: `history-${index}`,
        kind: "assistant",
        text: item.text,
        // Ошибка API в транскрипте - обычная assistant-строка: помечаем.
        isError: isApiErrorMessage(item.text) || undefined,
        timestampMs,
      };
    case "command_output":
      return { id: `history-${index}`, kind: "command_output", text: item.text, timestampMs };
    case "thinking":
      return { id: `history-${index}`, kind: "thinking", text: item.text, timestampMs };
    case "tool_use":
      return {
        id: `history-${index}`,
        kind: "tool_use",
        text: item.name,
        toolName: item.name,
        input: item.input,
        toolUseId: item.toolUseId ?? undefined,
        timestampMs,
      };
    case "tool_result":
      return {
        id: `history-${index}`,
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

/** Постоянные (pinned) вкладки живут между запусками приложения. */
function persistTabs(): void {
  const saved = tabs
    .filter((tab) => tab.pinned)
    .map((tab) => ({ id: tab.id, cwd: tab.cwd, title: tab.title }));
  localStorage.setItem(TABS_STORAGE_KEY, JSON.stringify(saved));
}

async function restoreTabs(): Promise<void> {
  let saved: { id: string; cwd: string; title: string }[] = [];
  try {
    saved = JSON.parse(localStorage.getItem(TABS_STORAGE_KEY) ?? "[]") as typeof saved;
  } catch {
    return;
  }
  const restored = saved.map((entry) =>
    createTab({
      ...entry,
      title: sessionDisplayTitle(entry.id, entry.title),
      hasTranscript: true,
      pinned: true,
    }),
  );
  activeTabId.value = restored[0]?.id ?? null;
  // Истории грузятся параллельно: чтение идет в фоновом потоке бэкенда,
  // а последовательный обход вкладок складывал бы их времена.
  await Promise.all(restored.map((tab) => loadHistory(tab)));
}

/**
 * После перезагрузки окна (например, возврат кнопкой "назад") процессы
 * Claude в бэкенде живы: возвращаем вкладкам признак запущенного процесса
 * и статус идущего хода, иначе вкладка выглядит серой, хотя ответ идет.
 */
async function restoreLiveSessions(): Promise<void> {
  let live: Awaited<ReturnType<typeof liveSessions>>;
  try {
    live = await liveSessions();
  } catch {
    return;
  }
  for (const info of live) {
    const tab = tabs.find((candidate) => candidate.id === info.sessionId);
    if (!tab) continue;
    tab.running = true;
    tab.allowBypassPermissions = info.allowBypassPermissions;
    if (info.busySinceMs !== null) {
      tab.busy = true;
      tab.turnStartedAt = info.busySinceMs;
      tab.outcome = null;
    }
    // Канал событий привязан к окну: после перезагрузки подключаем его
    // заново, повторный start_session подменяет канал живого процесса.
    try {
      await startSessionWithEvents({
        sessionId: tab.id,
        cwd: tab.cwd,
        resume: true,
        model: startModelFlag(tab),
        allowBypassPermissions: tab.allowBypassPermissions === true,
      });
    } catch {
      // Процесс мог завершиться между снимком live_sessions и подключением.
    }
  }
}
