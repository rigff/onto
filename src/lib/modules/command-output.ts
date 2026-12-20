// Вывод локальных слеш-команд CLI: usage-список вида "key=значение|значение"
// раскладывается в строки настроек, остальной текст показывается как есть.

export interface CommandUsageRow {
  key: string;
  values: string[];
}

export interface CommandUsageList {
  header: string;
  rows: CommandUsageRow[];
}

/**
 * "Usage: /config ...\n  key=a|b\n  ..." -> заголовок и строки.
 * null для любого другого вывода: его показываем моноширинным блоком.
 */
export function parseCommandUsageList(text: string): CommandUsageList | null {
  const lines = text.split(/\r?\n/);
  const header = lines[0]?.trim() ?? "";
  if (!/^Usage:/i.test(header)) return null;
  const rows: CommandUsageRow[] = [];
  for (const line of lines.slice(1)) {
    if (!line.trim()) continue;
    const match = /^\s+([A-Za-z][\w-]*)=(.+)$/.exec(line);
    const key = match?.[1];
    const rawValues = match?.[2];
    if (!key || !rawValues) return null;
    const values = rawValues
      .split("|")
      .map((value) => value.trim())
      .filter(Boolean);
    if (values.length === 0) return null;
    rows.push({ key, values });
  }
  return rows.length > 0 ? { header, rows } : null;
}
