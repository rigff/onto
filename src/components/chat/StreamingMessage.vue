<script setup lang="ts">
import { computed } from "vue";

import type { DisplayMessage, StreamingBlock } from "../../lib/types";
import AssistantMessage from "./AssistantMessage.vue";

const props = defineProps<{ block: StreamingBlock }>();

/**
 * Текст блока читается здесь, а не в MessageList: дельты стрима
 * перерисовывают только этот блок, а не всю ленту целиком.
 */
const message = computed<DisplayMessage>(() => ({
  id: props.block.id,
  kind: "assistant",
  text: props.block.text,
  streaming: true,
}));
</script>

<template>
  <AssistantMessage :message="message" />
</template>
