<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";

import { describeError } from "../../lib/api/call";
import { searchHistory, type HistorySearchHit, type HistorySearchResponse } from "../../lib/api/search";
import { useFocusTrap } from "../../lib/composables/useFocusTrap";
import { plural } from "../../lib/modules/activity-summary";
import {
  folderLabel,
  HISTORY_PERIOD_CHOICES,
  historyRoleLabel,
  sinceMsFor,
  snippetParts,
  type HistoryPeriod,
} from "../../lib/modules/history-search-format";
import {
  closeHistorySearch,
  historySearchFocusTick,
  historySearchOpen,
  openHistoryHit,
} from "../../lib/modules/history-search";
import { registerOverlay } from "../../lib/modules/overlay-stack";
import { recentSessions } from "../../lib/modules/session-manager";
import { formatSessionMoment } from "../../lib/modules/timestamps";
import Icon from "../ui/Icon.vue";
import { vTooltip } from "../../lib/modules/tooltip-directive";

/** Диалог поиска по всей истории сессий (Ctrl+Shift+F): фраза, фильтры по
 *  папке и дате, результаты с куском контекста; Enter открывает сессию. */
const SEARCH_DELAY_MS = 220;

const dialogElement = ref<HTMLElement | null>(null);
const inputElement = ref<HTMLInputElement | null>(null);
useFocusTrap(dialogElement, { initialSelector: ".history-input", active: historySearchOpen });

const query = ref("");
const folderFilter = ref("");
const period = ref<HistoryPeriod>("all");
const hits = ref<HistorySearchHit[]>([]);
const total = ref(0);
const loading = ref(false);
const searched = ref(false);
const error = ref<string | null>(null);
const activeIndex = ref(0);
let debounceTimer: number | undefined;
let requestToken = 0;

const folderOptions = computed(() => {
  const seen = new Map<string, string>();
  for (const session of recentSessions.value) {
    if (session.cwd && !seen.has(session.cwd)) seen.set(session.cwd, folderLabel(session.cwd));
  }
  return [...seen.entries()].map(([cwd, label]) => ({ cwd, label }));
});
const activeOptionId = computed(() =>
  hits.value.length > 0 ? `history-option-${activeIndex.value}` : undefined,
);
const resultLabel = computed(() => {
  const count = `${total.value} ${plural(total.value, "совпадение", "совпадения", "совпадений")}`;
  if (total.value > hits.value.length) {
    return `${count} · показаны первые ${hits.value.length}, новые сверху`;
  }
  return `${count} · новые сверху`;
});

let disposeOverlay: (() => void) | null = null;
// Слой регистрируется только пока диалог открыт: по Esc закрывается верхний
// слой, иначе открытый поиск по сессии заслонил бы этот диалог.
watch(historySearchOpen, (open) => {
  disposeOverlay?.();
  disposeOverlay = null;
  if (open) disposeOverlay = registerOverlay(closeHistorySearch);
});
onBeforeUnmount(() => {
  window.clearTimeout(debounceTimer);
  disposeOverlay?.();
});

watch([historySearchOpen, historySearchFocusTick], async () => {
  if (!historySearchOpen.value) return;
  await nextTick();
  inputElement.value?.focus();
  inputElement.value?.select();
});

watch([query, folderFilter, period], () => {
  window.clearTimeout(debounceTimer);
  // Старые хиты не должны выбираться, пока новый запрос еще не выполнен.
  hits.value = [];
  total.value = 0;
  activeIndex.value = 0;
  searched.value = false;
  const trimmed = query.value.trim();
  if (!trimmed) {
    requestToken += 1;
    loading.value = false;
    error.value = null;
    return;
  }
  loading.value = true;
  debounceTimer = window.setTimeout(() => {
    debounceTimer = undefined;
    void runSearch();
  }, SEARCH_DELAY_MS);
});

async function runSearch(): Promise<void> {
  const trimmed = query.value.trim();
  if (!trimmed) return;
  const token = ++requestToken;
  loading.value = true;
  error.value = null;
  try {
    const response: HistorySearchResponse = await searchHistory(trimmed, {
      cwd: folderFilter.value || undefined,
      sinceMs: sinceMsFor(period.value) ?? undefined,
    });
    if (token !== requestToken) return;
    hits.value = response.hits;
    total.value = response.total;
    activeIndex.value = 0;
    searched.value = true;
  } catch (caught) {
    if (token !== requestToken) return;
    error.value = describeError(caught);
    hits.value = [];
    searched.value = true;
  } finally {
    if (token === requestToken) loading.value = false;
  }
}

function clearQuery(): void {
  query.value = "";
  inputElement.value?.focus();
}

function select(hit: HistorySearchHit): void {
  const text = query.value.trim();
  closeHistorySearch();
  void openHistoryHit(hit, text);
}

function moveActive(step: number): void {
  if (hits.value.length === 0) return;
  activeIndex.value = (activeIndex.value + step + hits.value.length) % hits.value.length;
  void nextTick(() => {
    document.getElementById(`history-option-${activeIndex.value}`)?.scrollIntoView({
      block: "nearest",
    });
  });
}

function onInputKeydown(event: KeyboardEvent): void {
  if (event.key === "ArrowDown") {
    event.preventDefault();
    moveActive(1);
  } else if (event.key === "ArrowUp") {
    event.preventDefault();
    moveActive(-1);
  } else if (event.key === "Home" && hits.value.length > 0) {
    event.preventDefault();
    activeIndex.value = 0;
  } else if (event.key === "End" && hits.value.length > 0) {
    event.preventDefault();
    activeIndex.value = hits.value.length - 1;
  } else if (event.key === "Enter") {
    event.preventDefault();
    if (debounceTimer !== undefined) {
      // Enter во время задержки: ищем сразу, а не открываем старый результат.
      window.clearTimeout(debounceTimer);
      debounceTimer = undefined;
      void runSearch();
      return;
    }
    const hit = hits.value[activeIndex.value];
    if (hit) select(hit);
  } else if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    closeHistorySearch();
  }
}
</script>

<template>
  <Transition name="overlay-dialog">
    <div v-if="historySearchOpen" class="history-backdrop" @click.self="closeHistorySearch">
      <div
        ref="dialogElement"
        class="history-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Поиск по истории сессий"
      >
        <div class="history-search-row">
          <Icon class="history-search-icon" name="search" :size="14" />
          <input
            ref="inputElement"
            v-model="query"
            class="history-input"
            placeholder="Фраза из переписки: ищет по всем сессиям, включая закрытые"
            aria-label="Поиск по истории сессий"
            role="combobox"
            aria-autocomplete="list"
            aria-controls="history-results"
            :aria-expanded="hits.length > 0"
            :aria-activedescendant="activeOptionId"
            spellcheck="false"
            @keydown="onInputKeydown"
          />
          <button
            v-if="query"
            class="history-clear"
            type="button"
            aria-label="Очистить запрос"
            v-tooltip="'Очистить запрос'"
            @click="clearQuery"
          >
            <Icon name="x" :size="12" />
          </button>
        </div>
        <div class="history-filters">
          <select v-model="folderFilter" class="history-folder" aria-label="Фильтр по папке">
            <option value="">Все папки</option>
            <option v-for="option in folderOptions" :key="option.cwd" :value="option.cwd">
              {{ option.label }}
            </option>
          </select>
          <div class="history-periods" role="group" aria-label="Период">
            <button
              v-for="choice in HISTORY_PERIOD_CHOICES"
              :key="choice.id"
              class="history-period"
              :class="{ active: period === choice.id }"
              type="button"
              :aria-pressed="period === choice.id"
              @click="period = choice.id"
            >
              {{ choice.label }}
            </button>
          </div>
        </div>
        <div id="history-results" class="history-results" role="listbox" aria-label="Найденные сообщения">
          <p v-if="!query.trim()" class="history-hint">
            Введите слово или фразу: поиск идет по тексту сообщений всех сессий, включая закрытые.
            Enter открывает сессию на совпадении.
          </p>
          <p v-else-if="loading" class="history-status" role="status">
            <Icon class="history-spinner row-icon" name="asterisk" :size="12" />
            Ищу по истории…
          </p>
          <div v-else-if="error" class="history-error-block">
            <p class="history-error" role="alert">{{ error }}</p>
            <button class="history-retry" type="button" @click="runSearch">Повторить</button>
          </div>
          <p v-else-if="searched && hits.length === 0" class="history-status">
            Ничего не найдено: попробуйте другие слова или уберите фильтры.
          </p>
          <template v-else-if="hits.length > 0">
            <p class="history-count" role="status">{{ resultLabel }}</p>
            <button
              v-for="(hit, index) in hits"
              :id="`history-option-${index}`"
              :key="`${hit.sessionId}-${hit.timestampMs ?? 0}-${index}`"
              class="history-hit"
              :class="{ active: index === activeIndex }"
              type="button"
              role="option"
              :aria-selected="index === activeIndex"
              tabindex="-1"
              @mousemove="activeIndex = index"
              @click="select(hit)"
            >
              <span class="history-hit-head">
                <span class="history-hit-title">{{ hit.title || "Без названия" }}</span>
                <span class="history-hit-meta">
                  {{ historyRoleLabel(hit.role) }}
                  <template v-if="hit.timestampMs"> · {{ formatSessionMoment(hit.timestampMs) }}</template>
                  · {{ folderLabel(hit.cwd) }}
                </span>
              </span>
              <span class="history-hit-snippet">
                <template v-for="(part, partIndex) in snippetParts(hit.snippet, query)" :key="partIndex">
                  <mark v-if="part.hit" class="history-mark">{{ part.text }}</mark>
                  <template v-else>{{ part.text }}</template>
                </template>
              </span>
            </button>
          </template>
        </div>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.history-backdrop {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: flex;
  justify-content: center;
  align-items: flex-start;
  padding: calc(var(--viewport-h, 100vh) * 8 / 100) 16px 16px;
  background: var(--backdrop);
}

.history-dialog {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: min(640px, 100%);
  max-height: min(calc(var(--viewport-h, 100vh) * 76 / 100), 620px);
  padding: 10px;
  background: var(--glass-panel);
  border: 1px solid var(--border);
  border-radius: 14px;
  box-shadow: var(--shadow);
}

.history-search-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 10px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface);
}

.history-search-row:focus-within {
  border-color: var(--accent-border);
}

.history-search-icon {
  flex-shrink: 0;
  color: var(--text-faint);
}

.history-input {
  flex: 1;
  min-width: 0;
  border: none;
  outline: none;
  background: transparent;
  color: var(--text);
  font-size: 14px;
}

.history-input::placeholder {
  color: var(--text-faint);
}

.history-clear {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 24px;
  height: 24px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-faint);
}

.history-clear:hover {
  color: var(--text);
  background: var(--hover);
}

.history-filters {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding: 0 2px;
}

.history-folder {
  height: 28px;
  padding: 0 8px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  color: var(--text-dim);
  font-size: 12px;
}

.history-folder:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 1px;
}

.history-periods {
  display: flex;
  gap: 4px;
}

.history-period {
  padding: 4px 9px;
  border: 1px solid transparent;
  border-radius: 999px;
  background: transparent;
  color: var(--text-faint);
  font-size: 12px;
}

.history-period:hover {
  color: var(--text);
  background: var(--hover);
}

.history-period.active {
  border-color: var(--accent-border);
  background: var(--accent-soft);
  color: var(--text);
}

.history-period:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 1px;
}

.history-results {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-height: 80px;
  overflow-y: auto;
}

.history-hint,
.history-status {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  padding: 10px 8px;
  color: var(--text-dim);
  font-size: 13px;
  line-height: 1.45;
}

.history-status {
  color: var(--text-faint);
}

.history-spinner {
  animation: history-spin 1.5s linear infinite;
}

@keyframes history-spin {
  to {
    transform: rotate(360deg);
  }
}

.history-error-block {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  padding: 8px;
}

.history-error {
  margin: 0;
  color: var(--danger);
  font-size: 13px;
}

.history-retry {
  padding: 4px 10px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: transparent;
  color: var(--text-dim);
  font-size: 12px;
}

.history-retry:hover {
  color: var(--text);
  background: var(--hover);
}

.history-count {
  margin: 0;
  padding: 2px 8px 4px;
  color: var(--text-faint);
  font-size: 12px;
}

.history-hit {
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 100%;
  padding: 6px 8px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  text-align: left;
}

.history-hit.active {
  background: var(--accent-soft);
  border-color: var(--accent-border);
}

.history-hit-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
  min-width: 0;
}

.history-hit-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text);
  font-size: 13px;
  font-weight: 500;
}

.history-hit-meta {
  flex-shrink: 0;
  color: var(--text-faint);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

/* На синем фоне активной строки бледная мета не дотягивает до контраста. */
.history-hit.active .history-hit-meta {
  color: var(--text-dim);
}

.history-hit-snippet {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  color: var(--text-dim);
  font-size: 12px;
  line-height: 1.45;
  word-break: break-word;
}

.history-mark {
  padding: 0 1px;
  border-radius: 3px;
  background: var(--accent-soft);
  color: var(--text);
}

@media (max-width: 720px) {
  .history-backdrop {
    padding: 8px;
  }

  .history-dialog {
    max-height: calc(var(--viewport-h, 100vh) - 16px);
  }

  .history-input {
    font-size: 16px;
  }

  .history-clear {
    width: 42px;
    height: 42px;
  }

  .history-folder {
    height: 42px;
    font-size: 14px;
  }

  .history-period {
    min-height: 42px;
    padding: 8px 12px;
    font-size: 14px;
  }

  .history-hit {
    min-height: 42px;
    padding: 8px;
  }

  .history-hit-title {
    font-size: 14px;
  }

  .history-hit-snippet {
    font-size: 13px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .history-spinner {
    animation: none;
  }
}
</style>
