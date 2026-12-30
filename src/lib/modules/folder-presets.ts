// Пресеты папок: модель, режим разрешений, настройки автопилота и стартовый
// промпт для новых сессий в каталоге. Хранятся в localStorage по образцу
// session-models.ts и применяются при создании сессии.

import { reactive, ref } from "vue";

import {
  AUTONOMY_DEFAULT_DURATION_MINUTES,
  AUTONOMY_DURATION_CHOICES,
  sanitizeAutonomyOverrides,
  type AutonomySessionOverrides,
} from "./autonomy-settings";
import { findModelOption } from "./models";
import { PERMISSION_MODES, permissionModeLabel, type PermissionMode } from "./permission-modes";

const STORAGE_KEY = "onto.folder-presets";

export interface FolderPreset {
  /** Значение модели из каталога ("sonnet", "default"); нет - модель по умолчанию. */
  model?: string;
  /** Режим разрешений; "без подтверждений" в пресет не попадает. */
  permissionMode?: PermissionMode;
  /** Запускать автопилот сразу при создании сессии из этой папки. */
  autopilotEnabled?: boolean;
  /** Сколько минут работать автопилоту при запуске из пресета. */
  autopilotDurationMinutes?: number;
  /** Настройки автопилота для сессий папки (снимок значений). */
  autonomy?: AutonomySessionOverrides;
  /** Стартовый промпт; в режиме автопилота становится его первой задачей. */
  starterPrompt?: string;
}

/** Режимы, которые можно сохранить в пресет: bypass требует ручного подтверждения. */
export const PRESET_PERMISSION_MODES = PERMISSION_MODES.filter(
  (mode) => mode.value !== "bypassPermissions",
);

const PRESET_MODE_VALUES = new Set<string>(PRESET_PERMISSION_MODES.map((mode) => mode.value));
const AUTOPILOT_DURATIONS = new Set<number>(AUTONOMY_DURATION_CHOICES.map((choice) => choice.minutes));

/** Открытый диалог редактора пресета папки (общий для сайдбара, поповера и настроек). */
export const folderPresetDialogCwd = ref<string | null>(null);

export function openFolderPresetDialog(cwd: string): void {
  const trimmed = cwd.trim();
  if (trimmed) folderPresetDialogCwd.value = trimmed;
}

export function closeFolderPresetDialog(): void {
  folderPresetDialogCwd.value = null;
}

/** Ключ сравнения путей: слеши к одному виду, диск Windows без регистра. */
function normalizeCwd(cwd: string): string {
  const slashed = cwd.trim().replace(/\\/g, "/").replace(/\/+$/, "");
  return /^[A-Za-z]:/.test(slashed) ? slashed.toLowerCase() : slashed;
}

function sanitizePreset(raw: unknown): FolderPreset | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const source = raw as Record<string, unknown>;
  const preset: FolderPreset = {};
  if (typeof source.model === "string" && source.model.trim()) preset.model = source.model.trim();
  if (typeof source.permissionMode === "string" && PRESET_MODE_VALUES.has(source.permissionMode)) {
    preset.permissionMode = source.permissionMode as PermissionMode;
  }
  if (source.autopilotEnabled === true) preset.autopilotEnabled = true;
  if (typeof source.autopilotDurationMinutes === "number" && AUTOPILOT_DURATIONS.has(source.autopilotDurationMinutes)) {
    preset.autopilotDurationMinutes = source.autopilotDurationMinutes;
  }
  if (source.autonomy && typeof source.autonomy === "object") {
    const autonomy = sanitizeAutonomyOverrides(source.autonomy);
    if (Object.keys(autonomy).length > 0) preset.autonomy = autonomy;
  }
  if (typeof source.starterPrompt === "string" && source.starterPrompt.trim()) {
    preset.starterPrompt = source.starterPrompt;
  }
  return Object.keys(preset).length > 0 ? preset : null;
}

function loadPresets(): Record<string, FolderPreset> {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as unknown;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    const result: Record<string, FolderPreset> = {};
    for (const [cwd, value] of Object.entries(raw as Record<string, unknown>)) {
      const preset = sanitizePreset(value);
      if (cwd.trim() && preset) result[cwd] = preset;
    }
    return result;
  } catch {
    return {};
  }
}

/** Пресеты по каталогам (реактивно: редактор и список обновляются сразу). */
export const folderPresets = reactive<Record<string, FolderPreset>>(loadPresets());

function persist(): void {
  try {
    if (Object.keys(folderPresets).length === 0) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, JSON.stringify(folderPresets));
  } catch {
    // Переполнение хранилища не критично: пресет проживет до перезапуска.
  }
}

function findPresetKey(cwd: string): string | null {
  const needle = normalizeCwd(cwd);
  if (!needle) return null;
  return Object.keys(folderPresets).find((key) => normalizeCwd(key) === needle) ?? null;
}

/** Пресет папки или null, если для нее ничего не задано. */
export function folderPresetFor(cwd: string): FolderPreset | null {
  const key = findPresetKey(cwd);
  return key ? (folderPresets[key] ?? null) : null;
}

/** Сохраняет пресет папки; пустой набор полей удаляет запись. */
export function saveFolderPreset(cwd: string, preset: FolderPreset): void {
  const trimmed = cwd.trim();
  if (!trimmed) return;
  const key = findPresetKey(trimmed) ?? trimmed;
  const cleaned = sanitizePreset(preset);
  if (cleaned) folderPresets[key] = cleaned;
  else delete folderPresets[key];
  persist();
}

export function clearFolderPreset(cwd: string): void {
  const key = findPresetKey(cwd);
  if (!key) return;
  delete folderPresets[key];
  persist();
}

/** Пары каталог-пресет для списка в настройках. */
export function folderPresetEntries(): Array<{ cwd: string; preset: FolderPreset }> {
  return Object.keys(folderPresets).map((cwd) => ({ cwd, preset: folderPresets[cwd] as FolderPreset }));
}

/** Короткая выжимка пресета для заголовков: «Sonnet · автопилот 80% · 4 ч · задача автопилота». */
export function folderPresetSummary(preset: FolderPreset | null | undefined): string | null {
  if (!preset) return null;
  const parts: string[] = [];
  if (preset.model) parts.push(findModelOption(preset.model)?.displayName ?? preset.model);
  if (preset.autopilotEnabled) {
    const threshold = preset.autonomy?.thresholdPercent;
    const minutes = preset.autopilotDurationMinutes ?? AUTONOMY_DEFAULT_DURATION_MINUTES;
    const hours = minutes % 60 === 0 ? ` · ${minutes / 60} ч` : ` · ${minutes} мин`;
    parts.push(`автопилот${threshold !== undefined ? ` ${threshold}%` : ""}${hours}`);
  } else if (preset.permissionMode) {
    parts.push(permissionModeLabel(preset.permissionMode));
  }
  if (preset.starterPrompt) parts.push(preset.autopilotEnabled ? "задача автопилота" : "стартовый промпт");
  return parts.length > 0 ? parts.join(" · ") : null;
}
