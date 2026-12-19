<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";

import { autoScrollEnabled } from "../../lib/composables/useAutoScroll";
import { buildChatTurns } from "../../lib/modules/chat-minimap";
import type { DisplayMessage, SessionTab } from "../../lib/types";
import Icon from "../ui/Icon.vue";
import AssistantMessage from "./AssistantMessage.vue";
import ChatMinimap from "./ChatMinimap.vue";
import CommandMessage from "./CommandMessage.vue";
import NotificationCard from "./NotificationCard.vue";
import ShellCommandCard from "./ShellCommandCard.vue";
import ShellOutputCard from "./ShellOutputCard.vue";
import StreamingMessage from "./StreamingMessage.vue";
import ThinkingBlock from "./ThinkingBlock.vue";
import ToolGroupCard from "./ToolGroupCard.vue";
import ToolResultCard from "./ToolResultCard.vue";
import ToolUseCard from "./ToolUseCard.vue";
import UserMessage from "./UserMessage.vue";

const props = defineProps<{ tab: SessionTab }>();

const listElement = ref<HTMLElement | null>(null);
/** Пользователь у нижнего края: можно следовать за новым контентом. */
const stickToBottom = ref(true);
const NEAR_BOTTOM_PX = 48;
// Пока идет плавный переход по мини-карте, лента не считается "прилипшей"
// к низу: иначе автоскролл во время стрима тут же утащил бы ее обратно.
let navigating = false;
let navigateTimer: number | undefined;

type ChatEntry =
  | { kind: "message"; key: string; message: DisplayMessage }
  | { kind: "toolGroup"; key: string; items: DisplayMessage[] };

/**
 * Строки чата: подряд идущие вызовы инструментов с результатами склеиваются
 * в одну сворачиваемую карточку (как в терминале). Одиночный вызов и любой
 * другой элемент (текст, размышления) разрывают цепочку.
 */
const entries = computed<ChatEntry[]>(() => {
  const result: ChatEntry[] = [];
  let chain: DisplayMessage[] = [];

  const flushChain = (): void => {
    if (chain.length === 0) return;
    const toolUses = chain.filter((item) => item.kind === "tool_use").length;
    if (toolUses >= 2) {
      result.push({ kind: "toolGroup", key: `group-${chain[0]?.id ?? ""}`, items: chain });
    } else {
      for (const message of chain) {
        result.push({ kind: "message", key: message.id, message });
      }
    }
    chain = [];
  };

  for (const message of props.tab.messages) {
    if (message.kind === "tool_use" || message.kind === "tool_result") {
      chain.push(message);
      continue;
    }
    flushChain();
    result.push({ kind: "message", key: message.id, message });
  }
  flushChain();
  return result;
});

/** Маркеры ходов для мини-карты справа. */
const turnMarkers = computed(() => buildChatTurns(props.tab.messages));

function onScroll(): void {
  const element = listElement.value;
  if (!element || navigating) return;
  stickToBottom.value = element.scrollHeight - element.scrollTop - element.clientHeight < NEAR_BOTTOM_PX;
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

onBeforeUnmount(() => window.clearTimeout(navigateTimer));

function scrollToBottom(): void {
  const element = listElement.value;
  if (!element) return;
  element.scrollTop = element.scrollHeight;
  stickToBottom.value = true;
}

function jumpToBottom(): void {
  stickToBottom.value = true;
  void nextTick(scrollToBottom);
}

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
    const last = props.tab.messages[props.tab.messages.length - 1];
    if (length > previousLength && last?.kind === "user") {
      stickToBottom.value = true;
      void nextTick(scrollToBottom);
      return;
    }
    if (autoScrollEnabled.value && stickToBottom.value) {
      void nextTick(scrollToBottom);
    }
  },
);
</script>

<template>
  <div class="message-area">
    <div ref="listElement" class="message-list" @scroll.passive="onScroll">
      <div class="message-column">
        <template v-for="entry in entries" :key="entry.key">
          <ToolGroupCard
            v-if="entry.kind === 'toolGroup'"
            :id="`chat-msg-${entry.items[0]?.id ?? entry.key}`"
            :items="entry.items"
          />
          <template v-else>
            <UserMessage
              v-if="entry.message.kind === 'user'"
              :id="`chat-msg-${entry.message.id}`"
              :message="entry.message"
            />
            <AssistantMessage
              v-else-if="entry.message.kind === 'assistant'"
              :id="`chat-msg-${entry.message.id}`"
              :message="entry.message"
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
            <CommandMessage
              v-else-if="entry.message.kind === 'command'"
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
          </template>
        </template>
        <StreamingMessage v-if="tab.streamingThinking" kind="thinking" :block="tab.streamingThinking" />
        <StreamingMessage v-if="tab.streamingText" kind="assistant" :block="tab.streamingText" />
      </div>
    </div>
    <!-- Кнопка живет в правой полке, между контентом и рейкой мини-карты,
         и не перекрывает сообщения. -->
    <button v-if="!stickToBottom" class="scroll-bottom" title="Прокрутить вниз" @click="jumpToBottom">
      <Icon name="arrowDown" :size="16" />
    </button>
    <ChatMinimap
      v-if="turnMarkers.length > 1"
      :markers="turnMarkers"
      :scroll-container="listElement"
      @navigate="onMinimapNavigate"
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
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  /* Справа полка под рейку мини-карты и кнопку прокрутки: как в референсе,
     80px от края под рейку, сообщения заканчиваются левее. */
  padding: 16px 70px 16px 20px;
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

/* Узкая колонка: полка под мини-карту не нужна, она убирается совсем. */
@container (max-width: 560px) {
  .message-list {
    padding-right: 16px;
  }

  .scroll-bottom {
    right: 12px;
  }

  :deep(.chat-minimap) {
    display: none;
  }
}
</style>
