import { call } from "./call";
import { startSessionTransport, watchSessionTransport } from "./transport";
import type { HistoryItem, SessionEventPayload, SessionMeta } from "../types";

/** Конверт события сессии, приходящего в канал start_session. */
export interface SessionEventEnvelope {
  sessionId: string;
  payload: SessionEventPayload;
}

/** Последние сессии из хранилища Claude Code, от новых к старым. */
export function listSessions(limit: number): Promise<SessionMeta[]> {
  return call<SessionMeta[]>("list_sessions", { limit });
}

/** История сессии и контекст последнего вызова модели (для сессий с диска). */
export interface SessionHistory {
  items: HistoryItem[];
  /** Курсор для чтения более ранней страницы; нет - дочитано до начала. */
  earlierOffset?: number;
  contextUsed?: number;
  contextModel?: string;
  contextInput?: number;
  contextCacheRead?: number;
  contextCacheCreation?: number;
}

/** История сессии для показа в чате при возобновлении. */
export function sessionHistory(sessionId: string, beforeOffset?: number | null): Promise<SessionHistory> {
  return call<SessionHistory>("session_history", { sessionId, beforeOffset: beforeOffset ?? null });
}

/** Удаляет транскрипт сессии с диска. */
export function deleteSession(sessionId: string): Promise<void> {
  return call<void>("delete_session", { sessionId });
}

/** Общее ручное имя сессии: сохраняется на хосте и приходит всем устройствам. */
export function renameSessionTitle(sessionId: string, title: string): Promise<void> {
  return call<void>("rename_session", { sessionId, title });
}

/** Запускает процесс Claude для новой сессии либо возобновляет старую.
 *  События процесса приходят в обработчик onEvent: в окне Tauri это канал
 *  IPC, в браузере - общий WebSocket вкладки. */
export function startSession(
  request: {
    sessionId: string;
    cwd: string;
    resume: boolean;
    /** Значение --model (из каталога моделей); не передается для default. */
    model?: string;
    /** Разрешить режим "без подтверждений" (только после согласия пользователя). */
    allowBypassPermissions?: boolean;
    /** Подключить страж правил безопасности автопилота. */
    autonomyGuard?: boolean;
    /** MCP-серверы, выключенные в этой сессии: исключаются из запуска. */
    disabledMcpServers?: string[];
    /** MCP-серверы, чьи инструменты разрешены без подтверждения. */
    allowedMcpServers?: string[];
  },
  onEvent: (envelope: SessionEventEnvelope) => void,
): Promise<void> {
  return startSessionTransport(request, onEvent);
}

/** Останавливает процесс сессии вместе с его дочерними процессами. */
export function stopSession(sessionId: string): Promise<void> {
  return call<void>("stop_session", { sessionId });
}

/** Отписывает вкладку от событий сессии, не останавливая ее процесс:
 *  закрытие вкладки не равно остановке сессии. */
export function unwatchSession(sessionId: string): Promise<void> {
  return call<void>("unwatch_session", { sessionId });
}

/**
 * Вкладка следит за сессией, даже пока процесса нет: события придут в
 * обработчик, если сессию запустят с другого устройства (окно, телефон).
 */
export function watchSession(
  sessionId: string,
  onEvent: (envelope: SessionEventEnvelope) => void,
): Promise<void> {
  return watchSessionTransport(sessionId, onEvent);
}

/** Живой процесс сессии: переживает перезагрузку окна приложения. */
export interface LiveSessionInfo {
  sessionId: string;
  /** Когда отправлен первый незавершенный ход (мс UNIX); null - хода нет. */
  busySinceMs: number | null;
  /** Процесс запущен с --allow-dangerously-skip-permissions. */
  allowBypassPermissions: boolean;
  /** Процесс запущен со стражем правил безопасности автопилота. */
  autonomyGuard?: boolean;
}

/** Живые процессы сессий: восстановление статуса вкладок после перезагрузки. */
export function liveSessions(): Promise<LiveSessionInfo[]> {
  return call<LiveSessionInfo[]>("live_sessions");
}

/** Изображение для отправки: base64 без префикса data URL. */
export interface WireImage {
  mediaType: string;
  data: string;
}

/** Отправляет сообщение пользователя (текст и/или изображения) в процесс сессии. */
export function sendUserMessage(
  sessionId: string,
  uuid: string,
  text: string,
  images: WireImage[] = [],
): Promise<void> {
  return call<void>("send_user_message", { sessionId, uuid, text, images });
}

/** Отвечает на запрос разрешения: allow или deny с прерыванием хода нет. */
export function answerPermission(sessionId: string, allow: boolean): Promise<void> {
  return call<void>("answer_permission", { sessionId, allow });
}

/**
 * Отвечает на вопросы Claude (AskUserQuestion): карта { текст вопроса:
 * выбранный вариант; для нескольких - "A, B"; свой ответ - как есть }.
 */
export function answerUserQuestion(
  sessionId: string,
  answers: Record<string, string>,
): Promise<void> {
  return call<void>("answer_user_question", { sessionId, answers });
}

/** Прерывает текущий ход Claude; сессия остается живой. */
export function interruptSession(sessionId: string): Promise<void> {
  return call<void>("interrupt_session", { sessionId });
}

/** Переключает режим разрешений, как Shift+Tab в терминале. */
export function setPermissionMode(sessionId: string, mode: string): Promise<void> {
  return call<void>("set_permission_mode", { sessionId, mode });
}

/** Переключает модель сессии (аналог команды /model). */
export function setModel(sessionId: string, model: string): Promise<void> {
  return call<void>("set_model", { sessionId, model });
}

/** Останавливает фоновый процесс задачи (control_request stop_task). */
export function stopBackgroundTask(sessionId: string, taskId: string): Promise<void> {
  return call<void>("stop_background_task", { sessionId, taskId });
}

/** Последние килобайты лог-файла фонового процесса. */
export function readTaskOutput(path: string): Promise<string> {
  return call<string>("read_task_output", { path });
}

/** Локальная команда: скилл из ~/.claude/skills или команда из команд. */
export interface LocalCommandInfo {
  name: string;
  description: string;
  argumentHint: string;
}

/** Скиллы и команды из ~/.claude и .claude проекта (для подсказок при вводе). */
export function listLocalCommands(cwd?: string): Promise<LocalCommandInfo[]> {
  return call<LocalCommandInfo[]>("list_local_commands", { cwd: cwd ?? null });
}

/** Файлы проекта под @-подсказку: относительные пути, каталоги со слэшем. */
export function searchPaths(cwd: string, query: string): Promise<string[]> {
  return call<string[]>("search_paths", { cwd, query });
}

/** Домашний каталог пользователя: запасной cwd для сессий без каталога. */
export function homeDir(): Promise<string> {
  return call<string>("home_dir");
}
