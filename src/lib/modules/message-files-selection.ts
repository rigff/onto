// Выделение файлов живет на уровне ленты, а не экземпляра блока: активен
// последний тронутый блок, Ctrl+C обрабатывается одним слушателем на документ,
// поэтому копируется именно тот блок, где пользователь только что выбирал.
import { reactive, ref } from "vue";

const selections = new Map<string, Set<string>>();
const activeMessageId = ref<string | null>(null);

interface FileBlockHandle {
  messageId: string;
  isOpen: () => boolean;
  copySelected: () => void;
}

const blocks = new Map<string, FileBlockHandle>();
let listening = false;

export function selectionKeys(messageId: string): Set<string> {
  let keys = selections.get(messageId);
  if (!keys) {
    keys = reactive(new Set<string>());
    selections.set(messageId, keys);
  }
  return keys;
}

/** Делает блок активным и снимает выбор в остальных блоках ленты. */
function activateSelection(messageId: string): void {
  activeMessageId.value = messageId;
  for (const [id, keys] of selections) {
    if (id !== messageId && keys.size > 0) keys.clear();
  }
}

export function toggleSelectedKey(messageId: string, key: string): void {
  activateSelection(messageId);
  const keys = selectionKeys(messageId);
  if (keys.has(key)) keys.delete(key);
  else keys.add(key);
}

export function setSelectedKeys(messageId: string, next: Iterable<string>): void {
  activateSelection(messageId);
  const keys = selectionKeys(messageId);
  keys.clear();
  for (const key of next) keys.add(key);
}

export function clearSelectedKeys(messageId: string): void {
  selectionKeys(messageId).clear();
  if (activeMessageId.value === messageId) activeMessageId.value = null;
}

/** Esc внутри блока файлов снимает его выделение (ход при этом не прерываем). */
function clearBlockSelectionOnEscape(event: KeyboardEvent): boolean {
  if (event.key !== "Escape") return false;
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return false;
  if (event.defaultPrevented) return false;
  const target = event.target;
  if (!(target instanceof Element)) return false;
  const section = target.closest<HTMLElement>(".message-files");
  const messageId = section?.dataset.messageId;
  if (!messageId) return false;
  const block = blocks.get(messageId);
  const keys = selections.get(messageId);
  if (!block || !block.isOpen() || !keys || keys.size === 0) return false;
  event.preventDefault();
  event.stopPropagation();
  clearSelectedKeys(messageId);
  return true;
}

/** Ctrl+C / Cmd+C копирует файлы активного раскрытого блока. */
function onDocumentKeydown(event: KeyboardEvent): void {
  if (clearBlockSelectionOnEscape(event)) return;
  if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return;
  if (event.defaultPrevented) return;
  // На русской раскладке event.key - кириллическая "с" (U+0441), поэтому сверяем и code.
  const key = event.key.toLowerCase();
  if (event.code !== "KeyC" && key !== "c" && key !== "с") return;
  const messageId = activeMessageId.value;
  if (!messageId) return;
  const keys = selections.get(messageId);
  if (!keys || keys.size === 0) return;
  const block = blocks.get(messageId);
  if (!block || !block.isOpen()) return;
  // Выделенный текст важнее выбора файлов: обычное копирование не перехватываем.
  if (window.getSelection()?.toString()) return;
  const target = event.target;
  if (
    target instanceof Element &&
    target.closest("input:not([type='checkbox']), textarea, [contenteditable='true']")
  ) {
    return;
  }
  event.preventDefault();
  block.copySelected();
}

export function registerFileBlock(handle: FileBlockHandle): () => void {
  blocks.set(handle.messageId, handle);
  if (!listening && typeof document !== "undefined") {
    document.addEventListener("keydown", onDocumentKeydown);
    listening = true;
  }
  return () => {
    blocks.delete(handle.messageId);
    selections.delete(handle.messageId);
    if (activeMessageId.value === handle.messageId) activeMessageId.value = null;
    if (blocks.size === 0 && listening) {
      document.removeEventListener("keydown", onDocumentKeydown);
      listening = false;
    }
  };
}
