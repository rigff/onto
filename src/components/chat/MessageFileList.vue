<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";

import { describeError } from "../../lib/api/call";
import { copyFilesToClipboard, openInExplorer } from "../../lib/api/files";
import { isTauri } from "../../lib/api/transport";
import { isChatExpanded, rememberChatExpanded } from "../../lib/modules/chat-expanded";
import { copyText } from "../../lib/modules/code-copy";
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
import {
  messageFilesSource,
  messageFilesView,
  setMessageFilesSource,
  setMessageFilesView,
  type MessageFilesSource,
  type MessageFilesView,
} from "../../lib/modules/message-files-settings";
import Icon from "../ui/Icon.vue";
import MessageFileItem from "./MessageFileItem.vue";

const props = defineProps<{ files: MessageFileEntry[]; messageId: string }>();

const SOURCE_OPTIONS: {
  value: MessageFilesSource;
  label: string;
  title: string;
  icon: "layers" | "wrench" | "text";
}[] = [
  { value: "all", label: "Все", title: "Файлы из действий и из текста ответа", icon: "layers" },
  { value: "tools", label: "Действия", title: "Файлы из вызовов инструментов", icon: "wrench" },
  { value: "mentions", label: "Текст", title: "Файлы, упомянутые в тексте ответа", icon: "text" },
];
const VIEW_OPTIONS: { value: MessageFilesView; label: string; icon: "grid" | "list" }[] = [
  { value: "tiles", label: "Плиткой", icon: "grid" },
  { value: "list", label: "Списком", icon: "list" },
];

const expandKey = `message-files-${props.messageId}`;
const expanded = ref(isChatExpanded(expandKey));
const canReveal = isTauri();
const copyShortcut =
  typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘C" : "Ctrl+C";

function toggleExpanded(): void {
  expanded.value = !expanded.value;
  rememberChatExpanded(expandKey, expanded.value);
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
// Смена фильтра источника сбрасывает выбор: иначе в копирование попали бы
// файлы, скрытые текущим фильтром.
watch(messageFilesSource, () => {
  if (selectedKeys.size > 0) clearSelectedKeys(props.messageId);
});
const selectedFiles = computed(() => props.files.filter((file) => selectedKeys.has(file.key)));
const selectedCount = computed(() => selectedFiles.value.length);
const allVisibleSelected = computed(
  () => visibleFiles.value.length > 0 && visibleFiles.value.every((file) => selectedKeys.has(file.key)),
);

function toggleFile(file: MessageFileEntry): void {
  toggleSelectedKey(props.messageId, file.key);
}

function toggleAllVisible(): void {
  if (allVisibleSelected.value) {
    clearSelectedKeys(props.messageId);
    return;
  }
  setSelectedKeys(props.messageId, [...selectedKeys, ...visibleFiles.value.map((file) => file.key)]);
}

function clearSelection(): void {
  clearSelectedKeys(props.messageId);
}

const copiedKey = ref<string | null>(null);
let copiedTimer: number | undefined;

async function copySinglePath(file: MessageFileEntry): Promise<void> {
  if (!(await copyText(file.absolutePath || file.path))) return;
  copiedKey.value = file.key;
  window.clearTimeout(copiedTimer);
  copiedTimer = window.setTimeout(() => {
    copiedKey.value = null;
  }, 1500);
}

type NoticeSeverity = "ok" | "warn" | "error";
const notice = ref<{ text: string; severity: NoticeSeverity; detail?: string } | null>(null);
let noticeTimer: number | undefined;

function showNotice(text: string, severity: NoticeSeverity = "ok", detail?: string): void {
  notice.value = { text, severity, detail };
  window.clearTimeout(noticeTimer);
  noticeTimer = window.setTimeout(() => {
    notice.value = null;
  }, severity === "ok" ? 2600 : 6000);
}

/** Ошибки бэкенда на русском показываем как есть, сырые JS-ошибки прячем в подсказку. */
function humanError(error: unknown, fallback: string): { text: string; detail?: string } {
  const raw = describeError(error).trim();
  if (raw && /[А-Яа-я]/.test(raw)) return { text: raw };
  return { text: fallback, detail: raw || undefined };
}

const selectedPaths = (): string[] => selectedFiles.value.map((file) => file.absolutePath || file.path);

function formatMissingNames(paths: string[]): string {
  const names = paths.map((path) => path.replace(/\\/g, "/").split("/").pop() || path);
  return names.length <= 3 ? names.join(", ") : `${names.slice(0, 3).join(", ")} и еще ${names.length - 3}`;
}

async function copySelectedFiles(): Promise<void> {
  const paths = selectedPaths();
  if (paths.length === 0) return;
  try {
    if (canReveal) {
      const result = await copyFilesToClipboard(paths);
      const copiedLabel = result.copied === 1 ? "Файл скопирован" : `Файлы скопированы: ${result.copied}`;
      if (result.missing.length > 0) {
        showNotice(`${copiedLabel}, не найдены: ${formatMissingNames(result.missing)}`, "warn");
      } else {
        showNotice(copiedLabel);
      }
    } else {
      // В браузере системный список файлов недоступен: копируем пути текстом.
      const copied = await copyText(paths.join("\n"));
      if (!copied) throw new Error("Не удалось скопировать пути");
      showNotice(paths.length === 1 ? "Путь скопирован" : `Пути скопированы: ${paths.length}`);
    }
  } catch (error) {
    const failure = humanError(error, "Не удалось скопировать файлы в буфер обмена");
    showNotice(failure.text, "error", failure.detail);
  }
}

async function copySelectedPaths(): Promise<void> {
  const paths = selectedPaths();
  if (paths.length === 0) return;
  if (await copyText(paths.join("\n"))) showNotice("Пути скопированы");
}

function revealFile(file: MessageFileEntry): void {
  const absolute = (file.absolutePath || file.path).replace(/\\/g, "/");
  const slash = absolute.lastIndexOf("/");
  const folder = slash > 0 ? absolute.slice(0, slash) : absolute;
  void openInExplorer(folder).catch((error: unknown) => {
    const failure = humanError(error, "Не удалось открыть папку");
    showNotice(failure.text, "error", failure.detail);
  });
}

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
  window.clearTimeout(copiedTimer);
  window.clearTimeout(noticeTimer);
});
</script>

<template>
  <section class="message-files" aria-label="Файлы сообщения">
    <button class="files-header" :aria-expanded="expanded" @click="toggleExpanded">
      <Icon class="files-chevron" name="chevron" :size="12" :rotate="expanded ? 90 : 0" />
      <span class="files-title">{{ totalLabel }}</span>
      <span v-if="selectedCount > 0 && !expanded" class="files-selected-badge">выбрано {{ selectedCount }}</span>
    </button>
    <div class="files-body" :class="{ open: expanded }">
      <div class="files-body-inner" :inert="!expanded">
        <div class="files-toolbar">
          <div class="files-segment" role="group" aria-label="Источник файлов">
            <button
              v-for="option in SOURCE_OPTIONS"
              :key="option.value"
              class="segment-button"
              :class="{ active: messageFilesSource === option.value }"
              :aria-pressed="messageFilesSource === option.value"
              :title="option.title"
              @click="setMessageFilesSource(option.value)"
            >
              <Icon :name="option.icon" :size="13" />
              {{ option.label }}
            </button>
          </div>
          <div class="files-segment" role="group" aria-label="Вид списка файлов">
            <button
              v-for="option in VIEW_OPTIONS"
              :key="option.value"
              class="segment-button segment-icon"
              :class="{ active: messageFilesView === option.value }"
              :aria-pressed="messageFilesView === option.value"
              :aria-label="option.label"
              :title="option.label"
              @click="setMessageFilesView(option.value)"
            >
              <Icon :name="option.icon" :size="13" />
            </button>
          </div>
          <div v-if="selectedCount > 0" class="files-selection" role="group" aria-label="Выбранные файлы">
            <span class="files-selected-count" aria-live="polite">Выбрано: {{ selectedCount }}</span>
            <button
              class="files-copy-files"
              :title="canReveal ? 'Скопировать выбранные файлы в буфер обмена' : 'Скопировать пути выбранных файлов'"
              @click="copySelectedFiles"
            >
              <Icon name="copy" :size="13" />
              <span>{{ canReveal ? "Копировать" : "Копировать пути" }}</span>
              <kbd>{{ copyShortcut }}</kbd>
            </button>
            <button
              v-if="canReveal"
              class="files-copy-paths"
              title="Скопировать пути текстом"
              @click="copySelectedPaths"
            >
              Пути текстом
            </button>
            <button
              class="files-clear"
              aria-label="Очистить выделение"
              title="Очистить выделение"
              @click="clearSelection"
            >
              <Icon name="x" :size="12" />
            </button>
          </div>
          <button v-else class="files-text-button" @click="toggleAllVisible">Выбрать все</button>
          <span v-if="notice" class="files-notice" :class="notice.severity" role="status" :title="notice.detail">
            {{ notice.text }}
          </span>
        </div>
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
            @toggle="toggleFile(file)"
            @copy-path="copySinglePath(file)"
            @reveal="revealFile(file)"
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

.files-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

/* Сегменты по стандарту настроек: трек surface-high, радиусы 10/7, шрифт 13px. */
.files-segment {
  display: inline-flex;
  gap: 2px;
  padding: 3px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface-high);
}

.segment-button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 10px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--text-dim);
  font-size: 13px;
  line-height: 1.25;
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.segment-button:hover {
  color: var(--text);
}

.segment-button.active {
  background: var(--tab-active-bg);
  color: var(--accent);
  box-shadow: var(--tab-active-shadow);
  font-weight: 500;
}

.segment-button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

.segment-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
}

.files-text-button {
  padding: 5px 10px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--text-dim);
  font-size: 12px;
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.files-text-button:hover {
  color: var(--text);
  background: var(--hover-strong);
}

.files-text-button:focus-visible,
.files-copy-paths:focus-visible,
.files-clear:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

/* Действия выбранного живут в строке тулбара (на месте «Выбрать все»),
   поэтому первый выбор не сдвигает сетку. */
.files-selection {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding: 3px 4px 3px 10px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface-high);
  color: var(--text-dim);
  font-size: 12px;
}

.files-selected-count {
  margin-right: 2px;
  color: var(--text);
  font-weight: 500;
  white-space: nowrap;
}

.files-copy-files {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 28px;
  padding: 4px 9px;
  border: 1px solid var(--accent-border);
  border-radius: 7px;
  background: var(--accent-soft);
  color: var(--accent);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease, border-color 0.15s ease;
}

.files-copy-files:hover {
  background: var(--accent-fill);
  border-color: var(--accent-fill);
  color: var(--on-accent);
}

.files-copy-files:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

.files-copy-files kbd {
  padding: 0 4px;
  border: 1px solid currentColor;
  border-radius: 4px;
  font-family: var(--mono);
  font-size: 11px;
  line-height: 15px;
}

.files-copy-paths,
.files-clear {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 4px 8px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--text-dim);
  font-size: 12px;
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.files-clear {
  width: 28px;
  height: 28px;
  padding: 0;
}

.files-copy-paths:hover,
.files-clear:hover {
  color: var(--text);
  background: var(--hover-strong);
}

.files-notice {
  margin: 0;
  color: var(--green);
  font-size: 12px;
  min-width: 0;
}

.files-notice.warn {
  color: var(--warning);
}

.files-notice.error {
  color: var(--danger);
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
  .files-body-inner,
  .segment-button,
  .files-text-button,
  .files-copy-files,
  .files-copy-paths,
  .files-clear {
    transition: none;
  }
}

@media (max-width: 720px) {
  .files-toolbar {
    gap: 6px;
  }

  .files-tiles {
    grid-template-columns: 1fr;
  }

  /* На тач нет ховера: в тулбаре остаются источник и вид в одну строку,
     выбор идет тапом по карточке, действия появляются при выборе. */
  .files-text-button {
    display: none;
  }

  .segment-button {
    min-height: 40px;
    padding: 6px 10px;
    font-size: 13px;
  }

  .segment-icon {
    width: 40px;
    height: 40px;
    padding: 0;
  }

  .files-copy-paths {
    min-height: 40px;
    padding: 6px 8px;
    font-size: 13px;
  }

  .files-clear {
    width: 40px;
    height: 40px;
    padding: 0;
  }

  .files-copy-files {
    min-height: 40px;
    padding: 6px 10px;
    font-size: 13px;
  }

  .files-copy-files kbd {
    display: none;
  }
}
</style>
