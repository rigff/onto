// WebGL-визуализация голоса для кнопки записи: жидкий пузырь, который
// колышется от громкости речи и замирает в тишине.

const VERTEX_SOURCE = `
attribute vec2 a_pos;
void main() {
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

const FRAGMENT_SOURCE = `
precision mediump float;
uniform vec2 u_res;
uniform float u_phase;
uniform float u_level;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm(vec2 p) {
  // Две октавы: только крупные лопасти, без мелкой ряби.
  return noise(p) * 0.68 + noise(p * 2.1) * 0.32;
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * u_res) / min(u_res.x, u_res.y);
  // На громком звуке пузырь слегка покачивает сам себя.
  uv += vec2(sin(u_phase * 1.3), cos(u_phase * 1.7)) * 0.012 * u_level;
  float dist = length(uv);
  vec2 dir = dist > 0.0001 ? uv / dist : vec2(1.0, 0.0);

  // Капля: большие плавные лопасти от низкочастотного шума на окружности
  // (плюс чуть второй гармоники). Амплитуда - доля от базового радиуса
  // (до ~40%), чтобы лопасти распирали, но капля не проваливалась в себя.
  float lobeA = noise(dir * 0.9 + vec2(u_phase * 0.33, u_phase * 0.2)) - 0.5;
  float lobeB = noise(dir * 1.9 - vec2(u_phase * 0.5, u_phase * 0.3)) - 0.5;
  float swell = clamp((lobeA * 0.78 + lobeB * 0.22) * 2.0, -1.0, 1.0);
  float bulge = 0.19 + 0.04 * u_level;
  float radius = bulge * (1.0 + swell * (0.10 + 0.32 * u_level));
  float body = smoothstep(radius, radius - 0.055, dist);

  // Внутренний перелив - обычный 2D-шум по экрану: без сходящихся к
  // центру швов, которые читались как треугольники.
  float tint = fbm(uv * 2.4 + vec2(u_phase * 0.18, -u_phase * 0.12));
  float core = smoothstep(0.0, radius, dist) * 0.55 + tint * 0.45;
  vec3 inner = mix(vec3(0.30, 0.60, 1.0), vec3(0.82, 0.95, 1.0), clamp(core, 0.0, 1.0));
  vec3 color = mix(vec3(0.28, 0.52, 0.95), inner, body);
  float alpha = body;

  // Мягкое гало вокруг капли.
  float glow = smoothstep(radius + 0.22, radius, dist) * (0.18 + 0.42 * u_level);
  color = mix(color, vec3(0.36, 0.62, 1.0), glow * (1.0 - body));
  alpha = max(alpha, glow * (1.0 - body));

  // Круглая аура: альфа гаснет к границе канваса.
  alpha *= smoothstep(0.50, 0.42, dist);

  // Блик ходит по дуге в такт голосу.
  vec2 shinePos = vec2(cos(u_phase * 0.9 - 1.9), sin(u_phase * 0.9 - 1.9)) * radius * 0.55;
  float shine = smoothstep(0.075, 0.0, length(uv - shinePos)) * body * 0.6;
  color += vec3(shine);
  gl_FragColor = vec4(color, clamp(alpha, 0.0, 1.0));
}
`;

export interface LiquidOrb {
  setLevel(level: number): void;
  destroy(): void;
}

export function createLiquidOrb(
  canvas: HTMLCanvasElement,
  readLevel?: () => number,
): LiquidOrb | null {
  const gl = canvas.getContext("webgl", { alpha: true, premultipliedAlpha: false });
  if (!gl) return null;
  const program = createProgram(gl);
  if (!program) return null;
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const position = gl.getAttribLocation(program, "a_pos");
  gl.enableVertexAttribArray(position);
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
  const resUniform = gl.getUniformLocation(program, "u_res");
  const phaseUniform = gl.getUniformLocation(program, "u_phase");
  const levelUniform = gl.getUniformLocation(program, "u_level");
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

  let raf = 0;
  let phase = 0;
  let level = 0;
  let target = 0;
  let last = performance.now();
  let destroyed = false;
  // При reduced-motion капля не колышется сама: фаза стоит, а отклик на
  // громкость остается - форма растет от голоса без постоянного течения.
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  const frame = (now: number): void => {
    if (destroyed) return;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    // Источник громкости можно читать прямо в кадре: без реактивного
    // состояния и перерисовок родительского компонента.
    if (readLevel) target = readLevel();
    // Сглаживаем громкость; фаза спешит с голосом и замирает в тишине.
    level += (target - level) * Math.min(1, dt * 16);
    if (!reducedMotion.matches) phase += dt * (0.35 + 8.5 * level);
    resizeCanvas(canvas);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(program);
    gl.uniform2f(resUniform, canvas.width, canvas.height);
    gl.uniform1f(phaseUniform, phase);
    gl.uniform1f(levelUniform, level);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);

  return {
    setLevel(value: number): void {
      target = value;
    },
    destroy(): void {
      destroyed = true;
      cancelAnimationFrame(raf);
      gl.deleteProgram(program);
      if (buffer) gl.deleteBuffer(buffer);
      // WebGL-контекст возвращаем чуть позже: если потерять его, пока canvas
      // еще виден в анимации исчезновения, Chromium рисует на его месте
      // белый квадрат с "битым" значком. К этому моменту элемент уже убран.
      window.setTimeout(() => {
        gl.getExtension("WEBGL_lose_context")?.loseContext();
      }, 300);
    },
  };
}

function createProgram(gl: WebGLRenderingContext): WebGLProgram | null {
  const vertex = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SOURCE);
  const fragment = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SOURCE);
  if (!vertex || !fragment) return null;
  const program = gl.createProgram();
  if (!program) return null;
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.error("[onto] Шейдер кнопки записи не слинковался:", gl.getProgramInfoLog(program));
    return null;
  }
  return program;
}

function compileShader(gl: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    console.error("[onto] Шейдер кнопки записи не скомпилировался:", gl.getShaderInfoLog(shader));
    return null;
  }
  return shader;
}

function resizeCanvas(canvas: HTMLCanvasElement): void {
  const ratio = Math.min(2, window.devicePixelRatio || 1);
  const width = Math.max(1, Math.round(canvas.clientWidth * ratio));
  const height = Math.max(1, Math.round(canvas.clientHeight * ratio));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
}
