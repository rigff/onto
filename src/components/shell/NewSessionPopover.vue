<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import { open } from "@tauri-apps/plugin-dialog";

import { isTauri } from "../../lib/api/transport";
import { useFocusTrap } from "../../lib/composables/useFocusTrap";
import { loadHomeDir } from "../../lib/modules/home-dir";
import { registerOverlay } from "../../lib/modules/overlay-stack";
import {
  createSession,
  LAST_NEW_SESSION_CWD_KEY,
  newSessionDialogOpen,
  recentSessions,
} from "../../lib/modules/session-manager";
import { focusComposer } from "../../lib/modules/ui-focus";
import DirectoryPickerDialog from "./DirectoryPickerDialog.vue";

const cwd = ref(localStorage.getItem(LAST_NEW_SESSION_CWD_KEY) ?? "");
/** Диалог выбора папки в браузере: список каталогов отдает сервер. */
const pickerOpen = ref(false);
const inputElement = ref<HTMLInputElement | null>(null);
const popoverElement = ref<HTMLElement | null>(null);
// Поповер перекрывает фон модальной шторкой: Tab ходит по его полям и
// кнопкам, а после закрытия фокус возвращается на кнопку «+».
useFocusTrap(popoverElement, { initialSelector: ".cwd-input" });
/** Позиция считается от кнопки «+»: поповер раскрывается под ней, а не у
 *  правого края окна. */
const position = ref<{ top: string; left: string }>({ top: "44px", left: "12px" });

function close(): void {
  newSessionDialogOpen.value = false;
}

function placeNearTrigger(): void {
  const trigger = document.querySelector<HTMLElement>(".tabs-bar .new-tab");
  const rect = trigger?.getBoundingClientRect();
  // При масштабе интерфейса (CSS zoom) координаты окна и стили слоя в разных
  // единицах: переводим замер кнопки в CSS-пиксели слоя, иначе поповер уезжает.
  const zoom = Number(document.documentElement.style.getPropertyValue("zoom")) || 1;
  const viewportWidth = window.innerWidth / zoom;
  const width = Math.min(420, viewportWidth - 24);
  const top = rect ? rect.bottom / zoom + 8 : 44;
  const rawLeft = rect ? rect.right / zoom - width : viewportWidth - width - 12;
  const left = Math.min(Math.max(12, rawLeft), Math.max(12, viewportWidth - width - 12));
  position.value = { top: `${top}px`, left: `${left}px` };
}

// Поповер - верхний оверлей: Esc и клик по фону закрывают его.
let disposeOverlay: (() => void) | null = null;
onMounted(async () => {
  disposeOverlay = registerOverlay(close);
  placeNearTrigger();
  // Без сохраненного каталога подставляем домашний: подходит для обеих ОС.
  if (!cwd.value) cwd.value = await loadHomeDir();
  await nextTick();
  inputElement.value?.focus();
});
onBeforeUnmount(() => disposeOverlay?.());

/** Недавние рабочие каталоги: на телефоне путь с клавиатуры не набрать. */
const recentCwds = computed(() => {
  const unique = new Set<string>();
  for (const session of recentSessions.value) {
    if (session.cwd) unique.add(session.cwd);
    if (unique.size >= 4) break;
  }
  return [...unique];
});

async function pickFolder(): Promise<void> {
  if (!isTauri()) {
    pickerOpen.value = true;
    return;
  }
  const selected = await open({ directory: true, defaultPath: cwd.value || undefined });
  if (typeof selected === "string") {
    cwd.value = selected;
  }
}

function applyPickedPath(path: string): void {
  cwd.value = path;
  pickerOpen.value = false;
}

async function create(): Promise<void> {
  const trimmed = cwd.value.trim();
  if (!trimmed) return;
  await createSession(trimmed);
  // Сразу можно печатать первое сообщение, не кликая в поле ввода.
  focusComposer();
}
</script>

<template>
  <!-- Один корень для перехода появления/исчезновения: слой растянут на окно,
       но сам событий не ловит - фон и поповер кликабельны по отдельности. -->
  <div class="popover-layer">
    <div class="popover-backdrop" @click="close" />
    <div ref="popoverElement" class="popover" role="dialog" aria-modal="true" aria-label="Новая сессия" :style="position">
      <p class="popover-title">Новая сессия</p>
      <p class="popover-label">Рабочий каталог Claude Code</p>
      <div class="cwd-row">
        <input
          ref="inputElement"
          v-model="cwd"
          class="cwd-input"
          placeholder="Путь к папке проекта"
          aria-label="Рабочий каталог"
          @keydown.enter="create"
        />
        <button class="browse" title="Выбрать папку" @click="pickFolder">Обзор</button>
      </div>
      <div v-if="recentCwds.length > 0" class="recent">
        <button
          v-for="path in recentCwds"
          :key="path"
          class="recent-item"
          :title="path"
          @click="cwd = path"
        >
          {{ path }}
        </button>
      </div>
      <div class="actions">
        <button class="cancel" @click="close">Отмена</button>
        <button class="create" :disabled="!cwd.trim()" @click="create">Создать</button>
      </div>
      <Transition name="overlay-dialog">
        <DirectoryPickerDialog
          v-if="pickerOpen"
          :initial-path="cwd"
          @select="applyPickedPath"
          @close="pickerOpen = false"
        />
      </Transition>
    </div>
  </div>
</template>

<style scoped>
.popover-layer {
  position: fixed;
  inset: 0;
  z-index: 10;
  pointer-events: none;
}

.popover-backdrop {
  position: absolute;
  inset: 0;
  pointer-events: auto;
}

.popover {
  position: absolute;
  width: min(420px, calc(100% - 24px));
  max-height: calc(100% - 60px);
  overflow-y: auto;
  padding: 14px;
  pointer-events: auto;
  background: var(--glass-panel);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  box-shadow: var(--shadow);
}

.popover-title {
  margin: 0 0 8px;
  font-size: 15px;
  color: var(--text);
}

.popover-label {
  margin: 0 0 6px;
  font-size: 12px;
  color: var(--text-faint);
}

.cwd-row {
  display: flex;
  gap: 8px;
}

.cwd-input {
  flex: 1;
  min-width: 0;
  padding: 8px 10px;
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 6px;
  outline: none;
}

.cwd-input:focus {
  border-color: var(--accent);
}

.browse {
  padding: 8px 12px;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 6px;
  color: var(--text-dim);
}

.recent {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 10px;
}

.recent-item {
  max-width: 100%;
  padding: 4px 9px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface-high);
  color: var(--text-dim);
  font-size: 12px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.recent-item:hover {
  border-color: var(--border-strong);
  color: var(--text);
}

.actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 12px;
}

.cancel {
  padding: 7px 14px;
  background: transparent;
  border: 1px solid var(--border);
  border-radius: 6px;
  color: var(--text-dim);
}

.create {
  padding: 7px 14px;
  background: var(--accent-soft);
  border: 1px solid var(--accent);
  border-radius: 6px;
  color: var(--accent);
}

.create:disabled {
  opacity: 0.5;
  cursor: default;
}

@media (max-width: 720px) {
  .popover {
    padding: 16px;
    border-radius: 16px;
  }

  .popover-title {
    margin-bottom: 10px;
    font-size: 17px;
  }

  .popover-label {
    font-size: 13px;
  }

  .cwd-row {
    gap: 6px;
  }

  .cwd-input {
    min-height: 46px;
    padding: 10px 12px;
    font-size: 16px;
  }

  .browse {
    min-height: 46px;
    padding: 10px 14px;
    font-size: 14px;
  }

  .recent {
    gap: 8px;
    margin-top: 12px;
  }

  .recent-item {
    min-height: 42px;
    padding: 9px 12px;
    font-size: 13px;
  }

  .actions {
    gap: 10px;
    margin-top: 14px;
  }

  .cancel,
  .create {
    min-height: 46px;
    padding: 10px 18px;
    font-size: 15px;
    border-radius: 10px;
  }
}
</style>
