// Капля для иконки приложения: попиксельный перенос шейдера кнопки записи
// из src/lib/modules/liquid-orb.ts. Тот же перелив, гало и блик, но форма -
// ровный круг без лопастей шума, а фон прозрачный: только капля с аурой.

// Застывший кадр: яркость ауры и фаза как у кнопки записи, фаза подобрана
// так, чтобы блик лежал в верхней левой четверти. Канвас при zoom 1 -
// координаты от -0.5 до 0.5: капля с радиусом 0.34..0.36 занимает около
// 70% стороны иконки, как глифы обычных приложений.
export const DEFAULT_SETTINGS = { level: 0.4, phase: 4.25, zoom: 1 };

/** RGBA-пиксель иконки (0..255); вне капли и ауры - полная прозрачность. */
export function sampleDropIconPixel(x, y, size, settings = DEFAULT_SETTINGS) {
  // gl_FragCoord смотрит снизу вверх, а строки PNG идут сверху вниз.
  const scale = (settings.zoom ?? DEFAULT_SETTINGS.zoom) / size;
  const dropX = (x + 0.5 - size / 2) * scale;
  const dropY = (size / 2 - (y + 0.5)) * scale;
  const { color, alpha } = sampleDrop(dropX, dropY, settings);
  if (alpha <= 0) return [0, 0, 0, 0];
  return [toByte(color[0]), toByte(color[1]), toByte(color[2]), toByte(alpha)];
}

function toByte(value) {
  return Math.round(clamp(value, 0, 1) * 255);
}

/** Цвет (0..1) и непрозрачность капли в точке системы координат шейдера. */
function sampleDrop(dropX, dropY, settings) {
  const { level, phase } = { ...DEFAULT_SETTINGS, ...settings };
  const dist = Math.hypot(dropX, dropY);
  // Ровная капля: радиус постоянный, без лопастей шума и покачивания.
  // Крупнее, чем в кнопке записи, чтобы иконка читалась на 16-32px.
  const radius = 0.34 + 0.03 * level;
  const body = smoothstep(radius, radius - 0.055, dist);

  const tint = fbm(dropX * 2.4 + phase * 0.18, dropY * 2.4 - phase * 0.12);
  const core = clamp(smoothstep(0, radius, dist) * 0.55 + tint * 0.45, 0, 1);
  const inner = mixColor([0.3, 0.6, 1.0], [0.82, 0.95, 1.0], core);
  let color = mixColor([0.28, 0.52, 0.95], inner, body);
  let alpha = body;

  // Мягкое гало вокруг капли, как в шейдере.
  const glow = smoothstep(radius + 0.22, radius, dist) * (0.18 + 0.42 * level);
  color = mixColor(color, [0.36, 0.62, 1.0], glow * (1 - body));
  alpha = Math.max(alpha, glow * (1 - body));
  // Аура гаснет к границе канваса, чтобы капля не упиралась в край иконки.
  alpha *= smoothstep(0.5, 0.42, dist);

  const shineAngle = phase * 0.9 - 1.9;
  const shineDistance = Math.hypot(
    dropX - Math.cos(shineAngle) * radius * 0.55,
    dropY - Math.sin(shineAngle) * radius * 0.55,
  );
  const shine = smoothstep(0.075, 0, shineDistance) * body * 0.6;
  return { color: color.map((channel) => channel + shine), alpha: clamp(alpha, 0, 1) };
}

function hash(px, py) {
  const value = Math.sin(px * 127.1 + py * 311.7) * 43758.5453123;
  return value - Math.floor(value);
}

function noise(px, py) {
  const cellX = Math.floor(px);
  const cellY = Math.floor(py);
  const smoothX = fade(px - cellX);
  const smoothY = fade(py - cellY);
  const top = hash(cellX, cellY) + (hash(cellX + 1, cellY) - hash(cellX, cellY)) * smoothX;
  const bottom = hash(cellX, cellY + 1) + (hash(cellX + 1, cellY + 1) - hash(cellX, cellY + 1)) * smoothX;
  return top + (bottom - top) * smoothY;
}

function fade(t) {
  return t * t * (3 - 2 * t);
}

function fbm(px, py) {
  return noise(px, py) * 0.68 + noise(px * 2.1, py * 2.1) * 0.32;
}

function smoothstep(edge0, edge1, value) {
  return fade(clamp((value - edge0) / (edge1 - edge0), 0, 1));
}

function clamp(value, low, high) {
  return Math.min(high, Math.max(low, value));
}

function mixColor(from, to, amount) {
  return from.map((channel, index) => channel + (to[index] - channel) * amount);
}
