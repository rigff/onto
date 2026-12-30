// Inbox внимания (B4): что требует человека прямо сейчас - разрешения и
// вопросы в ленте, пауза или завершение автопилота, упавшие фоновые задачи.
// Чистая функция над вкладками и состояниями автопилота: клик по записи
// открывает нужную сессию.

import type { AutonomyState, PermissionRequest, SessionTab } from "../types";
import { autonomyStatusText } from "./autonomy";
import { describeToolCall } from "./tool-format";

export type AttentionKind =
  | "question"
  | "plan"
  | "permission"
  | "autopilot-paused"
  | "autopilot-finished"
  | "background-failed";

export interface AttentionItem {
  id: string;
  sessionId: string;
  sessionTitle: string;
  kind: AttentionKind;
  /** Короткая причина: «вопрос к вам», «автопилот на паузе»... */
  reason: string;
  /** Подробность: текст вопроса, команда, причина паузы. */
  detail: string;
  timestampMs?: number;
  /** id запроса разрешения: кнопки в пуше отвечают только на него. */
  permissionRequestId?: string;
}

/** Вопросы и разрешения важнее статусов, завершенная смена - последняя. */
const KIND_ORDER: Record<AttentionKind, number> = {
  question: 0,
  plan: 1,
  permission: 2,
  "autopilot-paused": 3,
  "background-failed": 4,
  "autopilot-finished": 5,
};

/** Причина завершения смены для записи во входящих внимания. */
function finishedReason(state: AutonomyState): string {
  if (state.reason === "done") return "смена завершена: работа выполнена";
  if (state.reason === "budget") return "смена завершена: бюджет исчерпан";
  return "смена завершена: время вышло";
}

export function collectAttentionItems(
  tabs: readonly SessionTab[],
  autonomyStates: Record<string, AutonomyState>,
): AttentionItem[] {
  const items: AttentionItem[] = [];
  for (const tab of tabs) {
    const sessionTitle = tab.title.trim() || "Без названия";
    const permission = tab.pendingPermission;
    if (permission) {
      items.push(permissionItem(tab.id, sessionTitle, permission));
    }
    const state = autonomyStates[tab.id];
    if (state?.status === "paused") {
      items.push({
        id: `${tab.id}:autopilot-paused:${state.updatedAt}:${state.reason ?? ""}`,
        sessionId: tab.id,
        sessionTitle,
        kind: "autopilot-paused",
        reason: "автопилот на паузе",
        detail: autonomyStatusText(state),
        timestampMs: state.updatedAt,
      });
    } else if (state?.status === "finished") {
      items.push({
        id: `${tab.id}:autopilot-finished:${state.updatedAt}:${state.reason ?? ""}`,
        sessionId: tab.id,
        sessionTitle,
        kind: "autopilot-finished",
        reason: finishedReason(state),
        detail: state.instruction.trim() || "Автопилот",
        timestampMs: state.updatedAt,
      });
    }
    for (const task of tab.backgroundTasks) {
      if (task.status !== "failed") continue;
      items.push({
        id: `${tab.id}:background-failed:${task.id}`,
        sessionId: tab.id,
        sessionTitle,
        kind: "background-failed",
        reason: "фоновая задача завершилась с ошибкой",
        detail: task.description || task.command || task.summary || "Фоновая задача",
        timestampMs: task.finishedAt ?? task.startedAt,
      });
    }
  }
  return items.sort((left, right) => {
    const byKind = KIND_ORDER[left.kind] - KIND_ORDER[right.kind];
    if (byKind !== 0) return byKind;
    return (right.timestampMs ?? 0) - (left.timestampMs ?? 0);
  });
}

function permissionItem(
  sessionId: string,
  sessionTitle: string,
  permission: PermissionRequest,
): AttentionItem {
  const base = { sessionId, sessionTitle };
  if (permission.toolName === "AskUserQuestion") {
    return {
      ...base,
      id: `${sessionId}:question:${permission.requestId}`,
      kind: "question",
      reason: "вопрос к вам",
      detail: questionDetail(permission),
    };
  }
  if (permission.toolName === "ExitPlanMode") {
    const plan = (permission.inputData as { plan?: string } | undefined)?.plan ?? "";
    const firstLine = plan
      .split("\n")
      .map((line) => line.replace(/^#+\s*/, "").trim())
      .find((line) => line.length > 0);
    return {
      ...base,
      id: `${sessionId}:plan:${permission.requestId}`,
      kind: "plan",
      reason: "план ждет одобрения",
      detail: firstLine ? firstLine.slice(0, 120) : "Агент предлагает план действий",
    };
  }
  return {
    ...base,
    id: `${sessionId}:permission:${permission.requestId}`,
    kind: "permission",
    reason: "ждет разрешения",
    detail: toolDetail(permission),
    permissionRequestId: permission.requestId,
  };
}

function questionDetail(permission: PermissionRequest): string {
  const data = permission.inputData as
    | { questions?: Array<{ question?: string; header?: string }> }
    | undefined;
  const first = data?.questions?.[0];
  const text = (first?.question ?? first?.header ?? "").trim();
  return text || "Агент задал вопрос";
}

function toolDetail(permission: PermissionRequest): string {
  let input: unknown = permission.inputData;
  if (input === undefined) {
    try {
      input = JSON.parse(permission.input);
    } catch {
      input = undefined;
    }
  }
  const view = describeToolCall(permission.toolName, input);
  return view.summary || permission.toolName;
}
