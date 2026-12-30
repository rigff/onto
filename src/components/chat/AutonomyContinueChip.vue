<script setup lang="ts">
import { computed } from "vue";

import { autonomyContinueLabel } from "../../lib/modules/autonomy";
import type { DisplayMessage } from "../../lib/types";
import Icon from "../ui/Icon.vue";
import { vTooltip } from "../../lib/modules/tooltip-directive";

const props = defineProps<{ message: DisplayMessage }>();

const label = computed(() => autonomyContinueLabel(props.message.text));
</script>

<template>
  <div class="autonomy-continue-row" v-tooltip="message.text">
    <span class="autonomy-continue-chip">
      <Icon name="autopilot" :size="12" />
      <span>Автопилот: {{ label }}</span>
    </span>
  </div>
</template>

<style scoped>
.autonomy-continue-row {
  display: flex;
  justify-content: center;
  padding: 2px 12px;
}

.autonomy-continue-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  padding: 2px 10px;
  border: 1px dashed var(--border-strong);
  border-radius: 999px;
  color: var(--text-faint);
  font-size: 11px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.autonomy-continue-chip svg {
  flex-shrink: 0;
}

@media (max-width: 720px) {
  .autonomy-continue-chip {
    font-size: 12px;
  }
}
</style>
