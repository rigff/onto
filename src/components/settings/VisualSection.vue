<script setup lang="ts">
import { filmGrainEnabled, setFilmGrainEnabled } from "../../lib/modules/visual-settings";
import SettingsToggleRow from "./SettingsToggleRow.vue";
</script>

<template>
  <section class="visual-section">
    <h2 class="section-title">Визуал</h2>
    <p class="section-hint">Фактура и детали оформления интерфейса</p>
    <SettingsToggleRow
      title="Пленочная фактура"
      hint="Тонкое зерно кинопленки поверх интерфейса, как у матовой бумаги"
      :checked="filmGrainEnabled"
      @change="setFilmGrainEnabled"
    />
  </section>
</template>

<style scoped>
.visual-section {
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
