<script setup lang="ts">
import { isTauri, logoutWeb } from "../../lib/api/transport";
import { useWebAccess } from "../../lib/composables/useWebAccess";
import WebAccessConnection from "./WebAccessConnection.vue";
import { vTooltip } from "../../lib/modules/tooltip-directive";

const isWindow = isTauri();
const { info, busy, error, draft, dirty, saved, save, regenerate } = useWebAccess();
</script>

<template>
  <section class="web-access">
    <h2 class="section-title">Веб-доступ</h2>
    <template v-if="isWindow">
      <p class="section-hint">Подключение с телефона или другого устройства через браузер</p>
      <div class="web-form">
        <label class="web-check">
          <input v-model="draft.enabled" type="checkbox" />
          <span>Разрешить подключение по сети</span>
        </label>
        <div class="web-row">
          <label class="web-field">
            <span>Порт</span>
            <input v-model.number="draft.port" type="number" min="1024" max="65535" />
          </label>
          <label class="web-check">
            <input v-model="draft.https" type="checkbox" />
            <span>HTTPS (для голоса с телефона)</span>
          </label>
          <button
            class="web-save"
            :class="{ saved }"
            :disabled="busy || !dirty"
            v-tooltip="dirty ? 'Применить настройки доступа' : 'Изменений нет'"
            @click="save"
          >
            {{ busy ? "Применяю..." : saved ? "Сохранено" : "Сохранить" }}
          </button>
          <span class="web-save-status" role="status" aria-live="polite">
            {{ busy ? "Применяю настройки веб-доступа" : saved ? "Настройки веб-доступа сохранены" : "" }}
          </span>
        </div>
      </div>
      <p v-if="error || info?.error" class="web-error" role="alert">{{ error ?? info?.error }}</p>
      <WebAccessConnection
        v-if="info?.running"
        :info="info"
        :busy="busy"
        @regenerate="regenerate"
      />
    </template>
    <template v-else>
      <p class="web-browser-hint">Вы открыли Onto в браузере на другом устройстве</p>
      <p class="web-hint">
        Доступом управляют в приложении Onto на основной машине, а здесь можно выйти на этом устройстве.
      </p>
      <button class="web-outline" @click="logoutWeb">Выйти</button>
    </template>
  </section>
</template>

<style scoped>
.web-access {
  flex-shrink: 0;
}

.section-title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  color: var(--text);
}

.section-hint,
.web-browser-hint {
  margin: 3px 0 10px;
  font-size: 12px;
  color: var(--text-dim);
}

.web-form {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 14px;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--surface);
}

.web-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 14px;
}

.web-check {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: 13px;
  color: var(--text);
}

.web-field {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: 13px;
  color: var(--text);
}

.web-field input {
  width: 78px;
  padding: 5px 8px;
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 7px;
  color: var(--text);
  font-size: 13px;
}

.web-save {
  margin-left: auto;
  padding: 6px 14px;
  border: 1px solid var(--accent);
  border-radius: 8px;
  background: transparent;
  color: var(--accent);
  font-size: 13px;
}

.web-save:hover:not(:disabled) {
  background: var(--accent-soft);
}

.web-save:disabled {
  opacity: 0.5;
}

/* Подтверждение сохранения: спокойный зеленый статус на пару секунд. */
.web-save.saved {
  border-color: var(--green);
  color: var(--green);
}

/* Живой регион для озвучки состояния: визуально текст дублирует кнопка. */
.web-save-status {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

.web-error {
  margin: 10px 0 0;
  font-size: 12px;
  color: var(--danger);
}

.web-hint {
  margin: 0 0 10px;
  font-size: 13px;
  color: var(--text-dim);
}

.web-outline {
  padding: 7px 14px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  color: var(--text);
  font-size: 13px;
}

.web-outline:hover {
  border-color: var(--border-strong);
}

@media (max-width: 720px) {
  .section-title {
    font-size: 16px;
  }

  .section-hint,
  .web-browser-hint {
    margin-bottom: 12px;
    font-size: 13px;
  }

  .web-form {
    gap: 12px;
    padding: 12px;
  }

  .web-check {
    gap: 10px;
    min-height: 42px;
    font-size: 14px;
  }

  .web-check input {
    width: 20px;
    height: 20px;
  }

  .web-field {
    gap: 10px;
    font-size: 14px;
  }

  .web-field input {
    width: 96px;
    min-height: 44px;
    padding: 8px 10px;
    font-size: 16px;
  }

  .web-save {
    min-height: 44px;
    padding: 10px 16px;
    font-size: 14px;
  }

  .web-error {
    font-size: 13px;
  }

  .web-hint {
    font-size: 14px;
  }

  .web-outline {
    min-height: 44px;
    padding: 10px 16px;
    font-size: 14px;
  }
}
</style>
