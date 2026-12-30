<script setup lang="ts">
import { vTooltip } from "../../lib/modules/tooltip-directive";

defineProps<{ vadReady: boolean; lidReady: boolean; modelsDir: string }>();
</script>

<template>
  <footer class="footer">
    <span class="deps">
      Silero VAD: {{ vadReady ? "установлен" : "не установлен" }} ·
      tinylid: {{ lidReady ? "установлен" : "не установлен" }}
    </span>
    <span class="models-dir" v-tooltip="modelsDir">{{ modelsDir }}</span>
  </footer>
</template>

<style scoped>
.footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 12px 20px;
  border-top: 1px solid var(--border);
  color: var(--text-faint);
  font-size: 12px;
}

.models-dir {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
