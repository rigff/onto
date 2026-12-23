import { ref } from "vue";

import type { VoiceModelEntry, VoiceModelStatus } from "../api/voice";

const VOICE_MODEL_STORAGE_KEY = "onto.voice-model";
const VOICE_LANGUAGE_STORAGE_KEY = "onto.voice-language";

/** Модель по умолчанию: с нее начинается приложение. */
export const DEFAULT_VOICE_MODEL = "en-ru-uk";
export const VAD_MODEL_FILE = "silero_vad.onnx";
export const TINYLID_MODEL_FILE = "tinylid.bin";

/** Русские названия языков tinyasr: подпись строки модели и поиск по языку. */
const LANGUAGE_NAMES: Record<string, string> = {
  af: "Африкаанс",
  am: "Амхарский",
  ar: "Арабский",
  as: "Ассамский",
  az: "Азербайджанский",
  ba: "Башкирский",
  be: "Белорусский",
  bg: "Болгарский",
  bn: "Бенгальский",
  bs: "Боснийский",
  cs: "Чешский",
  da: "Датский",
  de: "Немецкий",
  el: "Греческий",
  en: "Английский",
  es: "Испанский",
  et: "Эстонский",
  fa: "Персидский",
  fi: "Финский",
  fr: "Французский",
  gu: "Гуджарати",
  he: "Иврит",
  hi: "Хинди",
  hr: "Хорватский",
  hu: "Венгерский",
  hy: "Армянский",
  id: "Индонезийский",
  is: "Исландский",
  it: "Итальянский",
  ja: "Японский",
  ka: "Грузинский",
  kk: "Казахский",
  km: "Кхмерский",
  kn: "Каннада",
  ko: "Корейский",
  ku: "Курдский",
  ky: "Киргизский",
  lo: "Лаосский",
  lt: "Литовский",
  lv: "Латышский",
  mk: "Македонский",
  ml: "Малаялам",
  mn: "Монгольский",
  mr: "Маратхи",
  ms: "Малайский",
  my: "Бирманский",
  nl: "Нидерландский",
  no: "Норвежский",
  or: "Ория",
  pa: "Панджаби",
  pl: "Польский",
  pt: "Португальский",
  ro: "Румынский",
  ru: "Русский",
  si: "Сингальский",
  sk: "Словацкий",
  sl: "Словенский",
  sq: "Албанский",
  sr: "Сербский",
  sv: "Шведский",
  ta: "Тамильский",
  te: "Телугу",
  tg: "Таджикский",
  th: "Тайский",
  tk: "Туркменский",
  tr: "Турецкий",
  tt: "Татарский",
  uk: "Украинский",
  ur: "Урду",
  uz: "Узбекский",
  vi: "Вьетнамский",
  yue: "Кантонский",
  zh: "Китайский",
};

/** Код модели из каталога: латиница, цифры, дефис и подчеркивание. */
export function isVoiceModelCode(code: string): boolean {
  return /^[a-z0-9_-]+$/.test(code);
}

function loadSelectedVoiceModel(): string {
  const stored = localStorage.getItem(VOICE_MODEL_STORAGE_KEY);
  return stored && isVoiceModelCode(stored) ? stored : DEFAULT_VOICE_MODEL;
}

/** Выбранная голосовая модель: общая для настроек и распознавания. */
export const selectedVoiceModel = ref(loadSelectedVoiceModel());

export function selectVoiceModel(code: string): void {
  selectedVoiceModel.value = code;
  localStorage.setItem(VOICE_MODEL_STORAGE_KEY, code);
}

/** Коды языков модели: tinyasr перечисляет их в имени файла через дефис. */
export function modelLanguageCodes(code: string): string[] {
  return code.split("-").filter(Boolean);
}

/** Подпись строки модели: русские названия языков через запятую. */
export function describeVoiceModelLanguages(code: string): string {
  return modelLanguageCodes(code)
    .map((language) => LANGUAGE_NAMES[language] ?? language.toUpperCase())
    .join(", ");
}

/**
 * Код языка модели по ответу tinylid: точное совпадение без регистра, иначе
 * вариант с тем же базовым кодом до дефиса или подчеркивания.
 */
export function matchModelLanguage(modelLanguages: string[], detected: string): string | null {
  const needle = normalizeLanguageCode(detected);
  const exact = modelLanguages.find((language) => normalizeLanguageCode(language) === needle);
  if (exact) return exact;
  const detectedBase = needle.split("-")[0] ?? "";
  return modelLanguages.find((language) => normalizeLanguageCode(language).split("-")[0] === detectedBase) ?? null;
}

function normalizeLanguageCode(code: string): string {
  return code.toLowerCase().replace(/_/g, "-");
}

/** Стартовый язык диктовки: запомненный tinylid, иначе русский, иначе первый язык модели. */
export function pickStartLanguage(modelLanguages: string[]): string {
  const stored = localStorage.getItem(VOICE_LANGUAGE_STORAGE_KEY);
  const remembered = stored ? matchModelLanguage(modelLanguages, stored) : null;
  if (remembered) return remembered;
  const russian = matchModelLanguage(modelLanguages, "ru");
  if (russian) return russian;
  return modelLanguages[0] ?? "en";
}

/** Запоминает язык, уверенно определенный tinylid, для следующей диктовки. */
export function saveVoiceLanguage(language: string): void {
  localStorage.setItem(VOICE_LANGUAGE_STORAGE_KEY, language);
}

/** Размер архива модели в мегабайтах; пустая строка - размер неизвестен. */
export function formatModelSize(sizeBytes: number): string {
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) return "";
  return `${(sizeBytes / 1024 / 1024).toFixed(1)} МБ`;
}

/** Строка списка моделей: каталог плюс состояние файлов на диске. */
export interface VoiceModelRow {
  code: string;
  sizeBytes: number;
  installed: boolean;
  selected: boolean;
  languages: string;
}

/** Сводит каталог с диском; скачанные и выбранная видны и без каталога. */
export function buildVoiceModelRows(
  catalog: VoiceModelEntry[],
  status: VoiceModelStatus | null,
): VoiceModelRow[] {
  const installed = new Set(status?.installed ?? []);
  const sizes = new Map<string, number>();
  for (const entry of catalog) sizes.set(entry.code, entry.sizeBytes);
  for (const code of installed) if (!sizes.has(code)) sizes.set(code, 0);
  if (!sizes.has(selectedVoiceModel.value)) sizes.set(selectedVoiceModel.value, 0);
  return [...sizes.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([code, sizeBytes]) => ({
      code,
      sizeBytes,
      installed: installed.has(code),
      selected: code === selectedVoiceModel.value,
      languages: describeVoiceModelLanguages(code),
    }));
}
