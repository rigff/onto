<script setup lang="ts">
import { computed } from "vue";

import { describeVoiceModelLanguages, selectedVoiceModel } from "../../lib/modules/voice-models";
import Icon from "../ui/Icon.vue";

defineEmits<{ open: [] }>();

const languages = computed(() => describeVoiceModelLanguages(selectedVoiceModel.value));
</script>

<template>
  <section class="voice-setting">
    <h2 class="section-title">Голосовая модель</h2>
    <p class="section-hint">Распознавание речи идет локально (tinyasr)</p>
    <div class="voice-current">
      <div class="voice-current-info">
        <span class="voice-current-code">{{ selectedVoiceModel }}</span>
        <span class="voice-current-languages">{{ languages }}</span>
      </div>
      <button class="voice-choose" @click="$emit('open')">
        <Icon name="mic" :size="15" />
        Выбрать модель
      </button>
    </div>
  </section>
</template>

<style scoped>
.voice-setting {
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

.voice-current {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 12px 14px;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--surface);
}

.voice-current-info {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.voice-current-code {
  font-weight: 600;
  color: var(--text);
}

.voice-current-languages {
  color: var(--text-dim);
  font-size: 12px;
}

.voice-choose {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 7px 14px;
  border: 1px solid var(--accent);
  border-radius: 8px;
  background: transparent;
  color: var(--accent);
  font-size: 13px;
  white-space: nowrap;
}

.voice-choose:hover {
  background: var(--accent-soft);
}

@media (max-width: 720px) {
  .section-title {
    font-size: 16px;
  }

  .section-hint {
    margin-bottom: 12px;
    font-size: 13px;
  }

  .voice-current {
    gap: 10px;
    padding: 12px;
  }

  .voice-current-code {
    font-size: 15px;
  }

  .voice-current-languages {
    font-size: 13px;
  }

  .voice-choose {
    min-height: 44px;
    padding: 10px 14px;
    font-size: 14px;
  }

  .voice-choose svg {
    width: 17px;
    height: 17px;
  }
}
</style>
