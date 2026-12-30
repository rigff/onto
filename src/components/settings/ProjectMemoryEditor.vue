<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";

import { describeError } from "../../lib/api/call";
import { generateCommitMessage } from "../../lib/api/commit-message";
import { readMemory, writeMemory, type MemoryFile, type MemoryTarget } from "../../lib/api/memory";
import { appendMemoryDigest, buildDigestPrompt, collectSessionDigest } from "../../lib/modules/memory-draft";
import { DEFAULT_MODEL_VALUE } from "../../lib/modules/models";
import { vTooltip } from "../../lib/modules/tooltip-directive";
import type { SessionTab } from "../../lib/types";
import Icon from "../ui/Icon.vue";

/** Редактор памяти проекта: CLAUDE.md и AGENTS.md папки и глобальный
 *  CLAUDE.md; из сессии можно собрать выжимку решений и дописать ее. */
type MemoryFileKey = "project-claude" | "project-agents" | "global-claude";

const FILE_CHOICES: Array<{
  key: MemoryFileKey;
  label: string;
  target: (cwd: string) => MemoryTarget;
}> = [
  {
    key: "project-claude",
    label: "CLAUDE.md проекта",
    target: (cwd) => ({ cwd, global: false, name: "CLAUDE.md" }),
  },
  {
    key: "project-agents",
    label: "AGENTS.md проекта",
    target: (cwd) => ({ cwd, global: false, name: "AGENTS.md" }),
  },
  {
    key: "global-claude",
    label: "Глобальный CLAUDE.md",
    target: () => ({ global: true, name: "CLAUDE.md" }),
  },
];

const props = defineProps<{ cwd: string; tab?: SessionTab | null }>();

const selectedKey = ref<MemoryFileKey>("project-claude");
const file = ref<MemoryFile | null>(null);
const content = ref("");
const loading = ref(false);
const saving = ref(false);
const error = ref<string | null>(null);
const notice = ref<string | null>(null);
const digest = ref("");
const digesting = ref(false);
const digestError = ref<string | null>(null);
const appending = ref(false);
let disposed = false;
onBeforeUnmount(() => {
  disposed = true;
});

const dirty = computed(() => file.value !== null && content.value !== file.value.content);
const selectedLabel = computed(
  () => FILE_CHOICES.find((choice) => choice.key === selectedKey.value)?.label ?? "",
);

/** Черновики вкладок: переключение файла не затирает несохраненный текст. */
const drafts = new Map<MemoryFileKey, string>();

function stashDraft(): void {
  if (file.value && content.value !== file.value.content) {
    drafts.set(selectedKey.value, content.value);
  } else {
    drafts.delete(selectedKey.value);
  }
}

function selectFile(key: MemoryFileKey): void {
  if (key === selectedKey.value) return;
  stashDraft();
  selectedKey.value = key;
}

/** Есть ли несохраненные правки (в открытой вкладке или в черновиках других). */
function hasUnsaved(): boolean {
  stashDraft();
  return dirty.value || drafts.size > 0;
}
defineExpose({ hasUnsaved });

function currentTarget(): MemoryTarget | null {
  const choice = FILE_CHOICES.find((item) => item.key === selectedKey.value);
  return choice ? choice.target(props.cwd) : null;
}

async function loadFile(): Promise<void> {
  const key = selectedKey.value;
  const target = currentTarget();
  if (!target) return;
  loading.value = true;
  error.value = null;
  notice.value = null;
  try {
    const loaded = await readMemory(target);
    if (disposed || key !== selectedKey.value) return;
    file.value = loaded;
    // Несохраненный черновик вкладки важнее того, что лежит на диске.
    content.value = drafts.get(key) ?? loaded.content;
  } catch (caught) {
    if (disposed || key !== selectedKey.value) return;
    file.value = null;
    content.value = "";
    error.value = describeError(caught);
  } finally {
    if (!disposed) loading.value = false;
  }
}

watch(
  () => props.cwd,
  () => drafts.clear(),
);
watch(
  () => [props.cwd, selectedKey.value],
  () => void loadFile(),
  { immediate: true },
);

async function save(): Promise<void> {
  const target = currentTarget();
  if (!target || saving.value || !dirty.value) return;
  saving.value = true;
  error.value = null;
  notice.value = null;
  try {
    const saved = await writeMemory(target, content.value);
    if (disposed) return;
    drafts.delete(selectedKey.value);
    file.value = saved;
    content.value = saved.content;
    notice.value = `Сохранено: ${selectedLabel.value}`;
  } catch (caught) {
    if (!disposed) error.value = describeError(caught);
  } finally {
    if (!disposed) saving.value = false;
  }
}

function modelFlag(): string | undefined {
  const tab = props.tab;
  return tab?.modelChoice && tab.modelChoice !== DEFAULT_MODEL_VALUE ? tab.modelChoice : undefined;
}

async function collectDigest(): Promise<void> {
  const tab = props.tab;
  if (!tab || digesting.value) return;
  digesting.value = true;
  digestError.value = null;
  digest.value = "";
  let streamed = "";
  try {
    const prompt = buildDigestPrompt(tab.title, collectSessionDigest(tab));
    const text = await generateCommitMessage({ cwd: tab.cwd, model: modelFlag(), prompt }, (event) => {
      if (disposed) return;
      if (event.delta) {
        streamed += event.delta;
        digest.value = streamed;
      }
    });
    if (!disposed && text.trim()) digest.value = text.trim();
  } catch (caught) {
    if (!disposed) digestError.value = describeError(caught);
  } finally {
    if (!disposed) digesting.value = false;
  }
}

async function appendDigest(): Promise<void> {
  const tab = props.tab;
  if (!tab || appending.value || !digest.value.trim()) return;
  if (selectedKey.value === "project-claude" && dirty.value) {
    // Несохраненные правки CLAUDE.md не затираем перечитыванием с диска:
    // дописываем выжимку в черновик, сохранит пользователь.
    content.value = appendMemoryDigest(content.value, digest.value, tab.title);
    notice.value = "Выжимка добавлена в текст: сохраните файл";
    return;
  }
  appending.value = true;
  error.value = null;
  notice.value = null;
  try {
    const target: MemoryTarget = { cwd: props.cwd, global: false, name: "CLAUDE.md" };
    const current = await readMemory(target);
    const next = appendMemoryDigest(current.content, digest.value, tab.title);
    const saved = await writeMemory(target, next);
    if (disposed) return;
    notice.value = "Выжимка дописана в CLAUDE.md проекта";
    if (selectedKey.value === "project-claude") {
      file.value = saved;
      content.value = saved.content;
    } else {
      selectedKey.value = "project-claude";
    }
  } catch (caught) {
    if (!disposed) error.value = describeError(caught);
  } finally {
    if (!disposed) appending.value = false;
  }
}
</script>

<template>
  <div class="memory-editor">
    <div class="memory-files" role="tablist" aria-label="Файлы памяти">
      <button
        v-for="choice in FILE_CHOICES"
        :key="choice.key"
        class="memory-file-tab"
        :class="{ active: selectedKey === choice.key }"
        type="button"
        role="tab"
        :aria-selected="selectedKey === choice.key"
        @click="selectFile(choice.key)"
      >
        {{ choice.label }}
      </button>
    </div>

    <p v-if="file" class="memory-path" v-tooltip="file.path">
      <span class="memory-path-text">{{ file.path }}</span>
      <span v-if="!file.exists" class="memory-missing">файла еще нет - появится после сохранения</span>
    </p>
    <p v-if="loading" class="memory-status" role="status">
      <Icon class="memory-spinner row-icon" name="asterisk" :size="12" />
      Загружаю файл памяти…
    </p>
    <template v-else>
      <textarea
        v-model="content"
        class="memory-text"
        rows="10"
        spellcheck="false"
        aria-label="Текст файла памяти"
        placeholder="Пока пусто: здесь можно записать правила проекта, команды проверок и договоренности."
        :disabled="saving"
      />
      <div class="memory-actions">
        <button
          class="memory-save"
          type="button"
          :disabled="!dirty || saving || !file"
          @click="save"
        >
          {{ saving ? "Сохраняю…" : "Сохранить" }}
        </button>
        <span class="memory-hint">CLAUDE.md и AGENTS.md читает Claude Code в этой папке</span>
      </div>
    </template>
    <p v-if="notice" class="memory-notice" role="status">{{ notice }}</p>
    <p v-if="error" class="memory-error" role="alert">{{ error }}</p>

    <section v-if="tab" class="memory-digest" aria-label="Выжимка из сессии">
      <div class="memory-digest-head">
        <span class="memory-digest-title">Выжимка решений из сессии</span>
        <button
          class="memory-digest-build"
          type="button"
          :disabled="digesting || appending"
          @click="collectDigest"
        >
          {{ digesting ? "Собираю…" : digest ? "Собрать заново" : "Собрать выжимку" }}
        </button>
      </div>
      <p class="memory-digest-hint">
        Модель прочитает переписку сессии «{{ tab.title }}» и предложит 3-7 пунктов для памяти
        проекта; черновик можно поправить перед записью.
      </p>
      <div
        v-if="digesting"
        class="memory-progress"
        role="progressbar"
        aria-label="Выжимка из сессии"
      >
        <span class="memory-progress-fill" />
      </div>
      <textarea
        v-model="digest"
        class="memory-text memory-digest-text"
        rows="5"
        spellcheck="false"
        aria-label="Черновик выжимки решений"
        placeholder="Здесь появится черновик выжимки: его можно дописать или переписать."
        :disabled="digesting || appending"
      />
      <div class="memory-actions">
        <button
          class="memory-append"
          type="button"
          :disabled="digesting || appending || !digest.trim()"
          @click="appendDigest"
        >
          {{ appending ? "Дописываю…" : "Дописать в CLAUDE.md" }}
        </button>
        <span class="memory-hint">Раздел допишется с датой и названием сессии</span>
      </div>
      <p v-if="digestError" class="memory-error" role="alert">{{ digestError }}</p>
    </section>
  </div>
</template>

<style scoped>
.memory-editor {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

.memory-files {
  display: flex;
  gap: 4px;
  flex-wrap: wrap;
}

.memory-file-tab {
  padding: 5px 10px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: transparent;
  color: var(--text-dim);
  font-size: 12px;
}

.memory-file-tab:hover {
  color: var(--text);
  background: var(--hover);
}

.memory-file-tab.active {
  border-color: var(--accent-border);
  background: var(--accent-soft);
  color: var(--text);
}

.memory-file-tab:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 1px;
}

.memory-path {
  display: flex;
  align-items: baseline;
  gap: 8px;
  flex-wrap: wrap;
  margin: 0;
  font-size: 12px;
  color: var(--text-faint);
}

.memory-path-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--mono);
}

.memory-missing {
  color: var(--warning);
}

.memory-status {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  color: var(--text-faint);
  font-size: 12px;
}

.memory-spinner {
  animation: memory-spin 1.5s linear infinite;
}

@keyframes memory-spin {
  to {
    transform: rotate(360deg);
  }
}

.memory-text {
  width: 100%;
  box-sizing: border-box;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  color: var(--text);
  font-family: var(--mono);
  font-size: 13px;
  line-height: 1.45;
  resize: vertical;
}

.memory-text:focus-visible {
  outline: none;
  border-color: var(--accent-border);
  box-shadow: 0 0 0 2px var(--accent-soft);
}

.memory-text::placeholder {
  color: var(--text-faint);
}

.memory-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.memory-save,
.memory-append,
.memory-digest-build {
  min-height: 30px;
  padding: 5px 12px;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: transparent;
  color: var(--text-dim);
  font-size: 13px;
}

.memory-save,
.memory-append {
  border-color: var(--accent-fill);
  background: var(--accent-fill);
  color: var(--on-accent);
}

.memory-save:hover:not(:disabled),
.memory-append:hover:not(:disabled) {
  filter: brightness(1.08);
}

.memory-digest-build:hover:not(:disabled) {
  color: var(--text);
  background: var(--hover);
  border-color: var(--border-strong);
}

.memory-save:disabled,
.memory-append:disabled,
.memory-digest-build:disabled {
  opacity: 0.55;
}

.memory-hint {
  color: var(--text-faint);
  font-size: 12px;
  line-height: 1.35;
}

.memory-notice {
  margin: 0;
  color: var(--green);
  font-size: 12px;
}

.memory-error {
  margin: 0;
  color: var(--danger);
  font-size: 12px;
  line-height: 1.4;
  word-break: break-word;
}

.memory-digest {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-top: 10px;
  border-top: 1px solid var(--border);
}

.memory-digest-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.memory-digest-title {
  color: var(--text);
  font-size: 13px;
  font-weight: 600;
}

.memory-digest-hint {
  margin: 0;
  color: var(--text-faint);
  font-size: 12px;
  line-height: 1.4;
}

.memory-progress {
  position: relative;
  height: 4px;
  overflow: hidden;
  border-radius: 999px;
  background: var(--border);
}

.memory-progress-fill {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 38%;
  border-radius: inherit;
  background: var(--accent);
  animation: memory-progress-slide 1.25s ease-in-out infinite;
}

@keyframes memory-progress-slide {
  0% {
    transform: translateX(-110%);
  }
  100% {
    transform: translateX(265%);
  }
}

@media (max-width: 720px) {
  .memory-file-tab {
    min-height: 42px;
    padding: 8px 12px;
    font-size: 13px;
  }

  .memory-text {
    font-size: 16px;
  }

  .memory-save,
  .memory-append,
  .memory-digest-build {
    min-height: 42px;
    padding: 8px 14px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .memory-spinner,
  .memory-progress-fill {
    animation: none;
  }

  .memory-progress-fill {
    width: 40%;
  }
}
</style>
