// Отбор речи для tinylid по громкости: кадры 30 мс громче шумового пола
// записи и не тише порога, с запасом 200 мс вокруг найденной речи.
// Так паузы и шум комнаты не доходят до определения языка.

const FRAME_SAMPLES = 480; // 30 мс при 16 кГц
const FRAME_SECONDS = 0.03;
const NOISE_FLOOR_PERCENTILE = 0.1;
const NOISE_FLOOR_MARGIN_DB = 12;
const MIN_FRAME_DB = -55;
const PADDING_SECONDS = 0.2;

/** Только речь из моно 16 кГц аудио, подряд, без исходных временных меток. */
export function speechOnly(audio: Float32Array): Float32Array {
  const frameCount = Math.floor(audio.length / FRAME_SAMPLES);
  if (!frameCount) return new Float32Array(0);
  const levels = new Float32Array(frameCount);
  for (let frame = 0; frame < frameCount; frame++) {
    const start = frame * FRAME_SAMPLES;
    let energy = 0;
    for (let index = start; index < start + FRAME_SAMPLES; index++) {
      const sample = audio[index] ?? 0;
      energy += sample * sample;
    }
    levels[frame] = 10 * Math.log10(energy / FRAME_SAMPLES + 1e-12);
  }
  const sorted = [...levels].sort((left, right) => left - right);
  const floor = sorted[Math.max(0, Math.floor(frameCount * NOISE_FLOOR_PERCENTILE))] ?? MIN_FRAME_DB;
  const threshold = Math.max(floor + NOISE_FLOOR_MARGIN_DB, MIN_FRAME_DB);
  const paddingFrames = Math.round(PADDING_SECONDS / FRAME_SECONDS);
  const keep = new Uint8Array(frameCount);
  for (let frame = 0; frame < frameCount; frame++) {
    if ((levels[frame] ?? MIN_FRAME_DB) <= threshold) continue;
    const first = Math.max(0, frame - paddingFrames);
    const last = Math.min(frameCount - 1, frame + paddingFrames);
    for (let neighbor = first; neighbor <= last; neighbor++) keep[neighbor] = 1;
  }
  const keptFrames = keep.reduce((sum, flag) => sum + flag, 0);
  const result = new Float32Array(keptFrames * FRAME_SAMPLES);
  let offset = 0;
  for (let frame = 0; frame < frameCount; frame++) {
    if (!keep[frame]) continue;
    result.set(audio.subarray(frame * FRAME_SAMPLES, (frame + 1) * FRAME_SAMPLES), offset);
    offset += FRAME_SAMPLES;
  }
  return result;
}
