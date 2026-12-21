// Подсказки поля ввода: слеш-команды из каталога и @-пути файлов сессии,
// выбор с клавиатуры и мышью.

import { computed, onBeforeUnmount, ref, watch, type ComputedRef, type Ref } from "vue";

import { searchPaths } from "../api/sessions";
import { matchSlashCommands, type CommandSuggestion } from "../modules/slash-commands";

const MENTION_DEBOUNCE_MS = 180;

export interface ComposerSuggestionsState {
  suggestionIndex: Ref<number>;
  slashSuggestions: ComputedRef<CommandSuggestion[]>;
  slashVisible: ComputedRef<boolean>;
  fileSuggestions: Ref<string[]>;
  fileVisible: ComputedRef<boolean>;
  hasSuggestions: ComputedRef<boolean>;
  handleSuggestionKey: (event: KeyboardEvent) => boolean;
  applySlashSuggestion: (command: string) => void;
  applyFileSuggestion: (path: string) => void;
}

export function useComposerSuggestions(options: {
  text: Ref<string>;
  recording: Ref<boolean>;
  cwd: () => string;
}): ComposerSuggestionsState {
  const { text, recording } = options;
  const suggestionIndex = ref(0);
  const suggestionsDismissed = ref(false);
  const fileSuggestions = ref<string[]>([]);

  const slashSuggestions = computed(() =>
    recording.value || suggestionsDismissed.value ? [] : matchSlashCommands(text.value),
  );
  const slashVisible = computed(() => slashSuggestions.value.length > 0);
  const fileVisible = computed(
    () =>
      !recording.value &&
      !suggestionsDismissed.value &&
      !slashVisible.value &&
      fileSuggestions.value.length > 0,
  );
  const hasSuggestions = computed(() => slashVisible.value || fileVisible.value);

  watch(text, () => {
    suggestionIndex.value = 0;
    suggestionsDismissed.value = false;
  });

  const mentionQuery = computed(() => {
    const match = /(?:^|\s)@([^\s@]*)$/.exec(text.value);
    return match ? (match[1] ?? "") : null;
  });

  // @-путь: обходим каталог сессии с небольшой задержкой, чтобы набор текста
  // не запускал обход файлов на каждое нажатие; устаревшие ответы отбрасываем.
  let mentionRequestId = 0;
  let mentionTimer: number | undefined;

  async function loadFileSuggestions(query: string, requestId: number): Promise<void> {
    try {
      const paths = await searchPaths(options.cwd(), query);
      if (requestId === mentionRequestId) fileSuggestions.value = paths;
    } catch {
      if (requestId === mentionRequestId) fileSuggestions.value = [];
    }
  }

  watch(mentionQuery, (query) => {
    window.clearTimeout(mentionTimer);
    mentionTimer = undefined;
    const requestId = ++mentionRequestId;
    if (query === null) {
      fileSuggestions.value = [];
      return;
    }
    mentionTimer = window.setTimeout(
      () => void loadFileSuggestions(query, requestId),
      MENTION_DEBOUNCE_MS,
    );
  });

  onBeforeUnmount(() => window.clearTimeout(mentionTimer));

  function applySuggestionAt(index: number): void {
    if (slashVisible.value) {
      const choice = slashSuggestions.value[index % slashSuggestions.value.length];
      if (choice) applySlashSuggestion(choice.name);
      return;
    }
    const path = fileSuggestions.value[index % fileSuggestions.value.length];
    if (path) applyFileSuggestion(path);
  }

  /** Стрелки выбирают подсказку, Tab/Enter подставляют, Escape прячет. */
  function handleSuggestionKey(event: KeyboardEvent): boolean {
    const count = slashVisible.value ? slashSuggestions.value.length : fileSuggestions.value.length;
    if (event.key === "ArrowDown") {
      suggestionIndex.value = (suggestionIndex.value + 1) % count;
      event.preventDefault();
      return true;
    }
    if (event.key === "ArrowUp") {
      suggestionIndex.value = (suggestionIndex.value + count - 1) % count;
      event.preventDefault();
      return true;
    }
    if (event.key === "Tab" || event.key === "Enter") {
      applySuggestionAt(suggestionIndex.value % count);
      event.preventDefault();
      return true;
    }
    if (event.key === "Escape") {
      // Съедаем Escape, чтобы он закрыл подсказки, а не прервал ход.
      event.preventDefault();
      suggestionsDismissed.value = true;
      return true;
    }
    return false;
  }

  function applySlashSuggestion(command: string): void {
    text.value = `${command} `;
    suggestionIndex.value = 0;
  }

  /** Подставляет @-путь; каталог не закрываем, чтобы можно было продолжить путь. */
  function applyFileSuggestion(path: string): void {
    const suffix = path.endsWith("/") ? "" : " ";
    text.value = text.value.replace(/@([^\s@]*)$/, `@${path}${suffix}`);
    fileSuggestions.value = [];
    suggestionIndex.value = 0;
  }

  return {
    suggestionIndex,
    slashSuggestions,
    slashVisible,
    fileSuggestions,
    fileVisible,
    hasSuggestions,
    handleSuggestionKey,
    applySlashSuggestion,
    applyFileSuggestion,
  };
}
