<script setup lang="ts">
import { resolvePermission } from "../../lib/modules/session-manager";
import type { SessionTab } from "../../lib/types";

const props = defineProps<{ tab: SessionTab }>();
</script>

<template>
  <div class="permission-card">
    <div class="permission-body">
      <p class="permission-title">
        Claude просит разрешение на <span class="tool-name">{{ tab.pendingPermission?.toolName }}</span>
      </p>
      <pre class="permission-input">{{ tab.pendingPermission?.input }}</pre>
    </div>
    <div class="permission-actions">
      <button class="allow" @click="resolvePermission(tab.id, true)">Разрешить</button>
      <button class="deny" @click="resolvePermission(tab.id, false)">Отклонить</button>
    </div>
  </div>
</template>

<style scoped>
.permission-card {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 0 16px 10px;
  padding: 10px 14px;
  background: var(--glass-panel);
  border: 1px solid var(--accent);
  border-radius: var(--radius);
}

.permission-body {
  flex: 1;
  min-width: 0;
}

.permission-title {
  margin: 0 0 6px;
  font-size: 13px;
  color: var(--text);
}

.tool-name {
  color: var(--accent);
  font-family: var(--mono);
}

.permission-input {
  margin: 0;
  padding: 8px 10px;
  background: var(--bg);
  border-radius: 6px;
  color: var(--text-dim);
  font-size: 12px;
  max-height: 160px;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-word;
}

.permission-actions {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.allow,
.deny {
  padding: 7px 16px;
  border-radius: 6px;
  font-size: 13px;
}

.allow {
  background: var(--accent-soft);
  border: 1px solid var(--accent);
  color: var(--accent);
}

.deny {
  background: transparent;
  border: 1px solid var(--border);
  color: var(--text-dim);
}

.deny:hover {
  border-color: var(--danger);
  color: var(--danger);
}
</style>
