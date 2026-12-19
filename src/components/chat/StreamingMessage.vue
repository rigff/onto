<script setup lang="ts">
import { computed } from "vue";

import type { DisplayMessage, StreamingBlock } from "../../lib/types";
import AssistantMessage from "./AssistantMessage.vue";
import ThinkingBlock from "./ThinkingBlock.vue";

const props = defineProps<{ block: StreamingBlock; kind: "assistant" | "thinking" }>();

/**
 * Текст блока читается здесь, а не в MessageList: дельты стрима
 * перерисовывают только этот блок, а не всю ленту целиком.
 */
const message = computed<DisplayMessage>(() => ({
  id: props.block.id,
  kind: props.kind,
  text: props.block.text,
  streaming: true,
}));
</script>

<template>
  <AssistantMessage v-if="kind === 'assistant'" :message="message" />
  <ThinkingBlock v-else :message="message" />
</template>
