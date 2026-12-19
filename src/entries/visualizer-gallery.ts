// Одноразовая галерея визуализаторов записи: 10 разных эффектов,
// реагирующих на реальный микрофон. Для выбора концепта.

import "../styles.css";
import { createLiquidOrb } from "../lib/modules/liquid-orb";

const SIZE = 210;
document.documentElement.dataset.theme = "dark";

type Frame = (level: number, dt: number, time: number) => void;
type Mount = (canvas: HTMLCanvasElement) => Frame;

/* ---------- Общие помощники ---------- */

const GL_PREAMBLE = `
precision mediump float;
uniform vec2 u_res;
uniform float u_phase;
uniform float u_level;
/* 1 - тёмная тема, 0 - светлая: эффекты подбирают палитру под фон. */
uniform float u_dark;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
             mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}

float fbm(vec2 p) {
  return noise(p) * 0.6 + noise(p * 2.0) * 0.3 + noise(p * 4.0) * 0.1;
}

vec2 uvCoords() {
  return (gl_FragCoord.xy - 0.5 * u_res) / min(u_res.x, u_res.y);
}
`;

const VERTEX_SOURCE = `
attribute vec2 a_pos;
void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }
`;

function compile(gl: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    console.error("[gallery] shader:", gl.getShaderInfoLog(shader));
    return null;
  }
  return shader;
}

/** GLSL-визуализатор: фрагментный шейдер с u_res/u_phase/u_level/u_dark. */
function makeShader(mainSource: string, baseSpeed = 0.6, levelSpeed = 11.0): Mount {
  return (canvas) => {
    const gl = canvas.getContext("webgl", { alpha: true, premultipliedAlpha: false });
    if (!gl) return () => {};
    const vertex = compile(gl, gl.VERTEX_SHADER, VERTEX_SOURCE);
    const fragment = compile(gl, gl.FRAGMENT_SHADER, GL_PREAMBLE + mainSource);
    if (!vertex || !fragment) return () => {};
    const program = gl.createProgram();
    if (!program) return () => {};
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      console.error("[gallery] link:", gl.getProgramInfoLog(program));
      return () => {};
    }
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, "a_pos");
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    const res = gl.getUniformLocation(program, "u_res");
    const phaseLoc = gl.getUniformLocation(program, "u_phase");
    const levelLoc = gl.getUniformLocation(program, "u_level");
    const darkLoc = gl.getUniformLocation(program, "u_dark");
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    let phase = 0;
    return (level, dt) => {
      phase += dt * (baseSpeed + levelSpeed * level);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(program);
      gl.uniform2f(res, canvas.width, canvas.height);
      gl.uniform1f(phaseLoc, phase);
      gl.uniform1f(levelLoc, level);
      gl.uniform1f(darkLoc, document.documentElement.dataset.theme === "dark" ? 1.0 : 0.0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };
  };
}

/** Canvas 2D-визуализатор: контекст уже отмасштабирован под DPR. */
function makeCanvas2D(draw: (ctx: CanvasRenderingContext2D, level: number, dt: number, time: number) => void): Mount {
  return (canvas) => {
    const ctx = canvas.getContext("2d");
    if (!ctx) return () => {};
    return (level, dt, time) => {
      ctx.setTransform(canvas.width / SIZE, 0, 0, canvas.height / SIZE, 0, 0);
      ctx.clearRect(0, 0, SIZE, SIZE);
      draw(ctx, level, dt, time);
    };
  };
}

const CX = SIZE / 2;
const CY = SIZE / 2;
const LIGHT_BLUE = "140, 205, 255";
const CYAN = "124, 200, 255";

/* ---------- 1. Капля с лучами (текущая) ---------- */

const mountDrop: Mount = (canvas) => {
  const orb = createLiquidOrb(canvas);
  return (level) => orb?.setLevel(level);
};

/* ---------- 2. Круговой эквалайзер ---------- */

const mountEqualizer = makeCanvas2D((ctx, level, _dt, time) => {
  const count = 56;
  ctx.lineCap = "round";
  ctx.globalCompositeOperation = "lighter";
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2 + time * 0.3;
    const band = 0.5 + 0.3 * Math.sin(i * 0.9 + time * 8.0) + 0.2 * Math.sin(i * 2.3 - time * 12.0);
    const length = 4 + 80 * level * Math.max(0.12, band);
    ctx.strokeStyle = `rgba(${LIGHT_BLUE}, ${0.3 + 0.65 * level})`;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(CX + Math.cos(angle) * 20, CY + Math.sin(angle) * 20);
    ctx.lineTo(CX + Math.cos(angle) * (20 + length), CY + Math.sin(angle) * (20 + length));
    ctx.stroke();
  }
  ctx.globalCompositeOperation = "source-over";
  ctx.fillStyle = `rgba(${CYAN}, ${0.2 + 0.3 * level})`;
  ctx.beginPath();
  ctx.arc(CX, CY, 16 + 8 * level, 0, Math.PI * 2);
  ctx.fill();
});

/* ---------- 3. Кольца-радар ---------- */

const mountRadar = makeCanvas2D((ctx, level, _dt, time) => {
  const rings = 5;
  ctx.lineWidth = 3;
  ctx.globalCompositeOperation = "lighter";
  for (let i = 0; i < rings; i++) {
    const progress = (time * (0.45 + 1.3 * level) + i / rings) % 1;
    const radius = 18 + progress * 90;
    ctx.strokeStyle = `rgba(${LIGHT_BLUE}, ${(1 - progress) * (0.22 + 0.85 * level)})`;
    ctx.beginPath();
    ctx.arc(CX, CY, radius, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.globalCompositeOperation = "source-over";
  ctx.fillStyle = `rgba(${CYAN}, ${0.25 + 0.55 * level})`;
  ctx.beginPath();
  ctx.arc(CX, CY, 13 + 12 * level, 0, Math.PI * 2);
  ctx.fill();
});

/* ---------- 4. Искры-частицы ---------- */

interface Spark {
  angle: number;
  radius: number;
  speed: number;
  size: number;
  life: number;
  maxLife: number;
}
const sparkState: { sparks?: Spark[] } = {};

const mountSparks = makeCanvas2D((ctx, level, dt, _time) => {
  const sparks = (sparkState.sparks ??= []);
  const spawn = level * 170 * dt + 4 * dt;
  const toSpawn = spawn > 1 ? Math.floor(spawn + Math.random()) : Math.random() < spawn ? 1 : 0;
  for (let i = 0; i < toSpawn; i++) {
    const life = 0.5 + Math.random() * 0.7;
    sparks.push({
      angle: Math.random() * Math.PI * 2,
      radius: 16,
      speed: 70 + Math.random() * 120 + 230 * level,
      size: 1.4 + Math.random() * 2.2,
      life,
      maxLife: life,
    });
  }
  ctx.globalCompositeOperation = "lighter";
  for (let i = sparks.length - 1; i >= 0; i--) {
    const spark = sparks[i];
    if (!spark) continue;
    spark.life -= dt;
    if (spark.life <= 0) {
      sparks.splice(i, 1);
      continue;
    }
    const previousRadius = spark.radius;
    spark.radius += spark.speed * dt * (0.5 + 1.3 * level);
    const alpha = (spark.life / spark.maxLife) * (0.4 + 0.6 * level);
    ctx.strokeStyle = `rgba(${LIGHT_BLUE}, ${alpha})`;
    ctx.lineWidth = spark.size;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(CX + Math.cos(spark.angle) * previousRadius, CY + Math.sin(spark.angle) * previousRadius);
    ctx.lineTo(CX + Math.cos(spark.angle) * spark.radius, CY + Math.sin(spark.angle) * spark.radius);
    ctx.stroke();
  }
  ctx.globalCompositeOperation = "source-over";
});

/* ---------- 5. Осциллограф ---------- */

const mountWave = makeCanvas2D((ctx, level, _dt, time) => {
  const amplitude = 6 + 46 * level;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.globalCompositeOperation = "lighter";
  for (let layer = 0; layer < 2; layer++) {
    const alpha = (layer === 0 ? 0.35 : 0.8) * (0.3 + 0.7 * level);
    const phase = layer === 0 ? 1.7 : 0;
    const buildPath = (): void => {
      ctx.beginPath();
      for (let x = 4; x <= SIZE - 4; x += 2) {
        const window = Math.sin(((x - 4) / (SIZE - 8)) * Math.PI);
        const y = CY
          + Math.sin(x * 0.085 + time * (10 + 6 * level) + phase) * Math.sin(x * 0.031 + time * 2.4 + phase) * amplitude * window
          + Math.sin(x * 0.31 - time * 14) * amplitude * 0.25 * window;
        if (x === 4) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
    };
    ctx.strokeStyle = `rgba(${LIGHT_BLUE}, ${alpha * 0.45})`;
    ctx.lineWidth = layer === 0 ? 5 : 8;
    buildPath();
    ctx.strokeStyle = `rgba(${LIGHT_BLUE}, ${alpha})`;
    ctx.lineWidth = layer === 0 ? 2 : 3.5;
    buildPath();
  }
  ctx.globalCompositeOperation = "source-over";
});

/* ---------- 6. Аврора (пламя) ---------- */

const mountAurora = makeShader(
  `
void main() {
  vec2 uv = uvCoords();
  // Плавное течение: даже на громком звуке языки не спешат.
  float w1 = fbm(vec2(uv.x * 3.0 + sin(u_phase * 0.6) * 0.5, uv.y * 1.5 - u_phase * 0.85));
  float w2 = fbm(vec2(uv.x * 5.5 - u_phase * 0.45, uv.y * 2.2 - u_phase * 1.35));
  float flame = w1 * 0.6 + w2 * 0.4;
  float lift = smoothstep(0.55, -0.45, uv.y);
  float shape = smoothstep(0.62, 0.20, length(vec2(uv.x * 1.3, uv.y * 0.95 + 0.03)));
  float body = smoothstep(0.34 + 0.12 * u_level, 0.72, flame + lift * 0.45) * shape;

  // Палитра: синее основание -> бирюзовые языки -> фиолетовые верхушки.
  // В светлой теме цвета глубже и насыщеннее (иначе на белом не видно).
  vec3 low = mix(vec3(0.06, 0.30, 0.95), vec3(0.18, 0.42, 0.98), u_dark);
  vec3 mid = mix(vec3(0.0, 0.56, 0.80), vec3(0.30, 0.82, 1.0), u_dark);
  vec3 high = mix(vec3(0.45, 0.10, 0.85), vec3(0.66, 0.42, 1.0), u_dark);
  float toMid = smoothstep(0.25, 0.52, flame + lift * 0.35);
  float toHigh = smoothstep(0.58, 0.82, flame * 0.6 + w1 * 0.55);
  vec3 col = mix(low, mid, toMid);
  col = mix(col, high, toHigh);

  float alpha = body * (0.5 + 0.95 * u_level) * mix(1.25, 1.0, u_dark);
  alpha *= smoothstep(0.52, 0.34, length(uv));
  gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
}
`,
  0.35,
  3.2,
);

/* ---------- 7. Галактика-спираль ---------- */

const mountSpiral = makeShader(`
void main() {
  vec2 uv = uvCoords();
  float dist = length(uv);
  float angle = atan(uv.y, uv.x);
  float arms = 0.5 + 0.5 * cos(angle * 3.0 + log(dist + 0.05) * 4.5 - u_phase * 3.0);
  float spiral = pow(arms, 2.4);
  float mask = smoothstep(0.52, 0.42, dist);
  float core = smoothstep(0.22, 0.0, dist);
  float sparkle = pow(noise(uv * 34.0 + u_phase * 0.8), 10.0);
  float alpha = spiral * mask * (0.30 + 1.05 * u_level) + core * 0.55 + sparkle * mask * (0.25 + 0.75 * u_level);
  vec3 col = mix(vec3(0.24, 0.50, 1.0), vec3(0.88, 0.97, 1.0), spiral + core * 0.5);
  gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
}
`);

/* ---------- 8. Соты (вороной) ---------- */

const mountCells = makeShader(`
vec2 hash2(vec2 p) { return vec2(hash(p), hash(p + 17.3)); }

float worley(vec2 p) {
  vec2 n = floor(p);
  vec2 f = fract(p);
  float f1 = 8.0;
  float f2 = 8.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 o = hash2(n + g);
      float d = length(g + o - f);
      if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) { f2 = d; }
    }
  }
  return f2 - f1;
}

void main() {
  vec2 uv = uvCoords();
  float dist = length(uv);
  // На громком звуке сетка подпрыгивает: масштаб пульсирует.
  vec2 cuv = uv * (6.0 - 1.2 * u_level) + vec2(u_phase * 0.35, -u_phase * 0.28);
  float cells = worley(cuv);
  float edges = smoothstep(0.14, 0.0, cells);
  float glow = smoothstep(0.55, 0.0, cells);
  float mask = smoothstep(0.52, 0.20, dist);
  float alpha = (edges * 1.0 + glow * 0.28) * (0.25 + 1.05 * u_level) * mask;
  vec3 col = mix(vec3(0.22, 0.48, 1.0), vec3(0.88, 0.97, 1.0), edges);
  gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
}
`);

/* ---------- 9. Пульс-кольца ---------- */

const mountPulseRings = makeShader(`
void main() {
  vec2 uv = uvCoords();
  float dist = length(uv);
  float rings = pow(0.5 + 0.5 * sin(dist * 38.0 - u_phase * 7.0), 1.6);
  float mask = smoothstep(0.52, 0.10, dist) * smoothstep(0.04, 0.14, dist);
  float core = smoothstep(0.16, 0.0, dist) * 0.6;
  float alpha = rings * mask * (0.22 + 1.0 * u_level) + core * (0.3 + 0.5 * u_level);
  vec3 col = mix(vec3(0.25, 0.55, 1.0), vec3(0.86, 0.96, 1.0), rings);
  gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
}
`);

/* ---------- 10. Звёздный варп ---------- */

const warpState: { stars?: { angle: number; progress: number; speed: number }[] } = {};
const mountWarp = makeCanvas2D((ctx, level, dt) => {
  if (!warpState.stars) {
    warpState.stars = Array.from({ length: 110 }, () => ({
      angle: Math.random() * Math.PI * 2,
      progress: Math.random(),
      speed: 0.4 + Math.random() * 0.9,
    }));
  }
  const stars = warpState.stars;
  ctx.globalCompositeOperation = "lighter";
  ctx.lineCap = "round";
  for (const star of stars) {
    const advance = dt * (0.10 + 1.7 * level) * star.speed;
    star.progress += advance;
    if (star.progress >= 1) {
      star.progress = 0;
      star.angle = Math.random() * Math.PI * 2;
      continue;
    }
    const trailStart = Math.max(0, star.progress - 0.08 - 0.12 * level);
    const innerRadius = 14 + trailStart * 98;
    const outerRadius = 14 + star.progress * 98;
    const alpha = Math.min(1, star.progress * 1.3) * (0.35 + 0.75 * level);
    ctx.strokeStyle = `rgba(${LIGHT_BLUE}, ${alpha})`;
    ctx.lineWidth = 1.4 + star.progress * 2.4;
    ctx.beginPath();
    ctx.moveTo(CX + Math.cos(star.angle) * innerRadius, CY + Math.sin(star.angle) * innerRadius);
    ctx.lineTo(CX + Math.cos(star.angle) * outerRadius, CY + Math.sin(star.angle) * outerRadius);
    ctx.stroke();
  }
  ctx.globalCompositeOperation = "source-over";
});

/* ---------- Страница ---------- */

const VISUALIZERS: { name: string; mount: Mount }[] = [
  { name: "1. Капля с лучами (сейчас)", mount: mountDrop },
  { name: "2. Круговой эквалайзер", mount: mountEqualizer },
  { name: "3. Кольца-радар", mount: mountRadar },
  { name: "4. Искры-частицы", mount: mountSparks },
  { name: "5. Осциллограф", mount: mountWave },
  { name: "6. Аврора (пламя)", mount: mountAurora },
  { name: "7. Галактика-спираль", mount: mountSpiral },
  { name: "8. Соты (вороной)", mount: mountCells },
  { name: "9. Пульс-кольца", mount: mountPulseRings },
  { name: "10. Звёздный варп", mount: mountWarp },
];

/** Имитация речи: запасной вариант, если микрофон недоступен. */
function simulatedLevel(time: number): number {
  const phrase = Math.sin(time * 0.5) * 0.5 + Math.sin(time * 0.23 + 1.7) * 0.5;
  if (phrase < 0.3) return 0;
  const envelope = (phrase - 0.3) / 0.7;
  const syllable = 0.55 + 0.45 * Math.sin(time * 8.5 + Math.sin(time * 3.1) * 1.5);
  return Math.min(1, envelope * syllable * 1.15);
}

/** Живой микрофон: RMS-уровень как в приложении (быстрая атака, плавный спад). */
function createMicrophone() {
  let analyser: AnalyserNode | null = null;
  let data: Uint8Array<ArrayBuffer> | null = null;
  let stream: MediaStream | null = null;
  let context: AudioContext | null = null;

  async function start(): Promise<void> {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    context = new AudioContext();
    await context.resume().catch(() => undefined);
    const source = context.createMediaStreamSource(stream);
    const node = context.createAnalyser();
    node.fftSize = 512;
    node.smoothingTimeConstant = 0.6;
    source.connect(node);
    analyser = node;
    data = new Uint8Array(new ArrayBuffer(node.fftSize));
  }

  function stop(): void {
    stream?.getTracks().forEach((track) => track.stop());
    void context?.close();
    stream = null;
    context = null;
    analyser = null;
    data = null;
  }

  function isActive(): boolean {
    return analyser !== null;
  }

  /** Текущий уровень 0..1 или null, если микрофон выключен. */
  function readLevel(): number | null {
    if (!analyser || !data) return null;
    analyser.getByteTimeDomainData(data);
    let sum = 0;
    for (let index = 0; index < data.length; index++) {
      const value = ((data[index] ?? 128) - 128) / 128;
      sum += value * value;
    }
    const rms = Math.sqrt(sum / data.length);
    // Как в приложении: отсечка шумового порога и усиление.
    return Math.min(1, Math.max(0, (rms - 0.005) * 16));
  }

  return { start, stop, isActive, readLevel };
}

function buildPage(): void {
  const root = document.getElementById("app");
  if (!root) return;
  const style = document.createElement("style");
  style.textContent = `
    body { margin: 0; padding: 20px 24px 32px; overflow: auto; height: auto; min-height: 100vh; }
    .gallery-head { display: flex; align-items: center; gap: 12px; margin-bottom: 16px; }
    .gallery-title { font-size: 15px; font-weight: 600; }
    .gallery-hint { color: var(--text-faint); font-size: 12px; }
    .gallery-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(236px, 1fr)); gap: 14px; }
    .gallery-card { border: 1px solid var(--border); border-radius: 12px; background: var(--surface); padding: 10px; display: flex; flex-direction: column; align-items: center; gap: 8px; }
    .gallery-stage { position: relative; width: ${SIZE}px; height: ${SIZE}px; }
    .gallery-stage canvas { position: absolute; inset: 0; width: ${SIZE}px; height: ${SIZE}px; }
    .gallery-name { font-size: 13px; color: var(--text-dim); }
    .gallery-button { padding: 6px 12px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface-high); color: var(--text); cursor: pointer; }
  `;
  document.head.appendChild(style);

  const head = document.createElement("div");
  head.className = "gallery-head";
  head.innerHTML = `<span class="gallery-title">Визуализаторы записи — 10 вариантов</span>`;
  const micStatus = document.createElement("span");
  micStatus.className = "gallery-hint";
  micStatus.textContent = "включите микрофон и говорите";
  head.appendChild(micStatus);

  const mic = createMicrophone();
  const micButton = document.createElement("button");
  micButton.className = "gallery-button";
  micButton.style.marginLeft = "auto";
  micButton.textContent = "Включить микрофон";
  micButton.addEventListener("click", () => {
    if (mic.isActive()) {
      mic.stop();
      micStatus.textContent = "микрофон выключен — идёт имитация";
      micButton.textContent = "Включить микрофон";
      return;
    }
    void mic
      .start()
      .then(() => {
        micStatus.textContent = "микрофон слушает";
        micButton.textContent = "Выключить микрофон";
      })
      .catch(() => {
        micStatus.textContent = "нет доступа к микрофону — идёт имитация";
      });
  });
  head.appendChild(micButton);

  const themeButton = document.createElement("button");
  themeButton.className = "gallery-button";
  themeButton.textContent = "Светлая тема";
  themeButton.addEventListener("click", () => {
    const dark = document.documentElement.dataset.theme === "dark";
    document.documentElement.dataset.theme = dark ? "light" : "dark";
    themeButton.textContent = dark ? "Тёмная тема" : "Светлая тема";
  });
  head.appendChild(themeButton);

  const grid = document.createElement("div");
  grid.className = "gallery-grid";
  const frames: Frame[] = [];

  for (const visualizer of VISUALIZERS) {
    const card = document.createElement("div");
    card.className = "gallery-card";
    const stage = document.createElement("div");
    stage.className = "gallery-stage";
    const canvas = document.createElement("canvas");
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = SIZE * ratio;
    canvas.height = SIZE * ratio;
    stage.appendChild(canvas);
    const name = document.createElement("div");
    name.className = "gallery-name";
    name.textContent = visualizer.name;
    card.appendChild(stage);
    card.appendChild(name);
    grid.appendChild(card);
    frames.push(visualizer.mount(canvas));
  }

  root.appendChild(head);
  root.appendChild(grid);

  let last = performance.now();
  let smoothed = 0;
  const loop = (now: number): void => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const time = now / 1000;
    // Микрофон: быстрая атака и плавный спад; без него - имитация речи.
    const measured = mic.readLevel();
    let level: number;
    if (measured !== null) {
      // Плавная огибающая как в приложении: атака ~0.1с, спад ~0.3с.
      const smoothing = Math.min(1, dt * (measured > smoothed ? 10 : 3.2));
      smoothed += (measured - smoothed) * smoothing;
      level = smoothed;
    } else {
      smoothed = 0;
      level = simulatedLevel(time);
    }
    for (const frame of frames) frame(level, dt, time);
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

buildPage();
