// Format references: https://github.com/UlyssesWu/FreeMote
// FreeMote/{FreeMoteExtension,RL,RleCompress}.cs and FreeMote.Psb/PsbResHelper.cs
import { decodeBc, read565 } from './portrait-texture.js';

const MAX_PIXELS = 4096 * 4096;
const BGRA_SPECS = new Set(['win', 'krkr', 'nx', 'ps4']);

function check(ok, reason) {
  if (!ok) throw new Error('PSB 纹理：' + reason);
}

function dimensions(width, height, { maxPixels = MAX_PIXELS }) {
  check(Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0 &&
    width <= 8192 && height <= 8192 && width * height <= Math.min(MAX_PIXELS, maxPixels), '尺寸无效或过大');
  return width * height * 4;
}

function pixels(texture) {
  const data = texture instanceof Uint8Array ? texture : texture?.pixel ?? texture?.data ?? texture?.resource;
  check(data instanceof Uint8Array && data.length && data.length <= MAX_PIXELS * 5, '资源缺失或过大');
  return data;
}

// Each RL packet stores either one repeated pixel or a run of literal pixels.
function expandRL(data, length, unit = 4) {
  check(data.length * 130 * unit >= length * (unit+1), 'RL 数据不完整');
  const result = new Uint8ClampedArray(length);
  let src = 0, dst = 0;
  while (src < data.length) {
    const tag = data[src++];
    const repeat = tag >= 128;
    const size = unit * (repeat ? tag - 128 + 3 : tag + 1);
    const stored = repeat ? unit : size;
    check(src + stored <= data.length && dst + size <= length, 'RL 数据越界');
    result.set(data.subarray(src, src + stored), dst);
    if (repeat) {
      for (let n = unit; n < size; n *= 2) result.copyWithin(dst + n, dst, dst + Math.min(n, size - n));
    }
    dst += size;
    src += stored;
  }
  check(dst === length, 'RL 数据不完整');
  return result;
}

// PSB platform format names use Windows BGRA vs common RGBA byte order.
const packed = new Map([['A8',1],['L8',1],['GA8',2],['A8L8',2],['RGBA4444',2],['RGBA5650',2]]);
const blockModes = new Map([['DXT1',1],['DXT3',2],['DXT5',3],['BC1',1],['BC2',2],['BC3',3]]);

function unpackLinear(data, length, type, bgra) {
  const result = new Uint8ClampedArray(length);
  const stride = packed.get(type);
  for (let i=0,j=0; j<length; i+=stride,j+=4) {
    if (type==='RGBA4444') {
      const n=data[i] | data[i+1]<<8;
      result[j]=((n >>> (bgra ? 8 : 12)) & 15)*17;
      result[j+1]=((n >>> (bgra ? 4 : 8)) & 15)*17;
      result[j+2]=((n >>> (bgra ? 0 : 4)) & 15)*17;
      result[j+3]=(bgra ? n>>>12 : n&15)*17;
    } else if (type==='RGBA5650') {
      read565(data[i] | data[i+1]<<8,result,j);
    } else {
      result[j]=result[j+1]=result[j+2]=type==='A8'?255:data[i];
      result[j+3]=type==='A8'?data[i]:type==='L8'?255:data[i+1];
    }
  }
  return result;
}

export function decodePsbPixels(texture, spec, options = {}) {
  const data = pixels(texture);
  const { width, height } = texture;
  const length = dimensions(width, height, options);
  const type = String(texture.type ?? 'RGBA8').toUpperCase();
  const compress = String(texture.compress ?? '').toUpperCase();
  const bgra = BGRA_SPECS.has(String(spec).toLowerCase());
  const rl = compress === 'RL' || compress === 'RLE';
  check(rl || ['', 'NONE', 'RAW', '0', 'FALSE'].includes(compress), '不支持的压缩格式');
  check(!texture.pal, '不支持调色板纹理');
  if (blockModes.has(type)) {
    check(!rl, '不支持同时使用块压缩和 RL 的纹理');
    return decodeBc(data,width,height,blockModes.get(type));
  }
  if (packed.has(type)) {
    const stride = packed.get(type);
    const size = width*height*stride;
    check(rl || data.length===size, '紧凑纹理的长度不正确');
    return unpackLinear(rl ? expandRL(data,size,stride) : data,length,type,bgra);
  }
  check(['RGBA8', 'BGRA8', 'RGBA', 'BGRA'].includes(type), '不支持的像素格式');
  check(rl || data.length === length, '像素长度不符');
  const rgba = rl ? expandRL(data, length) : new Uint8ClampedArray(data);
  if (type.startsWith('BGRA') || (type === 'RGBA8' && bgra)) {
    for (let i = 0; i < length; i += 4) {
      const blue = rgba[i];
      rgba[i] = rgba[i + 2];
      rgba[i + 2] = blue;
    }
  }
  return rgba;
}

// Check encoded dimensions before asking the browser to allocate a bitmap.
function encodedHeader(data) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (data.length >= 8 && view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a) {
    check(data.length >= 33 && view.getUint32(8) === 13 && view.getUint32(12) === 0x49484452, 'PNG 头无效');
    return ['image/png', view.getUint32(16), view.getUint32(20)];
  }
  if (data[0] !== 255 || data[1] !== 216 || data[2] !== 255) return null;
  let i = 2;
  while (i < data.length && data[i] === 255) {
    while (data[i] === 255) i++;
    const marker = data[i++];
    if (marker === 0xda || marker === 0xd9 || i + 2 > data.length) break;
    const length = view.getUint16(i);
    if (length < 2 || i + length > data.length) break;
    if (marker >= 0xc0 && marker <= 0xc3 && length >= 8) {
      return ['image/jpeg', view.getUint16(i + 5), view.getUint16(i + 3)];
    }
    i += length;
  }
  throw new Error('PSB 纹理：JPEG 头无效');
}

/** Accept source[part].texture, source[part].icon[id], or PNG/JPEG bytes.
 * The caller owns the returned bitmap and may close it when the model unloads. */
export async function decodePsbTexture(texture, spec, options = {}) {
  const data = pixels(texture);
  const { width, height } = texture;
  // Pixel bytes can coincidentally start with an image signature.
  const type = String(texture.type ?? '').toUpperCase();
  const raw = packed.has(type) || blockModes.has(type) || /^(?:RL|RLE)$/i.test(texture.compress) ||
    (data.length === width * height * 4 && /^(?:RGBA|BGRA)8?$/i.test(texture.type ?? 'RGBA8'));
  const header = raw ? null : encodedHeader(data);
  if (header) {
    const [type, w, h] = header;
    dimensions(w, h, options);
    check(typeof createImageBitmap === 'function', '浏览器缺少图像解码能力');
    const image = await createImageBitmap(new Blob([data], { type }));
    if (image.width * image.height !== w * h) {
      image.close();
      throw new Error('PSB 纹理：图像尺寸不符');
    }
    return image;
  }
  const rgba = decodePsbPixels(texture, spec, options);
  const image = new ImageData(rgba, width, height);
  if (typeof createImageBitmap === 'function') return createImageBitmap(image);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d').putImageData(image, 0, 0);
  return canvas;
}
