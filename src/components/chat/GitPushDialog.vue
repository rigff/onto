<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";

import { describeError } from "../../lib/api/call";
import { useFocusTrap } from "../../lib/composables/useFocusTrap";
import {
  addGitRemote,
  pushGitBranch,
  readGitRemotes,
} from "../../lib/modules/git-sync";
import { registerOverlay } from "../../lib/modules/overlay-stack";
import { vTooltip } from "../../lib/modules/tooltip-directive";
import Icon from "../ui/Icon.vue";

/** Подтверждение пуша: обычная отправка ветки, публикация без upstream
 *  (с выбором или добавлением remote) или force push (--force-with-lease). */
const props = defineProps<{
  cwd: string;
  branch: string;
  upstream: string;
  ahead: number;
  behind: number;
}>();
const emit = defineEmits<{ close: []; pushed: [summary: string] }>();

const dialogElement = ref<HTMLElement | null>(null);
const busy = ref(false);
const error = ref<string | null>(null);
const forceChecked = ref(false);
const diverged = computed(() => props.behind > 0 && props.ahead > 0);
const remotes = ref<string[]>([]);
const remotesLoaded = ref(false);
const remoteChoice = ref("");
const newRemoteName = ref("origin");
const newRemoteUrl = ref("");
const addingRemote = ref(false);
useFocusTrap(dialogElement, {
  initialSelector: diverged.value ? ".git-push-force-input" : ".git-push-submit",
});
let disposeOverlay: (() => void) | null = null;
onMounted(() => {
  disposeOverlay = registerOverlay(requestClose);
  if (!hasUpstream.value) void loadRemotes();
});
onBeforeUnmount(() => disposeOverlay?.());

const hasUpstream = computed(() => Boolean(props.upstream.trim()));

async function loadRemotes(): Promise<void> {
  try {
    remotes.value = await readGitRemotes(props.cwd);
  } catch {
    remotes.value = [];
  } finally {
    remotesLoaded.value = true;
  }
  const preferred = remotes.value.includes("origin") ? "origin" : (remotes.value[0] ?? "");
  if (!remotes.value.includes(remoteChoice.value)) remoteChoice.value = preferred;
}

async function addRemote(): Promise<void> {
  if (addingRemote.value) return;
  addingRemote.value = true;
  error.value = null;
  try {
    await addGitRemote(props.cwd, newRemoteName.value, newRemoteUrl.value);
    const addedName = newRemoteName.value.trim();
    newRemoteUrl.value = "";
    await loadRemotes();
    if (remotes.value.includes(addedName)) remoteChoice.value = addedName;
  } catch (caught) {
    error.value = describeError(caught);
  } finally {
    addingRemote.value = false;
  }
}

const title = computed(() => (diverged.value ? "Ветка разошлась с remote" : "Отправить ветку"));

const subtitle = computed(() => {
  if (diverged.value) {
    return `Ветка ${props.branch} разошлась с ${props.upstream}: впереди ${props.ahead}, позади ${props.behind}. Обычный push отклонится.`;
  }
  if (!hasUpstream.value) {
    return remoteChoice.value
      ? `Ветка ${props.branch} будет опубликована в ${remoteChoice.value}: upstream создастся при первой отправке.`
      : `У репозитория нет remote: добавьте адрес, чтобы опубликовать ветку ${props.branch}.`;
  }
  return `Ветка ${props.branch} будет отправлена в ${props.upstream}. Коммитов к отправке: ${props.ahead}.`;
});

const submitDisabled = computed(
  () =>
    busy.value ||
    (diverged.value && !forceChecked.value) ||
    (!hasUpstream.value && !remoteChoice.value),
);

const submitTitle = computed(() => {
  if (busy.value) return "Отправляю ветку...";
  if (diverged.value && !forceChecked.value) {
    return "Отметьте Force push, чтобы перезаписать удаленную ветку";
  }
  if (!hasUpstream.value && !remoteChoice.value) {
    return "Добавьте remote, чтобы было куда отправить ветку";
  }
  if (diverged.value) return "Перезаписать удаленную ветку (git push --force-with-lease)";
  if (hasUpstream.value) return `Отправить ветку в ${props.upstream}`;
  return `Опубликовать ветку в ${remoteChoice.value} и создать upstream`;
});

const remoteButtonTitle = computed(() => {
  if (busy.value || addingRemote.value) return "Дождитесь конца операции";
  if (!newRemoteName.value.trim()) return "Введите имя remote, например origin";
  if (!newRemoteUrl.value.trim()) return "Введите адрес remote (URL или git@...)";
  return "Добавить remote в репозиторий (git remote add)";
});

function requestClose(): void {
  if (!busy.value) emit("close");
}

async function submit(): Promise<void> {
  if (submitDisabled.value) return;
  busy.value = true;
  error.value = null;
  try {
    const summary = await pushGitBranch(props.cwd, props.branch, props.upstream, {
      force: diverged.value && forceChecked.value,
      remote: hasUpstream.value ? undefined : remoteChoice.value,
    });
    emit("pushed", summary);
  } catch (caught) {
    error.value = describeError(caught);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <Transition name="overlay-dialog" appear>
    <div class="git-push-backdrop" @click="requestClose">
      <div
        ref="dialogElement"
        class="git-push-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="git-push-title"
        @click.stop
      >
        <header class="git-push-header">
          <div class="git-push-heading">
            <h2 id="git-push-title" class="git-push-title">{{ title }}</h2>
            <p class="git-push-subtitle">{{ subtitle }}</p>
          </div>
          <button
            class="git-push-close"
            type="button"
            aria-label="Закрыть"
            v-tooltip="busy ? 'Идет отправка: дождитесь конца' : 'Закрыть'"
            :disabled="busy"
            @click="requestClose"
          >
            <Icon name="x" :size="14" />
          </button>
        </header>
        <div v-if="!hasUpstream && remotesLoaded" class="git-push-remote-block">
          <label v-if="remotes.length > 0" class="git-push-remote-row">
            <span class="git-push-remote-label">Куда публиковать</span>
            <select
              v-model="remoteChoice"
              class="git-push-remote"
              :disabled="busy"
              v-tooltip="busy ? 'Идет отправка: дождитесь конца' : 'Remote, куда публикуется ветка'"
            >
              <option v-for="remote in remotes" :key="remote" :value="remote">{{ remote }}</option>
            </select>
          </label>
          <div v-else class="git-push-remote-add">
            <p class="git-push-remote-hint">Нет ни одного remote: укажите имя и адрес репозитория.</p>
            <div class="git-push-remote-fields">
              <input
                v-model="newRemoteName"
                class="git-push-remote-input name"
                type="text"
                placeholder="origin"
                aria-label="Имя remote"
                autocomplete="off"
                spellcheck="false"
                :disabled="busy || addingRemote"
                v-tooltip="busy || addingRemote ? 'Дождитесь конца операции' : null"
              />
              <input
                v-model="newRemoteUrl"
                class="git-push-remote-input url"
                type="text"
                placeholder="git@github.com:user/repo.git"
                aria-label="Адрес remote"
                autocomplete="off"
                spellcheck="false"
                :disabled="busy || addingRemote"
                v-tooltip="busy || addingRemote ? 'Дождитесь конца операции' : null"
              />
              <button
                class="git-push-remote-btn"
                type="button"
                :disabled="busy || addingRemote || !newRemoteName.trim() || !newRemoteUrl.trim()"
                v-tooltip="remoteButtonTitle"
                @click="addRemote"
              >
                {{ addingRemote ? "Добавляю..." : "Добавить" }}
              </button>
            </div>
          </div>
        </div>
        <div v-if="diverged" class="git-push-force">
          <label class="git-push-force-toggle">
            <input
              v-model="forceChecked"
              class="git-push-force-input"
              type="checkbox"
              :disabled="busy"
              v-tooltip="busy ? 'Идет отправка: дождитесь конца' : null"
            />
            <span class="git-push-force-title">
              Force push <code>--force-with-lease</code>
            </span>
          </label>
          <p class="git-push-force-hint">
            Перезапишет удаленную ветку локальной историей. Защита не даст потерять чужие
            коммиты, если remote успел измениться.
          </p>
        </div>
        <p v-if="error" class="git-push-error" role="alert">{{ error }}</p>
        <div class="git-push-actions">
          <button
            class="git-push-cancel"
            type="button"
            :disabled="busy"
            v-tooltip="busy ? 'Идет отправка: дождитесь конца' : 'Закрыть без отправки'"
            @click="requestClose"
          >
            Отмена
          </button>
          <button
            class="git-push-submit"
            :class="{ force: diverged }"
            type="button"
            :disabled="submitDisabled"
            v-tooltip="submitTitle"
            @click="submit"
          >
            {{ busy ? "Отправляю..." : diverged ? "Force push" : "Отправить" }}
          </button>
        </div>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.git-push-backdrop {
  position: fixed;
  inset: 0;
  z-index: 90;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--backdrop);
}

.git-push-dialog {
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: 460px;
  max-width: calc(var(--viewport-w, 100vw) - 40px);
  padding: 16px 18px;
  background: var(--glass-panel);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  box-shadow: var(--shadow);
}

.git-push-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.git-push-heading {
  min-width: 0;
}

.git-push-title {
  margin: 0;
  color: var(--text);
  font-size: 18px;
  font-weight: 700;
}

.git-push-subtitle {
  margin: 6px 0 0;
  color: var(--text-dim);
  font-size: 12px;
  line-height: 1.5;
}

.git-push-force {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px 10px;
  border: 1px solid var(--danger);
  border-radius: 8px;
  background: var(--danger-soft);
}

.git-push-remote-block {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
}

.git-push-remote-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.git-push-remote-label {
  color: var(--text-dim);
  font-size: 12px;
}

.git-push-remote {
  flex: 1;
  min-width: 0;
  height: 28px;
  padding: 0 8px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface-high);
  color: var(--text);
  font-family: var(--mono);
  font-size: 12px;
}

.git-push-remote-hint {
  margin: 0;
  color: var(--text-dim);
  font-size: 12px;
  line-height: 1.4;
}

.git-push-remote-fields {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.git-push-remote-input {
  height: 28px;
  min-width: 0;
  padding: 0 8px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface-high);
  color: var(--text);
  font-family: var(--mono);
  font-size: 12px;
}

.git-push-remote-input.name {
  width: 96px;
}

.git-push-remote-input.url {
  flex: 1;
  min-width: 150px;
}

.git-push-remote-input:focus,
.git-push-remote:focus {
  outline: none;
  border-color: var(--accent-border);
  box-shadow: 0 0 0 2px var(--accent-soft);
}

.git-push-remote-btn {
  height: 28px;
  padding: 0 10px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: transparent;
  color: var(--text-dim);
  font-size: 12px;
  white-space: nowrap;
}

.git-push-remote-btn:hover:not(:disabled) {
  color: var(--text);
  background: var(--hover);
  border-color: var(--border-strong);
}

.git-push-remote-btn:disabled {
  opacity: 0.55;
}

.git-push-force-toggle {
  display: flex;
  align-items: center;
  gap: 7px;
  cursor: pointer;
}

.git-push-force-input {
  width: 14px;
  height: 14px;
  margin: 0;
  accent-color: var(--danger);
  cursor: pointer;
}

.git-push-force-title {
  color: var(--text);
  font-size: 12px;
  font-weight: 600;
}

.git-push-force-title code {
  color: var(--text-dim);
  font-family: var(--mono);
  font-size: 11px;
  font-weight: 400;
}

.git-push-force-hint {
  margin: 0;
  color: var(--text-dim);
  font-size: 11.5px;
  line-height: 1.4;
}

.git-push-close {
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

.git-push-close:hover:not(:disabled) {
  color: var(--text);
  background: var(--hover);
}

.git-push-close:disabled {
  opacity: 0.45;
}

.git-push-error {
  margin: 0;
  color: var(--danger);
  font-size: 12px;
  line-height: 1.4;
  white-space: pre-wrap;
  word-break: break-word;
}

.git-push-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 4px;
}

.git-push-cancel {
  padding: 7px 14px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: transparent;
  color: var(--text-dim);
}

.git-push-cancel:hover:not(:disabled) {
  color: var(--text);
  background: var(--hover);
}

.git-push-submit {
  padding: 7px 16px;
  border: 1px solid var(--accent-fill);
  border-radius: 6px;
  background: var(--accent-fill);
  color: var(--on-accent);
}

.git-push-submit.force {
  border-color: var(--danger);
  background: var(--danger);
  color: var(--bg-solid);
}

.git-push-submit:hover:not(:disabled) {
  filter: brightness(1.08);
}

.git-push-submit:disabled,
.git-push-cancel:disabled {
  opacity: 0.55;
}

@media (max-width: 720px) {
  .git-push-backdrop {
    align-items: flex-end;
  }

  .git-push-dialog {
    width: 100%;
    max-width: 100%;
    padding: 14px 14px calc(14px + env(safe-area-inset-bottom));
    border-radius: 16px 16px 0 0;
  }

  .git-push-title {
    font-size: 18px;
  }

  .git-push-subtitle {
    font-size: 13px;
  }

  .git-push-force-title {
    font-size: 13px;
  }

  .git-push-force-hint {
    font-size: 12px;
  }

  .git-push-force-toggle {
    min-height: 42px;
  }

  .git-push-force-input {
    width: 18px;
    height: 18px;
  }

  .git-push-close {
    width: 42px;
    height: 42px;
  }

  .git-push-actions {
    gap: 10px;
  }

  .git-push-cancel,
  .git-push-submit {
    flex: 1;
    min-height: 44px;
    padding: 10px 16px;
    font-size: 14px;
    border-radius: 10px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .git-push-close {
    transition: none;
  }
}
</style>
