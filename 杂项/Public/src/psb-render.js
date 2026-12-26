import { compileMotion } from './psb-motion.js';
import { decodePsbTexture } from './psb-texture.js';

// Keep the same transport as the rest of the character library. Only the
// PSB import step needs a canvas. Live2D additionally supports runtime cues.
// Container structure: https://developers.google.com/speed/webp/docs/riff_container
const MAX_OUTPUT = 12 * 1024 * 1024;
function checkSize(bytes) {
  if (bytes > MAX_OUTPUT) throw Object.assign(new Error('动画超过 12 MB，请减小尺寸或选择较短的动作。'), {code:'ANIMATION_TOO_LARGE'});
}
const u24 = n => [n & 255, n >> 8 & 255, n >> 16 & 255];
const u32 = n => new Uint8Array([...u24(n), n >>> 24]);
const bytes = text => new TextEncoder().encode(text);
const check = (value, error) => { if (!value) throw new Error(error); };

function chunk(tag, ...data) {
  const length = data.reduce((n, d) => n + d.length, 0);
  return [bytes(tag), u32(length), ...data, new Uint8Array(length & 1)];
}

function frameData(raw) {
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const tag = at => String.fromCharCode(...raw.subarray(at, at + 4));
  check(tag(0) === 'RIFF' && tag(8) === 'WEBP', '当前系统不支持 WebP 编码');
  let image = false;
  const data = [];
  for (let pos = 12; pos + 8 <= raw.length;) {
    const size = view.getUint32(pos + 4, true);
    const next = pos + 8 + size + (size & 1);
    check(next <= raw.length, 'WebP 帧数据不完整');
    if (['ALPH', 'VP8 ', 'VP8L'].includes(tag(pos))) {
      data.push(raw.subarray(pos, next));
      if (tag(pos) !== 'ALPH') image = true;
    }
    pos = next;
  }
  check(image, '缺少 WebP 图像帧');
  return data;
}

export function webpAnimation(frames, w, h) {
  if (frames.length === 1) return new Blob([frames[0].raw], { type: 'image/webp' });
  const parts = [bytes('WEBP'), ...chunk('VP8X', new Uint8Array([18, 0, 0, 0, ...u24(w-1), ...u24(h-1)])),
    ...chunk('ANIM', new Uint8Array(6))];
  for (const frame of frames) {
    // Full transparent frames replace the previous one, even in transparent areas.
    const header = new Uint8Array([0, 0, 0, 0, 0, 0, ...u24(w-1), ...u24(h-1), ...u24(frame.delay), 2]);
    parts.push(...chunk('ANMF', header, ...frameData(frame.raw)));
  }
  return new Blob([bytes('RIFF'), u32(parts.reduce((n, d) => n + d.length, 0)), ...parts], {type:'image/webp'});
}

function encode(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => blob?.type === 'image/webp' ? resolve(blob.arrayBuffer())
      : reject(new Error('无法编码 WebP，建议更新系统 WebView 或减小尺寸。')), 'image/webp', 0.91);
  });
}

function measure(draw, image, box) {
  draw.w ??= image.width;
  draw.h ??= image.height;
  const { left, top, w, h, ox, oy, a, b, c, d, x, y, resolution } = draw;
  check(left >= 0 && top >= 0 && w > 0 && h > 0 && left + w <= image.width && top + h <= image.height,
    'PSB 图块尺寸超出纹理范围');
  for (const dx of [-ox / resolution, (w - ox) / resolution]) {
    for (const dy of [-oy / resolution, (h - oy) / resolution]) {
      const px = a * dx + c * dy + x, py = b * dx + d * dy + y;
      box.left = Math.min(px, box.left);
      box.right = Math.max(px, box.right);
      box.top = Math.min(py, box.top);
      box.bottom = Math.max(py, box.bottom);
    }
  }
}

export function sampleTimes({duration, fps}) {
  // Sampling begins at zero and includes the final visible tick, even for a
  // two-frame switch in a 60 Hz timeline. Keep the original playback time.
  const count = Math.min(180, Math.ceil(duration), Math.max(2, Math.ceil(duration * 24 / fps)));
  return Array.from({length:count}, (_, i) => count < 2 ? 0 : (duration - 1) * i / (count - 1));
}

export async function renderPortrait(root, clip, { maxEdge = 960, signal, progress = () => {} } = {}) {
  const track = compileMotion(root, clip);
  const seconds = track.duration / track.fps;
  const ticks = sampleTimes(track), count = ticks.length;
  // Both phases share the same list of time samples and a single bounding box.
  // Cropping each frame separately makes even a stationary base layer jump.
  const samples = [], images = new Map(), canvas = document.createElement('canvas');
  const box = track.bounds ? {...track.bounds} : { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  let pixels = 32 * 1024 * 1024, layers = 0;
  try {
    for (let i = 0; i < count; i++) {
      signal?.throwIfAborted();
      const sample = track.at(ticks[i]);
      layers += sample.length;
      check(layers <= 100000, '动作图层过多，建议选择较短的动作。');
      for (const item of sample) {
        if (!images.has(item.texture)) {
          const img = await decodePsbTexture(item.texture, root.spec, {maxPixels: pixels});
          images.set(item.texture, img);
          pixels -= img.width * img.height;
          signal?.throwIfAborted();
        }
        measure(item, images.get(item.texture), box);
      }
      samples.push(sample);
      if (i % 12 === 11) await new Promise(r => setTimeout(r, 0));
    }
    const w = box.right - box.left, h = box.bottom - box.top;
    check(w > 0 && h > 0 && w <= 65536 && h <= 65536, '所选动作没有可见图层或尺寸异常，请换一个动作。');
    const scale = Math.min(1, Math.min(maxEdge, 1280) / Math.max(w, h));
    canvas.width = Math.max(1, Math.ceil(w * scale));
    canvas.height = Math.max(1, Math.ceil(h * scale));
    return await captureAnimation(canvas, count, i => (i + 1) * seconds * 1000 / count, (i, ctx) => {
      for (const item of samples[i]) {
        const { texture, a, b, c, d, x, y, left, top, w, h, ox, oy, resolution } = item;
        const s = scale / resolution;
        ctx.setTransform(a * s, b * s, c * s, d * s, (x - box.left) * scale, (y - box.top) * scale);
        ctx.globalAlpha = item.alpha;
        ctx.drawImage(images.get(texture), left, top, w, h, -ox, -oy, w, h);
      }
    }, {signal, progress});
  } finally {
    images.forEach(img => img.close?.());
    canvas.width = canvas.height = 0;
  }
}

export async function captureAnimation(canvas, count, endMs, draw, {signal, progress = () => {}} = {}) {
  const ctx = canvas.getContext('2d');
  check(ctx, '当前系统无法创建图像画布');
  const frames = [];
  let total = 0, elapsed = 0, visible = false;
  for (let i = 0; i < count; i++) {
    signal?.throwIfAborted();
    ctx.resetTransform();
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    await draw(i, ctx);
    if (!visible) {
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      for (let p = 3; p < data.length; p += 4) if (data[p]) { visible = true; break; }
    }
    const raw = new Uint8Array(await encode(canvas));
    signal?.throwIfAborted();
    const end = Math.round(endMs(i));
    const prev = frames.at(-1);
    if (prev && raw.length === prev.raw.length && raw.every((v, j) => prev.raw[j] === v)) {
      prev.delay += end - elapsed;
    } else {
      total += raw.length;
      checkSize(total);
      frames.push({raw, delay: end - elapsed});
    }
    elapsed = end;
    progress(i + 1, count);
  }
  check(visible, '动作所有帧均透明，请换一个动作。');
  const blob = webpAnimation(frames, canvas.width, canvas.height);
  checkSize(blob.size);
  return {blob, width:canvas.width, height:canvas.height, frames:frames.length, ms:elapsed};
}
