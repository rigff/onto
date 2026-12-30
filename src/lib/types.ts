/** Краткая сводка сессии из хранилища Claude Code. */
export interface SessionMeta {
  id: string;
  cwd: string;
  title: string;
  lastUpdatedMs: number;
}

interface HistoryTimestamps {
  /** Метка времени строки транскрипта (мс UNIX-эпохи). */
  timestampMs?: number | null;
}

/** Откуда пришло сообщение пользователя: удаленный веб-клиент (адрес и
 *  браузер). У сообщений с компьютера-хоста происхождения нет. */
export interface MessageOrigin {
  ip: string;
  userAgent: string;
}

/** Цифры сжатия контекста из system-события compact_boundary. */
export interface CompactStats {
  preTokens?: number;
  postTokens?: number;
  durationMs?: number;
}

/** Подагент, запущенный вызовом Task/Agent: его события собираются в
 *  собственную сессию-накопитель и показываются в карточке запуска. */
export interface SubagentRun {
  toolUseId: string;
  status: "running" | "done" | "error";
  /** Сессия-накопитель: messages, streaming-поля и busy подагента. */
  log: SessionTab;
}

/** Один элемент истории сессии, пришедший из бэкенда. */
export type HistoryItem =
  | ({
      kind: "user";
      text: string;
      images?: string[];
      origin?: MessageOrigin;
      /** uuid строки транскрипта: по нему живое эхо совпадает с историей. */
      uuid?: string;
    } & HistoryTimestamps)
  | ({ kind: "assistant"; text: string } & HistoryTimestamps)
  | ({ kind: "command_output"; text: string } & HistoryTimestamps)
  | ({ kind: "compact_summary"; text: string; compactStats?: CompactStats } & HistoryTimestamps)
  | ({ kind: "thinking"; text: string } & HistoryTimestamps)
  | ({ kind: "tool_use"; name: string; input: unknown; toolUseId?: string | null } & HistoryTimestamps)
  | ({ kind: "tool_result"; text: string; isError: boolean; toolUseId?: string | null } & HistoryTimestamps);

/** Запрос разрешения, ждущий решения пользователя. */
export interface PermissionRequest {
  requestId: string;
  toolName: string;
  /** Ввод инструмента как pretty-JSON для показа. */
  input: string;
  /** Структурированный ввод: нужен карточкам вопросов и плана. */
  inputData?: unknown;
}

/** Задача из TaskCreate/TaskUpdate (статусная панель как в терминале). */
export interface TaskItem {
  id: string;
  subject: string;
  status: "pending" | "in_progress" | "completed";
}

/** Итоги последнего хода из result-события. */
export interface TurnStats {
  costUsd?: number;
  durationMs?: number;
}

/** Разбивка контекста последнего вызова модели по видам токенов. */
export interface ContextBreakdown {
  /** Некэшированный вход. */
  input: number;
  /** Токены, прочитанные из кэша. */
  cacheRead: number;
  /** Токены, записанные в кэш. */
  cacheCreation: number;
}

/** Состояние автопилота одной сессии (одинаково на всех устройствах). */
export type AutonomyStatus = "active" | "paused" | "finished";

/** Автопилот сессии: сам продолжает ход, сжимает контекст, ждет дедлайн. */
export interface AutonomyState {
  sessionId: string;
  status: AutonomyStatus;
  /** Причина паузы или завершения: manual, interrupted, api-errors, timeout, ... */
  reason?: string;
  startedAt: number;
  endAt: number;
  instruction: string;
  contextThreshold: number;
  contextWindow: number;
  guardEnabled: boolean;
  maxFailures: number;
  continueDelayMs: number;
  retryBaseMs: number;
  retryMaxMs: number;
  continueText: string;
  afterCompactText: string;
  turns: number;
  compactions: number;
  failures: number;
  contextUsed: number;
  updatedAt: number;
  /** Папка сессии: в ней выполняются проверки после хода. */
  cwd?: string;
  /** Команды проверки после хода; пусто - проверок нет. */
  verifyCommands?: string[];
  /** Сколько раз упавшую проверку возвращаем агенту до паузы. */
  verifyMaxAttempts?: number;
  /** Неудачных кругов проверки подряд с последнего прохода. */
  verifyFailures?: number;
  /** Проверки идут прямо сейчас. */
  verifyRunning?: boolean;
  /** Последний отчет о проверках: показывается в ленте и после перезагрузки. */
  lastVerify?: VerifyReport | null;
  /** Лимит расходов смены в долларах; 0 или нет - без лимита. */
  budgetUsd?: number;
  /** Расход смены: сумма total_cost_usd ответов модели с запуска. */
  spentUsd?: number;
}

/** Итог одной команды проверки после хода автопилота. */
export interface VerifyCommandResult {
  command: string;
  ok: boolean;
  exitCode?: number | null;
  output: string;
}

/** Отчет о проверках после одного хода автопилота. */
export interface VerifyReport {
  ranAt: number;
  ok: boolean;
  results: VerifyCommandResult[];
}

/** Отображаемое сообщение в чате. */
export interface DisplayMessage {
  id: string;
  kind:
    | "user"
    | "assistant"
    | "thinking"
    | "tool_use"
    | "tool_result"
    | "notification"
    | "command"
    | "command_output"
    | "compact_summary"
    | "shell_command"
    | "shell"
    | "autonomy_continue"
    | "verify";
  text: string;
  /** Изображения пользовательского сообщения как data URL. */
  images?: string[];
  /** Цифры сжатия контекста (только у резюме компактизации). */
  compactStats?: CompactStats;
  /** Подагент, запущенный этим вызовом Task/Agent (только у tool_use). */
  subagent?: SubagentRun;
  /** Удаленное устройство, отправившее сообщение (только у пользовательских). */
  origin?: MessageOrigin;
  toolName?: string;
  /** Структурированный ввод инструмента; undefined, пока стримится. */
  input?: unknown;
  /** Сырой частичный JSON ввода, пока инструмент стримится. */
  inputPartial?: string;
  isError?: boolean;
  streaming?: boolean;
  toolUseId?: string;
  /** Когда сообщение появилось в чате (мс UNIX-эпохи). */
  timestampMs?: number;
  /** Длительность: размышления, выполнение инструмента, ответ хода. */
  durationMs?: number;
  /** Стоимость ответа из result (показывается при включенной настройке). */
  costUsd?: number;
  /** Оценка токенов размышлений из потока CLI. */
  thinkingTokens?: number;
  /** Код возврата локальной shell-команды (ненулевой - ошибка). */
  exitCode?: number;
  /** Точка отката до этого хода (только у пользовательских сообщений). */
  checkpointId?: string;
  /** Снимок после этого хода: по нему видно, что именно изменил ход. */
  checkpointPostId?: string;
  /** Ход точно что-то изменил в файлах (false - точно ничего; undefined - неизвестно). */
  checkpointChanged?: boolean;
  /** Отчет о проверках после хода (только у карточек проверки). */
  verify?: VerifyReport;
  /** Проверки еще идут: карточка ждет отчета. */
  verifyPending?: boolean;
}

/** Сообщение, отправленное пока Claude занят: ждет своей очереди. */
export interface QueuedMessage {
  id: string;
  text: string;
  images?: string[];
  /** Служебный контекст (shell-команда): в панели очереди не показывается. */
  hidden?: boolean;
}

/** Стримящийся блок: начало нужно для замера длительности. */
export interface StreamingBlock {
  id: string;
  text: string;
  startedAt: number;
}

/** Итог последнего завершенного хода: для точки статуса вкладки. */
export type SessionOutcome = "done" | "error" | null;

/** Состояние фонового процесса, запущенного Bash с run_in_background. */
export type BackgroundTaskStatus = "running" | "completed" | "failed" | "stopped";

/** Фоновый процесс сессии: живет, пока не завершится или его не остановят. */
export interface BackgroundTask {
  id: string;
  toolUseId?: string;
  description: string;
  command?: string;
  outputFile?: string;
  status: BackgroundTaskStatus;
  startedAt: number;
  finishedAt?: number;
  summary?: string;
}

/** Состояние вкладки сессии. */
export interface SessionTab {
  id: string;
  cwd: string;
  title: string;
  /** Вкладка закреплена: ее хранит localStorage и восстанавливает при запуске. */
  pinned: boolean;
  /** У сессии есть транскрипт на диске: процесс стартует с --resume. */
  hasTranscript: boolean;
  running: boolean;
  busy: boolean;
  messages: DisplayMessage[];
  /** Курсор более ранней истории с диска; null - дочитано до начала. */
  historyOffset?: number | null;
  /** Отправленные во время хода сообщения: CLI обработает их после текущего. */
  queued: QueuedMessage[];
  /** Слеш-команды, уже показанные чипом; CLI-эхо не должно дублировать их. */
  pendingCommands: string[];
  /** Живой ответ Claude: дельты идут в него, полное сообщение финализирует. */
  streamingText: StreamingBlock | null;
  /** Живые размышления модели (thinking-блок). */
  streamingThinking: StreamingBlock | null;
  tasks: TaskItem[];
  /** Фоновые процессы сессии (Bash run_in_background). */
  backgroundTasks: BackgroundTask[];
  /** Живые id задач текущего хода (в т.ч. обычных долгих Bash): кнопка
   *  стоп шлет по ним stop_task, чтобы ход остановился сразу. */
  toolTaskIds: string[];
  pendingPermission: PermissionRequest | null;
  /** Цифры compact_boundary: приложатся к резюме, которое придет следом. */
  pendingCompactStats?: CompactStats;
  /** Чем закончился последний ход: точка статуса в табах. */
  outcome: SessionOutcome;
  model?: string;
  /** Значение из каталога моделей, выбранное для сессии ("sonnet", "default"). */
  modelChoice?: string;
  /** Модель сменили посреди хода: CLI применит выбор со следующего хода,
   *  поэтому старая модель в message_start текущего - не расхождение. */
  modelSwitchWhileBusy?: boolean;
  permissionMode?: string;
  /** Режим из пресета папки: уходит в CLI при первом запуске процесса. */
  presetPermissionMode?: string;
  /** Процесс запущен с флагом, разрешающим режим "без подтверждений". */
  allowBypassPermissions?: boolean;
  /** Процесс запущен со стражем правил безопасности автопилота. */
  allowAutonomyGuard?: boolean;
  /** Отправленный CLI запрос смены режима: нужен для отката при ошибке. */
  pendingPermissionMode?: { mode: string; previous?: string };
  statusLine?: string;
  thinkingTokens?: number;
  /** Размер контекста по последнему вызову модели (input плюс кэш). */
  contextUsed?: number;
  /** Разбивка контекста последнего вызова по видам токенов. */
  contextBreakdown?: ContextBreakdown;
  /** Модель последнего вызова: по ней определяется размер окна контекста. */
  contextModel?: string;
  /** Окно контекста из result.modelUsage, если уже приходил. */
  contextWindow?: number;
  /** Когда начался текущий ход (мс UNIX-эпохи); undefined, когда хода нет. */
  turnStartedAt?: number;
  lastTurn?: TurnStats;
}

/** Событие от процесса Claude: конверт {kind, data}. */
export interface SessionEventPayload {
  kind:
    | "system"
    | "assistant"
    | "user"
    | "stream_event"
    | "result"
    | "control_request"
    | "control_response"
    | "session_exited"
    | "stderr"
    | "other";
  data?: unknown;
  text?: string;
  code?: number;
}
