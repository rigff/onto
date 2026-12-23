<script setup lang="ts">
import { setShowMessageFiles, showMessageFiles } from "../../lib/modules/message-files-settings";
import SettingsToggleRow from "./SettingsToggleRow.vue";
</script>

<template>
  <section class="message-files-section">
    <h2 class="section-title">Файлы в сообщениях</h2>
    <p class="section-hint">Сворачиваемый список файлов под ответами агента: фильтр источника и вид списка - внутри блока</p>
    <SettingsToggleRow
      title="Показывать список файлов"
      hint="Под ответом агента, если в нем есть файлы из действий или текста"
      :checked="showMessageFiles"
      @change="setShowMessageFiles"
    />
  </section>
</template>

<style scoped>
.message-files-section {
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
