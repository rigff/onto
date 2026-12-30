// Карточки проверок после хода в ленте: автопилот прогоняет команды после
// каждого хода, отчет приходит в состоянии автопилота - здесь он становится
// видимым сообщением ленты и копится историей проверок сессии.

import type { AutonomyState, DisplayMessage, SessionTab, VerifyReport } from "../types";

/** Id незавершенной карточки проверки по вкладке. */
const pendingCards = new Map<string, string>();

function ensurePendingCard(tab: SessionTab): void {
  const existingId = pendingCards.get(tab.id);
  const existing = existingId ? tab.messages.find((message) => message.id === existingId) : undefined;
  if (existing) {
    existing.verifyPending = true;
    return;
  }
  const id = `verify-pending-${tab.id}-${Date.now()}`;
  pendingCards.set(tab.id, id);
  tab.messages.push({
    id,
    kind: "verify",
    text: "Проверки после хода",
    verifyPending: true,
    timestampMs: Date.now(),
  });
}

function applyVerifyReport(tab: SessionTab, report: VerifyReport): void {
  const alreadyShown = tab.messages.some(
    (message) =>
      message.kind === "verify" &&
      !message.verifyPending &&
      message.verify?.ranAt === report.ranAt,
  );
  if (alreadyShown) return;
  const pendingId = pendingCards.get(tab.id);
  const pending = pendingId ? tab.messages.find((message) => message.id === pendingId) : undefined;
  if (pending) {
    pending.verify = report;
    pending.verifyPending = false;
    pending.timestampMs = report.ranAt;
    pendingCards.delete(tab.id);
    return;
  }
  const card: DisplayMessage = {
    id: `verify-${report.ranAt}-${tab.messages.length}`,
    kind: "verify",
    text: "Проверки после хода",
    verify: report,
    timestampMs: report.ranAt,
  };
  insertByTime(tab.messages, card);
}

/** Вставляет карточку по времени: после загрузки истории отчет проверок
 *  не должен оказаться ниже сообщений, написанных позже него. */
function insertByTime(messages: DisplayMessage[], card: DisplayMessage): void {
  const time = card.timestampMs ?? Number.MAX_SAFE_INTEGER;
  let index = messages.length;
  while (index > 0 && (messages[index - 1]?.timestampMs ?? 0) > time) index -= 1;
  messages.splice(index, 0, card);
}

/** Состояние автопилота изменилось: обновляем карточки проверок вкладки. */
export function applyVerifyState(tab: SessionTab, state: AutonomyState | undefined): void {
  if (!state) return;
  if (state.lastVerify) applyVerifyReport(tab, state.lastVerify);
  if (state.status === "active" && state.verifyRunning) {
    ensurePendingCard(tab);
    return;
  }
  // Проверки больше не идут (пауза, финиш, перезапуск приложения): спиннер
  // «Проверяю после хода...» не должен оставаться в ленте навсегда.
  const pendingId = pendingCards.get(tab.id);
  if (pendingId) {
    tab.messages = tab.messages.filter((message) => message.id !== pendingId);
    pendingCards.delete(tab.id);
  }
}

/** После загрузки истории: последний отчет и идущие проверки снова в ленте. */
export function restoreVerifyCard(tab: SessionTab, state: AutonomyState | undefined): void {
  if (!state) return;
  applyVerifyState(tab, state);
}
