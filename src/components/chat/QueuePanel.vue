<script setup lang="ts">
import { computed } from "vue";

import { composerDraft, setComposerDraft } from "../../lib/modules/composer-drafts";
import { removeQueuedMessage } from "../../lib/modules/session-manager";
import { focusComposer } from "../../lib/modules/ui-focus";
import type { QueuedMessage } from "../../lib/types";
import Icon from "../ui/Icon.vue";
import RollingCount from "../ui/RollingCount.vue";
import { vTooltip } from "../../lib/modules/tooltip-directive";

const props = defineProps<{ tabId: string; items: QueuedMessage[] }>();

/** Скрытый контекст (shell-команды) в панели очереди не показываем. */
const visibleItems = computed(() => props.items.filter((item) => !item.hidden));

/** Правит сообщение до отправки: убирает из очереди и возвращает в поле
 *  ввода, дописывая к черновику, чтобы набранное не пропало. */
function editQueued(item: QueuedMessage): void {
  removeQueuedMessage(props.tabId, item.id);
  const draft = composerDraft(props.tabId);
  setComposerDraft(props.tabId, draft.trim() ? `${draft.trimEnd()}\n${item.text}` : item.text);
  focusComposer();
}
</script>

<template>
  <Transition name="panel-slide">
    <div v-if="visibleItems.length > 0" class="queue-panel">
      <div class="queue-title">
        <Icon name="clock" :size="12" />
        <span>В очереди · <RollingCount :value="visibleItems.length" /></span>
      </div>
      <div class="queue-items">
        <div v-for="item in visibleItems" :key="item.id" class="queue-item">
          <span class="queue-text" v-tooltip="item.text || undefined">{{ item.text || "(изображение)" }}</span>
          <span v-if="item.images?.length" class="queue-images">+{{ item.images.length }} фото</span>
          <button
            v-if="!item.images?.length"
            class="queue-edit"
            :aria-label="`Вернуть в поле ввода: ${item.text || 'изображение'}`"
            v-tooltip="'Вернуть в поле ввода'"
            @click="editQueued(item)"
          >
            <Icon name="pencil" :size="12" />
          </button>
          <button
            class="queue-remove"
            :aria-label="`Убрать из очереди: ${item.text || 'изображение'}`"
            v-tooltip="'Убрать из очереди'"
            @click="removeQueuedMessage(tabId, item.id)"
          >
            <Icon name="x" :size="12" />
          </button>
        </div>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.queue-panel {
  border-top: 1px solid var(--border);
  background: var(--surface-high);
  padding: 8px 16px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  /* Длинная очередь не должна съедать ленту: список листается внутри. */
  max-height: min(200px, calc(var(--viewport-h, 100vh) * 26 / 100));
}

.queue-title {
  display: flex;
  align-items: center;
  flex-shrink: 0;
  gap: 6px;
  color: var(--accent);
  font-size: 12px;
  font-weight: 600;
}

.queue-items {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.queue-item {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: var(--text-dim);
}

.queue-edit,
.queue-remove {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 20px;
  height: 20px;
  padding: 0;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--text-faint);
}

.queue-edit:hover,
.queue-remove:hover {
  color: var(--text);
  background: var(--hover-strong);
}

.queue-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  flex: 1;
  min-width: 0;
}

.queue-images {
  color: var(--text-faint);
  font-size: 12px;
  flex-shrink: 0;
}

.panel-slide-enter-active,
.panel-slide-leave-active {
  transition: opacity 0.16s ease, transform 0.18s cubic-bezier(0.2, 0.9, 0.3, 1);
}

.panel-slide-enter-from,
.panel-slide-leave-to {
  opacity: 0;
  transform: translateY(8px);
}

@media (max-width: 720px) {
  .queue-panel {
    padding: 8px 12px;
  }

  .queue-title {
    font-size: 13px;
  }

  .queue-item {
    min-height: 42px;
    gap: 6px;
  }

  .queue-edit,
  .queue-remove {
    width: 42px;
    height: 42px;
    border-radius: 8px;
  }

  .queue-remove {
    margin-right: -8px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .panel-slide-enter-from,
  .panel-slide-leave-to {
    transform: none;
  }
}
</style>
