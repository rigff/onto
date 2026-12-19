<script setup lang="ts">
import { useTurnActivity } from "../../lib/composables/useTurnActivity";
import type { SessionTab } from "../../lib/types";

const props = defineProps<{ tab: SessionTab }>();

const { activity, spinnerFrame } = useTurnActivity(() => props.tab);
</script>

<template>
  <span v-if="activity" class="turn-status" :class="`phase-${activity.phase}`" role="status">
    <span class="turn-spinner" aria-hidden="true">{{ spinnerFrame }}</span>
    <span class="turn-label" :title="activity.label">{{ activity.label }}</span>
    <span class="turn-meta">({{ activity.elapsedLabel }} · {{ activity.phase }})</span>
  </span>
</template>

<style scoped>
.turn-status {
  display: inline-flex;
  align-items: baseline;
  gap: 5px;
  min-width: 0;
  color: var(--accent);
  font-weight: 500;
}

.turn-spinner {
  display: inline-block;
  width: 10px;
  flex-shrink: 0;
  text-align: center;
  font-size: 13px;
  line-height: 1;
}

.turn-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.turn-meta {
  flex-shrink: 0;
  color: var(--text-faint);
  font-weight: 400;
  font-variant-numeric: tabular-nums;
}
</style>
