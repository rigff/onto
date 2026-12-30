<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";

import { useMessageFileActions } from "../../lib/composables/useMessageFileActions";
import { plural } from "../../lib/modules/activity-summary";
import { isTauri } from "../../lib/api/transport";
import { isChatExpanded, rememberChatExpanded } from "../../lib/modules/chat-expanded";
import { useStableMessageKeys } from "../../lib/modules/chat-stable-keys";
import {
  filterMessageFiles,
  formatMessageFilesCount,
  type MessageFileEntry,
} from "../../lib/modules/message-files";
import {
  clearSelectedKeys,
  registerFileBlock,
  selectionKeys,
  setSelectedKeys,
  toggleSelectedKey,
} from "../../lib/modules/message-files-selection";
import { messageFilesSource, messageFilesView } from "../../lib/modules/message-files-settings";
import Icon from "../ui/Icon.vue";
import MessageFileItem from "./MessageFileItem.vue";
import MessageFilesToolbar from "./MessageFilesToolbar.vue";

const props = defineProps<{ files: MessageFileEntry[]; messageId: string }>();

const stableKey = useStableMessageKeys();
const expandKey = computed(() => stableKey("message-files", props.messageId));
const expanded = ref(isChatExpanded(expandKey.value));
const canReveal = isTauri();
const copyShortcut =
  typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘C" : "Ctrl+C";

function toggleExpanded(): void {
  expanded.value = !expanded.value;
  rememberChatExpanded(expandKey.value, expanded.value);
}

const visibleFiles = computed(() => filterMessageFiles(props.files, messageFilesSource.value));
const totalLabel = computed(() => {
  const total = props.files.length;
  if (messageFilesSource.value === "all" || visibleFiles.value.length === total) {
    return formatMessageFilesCount(total);
  }
  return `${visibleFiles.value.length} из ${formatMessageFilesCount(total)}`;
});

const selectedKeys = selectionKeys(props.messageId);
// Опорный файл для Shift-диапазона: последний, снятый обычным кликом.
let rangeAnchorKey: string | null = null;
// Смена фильтра источника сбрасывает выбор: иначе в копирование попали бы
// файлы, скрытые текущим фильтром. Пользователю честно говорим, сколько
// выбранных файлов стало скрыто.
watch(messageFilesSource, (source) => {
  rangeAnchorKey = null;
  const selectedBefore = selectedKeys.size;
  if (selectedBefore === 0) return;
  const previouslySelected = selectedFiles.value;
  clearSelectedKeys(props.messageId);
  const hiddenCount = selectedBefore - filterMessageFiles(previouslySelected, source).length;
  const hiddenLabel =
    hiddenCount > 0 ? `: скрыто ${hiddenCount} ${plural(hiddenCount, "файл", "файла", "файлов")}` : "";
  showNotice(`Выделение снято${hiddenLabel}`);
});
const selectedFiles = computed(() => props.files.filter((file) => selectedKeys.has(file.key)));
const selectedCount = computed(() => selectedFiles.value.length);
const allVisibleSelected = computed(
  () => visibleFiles.value.length > 0 && visibleFiles.value.every((file) => selectedKeys.has(file.key)),
);

/** Клик с Shift выделяет диапазон от опорного файла до кликнутого. */
function toggleFile(file: MessageFileEntry, shift = false): void {
  const visible = visibleFiles.value;
  if (shift && rangeAnchorKey) {
    const anchorIndex = visible.findIndex((item) => item.key === rangeAnchorKey);
    const targetIndex = visible.findIndex((item) => item.key === file.key);
    if (anchorIndex >= 0 && targetIndex >= 0) {
      const from = Math.min(anchorIndex, targetIndex);
      const to = Math.max(anchorIndex, targetIndex);
      setSelectedKeys(
        props.messageId,
        visible.slice(from, to + 1).map((item) => item.key),
      );
      return;
    }
  }
  toggleSelectedKey(props.messageId, file.key);
  rangeAnchorKey = file.key;
}

// Roving tabindex: один таб-стоп на список, стрелки ходят по файлам.
const sectionElement = ref<HTMLElement | null>(null);
const focusedKey = ref<string | null>(null);

watch(
  visibleFiles,
  (files) => {
    if (!focusedKey.value || !files.some((file) => file.key === focusedKey.value)) {
      focusedKey.value = files[0]?.key ?? null;
    }
  },
  { immediate: true },
);

function onFileFocus(key: string): void {
  focusedKey.value = key;
}

async function focusFileCheckbox(key: string): Promise<void> {
  focusedKey.value = key;
  await nextTick();
  const items = sectionElement.value?.querySelectorAll<HTMLElement>(".file-item") ?? [];
  for (const item of items) {
    if (item.dataset.fileKey === key) {
      item.querySelector<HTMLElement>(".file-check")?.focus();
      return;
    }
  }
}

/** Shift+стрелки тянут диапазон от опорного файла (или активного) до нового. */
function extendSelectionTo(targetKey: string): void {
  const visible = visibleFiles.value;
  const anchorKey = rangeAnchorKey ?? focusedKey.value ?? targetKey;
  const anchorIndex = visible.findIndex((item) => item.key === anchorKey);
  const targetIndex = visible.findIndex((item) => item.key === targetKey);
  if (anchorIndex < 0 || targetIndex < 0) return;
  rangeAnchorKey = anchorKey;
  const from = Math.min(anchorIndex, targetIndex);
  const to = Math.max(anchorIndex, targetIndex);
  setSelectedKeys(
    props.messageId,
    visible.slice(from, to + 1).map((item) => item.key),
  );
}

function navigateFiles(fromKey: string, navKey: string, shift: boolean): void {
  const visible = visibleFiles.value;
  const index = visible.findIndex((item) => item.key === fromKey);
  if (index < 0) return;
  let targetIndex = index;
  if (navKey === "ArrowDown") targetIndex = Math.min(visible.length - 1, index + 1);
  else if (navKey === "ArrowUp") targetIndex = Math.max(0, index - 1);
  else if (navKey === "Home") targetIndex = 0;
  else if (navKey === "End") targetIndex = visible.length - 1;
  const target = visible[targetIndex];
  if (!target) return;
  if (shift) extendSelectionTo(target.key);
  void focusFileCheckbox(target.key);
}

function toggleAllVisible(): void {
  if (visibleFiles.value.length === 0) return;
  if (allVisibleSelected.value) {
    clearSelectedKeys(props.messageId);
    return;
  }
  setSelectedKeys(props.messageId, [...selectedKeys, ...visibleFiles.value.map((file) => file.key)]);
}

function clearSelection(): void {
  clearSelectedKeys(props.messageId);
}

const {
  copiedKey,
  notice,
  showNotice,
  copySinglePath,
  copySelectedFiles,
  copySelectedPaths,
  revealFolder,
  openOnHost,
  openInEditor,
} = useMessageFileActions({
  canReveal,
  selectedPaths: () => selectedFiles.value.map((file) => file.absolutePath || file.path),
});

let unregisterBlock: (() => void) | undefined;
onMounted(() => {
  unregisterBlock = registerFileBlock({
    messageId: props.messageId,
    isOpen: () => expanded.value,
    copySelected: () => {
      void copySelectedFiles();
    },
  });
});
onBeforeUnmount(() => {
  unregisterBlock?.();
});
</script>

<template>
  <section ref="sectionElement" class="message-files" :data-message-id="messageId" aria-label="Файлы сообщения">
    <button class="files-header" :aria-expanded="expanded" @click="toggleExpanded">
      <Icon class="files-chevron" name="chevron" :size="12" :rotate="expanded ? 90 : 0" />
      <span class="files-title">{{ totalLabel }}</span>
      <span v-if="selectedCount > 0 && !expanded" class="files-selected-badge">выбрано {{ selectedCount }}</span>
    </button>
    <div class="files-body" :class="{ open: expanded }">
      <div class="files-body-inner" :inert="!expanded">
        <MessageFilesToolbar
          :selected-count="selectedCount"
          :visible-count="visibleFiles.length"
          :copy-shortcut="copyShortcut"
          :can-reveal="canReveal"
          :notice="notice"
          @copy-files="copySelectedFiles"
          @copy-paths="copySelectedPaths"
          @clear-selection="clearSelection"
          @select-all="toggleAllVisible"
        />
        <ul
          v-if="visibleFiles.length > 0"
          class="files-grid"
          :class="messageFilesView === 'list' ? 'files-list' : 'files-tiles'"
        >
          <MessageFileItem
            v-for="file in visibleFiles"
            :key="file.key"
            :file="file"
            :view="messageFilesView"
            :selected="selectedKeys.has(file.key)"
            :path-copied="copiedKey === file.key"
            :can-reveal="canReveal"
            :can-open="canReveal"
            :tabbable="focusedKey === file.key"
            :focused="focusedKey === file.key"
            @toggle="toggleFile(file, $event)"
            @focus-key="onFileFocus"
            @navigate="navigateFiles"
            @copy-path="copySinglePath(file)"
            @reveal="revealFolder(file)"
            @open="openOnHost(file)"
            @open-editor="openInEditor(file)"
          />
        </ul>
        <p v-else class="files-empty">В этом источнике файлов нет.</p>
      </div>
    </div>
  </section>
</template>

<style scoped>
.message-files {
  margin-top: 10px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-width: 100%;
}

.files-header {
  display: inline-flex;
  align-items: center;
  align-self: flex-start;
  gap: 6px;
  margin-left: -8px;
  padding: 3px 8px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-dim);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: color 0.15s ease, background-color 0.15s ease;
}

.files-header:hover {
  color: var(--text);
  background: var(--hover);
}

.files-header:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

.files-chevron {
  color: var(--text-faint);
}

.files-selected-badge {
  padding: 0 7px;
  border-radius: 999px;
  background: var(--accent-fill);
  color: var(--on-accent);
  font-size: 11px;
  font-weight: 600;
  line-height: 17px;
}

/* Разворот блока: строка сетки едет от 0fr к высоте содержимого, поэтому
   список раскрывается плавно, без рывка layout-ом. */
.files-body {
  display: grid;
  grid-template-rows: 0fr;
  opacity: 0;
  transition:
    grid-template-rows 0.22s cubic-bezier(0.2, 0.9, 0.3, 1),
    opacity 0.18s ease;
}

.files-body.open {
  grid-template-rows: 1fr;
  opacity: 1;
}

.files-body-inner {
  overflow: hidden;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  transform: translateY(-4px);
  transition: transform 0.22s cubic-bezier(0.2, 0.9, 0.3, 1);
}

.files-body.open .files-body-inner {
  transform: translateY(0);
}

.files-grid {
  margin: 0;
  padding: 0;
  list-style: none;
}

.files-tiles {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 8px;
}

.files-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.files-empty {
  margin: 0;
  color: var(--text-faint);
  font-size: 12px;
}

@media (prefers-reduced-motion: reduce) {
  .files-header,
  .files-body,
  .files-body-inner {
    transition: none;
  }
}

@media (max-width: 720px) {
  .files-tiles {
    grid-template-columns: 1fr;
  }

  /* Заголовок-переключатель блока файлов - тач-мишень 42px. */
  .files-header {
    min-height: 42px;
    padding: 9px 8px;
  }
}
</style>
