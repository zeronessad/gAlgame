import { archivePath, GAME_MAX_BYTES } from '../../src/story-graph.js';
import { readArchiveBits } from './game-archives.js';

export const onsArchivePath = path => /\.(?:nsa|sar|ns2)$/i.test(path);
const indexLimit = 32 * 1024 * 1024;
const shiftJis = new TextDecoder('shift_jis', { fatal: true });
const utf8Fatal = new TextDecoder('utf-8', { fatal: true });
const dataView = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

export function passwordRequiredError(message = '该归档需要输入密码才能解包', archiveName = '') {
  const err = new Error(message);
  err.code = 'PASSWORD_REQUIRED';
  err.archiveName = archiveName;
  return err;
}

function decodeArchiveName(bytes) {
  let raw;
  try { raw = shiftJis.decode(bytes); }
  catch { raw = utf8Fatal.decode(bytes); }
  return archivePath(raw.replaceAll('\\', '/'));
}

// Pure-JS MD5 for GARbro EncryptedViewStream block key derivation (MD5(blockNum) ^ SHA1(blockNum))
function md5Bytes(input8) {
  const K = new Uint32Array([
    0xd76aa478,0xe8c7b756,0x242070db,0xc1bdceee,0xf57c0faf,0x4787c62a,0xa8304613,0xfd469501,
    0x698098d8,0x8b44f7af,0xffff5bb1,0x895cd7be,0x6b901122,0xfd987193,0xa679438e,0x49b40821,
    0xf61e2562,0xc040b340,0x265e5a51,0xe9b6c7aa,0xd62f105d,0x02441453,0xd8a1e681,0xe7d3fbc8,
    0x21e1cde6,0xc33707d6,0xf4d50d87,0x455a14ed,0xa9e3e905,0xfcefa3f8,0x676f02d9,0x8d2a4c8a,
    0xfffa3942,0x8771f681,0x6d9d6122,0xfde5380c,0xa4beea44,0x4bdecfa9,0xf6bb4b60,0xbebfbc70,
    0x289b7ec6,0xeaa127fa,0xd4ef3085,0x04881d05,0xd9d4d039,0xe6db99e5,0x1fa27cf8,0xc4ac5665,
    0xf4292244,0x432aff97,0xab9423a7,0xfc93a039,0x655b59c3,0x8f0ccc92,0xffeff47d,0x85845dd1,
    0x6fa87e4f,0xfe2ce6e0,0xa3014314,0x4e0811a1,0xf7537e82,0xbd3af235,0x2ad7d2bb,0xeb86d391
  ]);
  const S = [
    7,12,17,22,7,12,17,22,7,12,17,22,7,12,17,22,
    5,9,14,20,5,9,14,20,5,9,14,20,5,9,14,20,
    4,11,16,23,4,11,16,23,4,11,16,23,4,11,16,23,
    6,10,15,21,6,10,15,21,6,10,15,21,6,10,15,21
  ];
  const M = new Uint32Array(16);
  const block = new Uint8Array(64);
  block.set(input8.subarray(0, 8), 0);
  block[8] = 0x80;
  block[56] = 64;
  const dv = dataView(block);
  for (let i = 0; i < 16; i++) M[i] = dv.getUint32(i * 4, true);
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  let A = a0, B = b0, C = c0, D = d0;
  for (let i = 0; i < 64; i++) {
    let F, g;
    if (i < 16) { F = (B & C) | (~B & D); g = i; }
    else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; }
    else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; }
    else { F = C ^ (B | ~D); g = (7 * i) % 16; }
    F = (F + A + K[i] + M[g]) >>> 0;
    A = D;
    D = C;
    C = B;
    B = (B + ((F << S[i]) | (F >>> (32 - S[i])))) >>> 0;
  }
  const out = new Uint8Array(16);
  const odv = dataView(out);
  odv.setUint32(0, (a0 + A) >>> 0, true);
  odv.setUint32(4, (b0 + B) >>> 0, true);
  odv.setUint32(8, (c0 + C) >>> 0, true);
  odv.setUint32(12, (d0 + D) >>> 0, true);
  return out;
}

async function decryptNsaGarbroStream(rawBytes, keyBytes, maxLen = rawBytes.length) {
  const limit = Math.min(rawBytes.length, maxLen);
  const out = new Uint8Array(limit);
  const blockLen = 1024;
  const blocks = Math.ceil(limit / blockLen);
  for (let b = 0; b < blocks; b++) {
    const start = b * blockLen;
    const len = Math.min(blockLen, limit - start);
    const bn = new Uint8Array(8);
    dataView(bn).setInt32(0, b, true);
    const md5 = md5Bytes(bn);
    const sha1 = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-1', bn));
    const hmacKeyBytes = new Uint8Array(16);
    for (let i = 0; i < 16; i++) hmacKeyBytes[i] = md5[i] ^ sha1[i];
    const cryptoKey = await globalThis.crypto.subtle.importKey('raw', hmacKeyBytes, { name: 'HMAC', hash: 'SHA-512' }, false, ['sign']);
    const hmacHash = new Uint8Array(await globalThis.crypto.subtle.sign('HMAC', cryptoKey, keyBytes));

    const map = new Uint8Array(256);
    for (let i = 0; i < 256; i++) map[i] = i;
    let index = 0, h = 0;
    for (let i = 0; i < 256; i++) {
      if (h === hmacHash.length) h = 0;
      const tmp = map[i];
      index = (tmp + hmacHash[h++] + index) & 0xff;
      map[i] = map[index];
      map[index] = tmp;
    }
    let i0 = 0, i1 = 0;
    for (let i = 0; i < 300; i++) {
      i0 = (i0 + 1) & 0xff;
      const tmp = map[i0];
      i1 = (i1 + tmp) & 0xff;
      map[i0] = map[i1];
      map[i1] = tmp;
    }
    for (let i = 0; i < len; i++) {
      i0 = (i0 + 1) & 0xff;
      const tmp = map[i0];
      i1 = (i1 + tmp) & 0xff;
      map[i0] = map[i1];
      map[i1] = tmp;
      out[start + i] = rawBytes[start + i] ^ map[(map[i0] + tmp) & 0xff];
    }
  }
  return out;
}

function decryptXorStream(rawBytes, keyBytes, maxLen = rawBytes.length) {
  const limit = Math.min(rawBytes.length, maxLen);
  const out = new Uint8Array(limit);
  for (let i = 0; i < limit; i++) out[i] = rawBytes[i] ^ keyBytes[i % keyBytes.length];
  return out;
}

// Archive layout reference: GARbro's MIT-licensed ArcSAR.cs and ArcNSA.cs.
// The compression bitstreams follow NScripter's LZSS and SPB formats.
function decodeLzss(bytes, size) {
  const bits = readArchiveBits(bytes);
  const window = new Uint8Array(256);
  const output = new Uint8Array(size);
  let cursor = 239;
  let written = 0;
  const emit = value => {
    output[written++] = value;
    window[cursor] = value;
    cursor = (cursor + 1) & 255;
  };
  while (written < size) {
    if (bits(1)) {
      emit(bits(8));
      continue;
    }
    const start = bits(8);
    const length = bits(4) + 2;
    if (written + length > size) throw new Error('LZSS 输出超过声明体积');
    for (let i = 0; i < length; i++) emit(window[(start + i) & 255]);
  }
  return output;
}

function decodeSpb(bytes, budget) {
  if (bytes.length < 4) throw new Error('SPB 图像头不完整');
  const header = dataView(bytes);
  const width = header.getUint16(0);
  const height = header.getUint16(2);
  const stride = Math.ceil(width * 3 / 4) * 4;
  const size = stride * height + 54;
  if (width === 0 || height === 0 || size > budget) throw new Error('SPB 图像尺寸无效或超过可导入上限');
  const output = new Uint8Array(size);
  const bmp = dataView(output);
  output.set([66, 77]);
  bmp.setUint32(2, size, true);
  bmp.setUint32(10, 54, true);
  bmp.setUint32(14, 40, true);
  bmp.setUint32(18, width, true);
  bmp.setUint32(22, height, true);
  bmp.setUint16(26, 1, true);
  bmp.setUint16(28, 24, true);
  bmp.setUint32(34, stride * height, true);

  const bits = readArchiveBits(bytes.subarray(4));
  const writePixel = (i, channel, value) => {
    const row = Math.floor(i / width);
    const column = i % width;
    const x = row % 2 ? width - column - 1 : column;
    output[54 + (height - row - 1) * stride + x * 3 + channel] = value;
  };
  const pixels = width * height;
  for (let channel = 0; channel < 3; channel++) {
    let value = bits(8);
    writePixel(0, channel, value);
    for (let i = 1; i < pixels;) {
      const group = bits(3);
      const length = group === 7 ? bits(1) + 1 : group + 2;
      for (let j = 0; j < 4; j++) {
        if (group) {
          const n = bits(length);
          value = length === 8 ? n : (value + (n & 1 ? (n >> 1) + 1 : -(n >> 1))) & 255;
        }
        if (i < pixels) writePixel(i++, channel, value);
      }
    }
  }
  return output;
}

async function parseNs2Buffer(blob, read, maxBytes) {
  const head = await read(0, 4);
  if (head.length < 4) throw new Error('NS2 文件头不完整');
  const baseOffset = dataView(head).getUint32(0, true);
  if (baseOffset <= 6 || baseOffset >= blob.size || baseOffset > indexLimit) {
    throw new Error('NS2 索引无效或超出上限');
  }
  const indexBytes = await read(4, baseOffset - 4);
  const files = new Map();
  let pos = 0;
  let currentOffset = baseOffset;
  let remaining = maxBytes;
  while (pos < indexBytes.length) {
    if (indexBytes[pos] !== 34) break; // '"'
    pos++;
    const nameStart = pos;
    while (pos < indexBytes.length && indexBytes[pos] !== 34) pos++;
    if (pos >= indexBytes.length || pos === nameStart || pos + 5 > indexBytes.length) {
      throw new Error('NS2 条目索引不完整');
    }
    const name = decodeArchiveName(indexBytes.subarray(nameStart, pos));
    if (files.has(name)) throw new Error('归档包含重复路径');
    pos++; // skip closing '"'
    const size = dataView(indexBytes).getUint32(pos, true);
    pos += 4;
    if (currentOffset + size > blob.size) throw new Error('归档文件数据越界');
    if (size > remaining) throw new Error('归档展开体积超过可导入上限');
    files.set(name, blob.slice(currentOffset, currentOffset + size));
    currentOffset += size;
    remaining -= size;
  }
  if (!files.size) throw new Error('NS2 归档未包含有效条目');
  return files;
}

async function parseNsaOrSarBuffer(blob, read, nsa, maxBytes, onSkip) {
  const header = await read(0, 8);
  if (header.length < 6) throw new Error('归档文件头不完整');
  const view = dataView(header);
  const start = nsa && view.getUint16(0) === 0 ? 2 : 0;
  if (header.length < start + 6) throw new Error('归档文件头不完整');
  const count = view.getUint16(start);
  const dataStart = view.getUint32(start + 2) + start;
  const indexStart = start + 6;
  const sizeOfFields = nsa ? 13 : 8;
  if (!count || count > 30000 || dataStart > blob.size || dataStart - indexStart > indexLimit ||
      dataStart - indexStart < count * (sizeOfFields + 2)) throw new Error('归档索引无效或超出上限');

  const index = await read(indexStart, dataStart - indexStart);
  const fields = dataView(index);
  const files = new Map();
  const names = new Set();
  let cursor = 0;
  let remaining = maxBytes;
  for (let i = 0; i < count; i++) {
    const nameEnd = index.indexOf(0, cursor);
    if (nameEnd <= cursor || nameEnd + 1 + sizeOfFields > index.length) throw new Error('归档条目索引不完整');
    const name = decodeArchiveName(index.subarray(cursor, nameEnd));
    if (names.has(name)) throw new Error('归档包含重复路径');
    names.add(name);
    cursor = nameEnd + 1;
    const method = nsa ? index[cursor++] : 0;
    const offset = dataStart + fields.getUint32(cursor);
    const stored = fields.getUint32(cursor + 4);
    const expanded = nsa ? fields.getUint32(cursor + 8) : stored;
    cursor += nsa ? 12 : 8;
    if (offset + stored > blob.size) throw new Error('归档文件数据越界');
    if (method === 4 || /\.nbz$/i.test(name) || ![0, 1, 2].includes(method)) {
      onSkip(name);
      continue;
    }
    const size = method === 0 ? stored : expanded;
    if (size > remaining || (method !== 0 && stored > GAME_MAX_BYTES)) throw new Error('归档展开体积超过可导入上限');
    let data = blob.slice(offset, offset + stored);
    if (method === 1) data = new Blob([decodeSpb(await read(offset, stored), remaining)], { type: 'image/bmp' });
    if (method === 2) data = new Blob([decodeLzss(await read(offset, stored), expanded)]);
    files.set(name, data);
    remaining -= data.size;
  }
  return files;
}

export async function unpackOnsArchive(input, path, { maxBytes = GAME_MAX_BYTES, password = '', onSkip = () => {} } = {}) {
  const blob = input instanceof Blob ? input : new Blob([input]);
  const read = async (start, length) => new Uint8Array(await blob.slice(start, start + length).arrayBuffer());
  const isNs2 = /\.ns2$/i.test(path);
  const nsa = /\.nsa$/i.test(path);

  try {
    if (isNs2) return await parseNs2Buffer(blob, read, maxBytes);
    return await parseNsaOrSarBuffer(blob, read, nsa, maxBytes, onSkip);
  } catch (plainErr) {
    // Only NSA and NS2 support password encryption; deterministic safety errors (path traversal, duplicate paths, size budget) should rethrow directly
    if ((!nsa && !isNs2) || /无效文件路径|重复路径|超过可导入上限|数据越界/.test(plainErr.message)) {
      throw plainErr;
    }
    if (!password) {
      throw passwordRequiredError(`归档 ${path} 可能受密码保护，请输入解包密码`, path);
    }
    if (blob.size > GAME_MAX_BYTES) throw new Error('加密归档体积超过可导入上限');
    const rawAll = new Uint8Array(await blob.arrayBuffer());
    const keyBytes = new TextEncoder().encode(password);
    for (const decryptFn of [decryptNsaGarbroStream, decryptXorStream]) {
      try {
        const decBytes = await decryptFn(rawAll, keyBytes);
        const decBlob = new Blob([decBytes]);
        const decRead = async (s, l) => decBytes.subarray(s, s + l);
        return isNs2
          ? await parseNs2Buffer(decBlob, decRead, maxBytes)
          : await parseNsaOrSarBuffer(decBlob, decRead, nsa, maxBytes, onSkip);
      } catch (decErr) {
        if (/无效文件路径|重复路径|超过可导入上限/.test(decErr.message)) throw decErr;
      }
    }
    throw passwordRequiredError(`归档 ${path} 密码不正确或格式不受支持，请重新输入解包密码`, path);
  }
}
