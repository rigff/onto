// Задача сессии (B8): закрепленная карточка с целью, критериями приемки и
// ограничениями. Хранится в localStorage по id сессии; текст уходит в
// продолжение автопилота и в возврат упавших проверок.

import { reactive, ref } from "vue";

const STORAGE_KEY = "onto.session-specs";
const FIELD_MAX_CHARS = 2000;

export interface SessionSpec {
  goal: string;
  criteria: string;
  constraints: string;
  /** Карточка свернута пользователем в тонкую строку. */
  hidden?: boolean;
}

/** Растет при просьбе открыть редактор задачи (кнопка в шапке, палитра). */
export const specEditRequest = ref(0);

export function requestSpecEdit(): void {
  specEditRequest.value += 1;
}

function cleanText(value: unknown): string {
  return typeof value === "string" ? value.trim().slice(0, FIELD_MAX_CHARS) : "";
}

function sanitizeSpec(raw: unknown): SessionSpec | null {
  if (!raw || typeof raw !== "object") return null;
  const source = raw as Record<string, unknown>;
  const spec: SessionSpec = {
    goal: cleanText(source.goal),
    criteria: cleanText(source.criteria),
    constraints: cleanText(source.constraints),
  };
  if (source.hidden === true) spec.hidden = true;
  return hasSpecContent(spec) ? spec : null;
}

function loadSpecs(): Record<string, SessionSpec> {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as unknown;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    const result: Record<string, SessionSpec> = {};
    for (const [sessionId, value] of Object.entries(raw as Record<string, unknown>)) {
      const spec = sanitizeSpec(value);
      if (spec) result[sessionId] = spec;
    }
    return result;
  } catch {
    return {};
  }
}

export const sessionSpecs = reactive<Record<string, SessionSpec>>(loadSpecs());

function persist(): void {
  try {
    if (Object.keys(sessionSpecs).length === 0) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, JSON.stringify(sessionSpecs));
  } catch {
    // Хранилище недоступно: задача проживет до перезапуска.
  }
}

export function specFor(sessionId: string): SessionSpec | null {
  return sessionSpecs[sessionId] ?? null;
}

export function hasSpecContent(spec: SessionSpec | null): boolean {
  return Boolean(
    spec && (spec.goal.trim() || spec.criteria.trim() || spec.constraints.trim()),
  );
}

/** Сохраняет задачу сессии; пустые поля удаляют запись. */
export function writeSessionSpec(sessionId: string, spec: SessionSpec): void {
  const cleaned = sanitizeSpec(spec);
  if (!cleaned) delete sessionSpecs[sessionId];
  else sessionSpecs[sessionId] = cleaned;
  persist();
}

export function setSpecHidden(sessionId: string, hidden: boolean): void {
  const current = sessionSpecs[sessionId];
  if (!current) return;
  if (hidden) current.hidden = true;
  else delete current.hidden;
  persist();
}

/** Текст задачи для автопилота и проверок; пусто, если задача не задана. */
export function specPromptText(spec: SessionSpec | null): string {
  if (!spec || !hasSpecContent(spec)) return "";
  const parts: string[] = [];
  if (spec.goal) parts.push(`Цель: ${spec.goal}`);
  if (spec.criteria) parts.push(`Критерии приемки:\n${spec.criteria}`);
  if (spec.constraints) parts.push(`Ограничения:\n${spec.constraints}`);
  return parts.join("\n");
}

/** Дописывает задачу к тексту продолжения автопилота. */
export function withSpecSuffix(baseText: string, spec: SessionSpec | null): string {
  const text = specPromptText(spec);
  return text ? `${baseText}\n\nЗадача сессии:\n${text}` : baseText;
}
