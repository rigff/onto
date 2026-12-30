<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";

import { autoScrollEnabled } from "../../lib/composables/useAutoScroll";
import { useSessionSearch } from "../../lib/composables/useSessionSearch";
import { activityCollapseMode } from "../../lib/modules/chat-activity";
import { provideMessageIndexLookup } from "../../lib/modules/chat-stable-keys";
import type { RestoreOutcome } from "../../lib/api/checkpoints";
import { buildChatEntries, type ChatEntry } from "../../lib/modules/chat-entries";
import { buildChatTurns } from "../../lib/modules/chat-minimap";
import { describeRestoreOutcome } from "../../lib/modules/checkpoint-format";
import { turnReviewScope } from "../../lib/modules/change-review";
import { openChangeReview } from "../../lib/modules/change-review-dialog";
import {
  captureChatScrollPosition,
  chatScrollPosition,
  rememberChatScroll,
  type ChatScrollPosition,
} from "../../lib/modules/chat-scroll-memory";
import { buildMessageFiles, type MessageFileEntry } from "../../lib/modules/message-files";
import { showMessageFiles } from "../../lib/modules/message-files-settings";
import { provideSessionCwd } from "../../lib/modules/session-context";
import { hasOpenTab, loadEarlierHistory, retryableApiErrorId, retryApiError } from "../../lib/modules/session-manager";
import { revealRequest } from "../../lib/modules/session-search";
import { uiZoom } from "../../lib/modules/ui-zoom";
import type { DisplayMessage, SessionTab } from "../../lib/types";
import Icon from "../ui/Icon.vue";
import ActivityGroupCard from "./ActivityGroupCard.vue";
import AssistantMessage from "./AssistantMessage.vue";
import AutonomyContinueChip from "./AutonomyContinueChip.vue";
import ChatMinimap from "./ChatMinimap.vue";
import CheckpointDialog from "./CheckpointDialog.vue";
import CommandMessage from "./CommandMessage.vue";
import CommandOutputCard from "./CommandOutputCard.vue";
import CompactSummaryCard from "./CompactSummaryCard.vue";
import NotificationCard from "./NotificationCard.vue";
import SessionSearchBar from "./SessionSearchBar.vue";
import ShellCommandCard from "./ShellCommandCard.vue";
import ShellOutputCard from "./ShellOutputCard.vue";
import StreamingMessage from "./StreamingMessage.vue";
import ThinkingBlock from "./ThinkingBlock.vue";
import ToolGroupCard from "./ToolGroupCard.vue";
import ToolResultCard from "./ToolResultCard.vue";
import ToolUseCard from "./ToolUseCard.vue";
import UserMessage from "./UserMessage.vue";
import VerifyCard from "./VerifyCard.vue";
import { vTooltip } from "../../lib/modules/tooltip-directive";

const props = defineProps<{ tab: SessionTab }>();

/** Открытый диалог отката: точка отката выбранного сообщения. */
const rollbackTargetId = ref<string | null>(null);

function openRollback(message: DisplayMessage): void {
  if (!message.checkpointId || props.tab.busy) return;
  rollbackTargetId.value = message.checkpointId;
}

/** Откат прошел: итог остается в ленте, диалог закрывается. */
/** «Что изменилось» у сообщения: сводный diff хода по снимкам. */
function onReviewTurn(message: DisplayMessage): void {
  const scope = turnReviewScope(props.tab.id, message);
  if (scope) openChangeReview(scope);
}

function onRollbackRestored(outcome: RestoreOutcome, checkpointTime: string): void {
  props.tab.messages.push({
    id: `checkpoint-restored-${Date.now()}-${props.tab.messages.length}`,
    kind: "notification",
    text: describeRestoreOutcome(outcome, checkpointTime),
    timestampMs: Date.now(),
  });
  rollbackTargetId.value = null;
}
// Каталог сессии для карточек инструментов: относительный путь правки
// превращается в абсолютный для «открыть в редакторе».
provideSessionCwd(computed(() => props.tab.cwd));

// Карта id -> позиция: по ней раскрытия карточек переживают перезагрузку,
// когда история приходит с другими id сообщений.
const messageIndexById = computed(() => {
  const lookup = new Map<string, number>();
  props.tab.messages.forEach((message, index) => lookup.set(message.id, index));
  return lookup;
});
provideMessageIndexLookup(messageIndexById);

const listElement = ref<HTMLElement | null>(null);
/** Пользователь у нижнего края: можно следовать за новым контентом. */
const stickToBottom = ref(true);
const NEAR_BOTTOM_PX = 48;
const SCROLL_EDGE_PX = 240;
/** Сколько записей ленты держим в DOM: длинная история не монтирует все
 *  сообщения разом, старые догружаются прокруткой или кнопкой. */
const ENTRY_PAGE_SIZE = 120;
// Пока идет плавный переход по мини-карте, лента не считается "прилипшей"
// к низу: иначе автоскролл во время стрима тут же утащил бы ее обратно.
let navigating = false;
let navigateTimer: number | undefined;
let prepending = false;
/** Свежее пользовательское сообщение: короткий вход снизу при появлении. */
const freshMessageId = ref<string | null>(null);
/** Сколько сообщений пришло, пока лента отлистана вверх: счетчик на кнопке вниз. */
const unseenMessages = ref(0);
let freshTimer: number | undefined;

function markFreshUserMessage(id: string): void {
  window.clearTimeout(freshTimer);
  freshMessageId.value = id;
  freshTimer = window.setTimeout(() => {
    if (freshMessageId.value === id) freshMessageId.value = null;
  }, 500);
}
// Окно отрисованных записей [windowStart, windowEnd); windowEnd = null -
// до самого конца, новые сообщения появляются сами.
const windowStart = ref(0);
const windowEnd = ref<number | null>(null);

/** Живые размышления как элемент ленты: текст читается лениво, в самом
 *  ThinkingBlock, поэтому дельты стрима не пересобирают записи и не
 *  перерисовывают всю ленту, а свернутая группа сразу учитывает блок. */
const streamingThinkingMessage = computed<DisplayMessage | null>(() => {
  const block = props.tab.streamingThinking;
  if (!block) return null;
  return {
    id: block.id,
    kind: "thinking",
    streaming: true,
    timestampMs: block.startedAt,
    get text() {
      return block.text;
    },
    get thinkingTokens() {
      return props.tab.thinkingTokens;
    },
  };
});

/**
 * Строки чата: активность между текстовыми ответами сворачивается в одну
 * группу, а подряд идущие вызовы инструментов склеиваются в карточку.
 */
const entries = computed<ChatEntry[]>(() =>
  buildChatEntries(props.tab.messages, {
    collapseMode: activityCollapseMode.value,
    liveTurn: props.tab.busy,
    streamingThinking: streamingThinkingMessage.value,
  }),
);

/** Маркеры ходов для мини-карты справа. */
const turnMarkers = computed(() => buildChatTurns(props.tab.messages));

/** Ошибка API в конце ленты: на ней показываем кнопку "Повторить". */
const retryableErrorId = computed(() => retryableApiErrorId(props.tab));

async function retryFromError(): Promise<void> {
  await retryApiError(props.tab.id);
}

/** Файлы под каждым ответом агента: из вызовов инструментов и из текста. */
const messageFilesById = computed(() => {
  if (!showMessageFiles.value) return new Map<string, MessageFileEntry[]>();
  return buildMessageFiles(props.tab.messages, props.tab.cwd);
});

/** Блоку отдаем все файлы сообщения: фильтр источника живет внутри него,
 *  иначе при пустом источнике блок исчезал бы вместе с тулбаром. */
function filesForMessage(message: DisplayMessage): MessageFileEntry[] {
  return messageFilesById.value.get(message.id) ?? [];
}

const visibleEntries = computed<ChatEntry[]>(() => {
  const all = entries.value;
  const start = Math.min(windowStart.value, all.length);
  const end = windowEnd.value === null ? all.length : Math.min(windowEnd.value, all.length);
  return start >= end ? [] : all.slice(start, end);
});

const hiddenEarlierCount = computed(() => Math.min(windowStart.value, entries.value.length));
const hasEarlierHistory = computed(() => (props.tab.historyOffset ?? null) !== null);
const showEarlierLabel = computed(() =>
  hiddenEarlierCount.value > 0
    ? `Показать более ранние сообщения · скрыто ${hiddenEarlierCount.value}`
    : "Показать более ранние сообщения",
);
let loadingOlderHistory = false;

function resetToTail(): void {
  windowStart.value = Math.max(0, entries.value.length - ENTRY_PAGE_SIZE);
  windowEnd.value = null;
}

// История вкладки приходит целиком (загрузка или перечитывание): показываем
// хвост, ранние сообщения догружаются по мере прокрутки вверх.
watch(
  () => props.tab.messages,
  () => resetToTail(),
  { immediate: true },
);

/** Догрузка старых записей сверху без сдвига видимой области. */
async function prependEarlierPage(): Promise<void> {
  const element = listElement.value;
  if (!element || prepending || windowStart.value === 0) return;
  prepending = true;
  const previousHeight = element.scrollHeight;
  windowStart.value = Math.max(0, windowStart.value - ENTRY_PAGE_SIZE);
  await nextTick();
  element.scrollTop += element.scrollHeight - previousHeight;
  prepending = false;
}

/** Догружает более раннюю страницу истории с диска, не сдвигая текущий вид. */
async function ensureOlderHistoryPage(): Promise<boolean> {
  const element = listElement.value;
  if (!element || loadingOlderHistory || !hasEarlierHistory.value) return false;
  loadingOlderHistory = true;
  try {
    const entriesBefore = entries.value.length;
    const heightBefore = element.scrollHeight;
    const added = await loadEarlierHistory(props.tab);
    if (added === 0) return false;
    const addedEntries = entries.value.length - entriesBefore;
    if (addedEntries > 0) {
      windowStart.value += addedEntries;
      if (windowEnd.value !== null) windowEnd.value += addedEntries;
      await nextTick();
      element.scrollTop += element.scrollHeight - heightBefore;
    }
    return true;
  } finally {
    loadingOlderHistory = false;
  }
}

async function loadMoreEarlier(): Promise<void> {
  if (prepending) return;
  if (windowStart.value > 0) {
    await prependEarlierPage();
    return;
  }
  if (loadingOlderHistory) return;
  const loaded = await ensureOlderHistoryPage();
  if (loaded && windowStart.value > 0) await prependEarlierPage();
}

function showEarlier(): void {
  void loadMoreEarlier();
}

/** Догружает записи у верхнего и нижнего края окна по мере прокрутки. */
function expandWindowForViewport(element: HTMLElement): void {
  if (element.scrollTop < SCROLL_EDGE_PX && (windowStart.value > 0 || hasEarlierHistory.value)) {
    void loadMoreEarlier();
  }
  if (
    windowEnd.value !== null &&
    windowEnd.value < entries.value.length &&
    element.scrollHeight - element.scrollTop - element.clientHeight < SCROLL_EDGE_PX
  ) {
    const nextEnd = windowEnd.value + ENTRY_PAGE_SIZE;
    windowEnd.value = nextEnd >= entries.value.length ? null : nextEnd;
  }
}

/**
 * Раскрывает окно вокруг скрытого якоря для перехода по мини-карте.
 * Далекий прыжок оставляет в DOM только страницу вокруг цели.
 */
async function revealAnchor(anchorId: string): Promise<HTMLElement | null> {
  const existing = document.getElementById(anchorId);
  if (existing) return existing;
  const messageId = anchorId.startsWith("chat-msg-")
    ? anchorId.slice("chat-msg-".length)
    : anchorId;
  const all = entries.value;
  const entryIndex = all.findIndex((entry) => {
    if (entry.kind === "toolGroup" || entry.kind === "activityGroup") {
      return entry.items.some((item) => item.id === messageId);
    }
    if (entry.kind === "toolCall") {
      return entry.message.id === messageId || entry.result?.id === messageId;
    }
    return entry.message.id === messageId;
  });
  if (entryIndex < 0) return null;
  const margin = Math.floor(ENTRY_PAGE_SIZE / 2);
  const currentEnd = windowEnd.value ?? all.length;
  let start = windowStart.value;
  let end = currentEnd;
  if (entryIndex < start) {
    start = Math.max(0, entryIndex - margin);
    end = Math.min(currentEnd, start + ENTRY_PAGE_SIZE * 2);
  }
  if (entryIndex >= currentEnd) {
    end = Math.min(all.length, entryIndex + margin + 1);
    start = Math.max(start, entryIndex - ENTRY_PAGE_SIZE);
  }
  windowStart.value = start;
  windowEnd.value = end >= all.length ? null : end;
  await nextTick();
  return document.getElementById(anchorId);
}

function onScroll(): void {
  const element = listElement.value;
  if (!element || navigating) return;
  expandWindowForViewport(element);
  const atBottom =
    windowEnd.value === null &&
    element.scrollHeight - element.scrollTop - element.clientHeight < NEAR_BOTTOM_PX;
  stickToBottom.value = atBottom;
  if (atBottom) unseenMessages.value = 0;
}

/** Переход по мини-карте: отключаем прилипание к низу на время прокрутки. */
function onMinimapNavigate(): void {
  stickToBottom.value = false;
  navigating = true;
  window.clearTimeout(navigateTimer);
  navigateTimer = window.setTimeout(() => {
    navigating = false;
    onScroll();
  }, 800);
}

const {
  matches: searchMatches,
  current: searchCurrent,
  refresh: refreshSearch,
  navigate: navigateSearch,
  dispose: disposeSearch,
} = useSessionSearch({ listElement, onNavigate: onMinimapNavigate });

// Лента дорисовала новые или раскрытые сообщения: совпадения и подсветка
// пересобираются под актуальный DOM.
watch(
  () => [props.tab.messages.length, visibleEntries.value.length, windowStart.value, windowEnd.value],
  () => refreshSearch(),
  { flush: "post" },
);

onBeforeUnmount(() => {
  rememberCurrentScrollPosition();
  pendingScrollRestore = null;
  window.clearTimeout(pendingScrollTimer);
  window.clearTimeout(navigateTimer);
  window.clearTimeout(freshTimer);
  cancelAnimationFrame(scrollFrame);
  disposeSearch();
});

function scrollToBottom(): void {
  const element = listElement.value;
  if (!element) return;
  element.scrollTop = element.scrollHeight;
  stickToBottom.value = true;
}

let scrollFrame = 0;

/** Один скролл и один layout на кадр: дельты стрима приходят пачками. */
function scheduleScrollToBottom(): void {
  if (scrollFrame !== 0) return;
  scrollFrame = requestAnimationFrame(() => {
    scrollFrame = 0;
    // Пока кадр ждал, пользователь мог отлистать вверх - тогда не тянем вниз.
    if (stickToBottom.value) scrollToBottom();
  });
}

function jumpToBottom(): void {
  stickToBottom.value = true;
  unseenMessages.value = 0;
  resetToTail();
  void nextTick(scrollToBottom);
}

/** Ставит ленту на сохраненный якорь; false - якоря в ленте нет. */
async function applySavedScroll(saved: ChatScrollPosition): Promise<boolean> {
  await nextTick();
  const element = listElement.value;
  if (!element) return false;
  let anchor = document.getElementById(saved.anchorId);
  // После перезагрузки id сообщений истории другие: ищем якорь по индексу
  // сообщения в той же ленте, затем уже по старому id.
  if (!anchor && saved.messageIndex !== undefined) {
    const message = props.tab.messages[Math.min(saved.messageIndex, props.tab.messages.length - 1)];
    const anchorId = message ? `chat-msg-${message.id}` : null;
    if (anchorId) anchor = document.getElementById(anchorId) ?? (await revealAnchor(anchorId));
  }
  if (!anchor) anchor = await revealAnchor(saved.anchorId);
  if (!anchor || !listElement.value) return false;
  const listTop = element.getBoundingClientRect().top;
  const zoom = uiZoom();
  element.scrollTop +=
    (anchor.getBoundingClientRect().top - listTop) / zoom - saved.anchorOffset;
  const arrived = Math.max(0, props.tab.messages.length - saved.messageCount);
  if (arrived > 0) unseenMessages.value = arrived;
  return true;
}

// После перезагрузки окна история приходит с диска уже после монтирования
// ленты: ждем первые записи, чтобы встать на сохраненный якорь.
let pendingScrollRestore: ChatScrollPosition | null = null;
let pendingScrollTimer: number | undefined;

watch(
  () => entries.value.length,
  async (length) => {
    if (!pendingScrollRestore || length === 0) return;
    const saved = pendingScrollRestore;
    pendingScrollRestore = null;
    window.clearTimeout(pendingScrollTimer);
    pendingScrollTimer = undefined;
    if (await applySavedScroll(saved)) return;
    stickToBottom.value = true;
    scrollToBottom();
  },
  { flush: "post" },
);

/** Возвращает ленту к месту чтения при повторном открытии вкладки. */
async function restoreScrollPosition(): Promise<void> {
  const saved = chatScrollPosition(props.tab.id);
  if (!saved || saved.atBottom) {
    scrollToBottom();
    return;
  }
  // Лента не должна уехать вниз от стрима, пока ищем якорь.
  stickToBottom.value = false;
  if (entries.value.length === 0) {
    pendingScrollRestore = saved;
    window.clearTimeout(pendingScrollTimer);
    pendingScrollTimer = window.setTimeout(() => {
      if (!pendingScrollRestore) return;
      pendingScrollRestore = null;
      stickToBottom.value = true;
      scrollToBottom();
    }, 3000);
    return;
  }
  if (await applySavedScroll(saved)) return;
  stickToBottom.value = true;
  scrollToBottom();
}

/** Запоминает место чтения перед уходом с вкладки или закрытием настроек. */
function rememberCurrentScrollPosition(): void {
  const element = listElement.value;
  if (!element || !hasOpenTab(props.tab.id)) return;
  const atBottom =
    windowEnd.value === null &&
    element.scrollHeight - element.scrollTop - element.clientHeight < NEAR_BOTTOM_PX;
  const position = captureChatScrollPosition(element, props.tab.messages, atBottom);
  if (position) rememberChatScroll(props.tab.id, position);
}

onMounted(() => void restoreScrollPosition());

/** Запись ленты, в которой лежит сообщение с данным id. */
function entryContainsMessageId(entry: ChatEntry, messageId: string): boolean {
  if (entry.kind === "message" || entry.kind === "toolCall") return entry.message.id === messageId;
  return entry.items.some((item) => item.id === messageId);
}

/** Переход из поиска по истории: раскрываем окно ленты на нужном сообщении
 *  (запись могла быть за его пределами и не иметь DOM) и прокручиваем к нему. */
watch(
  revealRequest,
  async (request) => {
    if (!request || request.tabId !== props.tab.id) return;
    // Запрос одноразовый: при возврате на вкладку лента не должна снова
    // прыгать к старому найденному сообщению.
    revealRequest.value = null;
    await nextTick();
    const index = entries.value.findIndex((entry) => entryContainsMessageId(entry, request.messageId));
    if (index < 0) return;
    const total = entries.value.length;
    windowStart.value = Math.max(0, index - 20);
    windowEnd.value = index + 40 >= total ? null : index + 40;
    await nextTick();
    await nextTick();
    const list = listElement.value;
    const anchor = document.getElementById(`chat-msg-${request.messageId}`);
    if (!list || !anchor) return;
    stickToBottom.value = false;
    const top =
      list.scrollTop +
      (anchor.getBoundingClientRect().top - list.getBoundingClientRect().top) / uiZoom() -
      list.clientHeight / 3;
    list.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
  },
  { immediate: true },
);

// Последний id ленты: по нему отличаем новое сообщение внизу от догрузки
// более ранней истории в начало (там последний id не меняется).
let observedLastMessageId: string | null = props.tab.messages.at(-1)?.id ?? null;

// Следим за любым ростом контента: новые сообщения и стриминг текста или
// размышлений. Свое сообщение - всегда вниз; остальное - только если
// включен автоскролл и пользователь не отлистал вверх.
watch(
  () => [
    props.tab.messages.length,
    props.tab.streamingText?.text.length ?? 0,
    props.tab.streamingThinking?.text.length ?? 0,
  ],
  (current, previous) => {
    const length = current[0] ?? 0;
    const previousLength = previous[0] ?? 0;
    const grew = length > previousLength;
    const last = props.tab.messages[props.tab.messages.length - 1];
    const lastId = last?.id ?? null;
    const appended = grew && lastId !== observedLastMessageId;
    observedLastMessageId = lastId;
    if (grew && !appended) return;
    if (appended && (last?.kind === "user" || last?.kind === "compact_summary")) {
      if (last.kind === "user") markFreshUserMessage(last.id);
      stickToBottom.value = true;
      unseenMessages.value = 0;
      resetToTail();
      scheduleScrollToBottom();
      return;
    }
    // Пока пользователь читает выше, считаем пришедшие сообщения на кнопке вниз.
    if (appended && !stickToBottom.value) {
      unseenMessages.value += Math.max(1, length - previousLength);
    }
    // Лента следует за хвостом: окно записей сдвигается, иначе за один
    // долгий ход в DOM копились бы все новые записи без ограничения.
    if (appended && stickToBottom.value) resetToTail();
    if (autoScrollEnabled.value && stickToBottom.value) {
      scheduleScrollToBottom();
    }
  },
);
</script>

<template>
  <div class="message-area">
    <div ref="listElement" class="message-list" @scroll.passive="onScroll">
      <div class="message-column">
        <button
          v-if="hiddenEarlierCount > 0 || hasEarlierHistory"
          class="show-earlier"
          @click="showEarlier"
        >
          {{ showEarlierLabel }}
        </button>
        <template v-for="entry in visibleEntries" :key="entry.key">
          <ToolGroupCard
            v-if="entry.kind === 'toolGroup'"
            :id="`chat-msg-${entry.items[0]?.id ?? entry.key}`"
            :items="entry.items"
          />
          <ActivityGroupCard
            v-else-if="entry.kind === 'activityGroup'"
            :items="entry.items"
            :live="entry.live"
          />
          <ToolUseCard
            v-else-if="entry.kind === 'toolCall'"
            :id="`chat-msg-${entry.message.id}`"
            :message="entry.message"
            :result="entry.result"
          />
          <template v-else>
            <UserMessage
              v-if="entry.message.kind === 'user'"
              :id="`chat-msg-${entry.message.id}`"
              :message="entry.message"
              :fresh="entry.message.id === freshMessageId"
              :rollback-reason="tab.busy ? 'Дождитесь конца текущего хода' : null"
              @rollback="openRollback(entry.message)"
              @review="onReviewTurn(entry.message)"
            />
            <AssistantMessage
              v-else-if="entry.message.kind === 'assistant'"
              :id="`chat-msg-${entry.message.id}`"
              :message="entry.message"
              :files="filesForMessage(entry.message)"
              :retryable="entry.message.id === retryableErrorId"
              @retry="retryFromError"
            />
            <ThinkingBlock
              v-else-if="entry.message.kind === 'thinking'"
              :id="`chat-msg-${entry.message.id}`"
              :message="entry.message"
            />
            <ToolUseCard
              v-else-if="entry.message.kind === 'tool_use'"
              :id="`chat-msg-${entry.message.id}`"
              :message="entry.message"
            />
            <ToolResultCard
              v-else-if="entry.message.kind === 'tool_result'"
              :id="`chat-msg-${entry.message.id}`"
              :message="entry.message"
            />
            <NotificationCard
              v-else-if="entry.message.kind === 'notification'"
              :id="`chat-msg-${entry.message.id}`"
              :message="entry.message"
            />
            <CompactSummaryCard
              v-else-if="entry.message.kind === 'compact_summary'"
              :id="`chat-msg-${entry.message.id}`"
              :message="entry.message"
            />
            <AutonomyContinueChip
              v-else-if="entry.message.kind === 'autonomy_continue'"
              :id="`chat-msg-${entry.message.id}`"
              :message="entry.message"
            />
            <CommandMessage
              v-else-if="entry.message.kind === 'command'"
              :id="`chat-msg-${entry.message.id}`"
              :message="entry.message"
            />
            <CommandOutputCard
              v-else-if="entry.message.kind === 'command_output'"
              :id="`chat-msg-${entry.message.id}`"
              :message="entry.message"
            />
            <ShellCommandCard
              v-else-if="entry.message.kind === 'shell_command'"
              :id="`chat-msg-${entry.message.id}`"
              :message="entry.message"
            />
            <ShellOutputCard
              v-else-if="entry.message.kind === 'shell'"
              :id="`chat-msg-${entry.message.id}`"
              :message="entry.message"
            />
            <VerifyCard
              v-else-if="entry.message.kind === 'verify'"
              :id="`chat-msg-${entry.message.id}`"
              :message="entry.message"
            />
          </template>
        </template>
        <StreamingMessage v-if="tab.streamingText" :block="tab.streamingText" />
      </div>
    </div>
    <!-- Кнопка живет в правой полке, между контентом и рейкой мини-карты,
         и не перекрывает сообщения. -->
    <Transition name="scroll-bottom">
      <button
        v-if="!stickToBottom"
        class="scroll-bottom"
        v-tooltip="unseenMessages > 0 ? `Прокрутить вниз: новых сообщений ${unseenMessages}` : 'Прокрутить вниз'"
        :aria-label="unseenMessages > 0 ? `Прокрутить вниз: новых сообщений ${unseenMessages}` : 'Прокрутить вниз'"
        @click="jumpToBottom"
      >
        <Icon name="arrowDown" :size="16" />
        <span v-if="unseenMessages > 0" class="scroll-bottom-count" aria-hidden="true">
          {{ unseenMessages > 99 ? "99+" : unseenMessages }}
        </span>
      </button>
    </Transition>
    <ChatMinimap
      v-if="turnMarkers.length > 1"
      :markers="turnMarkers"
      :scroll-container="listElement"
      :reveal-anchor="revealAnchor"
      @navigate="onMinimapNavigate"
    />
    <SessionSearchBar
      :matches="searchMatches"
      :current="searchCurrent"
      @navigate="navigateSearch"
    />
    <CheckpointDialog
      v-if="rollbackTargetId"
      :tab="tab"
      :checkpoint-id="rollbackTargetId"
      @close="rollbackTargetId = null"
      @restored="onRollbackRestored"
    />
  </div>
</template>

<style scoped>
.message-area {
  position: relative;
  flex: 1;
  min-height: 0;
  display: flex;
}

.message-list {
  /* Верхний отступ ленты: липкие шапки карточек вычитают его, чтобы
     прилипать к самому верху видимой области, а не под ним. */
  --sticky-pad: 16px;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  /* Полоса прокрутки зарезервирована всегда (10px), поэтому правый край
     колонки стабилен и совпадает с отступом pin-карточек решений. */
  scrollbar-gutter: stable;
  /* Справа полка под рейку мини-карты и кнопку прокрутки: 60px + 10px
     зарезервированной полосы = 70px от края, сообщения заканчиваются левее. */
  padding: 16px 60px 16px 20px;
  display: flex;
  flex-direction: column;
}

/* Лента занимает всю ширину сессии, как раньше; справа от края ее
   отделяет запас под рейку мини-карты (padding у .message-list). */
.message-column {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

/* В колонке с overflow-y дети по умолчанию сжимаются (flex-shrink: 1), и
   карточки с overflow: hidden схлопываются в полоски вместо прокрутки. */
.message-column > * {
  flex-shrink: 0;
}

.show-earlier {
  align-self: center;
  padding: 4px 12px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface-high);
  color: var(--text-dim);
  font-size: 12px;
}

.show-earlier:hover {
  color: var(--text);
  background: var(--hover-strong);
}

.scroll-bottom {
  position: absolute;
  /* Стоит ровно в колонке рейки мини-карты (right 20px, ширина 36px). */
  right: 22px;
  bottom: 14px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border: 1px solid var(--border);
  border-radius: 50%;
  background: var(--glass-panel);
  color: var(--text-dim);
  box-shadow: var(--shadow);
  z-index: 5;
}

.scroll-bottom:hover {
  color: var(--text);
  background: var(--surface-high);
}

/* Счетчик сообщений, пришедших пока лента отлистана вверх. */
.scroll-bottom-count {
  position: absolute;
  top: -4px;
  right: -4px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 18px;
  height: 18px;
  padding: 0 4px;
  border-radius: 999px;
  background: var(--accent-fill);
  color: var(--on-accent);
  font-size: 11px;
  font-weight: 600;
  line-height: 1;
  font-variant-numeric: tabular-nums;
}

/* Кнопка «вниз» появляется и исчезает мягко, а не рывком. */
.scroll-bottom-enter-active,
.scroll-bottom-leave-active {
  transition:
    opacity 0.16s ease,
    transform 0.18s cubic-bezier(0.2, 0.9, 0.3, 1);
}

.scroll-bottom-enter-from,
.scroll-bottom-leave-to {
  opacity: 0;
  transform: scale(0.75) translateY(6px);
}

@media (prefers-reduced-motion: reduce) {
  .scroll-bottom-enter-from,
  .scroll-bottom-leave-to {
    transform: none;
  }
}

/* Узкая колонка: полка под мини-карту не нужна, она убирается совсем. */
@container (max-width: 560px) {
  .message-list {
    padding-right: 6px;
    overscroll-behavior-y: contain;
  }

  .scroll-bottom {
    right: 12px;
  }

  :deep(.chat-minimap) {
    display: none;
  }
}

/* Телефон: поля ленты поуже, кнопка прокрутки вниз крупнее для пальца. */
@container (max-width: 480px) {
  .message-list {
    --sticky-pad: 12px;
    padding: 12px 2px 12px 12px;
  }

  .scroll-bottom {
    right: 10px;
    bottom: 10px;
    width: 40px;
    height: 40px;
  }
}
</style>
