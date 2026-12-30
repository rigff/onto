<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";

import { isChatExpanded, rememberChatExpanded } from "../../lib/modules/chat-expanded";
import { useStableMessageKeys } from "../../lib/modules/chat-stable-keys";
import { formatCount } from "../../lib/modules/format-count";
import { formatClock, formatDuration } from "../../lib/modules/timestamps";
import type { DisplayMessage } from "../../lib/types";
import Icon from "../ui/Icon.vue";
import { vTooltip } from "../../lib/modules/tooltip-directive";

const props = defineProps<{ message: DisplayMessage }>();

const stableKey = useStableMessageKeys();
const expandKey = computed(() => stableKey("message", props.message.id));
const expanded = ref(isChatExpanded(expandKey.value));
const textElement = ref<HTMLElement | null>(null);

interface ThinkingDetail {
  key: string;
  text: string;
  title?: string;
}

// Счетчики токенов, символов и время - подробности раскрытия: в свернутой
// строке остаются только название и длительность.
const details = computed<ThinkingDetail[]>(() => {
  const list: ThinkingDetail[] = [];
  if (props.message.thinkingTokens) {
    list.push({
      key: "tokens",
      text: `${formatCount(props.message.thinkingTokens)} ток.`,
      title: "Оценка токенов размышлений",
    });
  }
  if (props.message.streaming) {
    list.push({ key: "size", text: `${formatCount(props.message.text.length)} симв.` });
  }
  if (props.message.timestampMs && !props.message.streaming) {
    list.push({ key: "time", text: formatClock(props.message.timestampMs) });
  }
  return list;
});

function toggle(): void {
  expanded.value = !expanded.value;
  rememberChatExpanded(expandKey.value, expanded.value);
}

// Раскрытые живые размышления следуют за новыми фрагментами.
watch(
  () => props.message.text.length,
  async () => {
    if (!expanded.value || !props.message.streaming) return;
    await nextTick();
    const element = textElement.value;
    if (element) element.scrollTop = element.scrollHeight;
  },
);
</script>

<template>
  <div class="thinking">
    <button class="thinking-header" :aria-expanded="expanded" @click="toggle">
      <Icon class="row-icon thinking-chevron" name="chevron" :size="12" :rotate="expanded ? 90 : 0" />
      <span>{{ message.streaming ? "Размышляет..." : "Размышления" }}</span>
      <template v-if="message.durationMs !== undefined">
        <span class="thinking-sep" aria-hidden="true"> · </span>
        <span class="thinking-duration">{{ formatDuration(message.durationMs) }}</span>
      </template>
    </button>
    <Transition name="fold">
      <div v-if="expanded" class="thinking-fold fold">
        <div class="fold-inner">
          <p v-if="details.length > 0" class="thinking-details">
            <template v-for="(detail, index) in details" :key="detail.key">
              <span v-if="index > 0" class="thinking-sep" aria-hidden="true"> · </span>
              <span v-tooltip="detail.title">{{ detail.text }}</span>
            </template>
          </p>
          <pre ref="textElement" class="thinking-text">{{ message.text }}</pre>
        </div>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.thinking-header {
  display: flex;
  align-items: center;
  gap: 0;
  padding: 2px 0;
  background: transparent;
  border: none;
  color: var(--text-faint);
  font-size: 12px;
  font-style: italic;
}

.thinking-chevron {
  margin-right: 8px;
}

.thinking-header:hover {
  color: var(--text-dim);
}

.thinking-duration {
  color: var(--text-dim);
  font-style: normal;
  font-variant-numeric: tabular-nums;
}

.thinking-sep {
  font-style: normal;
  white-space: pre;
}

.thinking-details {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0;
  margin: 4px 0 0;
  padding-left: 20px;
  color: var(--text-faint);
  font-size: 11px;
  font-style: normal;
  font-variant-numeric: tabular-nums;
}

.thinking-text {
  margin: 6px 0 0;
  padding: 10px 12px;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 8px;
  color: var(--text-dim);
  font-size: 12px;
  max-height: 360px;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-word;
  font-style: italic;
}

@media (max-width: 720px) {
  .thinking-header {
    min-height: 42px;
    padding: 8px 6px;
    font-size: 13px;
  }

  .thinking-text {
    font-size: 13px;
  }
}
</style>
