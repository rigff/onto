// Вставка @-упоминаний в текст композера (B15): файлы и папки, брошенные
// в окно на десктопе, дописываются путями от папки сессии.

/** Путь для @-упоминания: от папки сессии со слешами /, если файл внутри
 *  нее; путь вне папки остается абсолютным - CLI прочитает его как есть. */
export function mentionPathFor(cwd: string, absolutePath: string): string {
  const normalize = (value: string): string => value.replace(/\\/g, "/").replace(/\/+$/, "");
  const base = normalize(cwd);
  const target = normalize(absolutePath);
  const inside =
    base.length > 0 &&
    target.length > base.length &&
    target.slice(0, base.length).toLowerCase() === base.toLowerCase() &&
    target[base.length] === "/";
  const path = inside ? target.slice(base.length + 1) : target;
  return path.length > 0 ? path : target;
}

/** Вставляет «@путь» через пробел в позицию каретки; перед вставкой
 *  добавляется пробел, если текст слева не разделен пробелом. Повторы
 *  путей схлопываются. Возвращает готовый текст и новую позицию каретки. */
export function insertMentions(
  text: string,
  caret: number,
  mentions: string[],
): { text: string; caret: number } {
  const unique = [...new Set(mentions.map((mention) => mention.trim()).filter((mention) => mention.length > 0))];
  if (unique.length === 0) return { text, caret };
  const position = Math.min(Math.max(caret, 0), text.length);
  const before = text.slice(0, position);
  const after = text.slice(position);
  const prefix = before.length > 0 && !/\s$/.test(before) ? " " : "";
  const inserted = `${prefix}${unique.map((path) => `@${path}`).join(" ")} `;
  return { text: before + inserted + after, caret: before.length + inserted.length };
}
