<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";

import { resolvePermission } from "../../lib/modules/session-manager";
import { describeToolCall } from "../../lib/modules/tool-format";
import { canTakeAutofocus, onArrowNavigate } from "../../lib/modules/ui-focus";
import type { SessionTab } from "../../lib/types";

const props = defineProps<{ tab: SessionTab }>();

const allowButton = ref<HTMLButtonElement | null>(null);
const permission = computed(() => props.tab.pendingPermission);
const requestId = computed(() => permission.value?.requestId ?? "");

/** Человекочитаемое описание запроса вместо сырого JSON: для Bash это
 *  команда и подпись, для Edit/Write - путь и размер правки. */
const toolView = computed(() => {
  const current = permission.value;
  if (!current) return null;
  let input: unknown = current.inputData;
  if (input === undefined) {
    try {
      input = JSON.parse(current.input);
    } catch {
      input = undefined;
    }
  }
  return describeToolCall(current.toolName, input);
});

const rawRequest = computed(() => permission.value?.input ?? "");

/** Автофокус на «Разрешить» при появлении запроса; если пользователь
 *  печатает в поле ввода, фокус не отбираем. */
watch(
  requestId,
  async (id) => {
    if (!id || !canTakeAutofocus()) return;
    await nextTick();
    allowButton.value?.focus();
  },
  { immediate: true },
);
</script>

<template>
  <div class="permission-card">
    <div class="permission-body">
      <p class="permission-title">
        Claude просит разрешение на <span class="tool-name">{{ permission?.toolName }}</span>
      </p>
      <div v-if="toolView" class="permission-request">
        <code v-if="toolView.summary" class="permission-summary">{{ toolView.summary }}</code>
        <span v-if="toolView.hint" class="permission-hint">{{ toolView.hint }}</span>
      </div>
      <details class="permission-raw">
        <summary>Показать запрос</summary>
        <pre class="permission-input">{{ rawRequest }}</pre>
      </details>
    </div>
    <div class="permission-actions" @keydown="onArrowNavigate">
      <button ref="allowButton" class="allow" @click="resolvePermission(tab.id, true)">Разрешить</button>
      <button class="deny" @click="resolvePermission(tab.id, false)">Отклонить</button>
    </div>
  </div>
</template>

<style scoped>
.permission-card {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 0 70px 10px 20px;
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

.permission-request {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.permission-summary {
  display: block;
  padding: 6px 8px;
  background: var(--bg);
  border-radius: 6px;
  color: var(--text);
  font-family: var(--mono);
  font-size: 12px;
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 96px;
  overflow: auto;
}

.permission-hint {
  color: var(--text-dim);
  font-size: 12px;
  line-height: 1.4;
}

.permission-raw {
  margin-top: 4px;
}

.permission-raw summary {
  display: inline-block;
  color: var(--text-dim);
  font-size: 12px;
  cursor: pointer;
}

.permission-raw summary:hover {
  color: var(--text);
}

.permission-raw:not([open]) .permission-input {
  display: none;
}

.permission-input {
  margin: 6px 0 0;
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
  flex-shrink: 0;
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

@container (max-width: 560px) {
  .permission-card {
    margin: 0 16px 10px 20px;
  }
}

@container (max-width: 480px) {
  .permission-card {
    margin: 0 12px 10px;
  }
}

@media (max-width: 720px) {
  .permission-card {
    flex-direction: column;
    align-items: stretch;
    gap: 10px;
    padding: 12px 14px;
  }

  .permission-title {
    margin-bottom: 4px;
    font-size: 14px;
  }

  .permission-request {
    gap: 2px;
  }

  .permission-raw {
    margin-top: 2px;
  }

  .permission-summary,
  .permission-hint,
  .permission-raw summary {
    font-size: 13px;
  }

  .permission-input {
    font-size: 13px;
  }

  .permission-actions {
    flex-direction: row;
  }

  .allow,
  .deny {
    flex: 1;
    min-height: 44px;
    padding: 10px 14px;
    font-size: 14px;
  }
}
</style>
