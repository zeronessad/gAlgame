// Plain PSB 2–4. Layout references: https://github.com/UlyssesWu/FreeMote
// FreeMote/PsbHeader.cs and FreeMote.Psb/{Psb.cs,PsbValues.cs}.
import { inflate } from './zip.js';

const MAX_BYTES = 256 * 1024 * 1024;
const utf8 = new TextDecoder('utf-8', { fatal: true });

function check(ok, message = '数据越界或格式错误') {
  if (!ok) throw new Error('PSB：' + message);
}

/** Resource references share byte views with the original (or inflated) buffer.
 *  Integers outside the safe Number range are returned as bigint. */
export async function readPsb(input) {
  let bytes = input instanceof ArrayBuffer ? new Uint8Array(input) : input;
  check(bytes instanceof Uint8Array && bytes.length >= 8 && bytes.length <= MAX_BYTES, '文件大小无效');
  const magic = String.fromCharCode(...bytes.subarray(0, 4));
  if (magic.toLowerCase() === 'mdf\0') {
    const size = new DataView(bytes.buffer, bytes.byteOffset, 8).getUint32(4, true);
    check(size >= 40 && size <= MAX_BYTES, 'MDF 展开大小无效');
    bytes = await inflate(bytes.subarray(8), 'deflate', size);
    check(bytes.length === size, 'MDF 长度不符');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const word = pos => view.getUint32(pos, true);
  check(word(0) === 0x00425350, '文件标识无效');
  const version = view.getUint16(4, true);
  check(version >= 2 && version <= 4, '仅支持版本 2–4');
  check(view.getUint16(6, true) === 0, '仅支持未加密文件');
  const headerSize = [0, 0, 40, 44, 56][version];
  check(bytes.length >= headerSize);
  const names = word(12), strings = word(16), textStart = word(20), entries = word(36);
  const chunks = [word(24), word(28), word(32)];
  const extra = version === 4 ? [word(44), word(48), word(52)] : [];
  const sections = [headerSize, names, entries, strings, textStart, ...extra, ...chunks, bytes.length];
  check(sections.every((offset, i) => i === 0 || offset >= sections[i - 1]), '区段偏移无效');

  function uint(pos, width, end) {
    check(width >= 1 && width <= 8 && pos + width <= end);
    let n = 0;
    for (let i = width - 1; i >= 0; i--) n = n * 256 + bytes[pos + i];
    check(Number.isSafeInteger(n), '索引过大');
    return n;
  }

  // Access packed index tables in place without allocating expanded arrays.
  function vector(pos, end) {
    const size = bytes[pos++] - 12;
    const length = uint(pos, size, end);
    pos += size;
    const width = bytes[pos++] - 12;
    const next = pos + length * width;
    check(width >= (length ? 1 : 0) && width <= 8 && next <= end);
    return { length, next, at(i) {
      check(i >= 0 && i < length, '索引越界');
      return uint(pos + i * width, width, end);
    } };
  }

  function resourcesAt([offset, lengths, start], end) {
    const offsets = vector(offset, lengths), sizes = vector(lengths, start);
    check(offsets.length === sizes.length && offsets.length <= 100000, '资源数量无效');
    return Array.from({ length: offsets.length }, (_, i) => {
      const pos = start + offsets.at(i), stop = pos + sizes.at(i);
      check(stop <= end, '资源越界');
      return bytes.subarray(pos, stop);
    });
  }
  const resources = resourcesAt(chunks, bytes.length);
  const extraResources = extra.length ? resourcesAt(extra, chunks[0]) : [];
  const bases = vector(names, entries);
  const parents = vector(bases.next, entries);
  const keys = vector(parents.next, entries);
  const stringOffsets = vector(strings, textStart);
  const textEnd = extra[0] ?? chunks[0];
  const keyCache = new Map(), stringCache = new Map();
  let textBudget = 16 * 1024 * 1024;
  function keyAt(index) {
    if (keyCache.has(index)) return keyCache.get(index);
    const path = [];
    let node = parents.at(keys.at(index));
    while (node) {
      check(path.length < 4096 && --textBudget >= 0, '键名过长或存在循环');
      const parent = parents.at(node);
      check(parent !== node, '键名存在循环');
      const code = node - bases.at(parent);
      check(code >= 0 && code <= 255);
      path.push(code);
      node = parent;
    }
    const key = utf8.decode(Uint8Array.from(path.reverse()));
    keyCache.set(index, key);
    return key;
  }
  function stringAt(index) {
    const pos = textStart + stringOffsets.at(index);
    if (stringCache.has(pos)) return stringCache.get(pos);
    check(pos < textEnd);
    const data = bytes.subarray(pos, Math.min(textEnd, pos + textBudget + 1));
    const length = data.indexOf(0);
    check(length >= 0, '字符串过长或未结束');
    textBudget -= length;
    const value = utf8.decode(data.subarray(0, length));
    stringCache.set(pos, value);
    return value;
  }

  // Count expanded nodes too, since several offsets may refer to the same value.
  let remaining = 1000000;
  function read(pos, depth) {
    check(pos < strings && depth <= 128 && --remaining >= 0, '对象越界、过深或过大');
    const tag = bytes[pos++];
    if (tag <= 1) return null;
    if (tag <= 3) return tag === 3;
    if (tag === 4 || tag === 29) return 0;
    if (tag <= 12) {
      const width = tag - 4;
      check(pos + width <= strings);
      if (width <= 6) {
        const n = uint(pos, width, strings);
        return bytes[pos + width - 1] >= 128 ? n - 2 ** (8 * width) : n;
      }
      let n = BigInt(view.getInt8(pos + width - 1));
      for (let i = width - 2; i >= 0; i--) n = n * 256n + BigInt(bytes[pos + i]);
      return Number.isSafeInteger(Number(n)) ? Number(n) : n;
    }
    if (tag <= 20) {
      const values = vector(pos - 1, strings);
      check(values.length <= remaining);
      remaining -= values.length;
      return Array.from({ length: values.length }, (_, i) => values.at(i));
    }
    if (tag <= 24) return stringAt(uint(pos, tag - 20, strings));
    if (tag <= 28 || (tag >= 34 && tag <= 37)) {
      const table = tag <= 28 ? resources : extraResources;
      const index = uint(pos, tag <= 28 ? tag - 24 : tag - 33, strings);
      check(index < table.length, '资源索引越界');
      return table[index];
    }
    if (tag === 30 || tag === 31) {
      check(pos + (tag === 30 ? 4 : 8) <= strings);
      return tag === 30 ? view.getFloat32(pos, true) : view.getFloat64(pos, true);
    }
    check(tag === 32 || tag === 33, '未知数据类型 ' + tag);
    const fields = tag === 33 ? vector(pos, strings) : null;
    const offsets = vector(fields?.next ?? pos, strings);
    check(offsets.length <= remaining && (!fields || fields.length === offsets.length));
    const result = fields ? Object.create(null) : [];
    for (let i = 0; i < offsets.length; i++) {
      const key = fields ? keyAt(fields.at(i)) : i;
      result[key] = read(offsets.next + offsets.at(i), depth + 1);
    }
    return result;
  }
  return { root: read(entries, 0), version, resources, extraResources };
}
