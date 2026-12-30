// Построчный diff для карточек Edit/Write: тот же вид, что в терминале.

export interface DiffLine {
  kind: "same" | "add" | "del";
  text: string;
}

export interface DiffStats {
  added: number;
  removed: number;
}

// На слишком больших текстах LCS-таблица съест память: там блоковая замена.
const MAX_DIFF_CELLS = 250_000;

export function lineDiff(oldText: string, newText: string): DiffLine[] {
  const oldLines = oldText.split("\n");
  const newLines = newText.split("\n");
  if (oldLines.length * newLines.length > MAX_DIFF_CELLS) {
    return blockDiff(oldLines, newLines);
  }
  const width = newLines.length + 1;
  const lcs = new Uint32Array((oldLines.length + 1) * width);
  const at = (row: number, column: number): number => lcs[row * width + column] ?? 0;
  for (let i = oldLines.length - 1; i >= 0; i--) {
    for (let j = newLines.length - 1; j >= 0; j--) {
      lcs[i * width + j] =
        oldLines[i] === newLines[j]
          ? at(i + 1, j + 1) + 1
          : Math.max(at(i + 1, j), at(i, j + 1));
    }
  }
  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < oldLines.length && j < newLines.length) {
    if (oldLines[i] === newLines[j]) {
      lines.push({ kind: "same", text: oldLines[i] ?? "" });
      i += 1;
      j += 1;
    } else if (at(i + 1, j) >= at(i, j + 1)) {
      lines.push({ kind: "del", text: oldLines[i] ?? "" });
      i += 1;
    } else {
      lines.push({ kind: "add", text: newLines[j] ?? "" });
      j += 1;
    }
  }
  while (i < oldLines.length) {
    lines.push({ kind: "del", text: oldLines[i] ?? "" });
    i += 1;
  }
  while (j < newLines.length) {
    lines.push({ kind: "add", text: newLines[j] ?? "" });
    j += 1;
  }
  return lines;
}

export function diffStats(lines: DiffLine[]): DiffStats {
  let added = 0;
  let removed = 0;
  for (const line of lines) {
    if (line.kind === "add") added += 1;
    if (line.kind === "del") removed += 1;
  }
  return { added, removed };
}

const DIFF_HEADER_PREFIXES = [
  "index ",
  "new file mode ",
  "deleted file mode ",
  "old mode ",
  "new mode ",
  "similarity index ",
  "rename from ",
  "rename to ",
  "--- ",
  "+++ ",
  "\\ No newline",
];

function unifiedDiffLine(raw: string): DiffLine | null {
  if (raw.startsWith("@@")) return { kind: "same", text: raw };
  const sign = raw[0];
  const text = raw.slice(1);
  if (sign === "+") return { kind: "add", text };
  if (sign === "-") return { kind: "del", text };
  if (sign === " ") return { kind: "same", text };
  return null;
}

/** Unified git diff в строки DiffView: шапки файла пропускаются, хунки
 *  остаются разделителями-контекстом, +/- строки красятся как add/del. */
export function parseUnifiedDiff(output: string): DiffLine[] {
  const lines: DiffLine[] = [];
  for (const raw of output.replace(/\r\n/g, "\n").split("\n")) {
    if (!raw || raw.startsWith("diff --git ")) continue;
    if (DIFF_HEADER_PREFIXES.some((prefix) => raw.startsWith(prefix))) continue;
    const line = unifiedDiffLine(raw);
    if (line) lines.push(line);
  }
  return lines;
}

/** Unified diff нескольких файлов (git show коммита): перед файлом идет
 *  строка с его путем, остальное разбирается как обычный diff. */
export function parseCommitUnifiedDiff(output: string): DiffLine[] {
  const lines: DiffLine[] = [];
  for (const raw of output.replace(/\r\n/g, "\n").split("\n")) {
    if (!raw) continue;
    if (raw.startsWith("diff --git ")) {
      const match = /^diff --git a\/(.+?) b\/(.+)$/.exec(raw);
      lines.push({ kind: "same", text: match?.[2] ?? raw.slice("diff --git ".length) });
      continue;
    }
    if (DIFF_HEADER_PREFIXES.some((prefix) => raw.startsWith(prefix))) continue;
    const line = unifiedDiffLine(raw);
    if (line) lines.push(line);
  }
  return lines;
}

/** Запасной вариант: общий префикс и суффикс как same, середина - del + add. */
function blockDiff(oldLines: string[], newLines: string[]): DiffLine[] {
  let prefix = 0;
  while (prefix < oldLines.length && prefix < newLines.length && oldLines[prefix] === newLines[prefix]) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < oldLines.length - prefix &&
    suffix < newLines.length - prefix &&
    oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  const lines: DiffLine[] = [];
  for (let i = 0; i < prefix; i++) lines.push({ kind: "same", text: oldLines[i] ?? "" });
  for (let i = prefix; i < oldLines.length - suffix; i++) lines.push({ kind: "del", text: oldLines[i] ?? "" });
  for (let j = prefix; j < newLines.length - suffix; j++) lines.push({ kind: "add", text: newLines[j] ?? "" });
  for (let i = oldLines.length - suffix; i < oldLines.length; i++) lines.push({ kind: "same", text: oldLines[i] ?? "" });
  return lines;
}
