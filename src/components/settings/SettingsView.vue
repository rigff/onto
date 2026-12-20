<script setup lang="ts">
import { onMounted, ref } from "vue";
import { getVersion } from "@tauri-apps/api/app";

import ThemeSection from "./ThemeSection.vue";
import ActivitySection from "./ActivitySection.vue";
import StatusBarSection from "./StatusBarSection.vue";
import VoiceModelsDialog from "./VoiceModelsDialog.vue";
import VoiceModelsSetting from "./VoiceModelsSetting.vue";

const voiceModelsDialogOpen = ref(false);
const version = ref<string | null>(null);

onMounted(() => {
  // Версия берется у Tauri (tauri.conf.json), то есть у собранного приложения.
  void getVersion()
    .then((value) => {
      version.value = value;
    })
    .catch(() => {
      // В обычном браузере без Tauri версию не узнать: подвал просто скрыт.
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
        <ActivitySection />
        <StatusBarSection />
        <VoiceModelsSetting @open="voiceModelsDialogOpen = true" />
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
  padding: 10px 20px;
  border-top: 1px solid var(--border);
  color: var(--text-faint);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
</style>
