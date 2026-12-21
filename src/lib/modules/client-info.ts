// Человекочитаемое описание устройства по User-Agent: «Chrome · Android»
// для списка подключенных клиентов и метки удаленного сообщения.

import type { MessageOrigin } from "../types";

const BROWSERS: [RegExp, string][] = [
  [/Edg\//i, "Edge"],
  [/OPR\//i, "Opera"],
  [/YaBrowser\//i, "Яндекс"],
  [/Firefox\//i, "Firefox"],
  [/Chrome\//i, "Chrome"],
  [/Safari\//i, "Safari"],
];

const SYSTEMS: [RegExp, string][] = [
  [/iPhone|iPad|iPod/i, "iPhone"],
  [/Android/i, "Android"],
  [/Windows/i, "Windows"],
  [/Mac OS X|Macintosh/i, "macOS"],
  [/Linux/i, "Linux"],
];

function firstMatch(userAgent: string, table: [RegExp, string][]): string | null {
  for (const [pattern, label] of table) {
    if (pattern.test(userAgent)) return label;
  }
  return null;
}

/** «Chrome · Android»; для нераспознанного браузера - «Удаленное устройство». */
export function describeUserAgent(userAgent: string): string {
  const browser = firstMatch(userAgent, BROWSERS);
  const system = firstMatch(userAgent, SYSTEMS);
  const parts = [browser, system].filter((part): part is string => part !== null);
  return parts.length > 0 ? parts.join(" · ") : "Удаленное устройство";
}

/** Подпись метки у сообщения и подсказка с адресом отправителя. */
export function describeMessageOrigin(origin: MessageOrigin): { label: string; title: string } {
  return {
    label: describeUserAgent(origin.userAgent),
    title: `Отправлено с удаленного устройства · ${origin.ip}`,
  };
}
