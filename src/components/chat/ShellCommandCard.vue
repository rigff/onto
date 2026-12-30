<script setup lang="ts">
import type { DisplayMessage } from "../../lib/types";
import Icon from "../ui/Icon.vue";
import { vTooltip } from "../../lib/modules/tooltip-directive";

defineProps<{ message: DisplayMessage }>();
</script>

<template>
  <div class="shell-command" v-tooltip="'Shell-команда: выполнена локально в каталоге сессии'">
    <span class="shell-prompt">
      <Icon class="row-icon" name="terminal" :size="13" />
      <span class="shell-sign">$</span>
    </span>
    <code class="shell-command-text">{{ message.text }}</code>
  </div>
</template>

<style scoped>
/* Отдельный вид от синих чипов слеш-команд: янтарная терминальная строка. */
.shell-command {
  display: flex;
  align-items: baseline;
  align-self: flex-start;
  gap: 8px;
  max-width: 100%;
  padding: 5px 10px;
  border: 1px solid var(--warning);
  border-radius: 8px;
  background: var(--warning-soft);
  font-family: var(--mono);
  font-size: 13px;
}

.shell-prompt {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
  color: var(--warning);
}

.shell-sign {
  font-weight: 600;
}

.shell-command-text {
  color: var(--text);
  white-space: pre-wrap;
  word-break: break-word;
}
</style>
