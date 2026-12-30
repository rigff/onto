<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from "vue";

import { describeError } from "../../lib/api/call";
import { useCommitMessageGeneration } from "../../lib/composables/useCommitMessageGeneration";
import { useFocusTrap } from "../../lib/composables/useFocusTrap";
import { plural } from "../../lib/modules/activity-summary";
import { groupGitChanges } from "../../lib/modules/git-change-groups";
import { registerOverlay } from "../../lib/modules/overlay-stack";
import type { TooltipContent } from "../../lib/modules/tooltip";
import { vTooltip } from "../../lib/modules/tooltip-directive";
import {
  buildCommitDraft,
  changedSessionFiles,
  commitSelectedChanges,
  gitChangeKindShortLabel,
  gitPathForSessionFile,
  gitPathKey,
  gitStatusFor,
  hasGitHead,
  sessionEditedFiles,
  type SessionCommitFile,
} from "../../lib/modules/session-git";
import type { SessionTab } from "../../lib/types";
import Icon from "../ui/Icon.vue";

/** Подтверждение коммита: выбор любых файлов рабочего дерева (файлы сессии
 *  отмечены заранее), сообщение с генерацией по выбранному и amend. */
const props = defineProps<{ tab: SessionTab }>();
const emit = defineEmits<{ close: []; committed: [summary: string] }>();

const dialogElement = ref<HTMLElement | null>(null);
const busy = ref(false);
const error = ref<string | null>(null);
const amend = ref(false);
const hasHead = ref(true);
useFocusTrap(dialogElement, { initialSelector: ".commit-message" });
let disposeOverlay: (() => void) | null = null;
onMounted(() => {
  disposeOverlay = registerOverlay(requestClose);
  void hasGitHead(props.tab.cwd)
    .then((value) => {
      hasHead.value = value;
    })
    .catch(() => {
      hasHead.value = true;
    });
});
onBeforeUnmount(() => disposeOverlay?.());

const status = computed(() => gitStatusFor(props.tab.cwd));
const changes = computed(() => status.value?.changes ?? []);
const keyOf = (path: string): string => gitPathKey(path, props.tab.cwd);

const sessionChanged = computed(() => changedSessionFiles(props.tab, status.value));
const sessionKeys = computed(
  () =>
    new Set(
      sessionChanged.value.map((file) => keyOf(gitPathForSessionFile(file.path, status.value))),
    ),
);
const selected = reactive(new Set<string>());
for (const change of changes.value) {
  if (sessionKeys.value.has(keyOf(change.path))) selected.add(keyOf(change.path));
}

const selectedChanges = computed(() =>
  changes.value.filter((change) => selected.has(keyOf(change.path))),
);
const groups = computed(() =>
  groupGitChanges(changes.value, (path) => sessionKeys.value.has(keyOf(path))),
);
const allSelected = computed(
  () => changes.value.length > 0 && selectedChanges.value.length === changes.value.length,
);
const missing = computed(() => {
  const stagedKeys = new Set(sessionChanged.value.map((file) => file.key));
  return sessionEditedFiles(props.tab).filter((file) => !stagedKeys.has(file.key));
});
const selectedLabel = computed(
  () => `${selectedChanges.value.length} ${plural(selectedChanges.value.length, "файл", "файла", "файлов")}`,
);
const message = ref(
  buildCommitDraft(
    props.tab,
    sessionChanged.value.map((file) => file.path),
  ),
);
const stagedFiles = computed<SessionCommitFile[]>(() =>
  selectedChanges.value.map((change) => ({
    key: change.path,
    path: change.path,
    kind: change.kind,
  })),
);
const {
  generating,
  error: generationError,
  progressLabel,
  generate,
} = useCommitMessageGeneration({
  tab: () => props.tab,
  staged: () => stagedFiles.value,
  message,
  repoPrefix: () => status.value?.repoPrefix ?? "",
});
const displayError = computed(() => error.value ?? generationError.value);
const canSubmit = computed(
  () =>
    !busy.value &&
    !generating.value &&
    message.value.trim().length > 0 &&
    selectedChanges.value.length > 0,
);
const canGenerate = computed(() => !busy.value && !generating.value && stagedFiles.value.length > 0);

const busyNote = computed(() => {
  if (busy.value) return "Коммит выполняется: дождитесь конца";
  if (generating.value) return "Идет генерация сообщения: дождитесь конца";
  return null;
});
const generateTitle = computed<TooltipContent>(() => {
  if (generating.value) return { description: "Модель пишет сообщение коммита" };
  const note = busyNote.value;
  if (note) return { description: "Сгенерировать сообщение", note };
  if (selectedChanges.value.length === 0) {
    return { description: "Сгенерировать сообщение", note: "Отметьте хотя бы один файл" };
  }
  return { description: "Попросить модель написать сообщение по diff отмеченных файлов" };
});
const submitTitle = computed<TooltipContent>(() => {
  const description = amend.value ? "Дополнить последний коммит" : "Создать коммит из отмеченных файлов";
  const note = busyNote.value;
  if (note) return { description, note };
  if (selectedChanges.value.length === 0) return { description, note: "Отметьте файлы для коммита" };
  if (!message.value.trim()) return { description, note: "Введите сообщение коммита" };
  return { description };
});
const cancelTitle = computed<TooltipContent>(() => {
  const note = busyNote.value;
  return note ? { description: "Закрыть окно", note } : { description: "Закрыть без коммита" };
});
const selectAllTitle = computed(() => {
  if (busyNote.value) return busyNote.value;
  return allSelected.value ? "Снять отметки со всех файлов" : "Отметить все файлы";
});

function toggleFile(path: string): void {
  const key = keyOf(path);
  if (selected.has(key)) selected.delete(key);
  else selected.add(key);
}

function toggleAll(): void {
  if (allSelected.value) {
    selected.clear();
    return;
  }
  for (const change of changes.value) selected.add(keyOf(change.path));
}

function requestClose(): void {
  if (!busy.value && !generating.value) emit("close");
}

async function submit(): Promise<void> {
  if (!canSubmit.value) return;
  busy.value = true;
  error.value = null;
  try {
    const outcome = await commitSelectedChanges(
      props.tab.cwd,
      selectedChanges.value.map((change) => change.path),
      message.value,
      { amend: amend.value },
    );
    emit("committed", outcome.summary);
  } catch (caught) {
    error.value = describeError(caught);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <Transition name="overlay-dialog" appear>
    <div class="commit-backdrop" @click="requestClose">
      <div
        ref="dialogElement"
        class="commit-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="commit-dialog-title"
        @click.stop
      >
        <header class="commit-header">
          <div class="commit-heading">
            <h2 id="commit-dialog-title" class="commit-title">Закоммитить изменения</h2>
            <p class="commit-subtitle">
              В коммит попадут отмеченные файлы: {{ selectedLabel }}. Файлы сессии
              отмечены заранее, остальные изменения папки можно отметить вручную.
            </p>
          </div>
          <button
            class="commit-close"
            aria-label="Закрыть"
            v-tooltip="cancelTitle"
            :disabled="busy || generating"
            @click="requestClose"
          >
            <Icon name="x" :size="14" />
          </button>
        </header>

        <div class="commit-files" aria-label="Файлы коммита">
          <div class="commit-files-head">
            <span>Файлы коммита · {{ selectedLabel }}</span>
            <button
              v-if="changes.length > 0"
              class="commit-select-all"
              type="button"
              :disabled="busy || generating"
              v-tooltip="selectAllTitle"
              @click="toggleAll"
            >
              {{ allSelected ? "Снять все" : "Отметить все" }}
            </button>
          </div>
          <p v-if="changes.length === 0" class="commit-empty">
            В рабочем дереве нет изменений для коммита.
          </p>
          <div v-else class="commit-file-groups">
            <section v-for="group in groups" :key="group.key" class="commit-file-group">
              <h3 class="commit-file-group-title">{{ group.title }}</h3>
              <ul class="commit-file-list">
                <li v-for="change in group.changes" :key="change.path">
                  <label class="commit-file">
                    <input
                      class="commit-file-check"
                      type="checkbox"
                      :checked="selected.has(keyOf(change.path))"
                      :disabled="busy || generating"
                      v-tooltip="busyNote"
                      @change="toggleFile(change.path)"
                    />
                    <span class="commit-file-path" v-tooltip="change.path">{{ change.path }}</span>
                    <span class="commit-file-kind" :class="`change-kind-${change.kind}`">
                      {{ gitChangeKindShortLabel(change.kind) }}
                    </span>
                  </label>
                </li>
              </ul>
            </section>
          </div>
          <p v-if="missing.length > 0" class="commit-missing">
            Файлы сессии без изменений в дереве: {{ missing.map((file) => file.path).join(", ") }}
          </p>
        </div>

        <div class="commit-label-row">
          <label class="commit-label" for="commit-message-input">Сообщение коммита</label>
          <button
            class="commit-generate"
            type="button"
            :disabled="!canGenerate"
            v-tooltip="generateTitle"
            @click="generate"
          >
            <Icon
              class="row-icon"
              :class="{ spinning: generating }"
              :name="generating ? 'refresh' : 'sparkles'"
              :size="12"
            />
            <span>{{ generating ? "Генерирую..." : "Сгенерировать" }}</span>
          </button>
        </div>
        <div v-if="generating" class="commit-progress-wrap">
          <div class="commit-progress" role="progressbar" aria-label="Генерация сообщения коммита">
            <span class="commit-progress-fill" />
          </div>
          <span class="commit-progress-label">{{ progressLabel }}</span>
        </div>
        <textarea
          id="commit-message-input"
          v-model="message"
          class="commit-message"
          rows="6"
          :disabled="busy || generating"
          v-tooltip="busyNote"
          spellcheck="false"
        />
        <p class="commit-hint">
          Черновик собран из названия сессии и списка файлов. «Сгенерировать» попросит модель
          написать сообщение по изменениям; поле можно править свободно: в коммит уйдет то, что в нем.
        </p>
        <label class="commit-amend" :class="{ disabled: !hasHead || busy || generating }">
          <input
            v-model="amend"
            class="commit-amend-check"
            type="checkbox"
            :disabled="busy || generating || !hasHead"
          />
          <span class="commit-amend-text">
            <span class="commit-amend-title">Дополнить последний коммит (amend)</span>
            <span class="commit-amend-hint">
              {{
                hasHead
                  ? "Перепишет последний коммит выбранными файлами и сообщением: не используйте для уже отправленных коммитов"
                  : "В репозитории еще нет коммитов: дополнить нечего"
              }}
            </span>
          </span>
        </label>
        <p v-if="displayError" class="commit-error" role="alert">{{ displayError }}</p>

        <div class="commit-actions">
          <button
            class="commit-cancel"
            :disabled="busy || generating"
            v-tooltip="cancelTitle"
            @click="requestClose"
          >
            Отмена
          </button>
          <button class="commit-submit" :disabled="!canSubmit" v-tooltip="submitTitle" @click="submit">
            {{ busy ? "Коммитим..." : amend ? "Дополнить коммит" : "Закоммитить" }}
          </button>
        </div>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.commit-backdrop {
  position: fixed;
  inset: 0;
  z-index: 90;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--backdrop);
}

.commit-dialog {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 500px;
  max-width: calc(var(--viewport-w, 100vw) - 40px);
  max-height: calc(var(--viewport-h, 100vh) - 40px);
  overflow-y: auto;
  padding: 16px 18px;
  background: var(--glass-panel);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  box-shadow: var(--shadow);
}

.commit-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.commit-heading {
  min-width: 0;
}

.commit-title {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  color: var(--text);
  font-size: 20px;
  font-weight: 700;
}

.commit-subtitle {
  margin: 6px 0 0;
  color: var(--text-dim);
  font-size: 12px;
  line-height: 1.45;
}

.commit-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 28px;
  height: 28px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-faint);
  transition:
    color 0.12s ease,
    background-color 0.12s ease;
}

.commit-close:hover:not(:disabled) {
  color: var(--text);
  background: var(--hover);
}

.commit-close:disabled {
  opacity: 0.45;
}

.commit-files {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.commit-empty,
.commit-missing {
  margin: 0;
  color: var(--text-faint);
  font-size: 12px;
  line-height: 1.4;
}

.commit-hint {
  margin: -2px 0 0;
  color: var(--text-faint);
  font-size: 12px;
  line-height: 1.35;
}

.commit-files-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  color: var(--text-dim);
  font-size: 12px;
  font-weight: 600;
}

.commit-select-all {
  padding: 1px 6px;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--accent);
  font-size: 11px;
  font-weight: 500;
}

.commit-select-all:hover:not(:disabled) {
  background: var(--accent-soft);
}

.commit-select-all:disabled {
  opacity: 0.5;
}

.commit-file-groups {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 6px 8px;
  max-height: 208px;
  overflow-y: auto;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
}

.commit-file-group {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.commit-file-group-title {
  margin: 0;
  color: var(--text-faint);
  font-size: 11px;
  font-weight: 600;
}

.commit-file-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.commit-file {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding: 2px 4px;
  border-radius: 5px;
  color: var(--text-dim);
  font-family: var(--mono);
  font-size: 12px;
  cursor: pointer;
}

.commit-file:hover {
  background: var(--hover);
  color: var(--text);
}

.commit-file-check,
.commit-amend-check {
  flex-shrink: 0;
  width: 14px;
  height: 14px;
  margin: 0;
  accent-color: var(--accent);
  cursor: pointer;
}

.commit-amend {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 7px 9px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  cursor: pointer;
}

.commit-amend.disabled {
  opacity: 0.6;
  cursor: default;
}

.commit-amend-check {
  margin-top: 2px;
}

.commit-amend-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.commit-amend-title {
  color: var(--text-dim);
  font-size: 12px;
  font-weight: 600;
}

.commit-amend-hint {
  color: var(--text-faint);
  font-size: 11px;
  line-height: 1.35;
}

.commit-file-icon {
  flex-shrink: 0;
  color: var(--text-faint);
}

.commit-file-path {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.commit-file-kind {
  flex-shrink: 0;
  font-family: var(--font);
  font-size: 11px;
  font-weight: 500;
}

.commit-label-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: 2px;
}

.commit-label {
  color: var(--text-dim);
  font-size: 12px;
  font-weight: 600;
}

.commit-generate {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-height: 26px;
  padding: 3px 9px;
  border: 1px solid var(--accent-border);
  border-radius: 7px;
  background: var(--accent-soft);
  color: var(--accent);
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
  transition:
    background-color 0.12s ease,
    border-color 0.12s ease,
    color 0.12s ease;
}

.commit-generate:hover:not(:disabled) {
  background: var(--hover);
  border-color: var(--accent);
}

.commit-generate:disabled {
  opacity: 0.55;
}

.commit-generate .spinning {
  animation: commit-spin 0.8s linear infinite;
}

@keyframes commit-spin {
  to {
    transform: rotate(360deg);
  }
}

.commit-progress-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  margin-top: -2px;
}

.commit-progress {
  position: relative;
  flex: 1;
  height: 4px;
  overflow: hidden;
  border-radius: 999px;
  background: var(--border);
}

.commit-progress-fill {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 38%;
  border-radius: inherit;
  background: var(--accent);
  animation: commit-progress-slide 1.25s ease-in-out infinite;
}

@keyframes commit-progress-slide {
  0% {
    transform: translateX(-110%);
  }
  100% {
    transform: translateX(265%);
  }
}

.commit-progress-label {
  flex-shrink: 0;
  color: var(--text-faint);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.commit-message {
  width: 100%;
  box-sizing: border-box;
  min-height: 104px;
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

.commit-message:focus-visible {
  outline: none;
  border-color: var(--accent-border);
  box-shadow: 0 0 0 2px var(--accent-soft);
}

.commit-message:disabled {
  opacity: 0.6;
}

.commit-error {
  margin: 0;
  color: var(--danger);
  font-size: 12px;
  line-height: 1.4;
  white-space: pre-wrap;
  word-break: break-word;
}

.commit-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 6px;
}

.commit-cancel {
  padding: 7px 14px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: transparent;
  color: var(--text-dim);
}

.commit-cancel:hover:not(:disabled) {
  color: var(--text);
  background: var(--hover);
}

.commit-submit {
  padding: 7px 16px;
  border: 1px solid var(--accent-fill);
  border-radius: 6px;
  background: var(--accent-fill);
  color: var(--on-accent);
}

.commit-submit:hover:not(:disabled) {
  filter: brightness(1.08);
}

.commit-submit:disabled,
.commit-cancel:disabled {
  opacity: 0.55;
}

@media (max-width: 720px) {
  .commit-backdrop {
    align-items: flex-end;
  }

  .commit-dialog {
    width: 100%;
    max-width: 100%;
    max-height: calc(var(--viewport-h, 100vh) * 92 / 100);
    padding: 14px 14px calc(14px + env(safe-area-inset-bottom));
    border-radius: 16px 16px 0 0;
  }

  .commit-title {
    font-size: 18px;
  }

  .commit-file-check,
  .commit-amend-check {
    width: 18px;
    height: 18px;
  }

  .commit-select-all {
    min-height: 36px;
    padding: 4px 10px;
    font-size: 12px;
  }

  .commit-subtitle,
  .commit-label,
  .commit-empty,
  .commit-missing,
  .commit-hint,
  .commit-error {
    font-size: 13px;
  }

  .commit-close {
    width: 42px;
    height: 42px;
  }

  .commit-generate {
    min-height: 44px;
    padding: 10px 14px;
    font-size: 14px;
    border-radius: 10px;
  }

  .commit-progress-label {
    font-size: 12px;
  }

  .commit-file {
    font-size: 13px;
    min-height: 24px;
  }

  .commit-message {
    font-size: 16px;
  }

  .commit-actions {
    gap: 10px;
  }

  .commit-cancel,
  .commit-submit {
    flex: 1;
    min-height: 44px;
    padding: 10px 16px;
    font-size: 14px;
    border-radius: 10px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .commit-generate {
    transition: none;
  }

  .commit-generate .spinning,
  .commit-progress-fill {
    animation: none;
  }

  .commit-progress-fill {
    width: 40%;
  }
}
</style>
