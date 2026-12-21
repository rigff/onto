// Посимвольная прокрутка счетчиков: при изменении "1м 10 с" -> "1м 11 с"
// должна крутиться только изменившаяся цифра, остальные символы стоят.

/** Куски строки для RollingCount: статичный текст или цифра с before/after. */
export type RollCell =
  | { key: string; changed: false; text: string }
  | { key: string; changed: true; before: string; after: string };

const TOKEN_PATTERN = /\d+|\D+/g;

/** Раскладывает смену previous -> current на куски; null - структура строки
 *  изменилась (другие разряды или текст), тогда RollingCount крутит строку
 *  целиком, как раньше. */
export function buildRollCells(previous: string, current: string): RollCell[] | null {
  const previousTokens = previous.match(TOKEN_PATTERN) ?? [];
  const currentTokens = current.match(TOKEN_PATTERN) ?? [];
  if (previousTokens.length !== currentTokens.length) return null;
  const cells: RollCell[] = [];
  for (let tokenIndex = 0; tokenIndex < currentTokens.length; tokenIndex++) {
    const beforeToken = previousTokens[tokenIndex] ?? "";
    const afterToken = currentTokens[tokenIndex] ?? "";
    const beforeIsDigits = /^\d/.test(beforeToken);
    const afterIsDigits = /^\d/.test(afterToken);
    if (beforeIsDigits !== afterIsDigits) return null;
    if (!afterIsDigits) {
      if (beforeToken !== afterToken) return null;
      cells.push({ key: `text-${tokenIndex}`, changed: false, text: afterToken });
      continue;
    }
    const width = Math.max(beforeToken.length, afterToken.length);
    for (let offset = 0; offset < width; offset++) {
      const before = beforeToken[beforeToken.length - width + offset] ?? "";
      const after = afterToken[afterToken.length - width + offset] ?? "";
      const key = `digit-${tokenIndex}-${offset}`;
      if (before === after) {
        cells.push({ key, changed: false, text: after });
      } else {
        cells.push({ key, changed: true, before, after });
      }
    }
  }
  return cells;
}
