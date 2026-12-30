<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";

import { useFocusTrap } from "../../lib/composables/useFocusTrap";
import { closeCapabilitiesDialog } from "../../lib/modules/capabilities-dialog";
import { registerOverlay } from "../../lib/modules/overlay-stack";
import { tabs } from "../../lib/modules/session-manager";
import { sessionDisplayTitle } from "../../lib/modules/session-titles";
import { vTooltip } from "../../lib/modules/tooltip-directive";
import Icon from "../ui/Icon.vue";
import CapabilitiesPanel from "./CapabilitiesPanel.vue";

/** Экран возможностей сессии (B9): MCP-серверы с тумблерами на сессию,
 *  скиллы, кастомные команды и подагенты с редактором markdown. */
const props = defineProps<{ tabId: string }>();

const tab = computed(() => tabs.find((candidate) => candidate.id === props.tabId) ?? null);
const title = computed(() => (tab.value ? sessionDisplayTitle(tab.value.id, tab.value.title) : ""));

const dialogElement = ref<HTMLElement | null>(null);
useFocusTrap(dialogElement, { initialSelector: ".caps-close" });
let disposeOverlay: (() => void) | null = null;
onMounted(() => {
  disposeOverlay = registerOverlay(closeCapabilitiesDialog);
});
onBeforeUnmount(() => disposeOverlay?.());
</script>

<template>
  <Transition name="overlay-dialog" appear>
    <div class="caps-backdrop" @click="closeCapabilitiesDialog">
      <div
        ref="dialogElement"
        class="caps-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="caps-dialog-title"
        @click.stop
      >
        <header class="caps-header">
          <div class="caps-heading">
            <h2 id="caps-dialog-title" class="caps-title">Возможности сессии</h2>
            <p class="caps-subtitle">
              MCP-серверы, скиллы, кастомные команды и подагенты для «{{ title }}». Тумблеры
              MCP действуют на эту сессию: в живом процессе их применит перезапуск, а до него
              они вступят в силу при следующем запуске сессии.
            </p>
          </div>
          <button
            class="caps-close"
            type="button"
            aria-label="Закрыть"
            v-tooltip="'Закрыть'"
            @click="closeCapabilitiesDialog"
          >
            <Icon name="x" :size="14" />
          </button>
        </header>
        <CapabilitiesPanel v-if="tab" :cwd="tab.cwd" :session-id="tab.id" />
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.caps-backdrop {
  position: fixed;
  inset: 0;
  z-index: 92;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--backdrop);
}

.caps-dialog {
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: 620px;
  max-width: calc(var(--viewport-w, 100vw) - 40px);
  max-height: calc(var(--viewport-h, 100vh) - 40px);
  overflow-y: auto;
  padding: 16px 18px;
  background: var(--glass-panel);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  box-shadow: var(--shadow);
}

.caps-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.caps-heading {
  min-width: 0;
}

.caps-title {
  margin: 0;
  color: var(--text);
  font-size: 20px;
  font-weight: 700;
}

.caps-subtitle {
  margin: 4px 0 0;
  color: var(--text-dim);
  font-size: 12px;
  line-height: 1.45;
}

.caps-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 28px;
  height: 28px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-faint);
}

.caps-close:hover {
  color: var(--text);
  background: var(--hover);
}

@media (max-width: 720px) {
  .caps-backdrop {
    align-items: flex-end;
  }

  .caps-dialog {
    width: 100%;
    max-width: 100%;
    max-height: calc(var(--viewport-h, 100vh) * 92 / 100);
    padding: 14px 14px calc(14px + env(safe-area-inset-bottom));
    border-radius: 16px 16px 0 0;
  }

  .caps-title {
    font-size: 18px;
  }

  .caps-subtitle {
    font-size: 13px;
  }

  .caps-close {
    width: 42px;
    height: 42px;
  }
}
</style>
