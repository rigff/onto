// Быстрый переход к сессии (Ctrl+P в окне): открытые вкладки и последние
// сессии в одном списке с фильтром по имени и папке.
import { nextTick, ref } from "vue";

import {
  activateTab,
  activeTabId,
  openSession,
  recentSessions,
  tabs,
} from "./session-manager";
import { hasComposerDraft } from "./composer-drafts";
import { sessionDisplayTitle } from "./session-titles";
import { TAB_STATUS_LABELS, tabStatus, type TabStatus } from "./tab-status";
import { formatSessionMoment } from "./timestamps";
import { focusComposer } from "./ui-focus";
import { useSidebarVisibility } from "../composables/useSidebarVisibility";

const { closeDrawer } = useSidebarVisibility();

const MAX_ENTRIES = 60;

export const quickSwitcherOpen = ref(false);

export interface SwitcherEntry {
  id: string;
  title: string;
  cwd: string;
  /** Вкладка уже открыта: выбор просто переключит на нее. */
  open: boolean;
  /** Статус открытой вкладки: точка и подпись, как у вкладки в полосе. */
  status: TabStatus | null;
  statusLabel: string | null;
  /** Время последнего обновления закрытой сессии. */
  timeLabel: string | null;
  /** У открытой вкладки есть неотправленный черновик. */
  draft: boolean;
  /** Открытая вкладка сейчас активна. */
  active: boolean;
}

export function openQuickSwitcher(): void {
  quickSwitcherOpen.value = true;
}

export function closeQuickSwitcher(): void {
  quickSwitcherOpen.value = false;
}

/** Список для окна перехода: сначала открытые вкладки, потом остальные
 *  последние сессии; запрос фильтрует по имени и каталогу. */
export function switcherEntries(query: string): SwitcherEntry[] {
  const openIds = new Set(tabs.map((tab) => tab.id));
  const entries: SwitcherEntry[] = tabs.map((tab) => {
    const status = tabStatus(tab);
    return {
      id: tab.id,
      title: tab.title,
      cwd: tab.cwd,
      open: true,
      status,
      statusLabel: status === "idle" ? null : TAB_STATUS_LABELS[status],
      timeLabel: null,
      draft: hasComposerDraft(tab.id),
      active: tab.id === activeTabId.value,
    };
  });
  for (const session of recentSessions.value) {
    if (openIds.has(session.id)) continue;
    entries.push({
      id: session.id,
      title: sessionDisplayTitle(session.id, session.title),
      cwd: session.cwd,
      open: false,
      status: null,
      statusLabel: null,
      timeLabel: formatSessionMoment(session.lastUpdatedMs),
      draft: false,
      active: false,
    });
    if (entries.length >= MAX_ENTRIES) break;
  }
  const needle = query.trim().toLowerCase();
  if (!needle) return entries.slice(0, MAX_ENTRIES);
  return entries
    .filter(
      (entry) =>
        entry.title.toLowerCase().includes(needle) || entry.cwd.toLowerCase().includes(needle),
    )
    .slice(0, MAX_ENTRIES);
}

/** Переход к выбранной сессии: открытая вкладка активируется, закрытая
 *  открывается просмотром; фокус сразу в поле ввода, как в сайдбаре. */
export async function chooseSwitcherEntry(entry: SwitcherEntry): Promise<void> {
  closeQuickSwitcher();
  // На телефоне быстрый переход можно открыть из шторки сайдбара: выбор
  // уводит в сессию, поэтому шторка закрывается вместе с окном.
  closeDrawer();
  const existing = tabs.find((tab) => tab.id === entry.id);
  if (existing) {
    activateTab(existing.id);
    // Фокус-трап окна снимается в следующем тике и вернул бы фокус на прежнее
    // место, поэтому в поле ввода ставим его уже после этого.
    await nextTick();
    focusComposer();
    return;
  }
  const meta = recentSessions.value.find((session) => session.id === entry.id);
  if (!meta) return;
  await openSession(meta);
  focusComposer();
}
