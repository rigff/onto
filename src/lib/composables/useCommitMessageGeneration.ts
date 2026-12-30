// Генерация сообщения коммита моделью: поток дельт в поле сообщения,
// оценка токенов до прихода финальной телеметрии и понятная ошибка.

import { computed, onBeforeUnmount, ref, type Ref } from "vue";

import { describeError } from "../api/call";
import { generateCommitMessage } from "../api/commit-message";
import {
  buildCommitMessagePrompt,
  collectCommitDiff,
  looksLikeToolMarkup,
  normalizeGeneratedCommitMessage,
  TOOL_MARKUP_ERROR,
} from "../modules/commit-message-generation";
import { DEFAULT_MODEL_VALUE } from "../modules/models";
import type { SessionCommitFile } from "../modules/session-git";
import type { SessionTab } from "../types";

export interface CommitMessageGenerationOptions {
  tab: () => SessionTab;
  staged: () => SessionCommitFile[];
  message: Ref<string>;
  /** Подкаталог сессии от корня репозитория: нужен для путей новых файлов. */
  repoPrefix?: () => string;
}

export function useCommitMessageGeneration(options: CommitMessageGenerationOptions) {
  const generating = ref(false);
  const outputTokens = ref(0);
  const error = ref<string | null>(null);
  let disposed = false;
  onBeforeUnmount(() => {
    disposed = true;
  });

  const progressLabel = computed(() => {
    if (!generating.value) return "";
    if (outputTokens.value > 0) return `Модель пишет сообщение · ~${outputTokens.value} ток.`;
    return "Модель пишет сообщение…";
  });

  function modelFlag(tab: SessionTab): string | undefined {
    return tab.modelChoice && tab.modelChoice !== DEFAULT_MODEL_VALUE ? tab.modelChoice : undefined;
  }

  async function generate(): Promise<void> {
    if (generating.value) return;
    const tab = options.tab();
    const files = options.staged();
    if (files.length === 0) return;
    generating.value = true;
    outputTokens.value = 0;
    error.value = null;
    const previousMessage = options.message.value;
    let streamed = "";
    let received = false;
    try {
      const diff = await collectCommitDiff(tab.cwd, files, options.repoPrefix?.() ?? "");
      const prompt = buildCommitMessagePrompt(tab.title, files, diff);
      const text = await generateCommitMessage(
        { cwd: tab.cwd, model: modelFlag(tab), prompt },
        (event) => {
          if (disposed) return;
          if (event.outputTokens !== undefined) outputTokens.value = event.outputTokens;
          if (event.delta) {
            streamed += event.delta;
            received = true;
            // Разметку вызова инструмента в поле не показываем.
            if (!looksLikeToolMarkup(streamed)) options.message.value = streamed;
            if (event.outputTokens === undefined) {
              outputTokens.value = Math.ceil(streamed.length / 4);
            }
          }
        },
      );
      if (disposed) return;
      if (looksLikeToolMarkup(text)) throw new Error(TOOL_MARKUP_ERROR);
      const cleaned = normalizeGeneratedCommitMessage(text);
      if (cleaned) options.message.value = cleaned;
    } catch (caught) {
      if (disposed) return;
      if (!received || looksLikeToolMarkup(streamed)) options.message.value = previousMessage;
      error.value = describeError(caught);
    } finally {
      generating.value = false;
    }
  }

  return { generating, outputTokens, error, progressLabel, generate };
}
