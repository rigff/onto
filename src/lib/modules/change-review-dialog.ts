// Открытый диалог ревью изменений хода или смены: общий для кнопки у
// сообщения и кнопки в поповере автопилота.

import { ref } from "vue";
// Общее состояние диалога ревью: открывается и из ленты, и из поповера автопилота.

import type { ChangeReviewScope } from "./change-review";

export const changeReviewScope = ref<ChangeReviewScope | null>(null);

export function openChangeReview(scope: ChangeReviewScope): void {
  changeReviewScope.value = scope;
}

export function closeChangeReview(): void {
  changeReviewScope.value = null;
}
