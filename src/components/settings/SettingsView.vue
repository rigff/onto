<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref } from "vue";

import { appVersion } from "../../lib/api/app";
import { openSettingsSegment } from "../../lib/modules/settings-segments";
import { uiZoom } from "../../lib/modules/ui-zoom";
import SettingsSegment from "./SettingsSegment.vue";
import ThemeSection from "./ThemeSection.vue";
import VisualSection from "./VisualSection.vue";
import ActivitySection from "./ActivitySection.vue";
import AutopilotSection from "./AutopilotSection.vue";
import CapabilitiesSection from "./CapabilitiesSection.vue";
import FolderPresetsSection from "./FolderPresetsSection.vue";
import ProjectMemorySection from "./ProjectMemorySection.vue";
import HotkeysSection from "./HotkeysSection.vue";
import MessageFilesSection from "./MessageFilesSection.vue";
import NotificationsSection from "./NotificationsSection.vue";
import StatusBarSection from "./StatusBarSection.vue";
import VoiceModelsDialog from "./VoiceModelsDialog.vue";
import VoiceModelsSetting from "./VoiceModelsSetting.vue";
import WebAccessSection from "./WebAccessSection.vue";

const voiceModelsDialogOpen = ref(false);
const version = ref<string | null>(null);
const bodyElement = ref<HTMLElement | null>(null);

/** Место в настройках помним между открытиями вкладки: вернувшись к голосу
 *  или веб-доступу, не приходится листать заново. */
const SCROLL_STORAGE_KEY = "onto.settings-scroll";
let scrollSaveTimer: number | undefined;

function saveScrollPosition(): void {
  window.clearTimeout(scrollSaveTimer);
  scrollSaveTimer = undefined;
  const body = bodyElement.value;
  if (!body) return;
  try {
    localStorage.setItem(SCROLL_STORAGE_KEY, String(Math.round(body.scrollTop)));
  } catch {
    // Хранилище недоступно: настройки просто откроются сверху.
  }
}

function onBodyScroll(): void {
  if (scrollSaveTimer !== undefined) return;
  scrollSaveTimer = window.setTimeout(saveScrollPosition, 150);
}

/** Якорные разделы настроек: короткие подписи, ведут к своей секции. */
const SETTINGS_SECTIONS = [
  { id: "settings-theme", label: "Тема" },
  { id: "settings-visual", label: "Визуал" },
  { id: "settings-activity", label: "Лента" },
  { id: "settings-files", label: "Файлы" },
  { id: "settings-statusbar", label: "Статус-бар" },
  { id: "settings-autopilot", label: "Автопилот" },
  { id: "settings-presets", label: "Пресеты" },
  { id: "settings-memory", label: "Память" },
  { id: "settings-capabilities", label: "Возможности" },
  { id: "settings-voice", label: "Голос" },
  { id: "settings-hotkeys", label: "Клавиши" },
  { id: "settings-web", label: "Веб-доступ" },
  { id: "settings-notifications", label: "Уведомления" },
] as const;

async function scrollToSection(id: string): Promise<void> {
  // Свернутый сегмент сначала раскрываем, потом уже скроллим к нему.
  openSettingsSegment(id);
  await nextTick();
  const body = bodyElement.value;
  const target = document.getElementById(id);
  if (!body || !target) return;
  const top =
    (target.getBoundingClientRect().top - body.getBoundingClientRect().top) / uiZoom() +
    body.scrollTop;
  body.scrollTo({ top: Math.max(0, top - 8), behavior: "smooth" });
}

onMounted(async () => {
  // Версия приходит из бэкенда (Cargo.toml): одинаково в окне и в браузере.
  void appVersion()
    .then((value) => {
      version.value = value;
    })
    .catch(() => {
      // Версию узнать не удалось: подвал просто скрыт.
    });
  await nextTick();
  const body = bodyElement.value;
  if (!body) return;
  try {
    const stored = Number(localStorage.getItem(SCROLL_STORAGE_KEY));
    if (Number.isFinite(stored) && stored > 0) body.scrollTop = stored;
  } catch {
    // Битое хранилище: открываем настройки сверху.
  }
});

onBeforeUnmount(saveScrollPosition);
</script>

<template>
  <section class="settings-view">
    <header class="settings-header">
      <h1 class="settings-title">Настройки</h1>
      <nav class="settings-nav" aria-label="Разделы настроек">
        <button
          v-for="section in SETTINGS_SECTIONS"
          :key="section.id"
          class="settings-nav-chip"
          @click="scrollToSection(section.id)"
        >
          {{ section.label }}
        </button>
      </nav>
    </header>
    <div ref="bodyElement" class="settings-body" @scroll="onBodyScroll">
      <div class="settings-content">
        <SettingsSegment id="settings-theme" title="Тема" hint="Оформление интерфейса приложения">
          <ThemeSection />
        </SettingsSegment>
        <SettingsSegment id="settings-visual" title="Визуал" hint="Фактура и детали оформления интерфейса">
          <VisualSection />
        </SettingsSegment>
        <SettingsSegment
          id="settings-activity"
          title="Лента чата"
          hint="Как показывать действия агента между текстовыми ответами"
        >
          <ActivitySection />
        </SettingsSegment>
        <SettingsSegment
          id="settings-files"
          title="Файлы в сообщениях"
          hint="Сворачиваемый список файлов под ответами агента: фильтр источника и вид списка - внутри блока"
        >
          <MessageFilesSection />
        </SettingsSegment>
        <SettingsSegment
          id="settings-statusbar"
          title="Статус-бар"
          hint="Что показывать в нижней строке сессии"
        >
          <StatusBarSection />
        </SettingsSegment>
        <SettingsSegment
          id="settings-autopilot"
          title="Автопилот"
          hint="Общие значения по умолчанию: в диалоге запуска автопилота (режим «Автопилот» в меню режимов) их можно переопределить для конкретной сессии"
        >
          <AutopilotSection />
        </SettingsSegment>
        <SettingsSegment
          id="settings-presets"
          title="Пресеты папок"
          hint="Модель, режим разрешений, настройки автопилота и стартовый промпт для новых сессий в папке"
        >
          <FolderPresetsSection />
        </SettingsSegment>
        <SettingsSegment
          id="settings-memory"
          title="Память проекта"
          hint="CLAUDE.md и AGENTS.md папки и глобальный CLAUDE.md: смотреть и править, не выходя из Onto"
        >
          <ProjectMemorySection />
        </SettingsSegment>
        <SettingsSegment
          id="settings-capabilities"
          title="Возможности"
          hint="MCP-серверы, скиллы, команды и подагенты проекта и пользователя"
        >
          <CapabilitiesSection />
        </SettingsSegment>
        <SettingsSegment
          id="settings-voice"
          title="Голосовая модель"
          hint="Распознавание речи идет локально (tinyasr)"
        >
          <VoiceModelsSetting @open="voiceModelsDialogOpen = true" />
        </SettingsSegment>
        <SettingsSegment
          id="settings-hotkeys"
          title="Горячие клавиши"
          hint="Основные сочетания; в меню, диалогах и списках работают стрелки, Home и End, а Esc закрывает верхний слой"
        >
          <HotkeysSection />
        </SettingsSegment>
        <SettingsSegment
          id="settings-web"
          title="Веб-доступ"
          hint="Подключение с телефона или другого устройства через браузер"
        >
          <WebAccessSection />
        </SettingsSegment>
        <SettingsSegment
          id="settings-notifications"
          title="Уведомления"
          hint="Пуши на телефон через ntfy: что и куда отправлять"
        >
          <NotificationsSection />
        </SettingsSegment>
      </div>
    </div>
    <footer v-if="version" class="settings-footer">v{{ version }}</footer>
    <Transition name="overlay-dialog">
      <VoiceModelsDialog v-if="voiceModelsDialogOpen" @close="voiceModelsDialogOpen = false" />
    </Transition>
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
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 20px 10px;
  border-bottom: 1px solid var(--border);
}

.settings-title {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  color: var(--text);
}

.settings-nav {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  max-width: 760px;
  overflow-x: auto;
  scrollbar-width: none;
}

.settings-nav-chip {
  flex-shrink: 0;
  padding: 4px 10px;
  background: transparent;
  border: 1px solid var(--border);
  border-radius: 999px;
  color: var(--text-dim);
  font-size: 12px;
  white-space: nowrap;
  transition:
    background-color 0.15s ease,
    color 0.15s ease,
    border-color 0.15s ease,
    transform 0.12s ease;
}

.settings-nav-chip:hover {
  background: var(--hover);
  border-color: var(--border-strong);
  color: var(--text);
}

.settings-nav-chip:active {
  transform: scale(0.96);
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
    gap: 8px;
    padding: 10px 14px;
  }

  /* На телефоне чипы не переносятся, а листаются по горизонтали одной строкой. */
  .settings-nav {
    flex-wrap: nowrap;
  }

  .settings-nav-chip {
    min-height: 42px;
    padding: 9px 14px;
    font-size: 14px;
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

@media (prefers-reduced-motion: reduce) {
  .settings-nav-chip:active {
    transform: none;
  }
}
</style>
