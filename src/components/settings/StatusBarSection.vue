<script setup lang="ts">
import { setShowTurnCost, showTurnCost } from "../../lib/modules/status-bar-settings";
import SettingsToggleRow from "./SettingsToggleRow.vue";
</script>

<template>
  <section class="status-bar-section">
    <h2 class="section-title">Статус-бар</h2>
    <p class="section-hint">Что показывать в нижней строке сессии</p>
    <SettingsToggleRow
      title="Стоимость ответа"
      hint="Показывать ценник рядом с временем ответа"
      :checked="showTurnCost"
      @change="setShowTurnCost"
    />
  </section>
</template>

<style scoped>
.status-bar-section {
  flex-shrink: 0;
}

.section-title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  color: var(--text);
}

.section-hint {
  margin: 3px 0 10px;
  font-size: 12px;
  color: var(--text-dim);
}

@media (max-width: 720px) {
  .section-title {
    font-size: 16px;
  }

  .section-hint {
    margin-bottom: 12px;
    font-size: 13px;
  }
}
</style>
