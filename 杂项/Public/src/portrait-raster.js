import { decodeDds } from './portrait-texture.js';
import { captureAnimation } from './psb-render.js';

const check = (value, reason = '图像数据不完整或已损坏') => { if (!value) throw new Error(reason); };
function dimensions(w, h) {
  check(w > 0 && h > 0 && w <= 8192 && h <= 8192 && w * h <= 16777216, '图片过大，请使用 1600 万像素以内的图片。');
  return w * h;
}

// Truevision TGA types 2/3/10/11 (direct colour/grey, raw and run-length).
export function decodeTga(bytes) {
  check(bytes.length >= 18);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const width = view.getUint16(12, true), height = view.getUint16(14, true);
  const type = bytes[2], bpp = bytes[16] / 8, flags = bytes[17];
  const gray = type === 3 || type === 11;
  check(!bytes[1] && !(flags & 192) && (gray ? bpp === 1 : (type === 2 || type === 10) && (bpp === 3 || bpp === 4)),
    '仅支持 8 位灰度、24 或 32 位真彩 TGA。');
  const count = dimensions(width,height);
  const pixels = new Uint8ClampedArray(count * 4);
  let p = 18 + bytes[0], n = 0;
  while (n < count) {
    check(p < bytes.length);
    const tag = type >= 10 ? bytes[p++] : 0;
    const length = (tag & 127) + 1, repeat = tag & 128;
    check(n + length <= count && p + bpp * (repeat ? 1 : length) <= bytes.length);
    for (let j = 0; j < length; j++, n++) {
      let x = n % width, y = Math.floor(n / width);
      if (flags & 16) x = width - 1 - x;
      if (!(flags & 32)) y = height - 1 - y;
      const d = (y * width + x) * 4;
      pixels[d] = bytes[p + (gray ? 0 : 2)];
      pixels[d+1] = bytes[p + (gray ? 0 : 1)];
      pixels[d+2] = bytes[p];
      pixels[d+3] = bpp === 4 && (flags & 15) ? bytes[p+3] : 255;
      if (!repeat) p += bpp;
    }
    if (repeat) p += bpp;
  }
  return {width, height, pixels};
}

// Read only the saved composite, never metadata, embedded objects or layer scripts.
// https://www.adobe.com/devnet-apps/photoshop/fileformatashtml/
function photoshopHeader(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  check(bytes.length >= 40 && view.getUint32(0) === 0x38425053 && [1,2].includes(view.getUint16(4)),
    'Photoshop 文件头无效，请使用带合成预览的 PSD 或 PSB。');
  const large = view.getUint16(4) === 2;
  const channels = view.getUint16(12), height = view.getUint32(14), width = view.getUint32(18);
  const mode = view.getUint16(24);
  check(view.getUint16(22) === 8 && (mode === 1 || mode === 3) && channels >= mode && channels <= 56,
    '仅支持带合成预览的 8 位 RGB 或灰度 Photoshop 文件。');
  const count = dimensions(width,height);
  let p = 26, transparent = false;
  // PSB has 64-bit lengths for the layer/mask and nested layer sections.
  // An upper word != 0 cannot fit in the bounded input buffer.
  for (let i = 0; i < 3; i++) {
    const field = large && i === 2 ? 8 : 4;
    check(p + field <= bytes.length && (field === 4 || view.getUint32(p) === 0));
    const size = view.getUint32(p + field - 4);
    p += field;
    check(p + size <= bytes.length);
    if (i === 2 && size >= field) {
      check(field === 4 || view.getUint32(p) === 0);
      const layers = view.getUint32(p + field - 4);
      check(layers <= size - field);
      if (layers >= 2) transparent = view.getInt16(p + field) < 0;
    }
    p += size;
  }
  check(p + 2 <= bytes.length, '文件缺少合成图，请启用最大兼容性后保存。');
  const method = view.getUint16(p);
  check(method <= 3, '此合成图的压缩格式不受支持。');
  return {p:p+2, channels, height, width, count, mode, transparent, method, rowSize:large?4:2};
}

// Adobe File Formats Specification, sections “Layer and Mask Information”
// and “Image Data”. Do not evaluate embedded objects or Photoshop actions.
export async function decodePhotoshop(bytes) {
  const info = photoshopHeader(bytes);
  if (info.method < 2) return decodePsd(bytes, info);
  const length = info.channels * info.count;
  check(length <= 64 * 1048576, '合成图展开后超过 64 MB。');
  const {inflate} = await import('./zip.js');
  const raw = await inflate(bytes.subarray(info.p), 'deflate', length);
  check(raw.length === length);
  if (info.method === 3) {
    for (let i = 0; i < length; i += info.width) {
      for (let x = i+1; x < i+info.width; x++) raw[x] += raw[x-1];
    }
  }
  return decodePsd(raw, {...info, method:0, p:0});
}

export function decodePsd(bytes, info = photoshopHeader(bytes)) {
  const {channels, height, width, count, mode, transparent, method, rowSize} = info;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  let p = info.p;
  check(method < 2, 'ZIP 压缩的合成图需要异步读取。');
  const lengths = p;
  if (method) p += channels * height * rowSize;
  check(p <= bytes.length && (method || p + count * channels <= bytes.length));
  const pixels = new Uint8ClampedArray(count * 4);
  const alpha = transparent && channels > mode;
  pixels.fill(255);
  for (let plane = 0; plane < mode + Number(alpha); plane++) {
    for (let row = 0; row < height; row++) {
      const index = lengths + rowSize * (plane * height + row);
      const stop = p + (!method ? width : rowSize === 4 ? view.getUint32(index) : view.getUint16(index));
      check(stop <= bytes.length);
      let x = 0, offset = row * width * 4 + (plane === mode ? 3 : plane);
      while (p < stop) {
        const run = method ? view.getInt8(p++) : width - 1;
        if (run === -128) continue;
        const n = Math.abs(run) + 1;
        check(x + n <= width && p + (run < 0 ? 1 : n) <= stop);
        for (let i = 0; i < n; i++, offset += 4) pixels[offset] = bytes[run < 0 ? p : p++];
        if (run < 0) p++;
        x += n;
      }
      check(x === width);
    }
  }
  for (let i = 0; i < pixels.length; i += 4) {
    if (mode === 1) pixels[i+1] = pixels[i+2] = pixels[i];
    const a = pixels[i+3];
    if (a && a < 255) {
      // The merged Photoshop RGB is matted against white.
      for (let c = i; c < i+3; c++) pixels[c] = 255 + (pixels[c] - 255) * 255 / a;
    }
  }
  return {width,height,pixels};
}

async function decodeFrames(data, mime, canvas, options) {
  check(typeof ImageDecoder !== 'undefined' && await ImageDecoder.isTypeSupported(mime),
    '设备无法解码此动画，请改用动画 WebP。');
  const decoder = new ImageDecoder({data, type:mime, preferAnimation:true});
  try {
    await decoder.tracks.ready;
    const count = decoder.tracks.selectedTrack?.frameCount;
    check(count && count <= 360, '当前最多支持 360 帧的动图。');
    let ms = 0, scale = 1;
    const result = await captureAnimation(canvas, count, () => ms, async (i, ctx) => {
      const {image} = await decoder.decode({frameIndex:i});
      try {
        if (!i) {
          dimensions(image.displayWidth, image.displayHeight);
          scale = Math.min(1, (count > 1 ? 1280 : 4096) / Math.max(image.displayWidth,image.displayHeight));
          canvas.width = Math.max(1, Math.round(image.displayWidth * scale));
          canvas.height = Math.max(1, Math.round(image.displayHeight * scale));
        }
        ctx.drawImage(image,0,0,canvas.width,canvas.height);
        ms += Math.min(60000, Math.max(10,(image.duration || 100000) / 1000));
      } finally { image.close(); }
    },options);
    return result.blob;
  } finally { decoder.close(); }
}

export async function convertRaster(file, options = {}) {
  check(file?.size > 0 && file.size <= 128 * 1048576, '请使用 128 MB 以内的图片。');
  const ext = file.name.split('.').at(-1).toLowerCase();
  const canvas = document.createElement('canvas');
  let bitmap;
  try {
    let blob;
    if (ext === 'gif' || ext === 'apng' || ext === 'avif' || ext === 'avifs') {
      const mime = ext === 'gif' ? 'image/gif' : ext === 'apng' ? 'image/png' : 'image/avif';
      check(file.size <= 24 * 1048576, '动图源文件超过 24 MB。');
      blob = await decodeFrames(await file.arrayBuffer(), mime, canvas, options);
    } else {
      if (ext === 'psd' || ext === 'psb' || ext === 'tga' || ext === 'dds') {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const {pixels,width,height} = ext === 'tga' ? decodeTga(bytes) : ext === 'dds' ? decodeDds(bytes) : await decodePhotoshop(bytes);
        canvas.width = width;
        canvas.height = height;
        canvas.getContext('2d').putImageData(new ImageData(pixels,width,height),0,0);
      } else {
        check(ext === 'bmp' || ext === 'dib', '不支持此图片格式');
        bitmap = await createImageBitmap(file);
        dimensions(bitmap.width,bitmap.height);
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        canvas.getContext('2d').drawImage(bitmap,0,0);
      }
      blob = await new Promise(resolve => canvas.toBlob(resolve,'image/png'));
      if (!blob || blob.size > 12 * 1048576) blob = await new Promise(resolve => canvas.toBlob(resolve,'image/webp',.94));
    }
    check(blob && blob.size <= 12 * 1048576, '转换后超过 12 MB，请减小尺寸。');
    const suffix = blob.type === 'image/webp' ? '.webp' : '.png';
    return new File([blob], file.name.replace(/\.[^.]+$/, '') + suffix, {type:blob.type});
  } finally {
    bitmap?.close();
    canvas.width = canvas.height = 0;
  }
}
