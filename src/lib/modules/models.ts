// Каталог моделей сессии: приходит в ответе на initialize и кэшируется в
// localStorage, чтобы новая сессия сразу показывала выбранную модель.

import { ref } from "vue";

export interface ModelOption {
  /** Значение для control-запроса set_model и флага --model: "default", "sonnet"... */
  value: string;
  /** Реальное имя модели, которое показывает шапка: "deepseek-v4-pro[1m]". */
  resolvedModel: string;
  displayName: string;
  description: string;
}

const CATALOG_STORAGE_KEY = "onto.models-cache";
const DEFAULT_MODEL_STORAGE_KEY = "onto.default-model";
/** Значение каталога, означающее модель CLI по умолчанию. */
export const DEFAULT_MODEL_VALUE = "default";

export const modelCatalog = ref<ModelOption[]>(loadStoredCatalog());
export const defaultModel = ref<ModelOption | null>(loadStoredDefaultModel());

/** Разбирает response.models из ответа initialize и обновляет кэш. */
export function applyInitializeModels(raw: unknown): void {
  if (!Array.isArray(raw)) return;
  const catalog = (raw as Array<Record<string, unknown>>)
    .map((item) => toOption(item))
    .filter((model) => model.value.length > 0);
  if (catalog.length === 0) return;
  modelCatalog.value = catalog;
  persist(CATALOG_STORAGE_KEY, catalog);
  const current = defaultModel.value;
  if (current) {
    const fresh = catalog.find((model) => model.value === current.value);
    if (fresh) {
      defaultModel.value = fresh;
      persist(DEFAULT_MODEL_STORAGE_KEY, fresh);
    }
  }
}

/** Запоминает модель как выбор по умолчанию для новых сессий. */
export function setDefaultModel(option: ModelOption): void {
  defaultModel.value = option;
  persist(DEFAULT_MODEL_STORAGE_KEY, option);
}

/** Модель, которую новая сессия получает сразу: выбор пользователя или default. */
export function modelPresetForNewSession(): ModelOption | null {
  const stored = defaultModel.value;
  if (stored) {
    return modelCatalog.value.find((model) => model.value === stored.value) ?? stored;
  }
  return (
    modelCatalog.value.find((model) => model.value === DEFAULT_MODEL_VALUE) ??
    modelCatalog.value[0] ??
    null
  );
}

/** Опция каталога по значению (например, "sonnet"). */
export function findModelOption(value: string): ModelOption | undefined {
  return (
    modelCatalog.value.find((model) => model.value === value) ??
    (defaultModel.value?.value === value ? defaultModel.value : undefined)
  );
}

/** Опция каталога по реальному имени модели; суффикс контекста не важен.
 *  Если имя совпало у нескольких опций, берем явный алиас, а не "default":
 *  "default" следует за настройками CLI, а сессии нужна закрепленная модель. */
export function findModelOptionByResolved(resolvedModel: string): ModelOption | undefined {
  const base = (name: string): string => name.replace(/\[[^\]]*\]\s*$/, "").trim().toLowerCase();
  const target = base(resolvedModel);
  if (!target) return undefined;
  const matches = modelCatalog.value.filter((model) => base(model.resolvedModel) === target);
  return matches.find((model) => model.value !== DEFAULT_MODEL_VALUE) ?? matches[0];
}

function toOption(item: Record<string, unknown>): ModelOption {
  return {
    value: String(item.value ?? ""),
    resolvedModel: String(item.resolvedModel ?? ""),
    displayName: String(item.displayName ?? item.value ?? ""),
    description: String(item.description ?? ""),
  };
}

function loadStoredCatalog(): ModelOption[] {
  try {
    const raw = JSON.parse(localStorage.getItem(CATALOG_STORAGE_KEY) ?? "null") as unknown;
    if (!Array.isArray(raw)) return [];
    return (raw as Array<Record<string, unknown>>)
      .map((item) => toOption(item))
      .filter((model) => model.value.length > 0);
  } catch {
    return [];
  }
}

function loadStoredDefaultModel(): ModelOption | null {
  try {
    const raw = JSON.parse(localStorage.getItem(DEFAULT_MODEL_STORAGE_KEY) ?? "null") as unknown;
    if (!raw || typeof raw !== "object") return null;
    const option = toOption(raw as Record<string, unknown>);
    return option.value.length > 0 ? option : null;
  } catch {
    return null;
  }
}

function persist(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Переполнение хранилища не критично: кэш проживет до перезапуска.
  }
}
