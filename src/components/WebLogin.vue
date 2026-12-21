<script setup lang="ts">
import { onMounted, ref } from "vue";

import { loginWithToken } from "../lib/api/transport";
import { takeLoginError } from "../lib/modules/web-auth";

const token = ref("");
const error = ref<string | null>(null);
const submitting = ref(false);

onMounted(() => {
  error.value = takeLoginError();
});

/** Код меняется на cookie-сессию; после успеха страница запускает приложение. */
async function submit(): Promise<void> {
  const value = token.value.trim();
  if (!value || submitting.value) return;
  submitting.value = true;
  error.value = null;
  const result = await loginWithToken(value);
  if (result.ok) {
    window.location.reload();
    return;
  }
  submitting.value = false;
  error.value = result.error ?? "Не удалось войти";
}
</script>

<template>
  <div class="login-screen">
    <form class="login-card" @submit.prevent="submit">
      <h1 class="login-title">Onto</h1>
      <p class="login-hint">
        Введите код доступа из настроек приложения на компьютере или отсканируйте QR-код.
      </p>
      <input
        v-model="token"
        class="login-input"
        type="text"
        name="token"
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        placeholder="Код доступа"
        autofocus
      />
      <p v-if="error" class="login-error">{{ error }}</p>
      <button class="login-submit" type="submit" :disabled="!token.trim() || submitting">
        {{ submitting ? "Вход..." : "Войти" }}
      </button>
    </form>
  </div>
</template>

<style scoped>
.login-screen {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
  padding: 20px;
  background: var(--bg);
}

.login-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: 100%;
  max-width: 360px;
  padding: 24px;
  background: var(--glass-panel);
  border: 1px solid var(--border);
  border-radius: 16px;
  box-shadow: var(--shadow);
}

.login-title {
  margin: 0;
  font-size: 22px;
  font-weight: 600;
  color: var(--text);
}

.login-hint {
  margin: 0;
  font-size: 13px;
  line-height: 1.45;
  color: var(--text-dim);
}

.login-input {
  padding: 10px 12px;
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 8px;
  color: var(--text);
  font-family: var(--mono);
  font-size: 13px;
  outline: none;
}

.login-input:focus {
  border-color: var(--accent);
}

.login-error {
  margin: 0;
  font-size: 12px;
  color: var(--danger);
}

.login-submit {
  padding: 10px 14px;
  border: none;
  border-radius: 8px;
  background: var(--accent);
  color: #ffffff;
  font-size: 14px;
  font-weight: 500;
}

.login-submit:disabled {
  opacity: 0.5;
}

@media (max-width: 720px) {
  .login-screen {
    align-items: flex-start;
    padding:
      calc(48px + env(safe-area-inset-top))
      calc(16px + env(safe-area-inset-right))
      calc(16px + env(safe-area-inset-bottom))
      calc(16px + env(safe-area-inset-left));
  }

  .login-card {
    max-width: 420px;
    gap: 14px;
    padding: 22px 18px;
  }

  .login-title {
    font-size: 26px;
  }

  .login-hint {
    font-size: 14px;
  }

  .login-input {
    min-height: 48px;
    padding: 12px 14px;
    font-size: 16px;
  }

  .login-error {
    font-size: 13px;
  }

  .login-submit {
    min-height: 48px;
    font-size: 15px;
  }
}
</style>
