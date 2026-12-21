// Раскрытые пользователем группы и карточки ленты: состояние живет вне
// компонентов, чтобы раскрытие переживало пересборку записей (приход
// текста ассистента превращает живой хвост в группу и не должен
// размонтировать то, что пользователь читает).

import { ref } from "vue";

const expandedKeys = new Set<string>();

/** Сигнал массового раскрытия или сворачивания групп (Shift+клик по шапке). */
export const expandAllGroups = ref<{ version: number; expanded: boolean } | null>(null);

export function isChatExpanded(key: string): boolean {
  return expandedKeys.has(key);
}

export function rememberChatExpanded(key: string, expanded: boolean): void {
  if (expanded) expandedKeys.add(key);
  else expandedKeys.delete(key);
}

export function forgetChatExpanded(keys: Iterable<string>): void {
  for (const key of keys) expandedKeys.delete(key);
}

/** Shift+клик по шапке группы раскрывает или сворачивает все группы ленты. */
export function toggleAllChatGroups(expanded: boolean): void {
  expandAllGroups.value = {
    version: (expandAllGroups.value?.version ?? 0) + 1,
    expanded,
  };
}
