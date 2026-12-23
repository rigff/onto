<script setup lang="ts">
import { onMounted, ref } from "vue";

import { appVersion } from "../../lib/api/app";
import ThemeSection from "./ThemeSection.vue";
import VisualSection from "./VisualSection.vue";
import ActivitySection from "./ActivitySection.vue";
import MessageFilesSection from "./MessageFilesSection.vue";
import StatusBarSection from "./StatusBarSection.vue";
import VoiceModelsDialog from "./VoiceModelsDialog.vue";
import VoiceModelsSetting from "./VoiceModelsSetting.vue";
import WebAccessSection from "./WebAccessSection.vue";

const voiceModelsDialogOpen = ref(false);
const version = ref<string | null>(null);

onMounted(() => {
  // Версия приходит из бэкенда (Cargo.toml): одинаково в окне и в браузере.
  void appVersion()
    .then((value) => {
      version.value = value;
    })
    .catch(() => {
      // Версию узнать не удалось: подвал просто скрыт.
    });
});
</script>

<template>
  <section class="settings-view">
    <header class="settings-header">
      <h1 class="settings-title">Настройки</h1>
    </header>
    <div class="settings-body">
      <div class="settings-content">
        <ThemeSection />
        <VisualSection />
        <ActivitySection />
        <MessageFilesSection />
        <StatusBarSection />
        <VoiceModelsSetting @open="voiceModelsDialogOpen = true" />
        <WebAccessSection />
      </div>
    </div>
    <footer v-if="version" class="settings-footer">v{{ version }}</footer>
    <VoiceModelsDialog v-if="voiceModelsDialogOpen" @close="voiceModelsDialogOpen = false" />
  </section>
</template>

<style scoped>
.settings-view {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  overflow: hidden;
}

.settings-header {
  padding: 12px 20px;
  border-bottom: 1px solid var(--border);
}

.settings-title {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  color: var(--text);
}

.settings-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}

.settings-content {
  display: flex;
  flex-direction: column;
  gap: 20px;
  padding: 18px 20px;
  max-width: 760px;
}

.settings-footer {
  flex-shrink: 0;
  padding: 8px 20px;
  border-top: 1px solid var(--border);
  font-size: 12px;
  color: var(--text-faint);
}

@media (max-width: 720px) {
  .settings-header {
    padding: 12px 14px;
  }

  .settings-title {
    font-size: 18px;
  }

  .settings-content {
    gap: 22px;
    padding: 14px;
  }

  .settings-footer {
    padding: 10px 14px;
    font-size: 13px;
  }
}
</style>
