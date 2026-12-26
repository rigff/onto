<script setup lang="ts">
import { useVoiceModels } from "../../lib/composables/useVoiceModels";
import VoiceModelRow from "./VoiceModelRow.vue";
import VoiceModelsFooter from "./VoiceModelsFooter.vue";
import VoiceModelsToolbar from "./VoiceModelsToolbar.vue";

const {
  query,
  loading,
  refreshing,
  downloadingCode,
  deletingCode,
  errorMessage,
  filteredRows,
  vadReady,
  lidReady,
  modelsDir,
  refresh,
  download,
  select,
  remove,
} = useVoiceModels();
</script>

<template>
  <VoiceModelsToolbar v-model:query="query" :refreshing="refreshing" @refresh="refresh" />
  <p v-if="errorMessage" class="error" role="alert">{{ errorMessage }}</p>
  <div class="list">
    <p v-if="loading" class="placeholder">Загрузка списка моделей...</p>
    <p v-else-if="filteredRows.length === 0" class="placeholder">Модели не найдены</p>
    <VoiceModelRow
      v-for="row in filteredRows"
      :key="row.code"
      :row="row"
      :downloading="row.code === downloadingCode"
      :deleting="row.code === deletingCode"
      :busy="downloadingCode !== null || deletingCode !== null"
      @download="download(row.code)"
      @select="select(row.code)"
      @remove="remove(row.code)"
    />
  </div>
  <VoiceModelsFooter :vad-ready="vadReady" :lid-ready="lidReady" :models-dir="modelsDir" />
</template>

<style scoped>
.error {
  margin: 0;
  padding: 0 20px 8px;
  color: var(--danger);
  font-size: 12px;
}

.list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 0 10px 10px;
}

.placeholder {
  margin: 0;
  padding: 16px 12px;
  color: var(--text-faint);
  font-size: 13px;
}
</style>
