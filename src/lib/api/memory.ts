// Память проекта (B7): CLAUDE.md / AGENTS.md в папке проекта и глобальный
// ~/.claude/CLAUDE.md. Сохраняет хост, поэтому работает и в окне, и в вебе.

import { call } from "./call";

export interface MemoryTarget {
  /** Папка проекта; для глобального файла не нужна. */
  cwd?: string;
  global: boolean;
  /** CLAUDE.md или AGENTS.md. */
  name: "CLAUDE.md" | "AGENTS.md";
}

export interface MemoryFile {
  path: string;
  exists: boolean;
  content: string;
  modifiedMs?: number | null;
}

export function readMemory(target: MemoryTarget): Promise<MemoryFile> {
  return call<MemoryFile>("memory_read", { target });
}

export function writeMemory(target: MemoryTarget, content: string): Promise<MemoryFile> {
  return call<MemoryFile>("memory_write", { target, content });
}
