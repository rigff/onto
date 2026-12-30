<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";

import { autonomyOf } from "../../lib/modules/autonomy";
import { copyText } from "../../lib/modules/code-copy";
import { useFocusTrap } from "../../lib/composables/useFocusTrap";
import { registerOverlay } from "../../lib/modules/overlay-stack";
import { buildShiftRetro, formatRetroText } from "../../lib/modules/retro";
import { closeRetroDialog } from "../../lib/modules/retro-dialog";
import { tabs } from "../../lib/modules/session-manager";
import { sessionDisplayTitle } from "../../lib/modules/session-titles";
import { vTooltip } from "../../lib/modules/tooltip-directive";
import Icon from "../ui/Icon.vue";
import RetroReport from "./RetroReport.vue";

/** Ретро смены (B13): что сделано за смену, сколько стоило и где агент
 *  ошибался или повторялся. Все цифры считаются на этом устройстве. */
const props = defineProps<{ tabId: string }>();

const tab = computed(() => tabs.find((candidate) => candidate.id === props.tabId) ?? null);
const state = computed(() => autonomyOf(props.tabId));
const now = ref(Date.now());
const retro = computed(() => (tab.value ? buildShiftRetro(tab.value, state.value, now.value) : null));
const title = computed(() => (tab.value ? sessionDisplayTitle(tab.value.id, tab.value.title) : ""));

const notice = ref<string | null>(null);
const dialogElement = ref<HTMLElement | null>(null);
useFocusTrap(dialogElement, { initialSelector: ".retro-close" });
let disposeOverlay: (() => void) | null = null;
onMounted(() => {
  now.value = Date.now();
  disposeOverlay = registerOverlay(closeRetroDialog);
});
onBeforeUnmount(() => disposeOverlay?.());

async function copyReport(): Promise<void> {
  if (!retro.value || !retro.value.hasShift) return;
  if (await copyText(formatRetroText(retro.value, title.value))) {
    notice.value = "Отчет скопирован";
  }
}
</script>

<template>
  <Transition name="overlay-dialog" appear>
    <div class="retro-backdrop" @click="closeRetroDialog">
      <div
        ref="dialogElement"
        class="retro-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="retro-dialog-title"
        @click.stop
      >
        <header class="retro-header">
          <div class="retro-heading">
            <h2 id="retro-dialog-title" class="retro-title">Ретро смены</h2>
            <p class="retro-subtitle">
              Отчет по сессии «{{ title }}»: длительность, расход, ошибки и повторы.
              Считается на этом устройстве и никуда не отправляется.
            </p>
          </div>
          <button
            class="retro-close"
            type="button"
            aria-label="Закрыть"
            v-tooltip="'Закрыть'"
            @click="closeRetroDialog"
          >
            <Icon name="x" :size="14" />
          </button>
        </header>

        <RetroReport v-if="retro" :retro="retro" />

        <p v-if="notice" class="retro-notice" role="status">{{ notice }}</p>
        <div class="retro-actions">
          <button
            class="retro-copy"
            type="button"
            :disabled="!retro?.hasShift"
            v-tooltip="retro?.hasShift ? 'Скопировать отчет в буфер' : 'Смены еще не было: копировать нечего'"
            @click="copyReport"
          >
            Скопировать отчет
          </button>
        </div>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.retro-backdrop {
  position: fixed;
  inset: 0;
  z-index: 92;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--backdrop);
}

.retro-dialog {
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: 580px;
  max-width: calc(var(--viewport-w, 100vw) - 40px);
  max-height: calc(var(--viewport-h, 100vh) - 40px);
  overflow-y: auto;
  padding: 16px 18px;
  background: var(--glass-panel);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  box-shadow: var(--shadow);
}

.retro-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.retro-heading {
  min-width: 0;
}

.retro-title {
  margin: 0;
  color: var(--text);
  font-size: 20px;
  font-weight: 700;
}

.retro-subtitle {
  margin: 4px 0 0;
  color: var(--text-dim);
  font-size: 12px;
  line-height: 1.45;
}

.retro-close {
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

.retro-close:hover {
  color: var(--text);
  background: var(--hover);
}

.retro-notice {
  margin: 0;
  color: var(--green);
  font-size: 12px;
}

.retro-actions {
  display: flex;
  justify-content: flex-end;
}

.retro-copy {
  min-height: 30px;
  padding: 5px 12px;
  border: 1px solid var(--accent-fill);
  border-radius: 7px;
  background: var(--accent-fill);
  color: var(--on-accent);
  font-size: 13px;
}

.retro-copy:hover:not(:disabled) {
  filter: brightness(1.08);
}

.retro-copy:disabled {
  opacity: 0.55;
}

@media (max-width: 720px) {
  .retro-backdrop {
    align-items: flex-end;
  }

  .retro-dialog {
    width: 100%;
    max-width: 100%;
    max-height: calc(var(--viewport-h, 100vh) * 92 / 100);
    padding: 14px 14px calc(14px + env(safe-area-inset-bottom));
    border-radius: 16px 16px 0 0;
  }

  .retro-title {
    font-size: 18px;
  }

  .retro-subtitle,
  .retro-notice {
    font-size: 13px;
  }

  .retro-close {
    width: 42px;
    height: 42px;
  }

  .retro-copy {
    flex: 1;
    min-height: 42px;
    padding: 8px 12px;
    font-size: 14px;
  }
}
</style>
