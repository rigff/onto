// Печатает import/export-таблицы wasm-бинарника: нужно, чтобы правильно
// инстанцировать tinyasr.wasm из JS без эмскриптеновского клея.
import { readFileSync } from "node:fs";

const buf = readFileSync(new URL("../public/vendor/tinyasr.wasm", import.meta.url));
if (buf.toString("ascii", 0, 4) !== "\0asm") {
  console.error("Не wasm-файл");
  process.exit(1);
}

let pos = 8;
const readU32 = () => {
  // Размеры и длины в wasm записаны LEB128.
  let result = 0;
  let shift = 0;
  for (;;) {
    const byte = buf[pos];
    pos += 1;
    result |= (byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) return result >>> 0;
    shift += 7;
  }
};
const readU8 = () => {
  const value = buf[pos];
  pos += 1;
  return value;
};
const readName = () => {
  const length = readU32();
  const name = buf.toString("utf8", pos, pos + length);
  pos += length;
  return name;
};

while (pos < buf.length) {
  const id = readU8();
  const size = readU32();
  const end = pos + size;
  if (id === 2) {
    const count = readU32();
    console.log(`imports (${count}):`);
    for (let i = 0; i < count; i++) {
      const module = readName();
      const name = readName();
      readU8();
      console.log(`  ${module} :: ${name}`);
    }
  } else if (id === 7) {
    const count = readU32();
    console.log(`exports (${count}):`);
    for (let i = 0; i < count; i++) {
      const name = readName();
      readU8();
      readU32();
      console.log(`  ${name}`);
    }
  }
  pos = end;
}
