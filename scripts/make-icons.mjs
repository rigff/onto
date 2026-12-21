// Генерирует PNG-иконки приложения, icon.ico (Windows) и icon.icns (macOS)
// без внешних зависимостей: PNG собирается вручную (zlib из node:zlib),
// ICO и ICNS оборачивают готовые PNG-вхождения. Рисунок капли - в drop-icon.mjs.
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { sampleDropIconPixel } from "./drop-icon.mjs";

const OUT_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "src-tauri", "icons");
// Иконки веб-версии (PWA-манифест и значок на главном экране телефона).
const WEB_OUT_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "icons");

// Таблица CRC32, одинаковая для всех вызовов.
const CRC_TABLE = new Uint32Array(256).map((_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit++) {
    value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  }
  return value >>> 0;
});

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, "ascii"), data])), 0);
  return Buffer.concat([head, data, crc]);
}

function makePng(size) {
  const stride = size * 4 + 1; // фильтр-байт в начале каждой строки
  const raw = Buffer.alloc(size * stride);
  for (let y = 0; y < size; y++) {
    const rowOffset = y * stride;
    raw[rowOffset] = 0;
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = sampleDropIconPixel(x, y, size);
      const offset = rowOffset + 1 + x * 4;
      raw[offset] = r;
      raw[offset + 1] = g;
      raw[offset + 2] = b;
      raw[offset + 3] = a;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // бит на канал
  header[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(raw, { level: 9 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

/** ICO с PNG-вхождениями 16-256: Windows берет размер точно под контекст
 *  (панель задач, Alt-Tab), без даунскейла одной 256-ки. */
function makeIco(pngs) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // зарезервировано
  header.writeUInt16LE(1, 2); // тип: иконка
  header.writeUInt16LE(pngs.length, 4); // число изображений
  const entries = [];
  let offset = 6 + 16 * pngs.length;
  for (const [size, data] of pngs) {
    const entry = Buffer.alloc(16);
    entry[0] = size >= 256 ? 0 : size; // ширина 256 кодируется нулем
    entry[1] = size >= 256 ? 0 : size; // высота 256 кодируется нулем
    entry.writeUInt16LE(1, 4); // палитра
    entry.writeUInt16LE(32, 6); // бит на пиксель
    entry.writeUInt32LE(data.length, 8);
    entry.writeUInt32LE(offset, 12); // смещение данных
    entries.push(entry);
    offset += data.length;
  }
  return Buffer.concat([header, ...entries, ...pngs.map(([, data]) => data)]);
}

/** ICNS-контейнер: заголовок "icns" и куски "тип + размер + PNG". */
function makeIcns(entries) {
  const chunks = entries.map(([type, data]) => {
    const head = Buffer.alloc(8);
    head.write(type, 0, "ascii");
    head.writeUInt32BE(data.length + 8, 4);
    return Buffer.concat([head, data]);
  });
  const body = Buffer.concat(chunks);
  const header = Buffer.alloc(8);
  header.write("icns", 0, "ascii");
  header.writeUInt32BE(body.length + 8, 4);
  return Buffer.concat([header, body]);
}

const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];
// Типы ICNS: обычный размер и его retina-вариант (16@2x - это 32px и т.д.).
const ICNS_ENTRIES = [
  ["icp4", 16],
  ["icp5", 32],
  ["ic11", 32],
  ["icp6", 64],
  ["ic12", 64],
  ["ic07", 128],
  ["ic08", 256],
  ["ic13", 256],
  ["ic09", 512],
  ["ic14", 512],
  ["ic10", 1024],
];

mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(join(OUT_DIR, "32x32.png"), makePng(32));
writeFileSync(join(OUT_DIR, "128x128.png"), makePng(128));
const png256 = makePng(256);
writeFileSync(join(OUT_DIR, "128x128@2x.png"), png256);
writeFileSync(join(OUT_DIR, "icon.ico"), makeIco(ICO_SIZES.map((size) => [size, makePng(size)])));
const icnsPngs = new Map();
const icnsEntries = ICNS_ENTRIES.map(([type, size]) => {
  if (!icnsPngs.has(size)) icnsPngs.set(size, makePng(size));
  return [type, icnsPngs.get(size)];
});
writeFileSync(join(OUT_DIR, "icon.icns"), makeIcns(icnsEntries));
mkdirSync(WEB_OUT_DIR, { recursive: true });
writeFileSync(join(WEB_OUT_DIR, "icon-192.png"), makePng(192));
writeFileSync(join(WEB_OUT_DIR, "icon-512.png"), makePng(512));
writeFileSync(join(WEB_OUT_DIR, "apple-touch-icon.png"), makePng(180));
console.log("Иконки записаны в", OUT_DIR, "и", WEB_OUT_DIR);
