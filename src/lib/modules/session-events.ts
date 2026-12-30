import type {
  CompactStats,
  DisplayMessage,
  MessageOrigin,
  SessionEventPayload,
  SessionTab,
  SubagentRun,
  TurnStats,
} from "../types";
import {
  applyNotificationMessage,
  applySystemTaskEvent,
  clearToolTaskIds,
  markRunningTasksStopped,
  registerBackgroundResult,
} from "./background-tasks";
import { isAutonomyContinueText } from "./autonomy";
import { attachTurnCheckpoint, captureTurnEndCheckpoint, hasActiveTurn } from "./checkpoints";
import { isCompactSummaryText, orderCompactBlock } from "./compact-summary";
import { findModelOption, findModelOptionByResolved } from "./models";
import {
  describeTaskNotification,
  isApiErrorMessage,
  parseInterruptMessage,
  parseLocalCommandOutput,
  parseSetModelOutput,
  parseTaskNotification,
} from "./notifications";
import { rememberSessionModel } from "./session-models";
import { deriveSessionTitle, NEW_SESSION_TITLE } from "./session-titles";
import { applyTaskToolResult, applyTaskToolUse } from "./task-tracker";
import {
  applyInitializeResponse,
  formatSlashCommand,
  isSlashCommandInput,
  normalizeCommandText,
  parseSlashCommandMessage,
} from "./slash-commands";

/** Индекс вызовов инструментов по toolUseId: связывание результата с
 *  вызовом не перебирает всю ленту на длинной истории. */
const toolUsesByTab = new WeakMap<SessionTab, Map<string, DisplayMessage>>();

function toolUseIndexFor(tab: SessionTab): Map<string, DisplayMessage> {
  let index = toolUsesByTab.get(tab);
  if (!index) {
    index = new Map();
    toolUsesByTab.set(tab, index);
  }
  return index;
}

function indexToolUse(tab: SessionTab, message: DisplayMessage): void {
  if (message.kind !== "tool_use" || !message.toolUseId) return;
  toolUseIndexFor(tab).set(message.toolUseId, message);
}

function findToolUse(tab: SessionTab, toolUseId: string): DisplayMessage | undefined {
  const index = toolUseIndexFor(tab);
  const known = index.get(toolUseId);
  if (known) return known;
  // Вкладка могла получить историю с диска: индексируем по первому запросу.
  const found = tab.messages.find(
    (item) => item.kind === "tool_use" && item.toolUseId === toolUseId,
  );
  if (found) index.set(toolUseId, found);
  return found;
}

// --- Подагенты ---

const SUBAGENT_EVENT_KINDS: ReadonlySet<SessionEventPayload["kind"]> = new Set([
  "assistant",
  "user",
  "stream_event",
  "result",
]);

function parentToolUseIdOf(event: SessionEventPayload): string | null {
  if (!SUBAGENT_EVENT_KINDS.has(event.kind)) return null;
  const data = event.data as { parent_tool_use_id?: unknown } | undefined;
  const parent = data?.parent_tool_use_id;
  return typeof parent === "string" && parent.length > 0 ? parent : null;
}

function stripParentToolUseId(data: unknown): unknown {
  if (!data || typeof data !== "object" || Array.isArray(data)) return data;
  const rest = { ...(data as Record<string, unknown>) };
  delete rest.parent_tool_use_id;
  return rest;
}

/** Сессия-накопитель подагента: те же обработчики событий, что у основной. */
function createSubagentLog(toolUseId: string): SessionTab {
  return {
    id: `subagent-${toolUseId}`,
    cwd: "",
    title: "",
    pinned: false,
    hasTranscript: false,
    running: true,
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
  };
}

function ensureSubagentRun(owner: DisplayMessage, toolUseId: string): SubagentRun {
  if (!owner.subagent) {
    owner.subagent = { toolUseId, status: "running", log: createSubagentLog(toolUseId) };
  }
  return owner.subagent;
}

/**
 * События подагента CLI присылает с parent_tool_use_id запустившего вызова
 * (Task/Agent). В основной диалог они не попадают: копятся в логе подагента
 * на карточке запуска, там же их usage и счетчики, а не у сессии.
 */
function routeSubagentEvent(tab: SessionTab, event: SessionEventPayload): boolean {
  const parentId = parentToolUseIdOf(event);
  if (!parentId) return false;
  const owner = findToolUse(tab, parentId);
  if (!owner) return true;
  const run = ensureSubagentRun(owner, parentId);
  applySessionEvent(run.log, { ...event, data: stripParentToolUseId(event.data) });
  if (event.kind === "result") {
    const result = event.data as ResultMessage;
    run.status = result.is_error ? "error" : "done";
    run.log.running = false;
  }
  return true;
}

function finishSubagentRun(tab: SessionTab, toolUseId: string | undefined, isError: boolean): void {
  if (!toolUseId) return;
  const run = findToolUse(tab, toolUseId)?.subagent;
  if (!run) return;
  run.status = isError ? "error" : "done";
  run.log.busy = false;
  run.log.running = false;
}

function stopSubagentRuns(tab: SessionTab): void {
  for (const message of tab.messages) {
    if (message.subagent?.status !== "running") continue;
    message.subagent.status = "error";
    message.subagent.log.busy = false;
    message.subagent.log.running = false;
  }
}

/**
 * Применяет одно событие процесса Claude к состоянию вкладки.
 * Чистая функция: не трогает бэкенд, только мутирует переданный tab.
 *
 * Живой ответ и размышления держатся отдельно от messages (streamingText,
 * streamingThinking): дельты копятся туда, а полное assistant-сообщение их
 * финализирует без дубликатов.
 */
export function applySessionEvent(tab: SessionTab, event: SessionEventPayload): void {
  // События подагента (parent_tool_use_id) не идут в основной диалог: они
  // копятся в карточке запустившего инструмента и не трогают контекст сессии.
  if (routeSubagentEvent(tab, event)) return;
  const firstNewMessage = tab.messages.length;
  switch (event.kind) {
    case "system":
      applySystemEvent(tab, event.data as SystemMessage);
      break;
    case "stream_event":
      applyStreamEvent(tab, (event.data as StreamEventEnvelope).event);
      break;
    case "assistant":
      applyAssistantMessage(tab, (event.data as { message: AssistantMessage }).message);
      break;
    case "user":
      applyUserMessage(tab, event.data as UserMessageEnvelope);
      break;
    case "result":
      applyResult(tab, event.data as ResultMessage);
      break;
    case "control_request":
      applyControlRequest(tab, event.data as ControlRequest);
      break;
    case "control_response":
      applyControlResponse(tab, event.data as ControlResponseEnvelope);
      break;
    case "session_exited":
      // Процесс умер посреди хода: снимок "после" фиксирует, что он успел.
      captureTurnEndCheckpoint(tab);
      if (tab.busy) tab.outcome = "error";
      tab.running = false;
      tab.busy = false;
      tab.turnStartedAt = undefined;
      tab.allowBypassPermissions = false;
      tab.pendingPermission = null;
      tab.pendingPermissionMode = undefined;
      tab.modelSwitchWhileBusy = false;
      // Процесс умер: недоставленные сообщения очереди уже не обработаются.
      tab.queued = [];
      tab.pendingCommands = [];
      markRunningTasksStopped(tab);
      stopSubagentRuns(tab);
      finalizeThinking(tab);
      finalizeText(tab);
      break;
    case "stderr":
      if (event.text) {
        tab.messages.push({
          id: `stderr-${Date.now()}`,
          kind: "assistant",
          text: event.text,
          isError: true,
        });
      }
      break;
    default:
      break;
  }
  stampNewMessages(tab, firstNewMessage);
}

/**
 * Новым сообщениям события проставляется время появления, а паре
 * tool_use -> tool_result - длительность выполнения инструмента.
 */
function stampNewMessages(tab: SessionTab, fromIndex: number): void {
  const now = Date.now();
  for (let index = fromIndex; index < tab.messages.length; index++) {
    const message = tab.messages[index];
    if (!message) continue;
    if (message.timestampMs === undefined) message.timestampMs = now;
    if (message.kind !== "tool_result" || !message.toolUseId) continue;
    const use = findToolUse(tab, message.toolUseId);
    if (use && use.durationMs === undefined && use.timestampMs !== undefined) {
      use.durationMs = Math.max(0, (message.timestampMs ?? now) - use.timestampMs);
    }
  }
}

interface SystemMessage {
  subtype?: string;
  model?: string;
  status?: string;
  permissionMode?: string;
  estimated_tokens?: number;
  /** Цифры сжатия: в транскрипте camelCase, в потоке CLI snake_case. */
  compactMetadata?: CompactMetadataWire;
  compact_metadata?: CompactMetadataWire;
}

interface CompactMetadataWire {
  preTokens?: number;
  postTokens?: number;
  durationMs?: number;
  pre_tokens?: number;
  post_tokens?: number;
  duration_ms?: number;
}

interface StreamEventEnvelope {
  event: StreamEvent;
}

interface StreamEvent {
  type?: string;
  message?: { model?: string };
  content_block?: ContentBlock;
  delta?: Delta;
}

interface ContentBlock {
  type?: string;
  id?: string;
  name?: string;
  input?: unknown;
  text?: string;
  thinking?: string;
}

interface Delta {
  type?: string;
  text?: string;
  thinking?: string;
  partial_json?: string;
}

interface MessageUsage {
  input_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
}

interface AssistantMessage {
  id: string;
  model?: string;
  content?: ContentBlock[];
  usage?: MessageUsage;
}

interface UserMessage {
  content?: unknown;
}

/** User-событие потока: uuid есть у эха наших stdin-сообщений (--replay-user-messages). */
interface UserMessageEnvelope {
  uuid?: string;
  message?: UserMessage;
  /** Удаленное устройство-отправитель: сервер прикладывает к эху. */
  origin?: MessageOrigin;
  /** Сообщение принято сервером и разослано сразу, не дожидаясь эха CLI. */
  accepted?: boolean;
  /** Эхо нашего stdin-сообщения от CLI (--replay-user-messages). */
  isReplay?: boolean;
  /** Резюме после /compact: флаг есть в транскрипте, в потоке может не быть. */
  isCompactSummary?: boolean;
  /** Синтетическое служебное user-событие CLI (например, плейсхолдер
   *  уменьшенной картинки): не реплика и не эхо человека. */
  isSynthetic?: boolean;
  /** Служебная мета-строка транскрипта, если флаг доходит и до потока. */
  isMeta?: boolean;
  /** uuid сообщений, склеенных CLI в этот кадр очереди (ставит бэкенд). */
  batchUuids?: string[];
}

interface ResultMessage {
  subtype?: string;
  is_error?: boolean;
  result?: string;
  total_cost_usd?: number;
  duration_ms?: number;
  /** Число шагов модели в ходе: 0 у локальных команд без вызова модели. */
  num_turns?: number;
  modelUsage?: Record<string, { contextWindow?: number }>;
}

interface ControlRequest {
  request_id: string;
  request?: {
    subtype?: string;
    tool_name?: string;
    input?: unknown;
  };
}

function applySystemEvent(tab: SessionTab, system: SystemMessage): void {
  // События фоновых процессов (task_started, task_notification, ...)
  // обрабатываются отдельным модулем и не касаются чата.
  if (applySystemTaskEvent(tab, system)) return;
  if (system.subtype === "init") {
    // init несет модель по умолчанию из настроек CLI, а не текущий выбор
    // сессии: не перезаписываем уже известную модель, иначе шапка сбивается
    // с выбранного пользователем варианта (например, флеша на про).
    if (!tab.model) tab.model = system.model;
    // Режим из init - стартовый снимок CLI; более поздний выбор пользователя
    // (ожидающий ответа или уже примененный) не перезаписываем.
    if (!tab.permissionMode && !tab.pendingPermissionMode) {
      tab.permissionMode = system.permissionMode;
    }
  }
  if (system.subtype === "status" && system.status) {
    tab.statusLine = system.status;
  }
  if (system.subtype === "thinking_tokens") {
    tab.thinkingTokens = system.estimated_tokens ?? tab.thinkingTokens;
  }
  if (system.subtype === "compact_boundary") applyCompactBoundary(tab, system);
}

/**
 * Сжатие контекста: цифры уходят карточке резюме, которое придет следом, а
 * индикатор контекста сразу показывает размер после сжатия. В потоке CLI
 * поле приходит как compact_metadata в snake_case, в транскрипте и тестах -
 * compactMetadata в camelCase.
 */
function applyCompactBoundary(tab: SessionTab, system: SystemMessage): void {
  const stats = readCompactStats(system.compactMetadata ?? system.compact_metadata);
  tab.pendingCompactStats = stats;
  if (stats?.postTokens === undefined || stats.postTokens <= 0) return;
  tab.contextUsed = stats.postTokens;
  // Разбивка по видам токенов устарела: свежая придет со следующим вызовом
  // модели, а до тех пор индикатор показывает общий размер после сжатия.
  tab.contextBreakdown = undefined;
}

function readCompactStats(meta?: CompactMetadataWire): CompactStats | undefined {
  if (!meta) return undefined;
  const preTokens = finiteNumber(meta.preTokens ?? meta.pre_tokens);
  const postTokens = finiteNumber(meta.postTokens ?? meta.post_tokens);
  const durationMs = finiteNumber(meta.durationMs ?? meta.duration_ms);
  const stats: CompactStats = {};
  if (preTokens !== undefined) stats.preTokens = preTokens;
  if (postTokens !== undefined) stats.postTokens = postTokens;
  if (durationMs !== undefined) stats.durationMs = durationMs;
  return Object.keys(stats).length > 0 ? stats : undefined;
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function applyStreamEvent(tab: SessionTab, streamEvent: StreamEvent): void {
  switch (streamEvent.type) {
    case "message_start":
      tab.busy = true;
      tab.turnStartedAt ??= Date.now();
      tab.outcome = null;
      tab.thinkingTokens = 0;
      // Модель могла смениться командой /model или set_model: поток
      // сообщает фактическую модель в каждом message_start.
      if (streamEvent.message?.model) {
        syncStreamModel(tab, streamEvent.message.model);
      }
      break;
    case "content_block_start": {
      const block = streamEvent.content_block;
      if (!block) return;
      if (block.type === "thinking") {
        tab.streamingThinking = {
          id: `thinking-${Date.now()}`,
          text: block.thinking ?? "",
          startedAt: Date.now(),
        };
      }
      if (block.type === "text") {
        tab.streamingText ??= { id: `stream-${Date.now()}`, text: "", startedAt: Date.now() };
      }
      if (block.type === "tool_use") {
        tab.messages.push({
          id: block.id ?? `tool-${Date.now()}`,
          kind: "tool_use",
          text: block.name ?? "tool",
          toolName: block.name ?? "tool",
          toolUseId: block.id,
        });
        const created = tab.messages[tab.messages.length - 1];
        if (created) indexToolUse(tab, created);
      }
      break;
    }
    case "content_block_delta": {
      const delta = streamEvent.delta;
      if (!delta) return;
      if (delta.type === "thinking_delta" && delta.thinking) {
        tab.streamingThinking ??= { id: `thinking-${Date.now()}`, text: "", startedAt: Date.now() };
        tab.streamingThinking.text += delta.thinking;
      }
      if (delta.type === "text_delta" && delta.text) {
        tab.streamingText ??= { id: `stream-${Date.now()}`, text: "", startedAt: Date.now() };
        tab.streamingText.text += delta.text;
      }
      if (delta.type === "input_json_delta" && delta.partial_json) {
        const last = tab.messages[tab.messages.length - 1];
        if (last?.kind === "tool_use") {
          last.inputPartial = (last.inputPartial ?? "") + delta.partial_json;
        }
      }
      break;
    }
    default:
      break;
  }
}

/** Полное сообщение приходит после стрима: финализируем блоки по порядку. */
function applyAssistantMessage(tab: SessionTab, message: AssistantMessage): void {
  if (message.model === "<synthetic>") {
    applyLocalCommandOutputMessage(tab, message);
    return;
  }
  applyContextUsage(tab, message);
  for (const block of message.content ?? []) {
    if (block.type === "thinking") {
      const text = block.thinking ?? "";
      if (tab.streamingThinking) {
        tab.streamingThinking.text = text;
        finalizeThinking(tab);
      } else if (text.trim()) {
        tab.messages.push({ id: `thinking-${message.id}`, kind: "thinking", text });
      }
      continue;
    }
    if (block.type === "text" && block.text) {
      if (tab.streamingText) {
        tab.streamingText.text = block.text;
        finalizeText(tab);
      } else {
        // Ошибка API приходит в полном assistant-сообщении: выделяем баннером.
        tab.messages.push({
          id: `assistant-${message.id}`,
          kind: "assistant",
          text: block.text,
          isError: isApiErrorMessage(block.text) || undefined,
        });
      }
      continue;
    }
    if (block.type === "tool_use") {
      const found = block.id !== undefined ? findToolUse(tab, block.id) : undefined;
      const existing = found && found.id === block.id ? found : undefined;
      if (existing) {
        existing.input = block.input;
        existing.inputPartial = undefined;
        indexToolUse(tab, existing);
      } else {
        tab.messages.push({
          id: block.id ?? `tool-${Date.now()}`,
          kind: "tool_use",
          text: block.name ?? "tool",
          toolName: block.name ?? "tool",
          toolUseId: block.id,
          input: block.input,
        });
        const created = tab.messages[tab.messages.length - 1];
        if (created) indexToolUse(tab, created);
      }
      applyTaskToolUse(tab, block.id, block.name ?? "tool", block.input);
      // EnterPlanMode CLI выполняет сам, без вопроса: режим меняется на plan.
      if (block.name === "EnterPlanMode") {
        tab.permissionMode = "plan";
      }
    }
  }
}

/**
 * Вывод локальной слеш-команды (/config, /cost, ...) CLI в stream-json
 * присылает assistant-событием с моделью "<synthetic>": это stdout команды,
 * а не ответ модели, поэтому не пускаем его в markdown и телеметрию хода.
 */
function applyLocalCommandOutputMessage(tab: SessionTab, message: AssistantMessage): void {
  const text = (message.content ?? [])
    .filter((block) => block.type === "text" && block.text)
    .map((block) => block.text ?? "")
    .join("\n");
  if (!text.trim()) return;
  // "/model sonnet" из такого вывода тоже переключает выбор модели сессии.
  applySetModelOutput(tab, text);
  tab.messages.push({
    id: `command-output-${message.id}`,
    kind: "command_output",
    text,
  });
}

/**
 * Заполнение контекста - это usage одного вызова модели (input плюс кэш).
 * usage из result накапливается за все вызовы хода и для окна не годится.
 */
function applyContextUsage(tab: SessionTab, message: AssistantMessage): void {
  const usage = message.usage;
  if (!usage) return;
  const input = usage.input_tokens ?? 0;
  const cacheRead = usage.cache_read_input_tokens ?? 0;
  const cacheCreation = usage.cache_creation_input_tokens ?? 0;
  const used = input + cacheRead + cacheCreation;
  if (used <= 0) return;
  tab.contextUsed = used;
  tab.contextBreakdown = { input, cacheRead, cacheCreation };
  if (message.model) tab.contextModel = message.model;
}

/** User-события в stream-json - это результаты инструментов и уведомления. */
function applyUserMessage(tab: SessionTab, envelope: UserMessageEnvelope): void {
  if (envelope.accepted === true) {
    applyAcceptedUserMessage(tab, envelope);
    return;
  }
  // Служебный текст CLI (вызов слеш-команды, вывод локальной команды) может
  // прийти с uuid сообщения из очереди: пузырем его отпускать нельзя, иначе
  // команда из середины хода превращается в обычное сообщение человека.
  // Разбираем как команду; handleCommandEcho сам уберет запись из очереди.
  const serviceText = typeof envelope.message?.content === "string" ? envelope.message.content : null;
  if (
    serviceText &&
    (parseSlashCommandMessage(serviceText) || parseLocalCommandOutput(serviceText) !== null)
  ) {
    pushNotification(tab, serviceText);
    return;
  }
  // CLI склеивает сообщения, отправленные во время хода, в один user-кадр:
  // его uuid - uuid последнего, а content - тексты всей пачки. Отдельные
  // эхо-пузыри участников заменяем одним общим, как в истории на диске.
  if (Array.isArray(envelope.batchUuids) && envelope.batchUuids.length > 1) {
    if (applyBatchedUserEcho(tab, envelope, envelope.batchUuids)) return;
    const batch = new Set(envelope.batchUuids);
    tab.queued = tab.queued.filter((message) => !batch.has(message.id));
    tab.messages = tab.messages.filter((message) => !batch.has(message.id));
  }
  // Эхо нашего сообщения из stdin: CLI прислал его, когда реально дошел до
  // него в очереди - переносим пузырь из очереди в историю чата.
  if (envelope.uuid && releaseQueuedMessage(tab, envelope.uuid, envelope.origin)) {
    return;
  }
  // Свое сообщение (или чип команды) уже показано оптимистично под тем же
  // id: его эхо не обрабатываем второй раз, но метку удаленного устройства
  // с эха переносим на уже показанный пузырь.
  if (envelope.uuid) {
    const existing = tab.messages.find((message) => message.id === envelope.uuid);
    if (existing) {
      if (envelope.origin && !existing.origin) existing.origin = envelope.origin;
      // Replay-эхо из очереди приходит, когда CLI реально начал ход этого
      // сообщения: это граница хода для снимка "до хода".
      if (envelope.isReplay === true) startTurnCheckpointOnEcho(tab, envelope.uuid);
      return;
    }
  }
  const content = envelope.message?.content;
  const compactSummary = compactSummaryFromEnvelope(envelope, content);
  if (compactSummary !== null) {
    pushCompactSummary(tab, envelope.uuid ?? `compact-${Date.now()}`, compactSummary);
    return;
  }
  // Синтетические и мета-события CLI (плейсхолдер картинки и т.п.) - не эхо
  // реплики человека: пузырь отправителя для них не создаем. Дальше они
  // проходят обычный разбор служебных текстов и не показываются.
  if (envelope.uuid && envelope.isSynthetic !== true && envelope.isMeta !== true) {
    // Эхо сообщения, отправленного с другого устройства или вкладки:
    // показываем такой же пузырь, как у отправителя, с меткой устройства.
    const echo = foreignUserEcho(content);
    if (echo) {
      pushForeignUserEcho(tab, envelope.uuid, echo, envelope.origin);
      return;
    }
  }
  if (typeof content === "string") {
    if (isAutonomyContinueText(content)) {
      const id = envelope.uuid ?? `autonomy-${Date.now()}`;
      pushAutonomyChip(tab, id, content);
      if (envelope.uuid && envelope.isReplay === true) startTurnCheckpointOnEcho(tab, id);
      return;
    }
    pushNotification(tab, content);
    return;
  }
  if (!Array.isArray(content)) return;
  for (const block of content as ContentBlock[]) {
    if (block.type === "text" && block.text) {
      pushNotification(tab, block.text);
    }
    if (block.type !== "tool_result") continue;
    const raw = block as ContentBlock & { tool_use_id?: string; content?: unknown; is_error?: boolean };
    const text = toolResultContentText(raw.content);
    applyTaskToolResult(tab, raw.tool_use_id, text);
    // Фоновая Bash-команда: результат несет id задачи и путь лога.
    registerBackgroundResult(tab, raw.tool_use_id, text);
    // В чате храним укороченный текст, как и история с диска: гигантский
    // вывод инструмента не должен копиться в реактивном состоянии.
    tab.messages.push({
      id: `result-${raw.tool_use_id ?? Date.now()}-${tab.messages.length}`,
      kind: "tool_result",
      text: truncateText(text, TOOL_RESULT_MAX_CHARS),
      isError: raw.is_error === true,
      toolUseId: raw.tool_use_id,
    });
    finishSubagentRun(tab, raw.tool_use_id, raw.is_error === true);
  }
}

/**
 * Склеенный кадр очереди: убирает отдельные пузыри и пузыри из очереди всех
 * участников пачки и показывает один общий пузырь под uuid последнего.
 * Возвращает false для служебных текстов, которые разбирает обычный путь.
 */
function applyBatchedUserEcho(
  tab: SessionTab,
  envelope: UserMessageEnvelope,
  batchUuids: string[],
): boolean {
  const echo = foreignUserEcho(envelope.message?.content);
  if (!echo || echo.kind !== "message") return false;
  const batch = new Set(batchUuids);
  tab.queued = tab.queued.filter((message) => !batch.has(message.id));
  // Снимок "до хода" мог привязаться к сообщению пачки, пока оно шло
  // отдельным пузырем: переносим привязку на общий пузырь.
  const inherited = tab.messages.find(
    (message) => batch.has(message.id) && (message.checkpointId || message.checkpointPostId),
  );
  tab.messages = tab.messages.filter((message) => !batch.has(message.id));
  const combinedId = envelope.uuid ?? `batch-${Date.now()}`;
  tab.messages.push({
    id: combinedId,
    kind: "user",
    text: echo.text,
    images: echo.images,
    origin: envelope.origin,
    timestampMs: Date.now(),
  });
  const combined = tab.messages[tab.messages.length - 1];
  if (combined && inherited) {
    if (inherited.checkpointId) combined.checkpointId = inherited.checkpointId;
    if (inherited.checkpointPostId) combined.checkpointPostId = inherited.checkpointPostId;
    if (inherited.checkpointChanged !== undefined) {
      combined.checkpointChanged = inherited.checkpointChanged;
    }
  }
  // Склеенный ход начинается сейчас: снимок "до хода" и активный ход
  // переезжают на общий пузырь (отдельные пузыри пачки из ленты ушли).
  void attachTurnCheckpoint(tab, combinedId);
  if (tab.title === NEW_SESSION_TITLE) {
    const title = deriveSessionTitle(echo.text);
    if (title) tab.title = title;
  }
  return true;
}

/**
 * Резюме контекста после /compact. В потоке CLI не присылает флаг
 * isCompactSummary (он остается в транскрипте), поэтому узнаем резюме по
 * неизменному вступлению; флаг проверяем тоже - на случай, если появится.
 */
function compactSummaryFromEnvelope(
  envelope: UserMessageEnvelope,
  content: unknown,
): string | null {
  const text = typeof content === "string" ? content : userContentText(content);
  if (text === null) return null;
  return envelope.isCompactSummary === true || isCompactSummaryText(text) ? text : null;
}

function userContentText(content: unknown): string | null {
  if (!Array.isArray(content)) return null;
  const texts = (content as { type?: string; text?: string }[])
    .filter((block) => block.type === "text" && typeof block.text === "string")
    .map((block) => block.text ?? "");
  return texts.length > 0 ? texts.join("\n") : null;
}

/** Показывает резюме свернутой карточкой, а не пузырем пользователя. */
function pushCompactSummary(tab: SessionTab, id: string, text: string): void {
  const compactStats = tab.pendingCompactStats;
  tab.pendingCompactStats = undefined;
  tab.messages.push({ id, kind: "compact_summary", text, compactStats });
}

/** Эхо чужого пользовательского сообщения: текст с картинками, команда
 *  или сообщение автопилота (рисуется компактным чипом). */
type ForeignEcho =
  | { kind: "message"; text: string; images?: string[] }
  | { kind: "command"; label: string }
  | { kind: "autonomy"; text: string };

/**
 * Разбирает content эха пользовательского сообщения. Служебные тексты
 * (вызовы слеш-команд в теге <command-name>, вывод локальных команд,
 * уведомления) возвращают null: их разбирает pushNotification.
 */
function foreignUserEcho(content: unknown): ForeignEcho | null {
  if (typeof content === "string") {
    if (isSlashCommandInput(content)) {
      // Команда, отправленная с другого устройства: покажем чип без дубля.
      return { kind: "command", label: normalizeCommandText(content) };
    }
    if (isAutonomyContinueText(content)) return { kind: "autonomy", text: content };
    return isServiceUserText(content) ? null : { kind: "message", text: content };
  }
  if (!Array.isArray(content)) return null;
  const texts: string[] = [];
  const images: string[] = [];
  for (const block of content as {
    type?: string;
    text?: string;
    source?: { media_type?: string; data?: string };
  }[]) {
    if (block.type === "text" && typeof block.text === "string") texts.push(block.text);
    if (block.type === "image" && block.source?.data) {
      images.push(`data:${block.source.media_type ?? "image/png"};base64,${block.source.data}`);
    }
  }
  if (texts.length === 0 && images.length === 0) return null;
  // Склеенный кадр очереди история разбирает с двойным переносом между
  // блоками: держим живой пузырь таким же, чтобы текст не менялся после reload.
  const text = texts.join("\n\n");
  if (texts.length > 0 && isAutonomyContinueText(text)) return { kind: "autonomy", text };
  if (texts.length > 0 && isServiceUserText(text)) return null;
  return { kind: "message", text, images: images.length > 0 ? images : undefined };
}

/** Чип автопилота вместо пузыря пользователя (живое эхо и история). */
function pushAutonomyChip(tab: SessionTab, id: string, text: string): void {
  if (tab.messages.some((message) => message.id === id)) return;
  tab.messages.push({ id, kind: "autonomy_continue", text, timestampMs: Date.now() });
}

/**
 * Replay-эхо CLI приходит на границе хода (сообщение из очереди или
 * продолжение автопилота): если ход еще не под наблюдением снимков, снимаем
 * снимок "до хода" и запоминаем активный ход.
 */
function startTurnCheckpointOnEcho(tab: SessionTab, uuid: string): void {
  if (hasActiveTurn(tab.id)) return;
  void attachTurnCheckpoint(tab, uuid);
}

/**
 * Сообщение принято сервером и разослано всем устройствам сразу, не дожидаясь
 * эха CLI: на остальных устройствах пузырь появляется в ленте сразу, а эхо
 * позже только сверит uuid и метку устройства. Свое сообщение, ушедшее в
 * очередь отправки, остается в панели очереди до эха CLI: тогда его снимок
 * "до хода" снимется на границе хода, а не посреди чужого.
 */
function applyAcceptedUserMessage(tab: SessionTab, envelope: UserMessageEnvelope): void {
  const uuid = envelope.uuid;
  if (!uuid) return;
  const echo = foreignUserEcho(envelope.message?.content);
  if (!echo) return;
  if (echo.kind === "autonomy") {
    // Продолжение автопилота в очередь не встает: чип появляется сразу, а
    // снимок "до хода" нужен, только когда сессия свободна и ход начинается.
    pushAutonomyChip(tab, uuid, echo.text);
    if (!tab.busy) void attachTurnCheckpoint(tab, uuid);
    return;
  }
  if (echo.kind !== "message") return;
  // Своя запись в очереди: пузырь появится, когда CLI дойдет до сообщения.
  if (tab.queued.some((message) => message.id === uuid)) return;
  const existing = tab.messages.find((message) => message.id === uuid);
  if (existing) {
    if (envelope.origin && !existing.origin) existing.origin = envelope.origin;
    return;
  }
  tab.messages.push({
    id: uuid,
    kind: "user",
    text: echo.text,
    images: echo.images,
    origin: envelope.origin,
    timestampMs: Date.now(),
  });
  // Принятое посреди чужого хода сообщение CLI поставит в очередь: снимок
  // "до хода" снимется на границе, когда начнется его собственный ход.
  if (!tab.busy) void attachTurnCheckpoint(tab, uuid);
  if (tab.title === NEW_SESSION_TITLE) {
    const title = deriveSessionTitle(echo.text);
    if (title) tab.title = title;
  }
}

/** Показывает эхо чужого сообщения: команда - чип, текст - пузырь. */
function pushForeignUserEcho(
  tab: SessionTab,
  uuid: string,
  echo: ForeignEcho,
  origin?: MessageOrigin,
): void {
  if (echo.kind === "command") {
    handleCommandEcho(tab, echo.label);
    return;
  }
  if (echo.kind === "autonomy") {
    pushAutonomyChip(tab, uuid, echo.text);
    startTurnCheckpointOnEcho(tab, uuid);
    return;
  }
  tab.messages.push({
    id: uuid,
    kind: "user",
    text: echo.text,
    images: echo.images,
    origin,
    timestampMs: Date.now(),
  });
  void attachTurnCheckpoint(tab, uuid);
  if (tab.title === NEW_SESSION_TITLE) {
    const title = deriveSessionTitle(echo.text);
    if (title) tab.title = title;
  }
}

/** Тексты user-событий, которые не являются сообщением человека. */
function isServiceUserText(text: string): boolean {
  const trimmed = text.trimStart();
  if (trimmed.startsWith("<")) return true;
  // Плейсхолдер уменьшенной картинки, которую CLI подкладывает модели после
  // чтения большого скриншота: "[Image: original WxH, displayed at ...]".
  if (trimmed.startsWith("[Image: original ")) return true;
  return (
    parseLocalCommandOutput(text) !== null ||
    parseInterruptMessage(text) !== null ||
    isApiErrorMessage(text)
  );
}

/** Сообщение из очереди дошло до Claude: пузырь встает в историю. */
function releaseQueuedMessage(tab: SessionTab, uuid: string, origin?: MessageOrigin): boolean {
  const index = tab.queued.findIndex((message) => message.id === uuid);
  if (index < 0) return false;
  const [queued] = tab.queued.splice(index, 1);
  if (queued) {
    tab.turnStartedAt = Date.now();
    // Скрытый контекст shell-команды: команда и вывод уже показаны в ленте.
    if (queued.hidden) return true;
    tab.messages.push({
      id: queued.id,
      kind: "user",
      text: queued.text,
      images: queued.images,
      origin,
      timestampMs: Date.now(),
    });
    void attachTurnCheckpoint(tab, queued.id);
    if (tab.title === NEW_SESSION_TITLE) {
      const title = deriveSessionTitle(queued.text);
      if (title) tab.title = title;
    }
  }
  return true;
}

/**
 * Вывод /model ("Set model to sonnet (deepseek-flash[1m])") переключает
 * модель сессии и запоминает выбор: следующее возобновление процесса
 * поднимется с ней, а не с моделью CLI по умолчанию.
 */
function applySetModelOutput(tab: SessionTab, output: string): boolean {
  const notice = parseSetModelOutput(output);
  if (!notice) return false;
  const option =
    (notice.value ? findModelOption(notice.value) : undefined) ??
    findModelOptionByResolved(notice.resolved ?? notice.value ?? "");
  if (!option) {
    if (notice.resolved) tab.model = notice.resolved;
    return false;
  }
  // Выбор не из changeModel (например, /model в самом CLI) во время хода
  // тоже вступит в силу только со следующего.
  if (tab.modelChoice !== option.value && tab.busy) tab.modelSwitchWhileBusy = true;
  tab.modelChoice = option.value;
  tab.model = option.resolvedModel;
  rememberSessionModel(tab.id, option.value);
  divergedModels.delete(tab);
  return true;
}

/**
 * Модель из message_start сверяем с выбранной сессией. Поток может называть
 * ту же модель без суффикса контекста ("deepseek-flash" против
 * "deepseek-flash[1m]") - это не смена, в шапке оставляем полное имя.
 * Если явного выбора у сессии нет, перенимаем фактическую модель хода.
 */
function syncStreamModel(tab: SessionTab, actualModel: string): void {
  const chosen = tab.modelChoice ? findModelOption(tab.modelChoice) : undefined;
  if (chosen?.resolvedModel && sameModelName(chosen.resolvedModel, actualModel)) {
    tab.model = chosen.resolvedModel;
    tab.modelSwitchWhileBusy = false;
    divergedModels.delete(tab);
    return;
  }
  if (!chosen) {
    const option = findModelOptionByResolved(actualModel);
    if (option) {
      tab.modelChoice = option.value;
      tab.model = option.resolvedModel;
      rememberSessionModel(tab.id, option.value);
      divergedModels.delete(tab);
      return;
    }
  }
  // CLI применяет set_model со следующего хода: пока идет прежний, его
  // message_start закономерно несет старую модель, это не расхождение.
  if (chosen && tab.modelSwitchWhileBusy) return;
  tab.model = actualModel;
  noteModelDivergence(tab, actualModel, chosen?.resolvedModel);
}

/** Имя модели без суффикса контекста в скобках: "x[1m]" и "x" - одно и то же. */
function sameModelName(left: string, right: string): boolean {
  const base = (name: string): string => name.replace(/\[[^\]]*\]\s*$/, "").trim().toLowerCase();
  return base(left) === base(right);
}

// Какую модель расхождения уже отметили в ленте: одна пометка на состояние,
// а не на каждый message_start хода с несколькими шагами инструментов.
const divergedModels = new WeakMap<object, string>();

function noteModelDivergence(tab: SessionTab, actualModel: string, chosenModel?: string): void {
  if (!tab.modelChoice || !chosenModel) return;
  const key = `${chosenModel} -> ${actualModel}`;
  if (divergedModels.get(tab) === key) return;
  divergedModels.set(tab, key);
  tab.messages.push({
    id: `model-divergence-${Date.now()}`,
    kind: "notification",
    text: `Модель хода: ${actualModel} (выбранная ${chosenModel} недоступна)`,
    timestampMs: Date.now(),
  });
}

/** Служебные тексты user-событий: вызов слеш-команды или уведомление. */
function pushNotification(tab: SessionTab, text: string): void {
  const command = parseSlashCommandMessage(text);
  if (command) {
    handleCommandEcho(tab, formatSlashCommand(command));
    return;
  }
  const localOutput = parseLocalCommandOutput(text);
  if (localOutput !== null) {
    const modelChanged = applySetModelOutput(tab, localOutput);
    tab.messages.push({
      id: `command-output-${Date.now()}-${tab.messages.length}`,
      kind: "command_output",
      text: modelChanged && tab.model ? `Модель сессии: ${tab.model}` : localOutput,
    });
    return;
  }
  const interrupted = parseInterruptMessage(text);
  if (interrupted) {
    tab.messages.push({
      id: `interrupt-${Date.now()}-${tab.messages.length}`,
      kind: "notification",
      text: interrupted,
    });
    return;
  }
  if (isApiErrorMessage(text)) {
    tab.messages.push({
      id: `api-error-${Date.now()}-${tab.messages.length}`,
      kind: "assistant",
      text,
      isError: true,
    });
    return;
  }
  const notification = parseTaskNotification(text);
  if (!notification) return;
  applyNotificationMessage(tab, notification);
  tab.messages.push({
    id: `notification-${notification.id}-${Date.now()}`,
    kind: "notification",
    text: describeTaskNotification(notification),
  });
}

function applyResult(tab: SessionTab, result: ResultMessage): void {
  // Ход закончился: снимок "после хода" нужен для распознавания поздних правок.
  captureTurnEndCheckpoint(tab);
  // Если в очереди есть сообщения, CLI сразу начнет следующий ход:
  // секунды статуса отсчитываются заново.
  tab.busy = tab.queued.length > 0;
  tab.turnStartedAt = tab.busy ? Date.now() : undefined;
  tab.outcome = result.is_error && result.subtype !== "error_during_execution" ? "error" : "done";
  tab.pendingCommands = [];
  // Ход завершен: отложенная смена модели должна была примениться к новому.
  tab.modelSwitchWhileBusy = false;
  // Ход завершен: неотвеченный запрос (например, после прерывания) уже неактуален.
  tab.pendingPermission = null;
  // Задачи хода закончились вместе с ним; стоп следующего хода их не тронет.
  clearToolTaskIds(tab);
  finalizeThinking(tab);
  tab.thinkingTokens = 0;
  finalizeText(tab);
  tab.lastTurn = extractTurnStats(result);
  annotateTurnResult(tab, result);
  // Окно контекста приходит в modelUsage: оно переживает смену хода.
  tab.contextWindow = extractContextWindow(result.modelUsage) ?? tab.contextWindow;
  if (result.is_error) {
    if (result.subtype === "error_during_execution") {
      // Прерывание хода (Esc/Стоп) тоже приходит как "ошибка исполнения":
      // красный баннер тут не нужен, ставим тихую пометку, если ее еще нет.
      const last = tab.messages[tab.messages.length - 1];
      const alreadyNoted = last?.kind === "notification" && last.text.startsWith("Запрос прерван");
      if (!alreadyNoted) {
        tab.messages.push({
          id: `interrupted-${Date.now()}`,
          kind: "notification",
          text: "Выполнение прервано",
        });
      }
    } else {
      // В result.result лежит человекочитаемый текст ошибки (например,
      // "API Error: 400 ..."); subtype - запасной вариант.
      const detail =
        typeof result.result === "string" && result.result.trim().length > 0
          ? result.result
          : `Ошибка: ${result.subtype ?? "неизвестная"}`;
      tab.messages.push({
        id: `error-${Date.now()}`,
        kind: "assistant",
        text: detail,
        isError: true,
      });
    }
  }
}

function extractTurnStats(result: ResultMessage): TurnStats {
  return {
    costUsd: result.total_cost_usd,
    durationMs: result.duration_ms,
  };
}

/** Итог хода (время и стоимость) подшивается к финальному ответу ассистента:
 *  на самом сообщении это нагляднее, чем отдельным чипом в статус-баре. */
function annotateTurnResult(tab: SessionTab, result: ResultMessage): void {
  // У локальных команд (num_turns = 0) нет ответа модели: не помечаем чужое сообщение.
  if (result.is_error || result.num_turns === 0) return;
  if (result.duration_ms === undefined && result.total_cost_usd === undefined) return;
  for (let index = tab.messages.length - 1; index >= 0; index--) {
    const message = tab.messages[index];
    if (!message || message.kind !== "assistant" || message.isError) continue;
    message.durationMs = result.duration_ms;
    message.costUsd = result.total_cost_usd;
    return;
  }
}

function extractContextWindow(
  modelUsage?: Record<string, { contextWindow?: number }>,
): number | undefined {
  for (const usage of Object.values(modelUsage ?? {})) {
    if (typeof usage?.contextWindow === "number" && usage.contextWindow > 0) {
      return usage.contextWindow;
    }
  }
  return undefined;
}

function applyControlRequest(tab: SessionTab, request: ControlRequest): void {
  if (request.request?.subtype === "can_use_tool") {
    tab.pendingPermission = {
      requestId: request.request_id,
      toolName: request.request.tool_name ?? "tool",
      input: JSON.stringify(request.request.input, null, 2),
      inputData: request.request.input,
    };
  }
}

interface ControlResponseEnvelope {
  response?: {
    subtype?: string;
    request_id?: string;
    response?: unknown;
    error?: unknown;
  };
}

/**
 * Ответы на control-запросы: initialize несет каталог команд с описаниями,
 * ошибки (например, отклоненная смена режима) видны в чате.
 */
function applyControlResponse(tab: SessionTab, envelope: ControlResponseEnvelope): void {
  const response = envelope.response;
  if (!response) return;
  // На запрос разрешения ответили (кнопкой или с другого устройства): CLI
  // эхом возвращает control_response всем подписчикам сессии. Снимать
  // карточку на stream_event/assistant/user нельзя: хвост стрима
  // (content_block_stop, message_delta, message_stop) приходит после
  // control_request и стирал бы только что показанную карточку.
  if (tab.pendingPermission && response.request_id === tab.pendingPermission.requestId) {
    tab.pendingPermission = null;
  }
  if (response.subtype === "success") {
    applyInitializeResponse(response.request_id, response.response);
    if (tab.pendingPermissionMode && response.request_id === `set-mode-${tab.id}`) {
      tab.permissionMode = tab.pendingPermissionMode.mode;
      tab.pendingPermissionMode = undefined;
    }
    return;
  }
  if (response.subtype !== "error") return;
  // CLI отклонил смену режима: возвращаем вкладке прежний режим.
  if (tab.pendingPermissionMode && response.request_id === `set-mode-${tab.id}`) {
    tab.permissionMode = tab.pendingPermissionMode.previous;
    tab.pendingPermissionMode = undefined;
  }
  tab.messages.push({
    id: `control-error-${Date.now()}`,
    kind: "assistant",
    text: `Ошибка управления: ${controlErrorDetail(response)}`,
    isError: true,
  });
}

/** Текст ошибки control-запроса: CLI кладет его в response.error или response.response.error. */
function controlErrorDetail(response: { response?: unknown; error?: unknown }): string {
  const payload = response.response;
  if (typeof payload === "string" && payload.trim()) return payload;
  if (typeof payload === "object" && payload !== null && "error" in payload) {
    const nested = (payload as { error?: unknown }).error;
    if (typeof nested === "string" && nested.trim()) return nested;
  }
  if (typeof response.error === "string" && response.error.trim()) return response.error;
  return "запрос отклонен";
}

/** Живой результат инструмента храним не длиннее, чем историю с диска. */
const TOOL_RESULT_MAX_CHARS = 8000;

function truncateText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars)}...`;
}

function toolResultContentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return (content as Array<{ type?: string; text?: string }>)
      .filter((block) => block.type === "text" && typeof block.text === "string")
      .map((block) => block.text ?? "")
      .join("\n");
  }
  if (content === undefined || content === null) return "";
  return String(content);
}

/**
 * CLI эхом присылает вызов слеш-команды уже после ее результата. Если чип
 * уже показан оптимистично (или команда ждала в очереди), дубль не нужен.
 */
function handleCommandEcho(tab: SessionTab, label: string): void {
  const normalized = normalizeCommandText(label);
  const pendingIndex = tab.pendingCommands.findIndex(
    (item) => normalizeCommandText(item) === normalized,
  );
  if (pendingIndex >= 0) {
    tab.pendingCommands.splice(pendingIndex, 1);
    return;
  }
  const queuedIndex = tab.queued.findIndex(
    (message) =>
      isSlashCommandInput(message.text) && normalizeCommandText(message.text) === normalized,
  );
  if (queuedIndex >= 0) tab.queued.splice(queuedIndex, 1);
  const command: DisplayMessage = {
    id: `command-${Date.now()}-${tab.messages.length}`,
    kind: "command",
    text: label,
    timestampMs: Date.now(),
  };
  const last = tab.messages[tab.messages.length - 1];
  if (normalized === "/compact") {
    tab.messages.push(command);
    // CLI в потоке присылает эхо /compact уже после резюме и вывода команды:
    // чип встает на свое место перед блоком сжатия.
    tab.messages = orderCompactBlock(tab.messages);
  } else if (last?.kind === "command_output") {
    // Вывод локальной команды CLI шлет раньше replay-эха: чип встает над
    // своим выводом, как в истории и у отправителя.
    tab.messages.splice(tab.messages.length - 1, 0, command);
  } else {
    tab.messages.push(command);
  }
}

function finalizeThinking(tab: SessionTab): void {
  if (!tab.streamingThinking) return;
  const streaming = tab.streamingThinking;
  const tokens = tab.thinkingTokens ?? 0;
  tab.streamingThinking = null;
  tab.thinkingTokens = 0;
  if (streaming.text.trim()) {
    const now = Date.now();
    tab.messages.push({
      id: streaming.id,
      kind: "thinking",
      text: streaming.text,
      timestampMs: now,
      durationMs: Math.max(0, now - streaming.startedAt),
      thinkingTokens: tokens > 0 ? tokens : undefined,
    });
  }
}

function finalizeText(tab: SessionTab): void {
  if (!tab.streamingText) return;
  const streaming = tab.streamingText;
  tab.streamingText = null;
  if (streaming.text.trim()) {
    tab.messages.push({
      id: streaming.id,
      kind: "assistant",
      text: streaming.text,
      timestampMs: Date.now(),
      isError: isApiErrorMessage(streaming.text) || undefined,
    });
  }
}
