import { inflate } from '../../src/zip.js';
import { archivePath } from '../../src/story-graph.js';

const utf8 = new TextDecoder('utf-8', { fatal: true });
const shiftJis = new TextDecoder('shift_jis', { fatal: true });
const limit = 1024 * 1024 * 1024;
const indexLimit = 32 * 1024 * 1024;
export const XP3_MAGIC = Uint8Array.of(88, 80, 51, 13, 10, 32, 10, 26, 139, 103, 1);
export const hasXp3Magic = bytes => bytes.length >= 11 && XP3_MAGIC.every((v, i) => bytes[i] === v);
export const hasPfsMagic = bytes => bytes.length >= 7 && bytes[0] === 0x70 && bytes[1] === 0x66 && [0, 2, 4, 5, 6, 8, 9].includes(bytes[2] - 48);
export const hasBgiMagic = bytes => {
  if (bytes.length < 16) return false;
  const head = new TextDecoder('ascii').decode(bytes.subarray(0, 12));
  return head === 'PackFile    ' || head === 'BURIKO ARC20';
};

function decodeEntryName(bytes) {
  let raw;
  try { raw = utf8.decode(bytes); }
  catch { raw = shiftJis.decode(bytes); }
  return archivePath(raw.replaceAll('\\', '/'));
}

function range(bytes, offset, length) {
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length < 0 || offset + length > bytes.length) throw new Error('归档数据越界');
  return bytes.subarray(offset, offset + length);
}
const viewOf = b => new DataView(b.buffer, b.byteOffset, b.byteLength);
const u64 = (v, i) => Number(v.getBigUint64(i, true));

export function readArchiveBits(bytes) {
  let position = 0;
  return count => {
    if (position + count > bytes.length * 8) throw new Error('压缩条目数据不完整');
    let value = 0;
    for (let i = 0; i < count; i++, position++) {
      value = (value << 1) | ((bytes[Math.floor(position / 8)] >> (7 - (position & 7))) & 1);
    }
    return value;
  };
}

// Data-only subset of Python pickle for the index emitted by Ren'Py's archiver.
// Callable imports, object construction and persistent references are rejected.
function readIndex(bytes) {
  const view = viewOf(bytes);
  const stack = [];
  const memo = new Map();
  const mark = Symbol();
  let i = 0;
  const pop = () => {
    if (!stack.length) throw new Error('归档索引堆栈无效');
    return stack.pop();
  };
  const group = () => {
    const at = stack.lastIndexOf(mark);
    if (at < 0) throw new Error('归档索引标记无效');
    return stack.splice(at).slice(1);
  };
  const read = length => {
    const result = range(bytes, i, length);
    i += length;
    return result;
  };
  const integer = length => {
    const start = i;
    read(length);
    return length === 1 ? bytes[start] : length === 2 ? view.getUint16(start, true) : view.getUint32(start, true);
  };
  const insert = (dict, values) => {
    if (!(dict instanceof Map) || values.length % 2) throw new Error('归档索引映射无效');
    for (let j = 0; j < values.length; j += 2) dict.set(values[j], values[j + 1]);
  };
  while (i < bytes.length) {
    const op = integer(1);
    switch (op) {
      case 0x80: if (integer(1) > 5) throw new Error('归档索引版本不支持'); break;
      case 0x95: read(8); break;
      case 0x2e: if (stack.length === 1 && stack[0] instanceof Map) return stack[0]; throw new Error('归档索引无效');
      case 0x28: stack.push(mark); break;
      case 0x7d: stack.push(new Map()); break;
      case 0x5d: case 0x29: stack.push([]); break;
      case 0x6c: case 0x74: stack.push(group()); break;
      case 0x64: { const dict = new Map(); insert(dict, group()); stack.push(dict); break; }
      case 0x85: case 0x86: case 0x87: {
        const count = op - 0x84;
        if (stack.length < count) throw new Error('归档索引元组无效');
        stack.push(stack.splice(-count)); break;
      }
      case 0x61: { const value = pop(); stack.at(-1).push(value); break; }
      case 0x65: { const values = group(); for (const value of values) stack.at(-1).push(value); break; }
      case 0x73: { const value = pop(); const key = pop(); insert(stack.at(-1), [key, value]); break; }
      case 0x75: { const values = group(); insert(stack.at(-1), values); break; }
      case 0x71: case 0x72: memo.set(integer(op === 0x71 ? 1 : 4), stack.at(-1)); break;
      case 0x94: memo.set(memo.size, stack.at(-1)); break;
      case 0x68: case 0x6a: stack.push(memo.get(integer(op === 0x68 ? 1 : 4))); break;
      case 0x4a: stack.push(integer(4) | 0); break;
      case 0x4b: case 0x4d: stack.push(integer(op === 0x4b ? 1 : 2)); break;
      case 0x8a: {
        const raw = read(integer(1));
        if (raw.length > 7) throw new Error('归档整数超出范围');
        let n = 0;
        for (let j = raw.length - 1; j >= 0; j--) n = n * 256 + raw[j];
        if (raw.at(-1) >= 128) n -= 256 ** raw.length;
        stack.push(n); break;
      }
      case 0x58: case 0x8c: case 0x55: case 0x54: case 0x43: case 0x42:
        stack.push(read(integer([0x8c, 0x55, 0x43].includes(op) ? 1 : 4))); break;
      case 0x4e: stack.push(null); break;
      default: throw new Error('归档索引包含不支持的数据指令');
    }
  }
  throw new Error('归档索引意外结束');
}

export async function unpackRpa(bytes) {
  const header = new TextDecoder().decode(bytes.subarray(0, 40)).match(/^RPA-([23])\.0 ([0-9a-f]+)(?: ([0-9a-f]+))?\r?\n/i);
  if (!header || (header[1] === '3' && !header[3])) throw new Error('无法识别归档头');
  const offset = Number.parseInt(header[2], 16);
  const key = Number.parseInt(header[3] ?? '0', 16);
  const index = readIndex(await inflate(range(bytes, offset, bytes.length - offset), 'deflate', indexLimit));
  const files = new Map();
  let total = 0;
  for (const [name, segments] of index) {
    if (!(name instanceof Uint8Array) || !Array.isArray(segments) || !segments.length) throw new Error('归档索引条目无效');
    const path = archivePath(utf8.decode(name));
    if (files.has(path)) throw new Error('归档包含重复路径');
    const parts = [];
    for (const tuple of segments) {
      if (!Array.isArray(tuple) || !Number.isInteger(tuple[0]) || !Number.isInteger(tuple[1])) throw new Error('归档区段无效');
      const [start, size, prefix] = tuple;
      const pos = header[1] === '3' ? ((start ^ key) >>> 0) + Math.floor(Math.max(0, start) / 4294967296) * 4294967296 : start;
      const count = header[1] === '3' ? ((size ^ key) >>> 0) + Math.floor(Math.max(0, size) / 4294967296) * 4294967296 : size;
      if (pos < header[0].length || pos + count > offset || (prefix != null && !(prefix instanceof Uint8Array))) throw new Error('归档文件数据无效');
      total += count + (prefix?.length ?? 0);
      if (total > limit) throw new Error('归档展开体积过大');
      if (prefix) parts.push(prefix);
      parts.push(range(bytes, pos, count));
    }
    files.set(path, new Blob(parts));
  }
  return files;
}

function* xp3Chunks(bytes) {
  const view = viewOf(bytes);
  for (let i = 0; i < bytes.length;) {
    const type = new TextDecoder().decode(range(bytes, i, 4));
    const size = u64(view, i + 4);
    yield [type, range(bytes, i + 12, size)];
    i += 12 + size;
  }
}

function xp3Reader(input) {
  if (!(input instanceof Blob)) return async (offset, length) => range(input, offset, length);
  return async (offset, length) => {
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) ||
        offset < 0 || length < 0 || offset + length > input.size) throw new Error('归档数据越界');
    return new Uint8Array(await input.slice(offset, offset + length).arrayBuffer());
  };
}

async function* xp3Index(read, onExtraChunk = () => {}) {
  const header = await read(0, 19);
  if (!hasXp3Magic(header)) throw new Error('无法识别归档头');
  let offset = u64(viewOf(header), 11);
  const seen = new Set();
  let indexBytes = 0;
  while (true) {
    if (seen.has(offset) || seen.size >= 1024) throw new Error('归档索引链无效');
    seen.add(offset);
    const view = viewOf(await read(offset, 9));
    const flags = view.getUint8(0);
    const stored = u64(view, 1);
    const compressed = (flags & 0x7f) === 1;
    if ((flags & 0x7f) > 1) throw new Error('归档索引压缩格式不支持');
    const size = compressed ? u64(viewOf(await read(offset + 9, 8)), 0) : stored;
    indexBytes += size;
    if (indexBytes > indexLimit || stored > indexLimit) throw new Error('归档索引过大');
    const start = offset + (compressed ? 17 : 9);
    const raw = await read(start, stored);
    const index = compressed ? await inflate(raw, 'deflate', size) : raw;
    if (index.length !== size) throw new Error('归档索引长度错误');
    for (const [type, file] of xp3Chunks(index)) {
      if (type !== 'File') {
        onExtraChunk(type);
        continue;
      }
      const chunks = new Map(xp3Chunks(file));
      const info = chunks.get('info');
      const segments = chunks.get('segm');
      if (!info || info.length < 22 || !segments || segments.length % 28) throw new Error('归档条目缺少索引');
      yield { info, segments, checksum: chunks.get('adlr') };
    }
    if (!(flags & 0x80)) return;
    offset = u64(viewOf(await read(start + stored, 8)), 0);
  }
}

export async function inspectXp3(input) {
  let entries = 0;
  let protectedEntries = 0;
  let expandedBytes = 0;
  const extraIndexChunks = new Set();
  const recordChunk = type => {
    if (extraIndexChunks.size < 16 && /^[\x20-\x7e]{4}$/.test(type)) extraIndexChunks.add(type);
  };
  for await (const { info } of xp3Index(xp3Reader(input), recordChunk)) {
    const view = viewOf(info);
    entries++;
    if (view.getUint32(0, true) & 0x80000000) protectedEntries++;
    expandedBytes += u64(view, 4);
  }
  return { entries, protectedEntries, expandedBytes, exceedsLimit: expandedBytes > limit, extraIndexChunks: [...extraIndexChunks] };
}

export async function unpackXp3(input, { maxBytes = limit } = {}) {
  const read = xp3Reader(input);
  const files = new Map();
  const entries = [];
  let total = 0;
  for await (const entry of xp3Index(read)) {
    const view = viewOf(entry.info);
    if (view.getUint32(0, true) & 0x80000000) throw new Error('归档含有受保护条目');
    total += u64(view, 4);
    entries.push(entry);
  }
  if (total > maxBytes) throw new Error('归档展开体积超过可导入上限');
  for (const { info, segments, checksum } of entries) {
    const iv = viewOf(info);
    const path = archivePath(new TextDecoder('utf-16le', { fatal: true, ignoreBOM: true }).decode(range(info, 22, iv.getUint16(20, true) * 2)).replaceAll('\\', '/'));
    if (files.has(path)) throw new Error('归档包含重复路径');
    const sv = viewOf(segments);
    const parts = [];
    let adlerA = 1;
    let adlerB = 0;
    let length = 0;
    let archived = 0;
    for (let j = 0; j < segments.length; j += 28) {
      const method = sv.getUint32(j, true);
      const size = u64(sv, j + 12);
      const stored = u64(sv, j + 20);
      length += size;
      archived += stored;
      if (method > 1) throw new Error('归档条目压缩格式不支持');
      if (length > u64(iv, 4) || archived > u64(iv, 12) || stored > limit) throw new Error('归档文件长度错误');
      const part = await read(u64(sv, j + 4), stored);
      const data = method === 1 ? await inflate(part, 'deflate', size) : part;
      if (data.length !== size) throw new Error('归档区段长度错误');
      if (checksum) {
        for (const byte of data) {
          adlerA = (adlerA + byte) % 65521;
          adlerB = (adlerB + adlerA) % 65521;
        }
      }
      parts.push(data);
    }
    if (length !== u64(iv, 4) || archived !== u64(iv, 12)) throw new Error('归档文件长度错误');
    if (checksum && viewOf(checksum).getUint32(0, true) !== ((adlerB << 16) | adlerA) >>> 0) throw new Error('归档文件校验失败');
    files.set(path, new Blob(parts));
  }
  return files;
}

// Artemis Engine PFS (pf0 / pf2 / pf4 / pf5 / pf6 / pf8 / pf9) unpacker (Reference: GARbro ArcPFS.cs, MIT)
export async function unpackPfs(input, { maxBytes = limit, password = '' } = {}) {
  const blob = input instanceof Blob ? input : new Blob([input]);
  const read = xp3Reader(blob);
  const head = await read(0, Math.min(16, blob.size));
  if (!hasPfsMagic(head)) throw new Error('无法识别 PFS 归档头');
  const version = head[2] - 48;
  const files = new Map();
  let remaining = maxBytes;

  if (version === 0) {
    const count = viewOf(head).getInt32(3, true);
    const indexSize = count * 0x10c;
    if (count <= 0 || count > 30000 || 7 + indexSize > blob.size || indexSize > indexLimit) {
      throw new Error('PFS 归档索引无效');
    }
    const index = await read(7, indexSize);
    const iv = viewOf(index);
    for (let i = 0; i < count; i++) {
      const base = i * 0x10c;
      const nameSlice = index.subarray(base, base + 0x104);
      const nul = nameSlice.indexOf(0);
      const name = decodeEntryName(nameSlice.subarray(0, nul >= 0 ? nul : nameSlice.length));
      if (files.has(name)) throw new Error('归档包含重复路径');
      const offset = iv.getUint32(base + 0x104, true);
      const size = iv.getUint32(base + 0x108, true);
      if (offset + size > blob.size) throw new Error('归档文件数据越界');
      if (size > remaining) throw new Error('归档展开体积超过可导入上限');
      files.set(name, blob.slice(offset, offset + size));
      remaining -= size;
    }
    return files;
  }

  const indexSize = viewOf(head).getUint32(3, true);
  if (!indexSize || indexSize > indexLimit || 7 + indexSize > blob.size) throw new Error('PFS 归档索引超出范围');
  const index = await read(7, indexSize);
  const iv = viewOf(index);
  const count = version === 2 ? iv.getInt32(4, true) : iv.getInt32(0, true);
  if (count <= 0 || count > 30000) throw new Error('PFS 归档条目数无效');
  let pos = version === 2 ? 8 : 4;
  const entries = [];
  for (let i = 0; i < count; i++) {
    if (pos + 4 > index.length) throw new Error('PFS 归档条目索引不完整');
    const nameLen = iv.getInt32(pos, true);
    const skipAfterName = version === 2 ? 0x10 : 8;
    if (nameLen <= 0 || pos + skipAfterName + nameLen + 8 > index.length) throw new Error('PFS 归档文件名无效');
    const name = decodeEntryName(index.subarray(pos + 4, pos + 4 + nameLen));
    if (entries.some(e => e.name === name)) throw new Error('归档包含重复路径');
    pos += nameLen + skipAfterName;
    const offset = iv.getUint32(pos, true);
    const size = iv.getUint32(pos + 4, true);
    pos += 8;
    if (offset + size > blob.size) throw new Error('归档文件数据越界');
    if (size > remaining) throw new Error('归档展开体积超过可导入上限');
    remaining -= size;
    entries.push({ name, offset, size });
  }

  const needsXor = [4, 5, 8, 9].includes(version) || Boolean(password);
  const xorKey = needsXor
    ? (password
      ? new TextEncoder().encode(password)
      : new Uint8Array(await globalThis.crypto.subtle.digest('SHA-1', index)))
    : null;

  for (const { name, offset, size } of entries) {
    if (!xorKey || !xorKey.length) {
      files.set(name, blob.slice(offset, offset + size));
    } else {
      const raw = await read(offset, size);
      const out = new Uint8Array(size);
      for (let i = 0; i < size; i++) out[i] = raw[i] ^ xorKey[i % xorKey.length];
      files.set(name, new Blob([out]));
    }
  }
  return files;
}

export function decodeBgiDsc(input) {
  if (input.length < 0x20) return input;
  const sig = new TextDecoder('ascii').decode(input.subarray(0, 15));
  if (sig !== 'DSC FORMAT 1.00') return input;
  const view = viewOf(input);
  const magic = (view.getUint16(0, true) << 16) >>> 0;
  let key = view.getUint32(0x10, true);
  const outputSize = view.getInt32(0x14, true);
  const decCount = view.getUint32(0x18, true);
  if (outputSize <= 0 || outputSize > 64 * 1024 * 1024 || input.length < 0x220) {
    throw new Error('DSC 压缩流头部参数无效');
  }
  const output = new Uint8Array(outputSize);
  const updateKey = () => {
    const v0 = Math.imul(20021, key & 0xffff) >>> 0;
    let v1 = (magic | (key >>> 16)) >>> 0;
    v1 = (Math.imul(v1, 20021) + Math.imul(key, 346)) >>> 0;
    v1 = (v1 + (v0 >>> 16)) & 0xffff;
    key = (((v1 << 16) >>> 0) + (v0 & 0xffff) + 1) >>> 0;
    return v1 & 0xff;
  };
  let pos = 0x20;
  const hcodes = [];
  for (let i = 0; i < 512; i++) {
    const depth = (input[pos++] - updateKey()) & 0xff;
    if (depth !== 0) hcodes.push({ code: i, depth });
  }
  hcodes.sort((a, b) => (a.depth - b.depth) || (a.code - b.code));
  const hnodes = new Array(1023);
  const nodesIndex = [new Int32Array(512), new Int32Array(512)];
  let nextNodeIndex = 1;
  let depthNodes = 1;
  let depth = 0;
  let childIndex = 0;
  nodesIndex[0][0] = 0;
  for (let n = 0; n < hcodes.length;) {
    const huffmanNodesIndex = childIndex;
    childIndex ^= 1;
    let depthExistedNodes = 0;
    while (n < hcodes.length && hcodes[n].depth === depth) {
      hnodes[nodesIndex[huffmanNodesIndex][depthExistedNodes++]] = {
        isParent: false,
        code: hcodes[n++].code,
        left: 0,
        right: 0
      };
    }
    const toCreate = depthNodes - depthExistedNodes;
    for (let i = 0; i < toCreate; i++) {
      const left = nextNodeIndex++;
      const right = nextNodeIndex++;
      nodesIndex[childIndex][i * 2] = left;
      nodesIndex[childIndex][i * 2 + 1] = right;
      hnodes[nodesIndex[huffmanNodesIndex][depthExistedNodes + i]] = {
        isParent: true,
        code: 0,
        left,
        right
      };
    }
    depth++;
    depthNodes = toCreate * 2;
  }
  let bitPos = pos * 8;
  const getBit = () => {
    const byteIdx = bitPos >> 3;
    if (byteIdx >= input.length) return -1;
    const bit = (input[byteIdx] >> (7 - (bitPos & 7))) & 1;
    bitPos++;
    return bit;
  };
  const getBits = count => {
    let v = 0;
    for (let i = 0; i < count; i++) {
      const b = getBit();
      if (b < 0) return -1;
      v = (v << 1) | b;
    }
    return v;
  };
  let dst = 0;
  for (let k = 0; k < decCount && dst < outputSize; k++) {
    let nodeIndex = 0;
    while (hnodes[nodeIndex]?.isParent) {
      const bit = getBit();
      if (bit < 0) return output;
      nodeIndex = bit === 0 ? hnodes[nodeIndex].left : hnodes[nodeIndex].right;
    }
    const node = hnodes[nodeIndex];
    if (!node) break;
    const code = node.code;
    if (code >= 256) {
      let offset = getBits(12);
      if (offset < 0) break;
      const count = (code & 0xff) + 2;
      offset += 2;
      for (let i = 0; i < count && dst < outputSize; i++) {
        output[dst] = output[dst - offset];
        dst++;
      }
    } else {
      output[dst++] = code;
    }
  }
  return output;
}

const PNG_CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();

function pngCrc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = PNG_CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type, data) {
  const chunk = new Uint8Array(12 + data.length);
  const view = viewOf(chunk);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) chunk[4 + i] = type.charCodeAt(i);
  chunk.set(data, 8);
  view.setUint32(8 + data.length, pngCrc32(chunk.subarray(4, 8 + data.length)), false);
  return chunk;
}

export async function decodeBgiCbgToPng(input) {
  if (input.length < 0x30) return null;
  if (new TextDecoder('ascii').decode(input.subarray(0, 15)) !== 'CompressedBG___') return null;
  const view = viewOf(input);
  const width = view.getUint16(0x10, true);
  const height = view.getUint16(0x12, true);
  const bpp = view.getInt32(0x14, true);
  const intermediateLen = view.getInt32(0x20, true);
  let key = view.getUint32(0x24, true);
  const encLen = view.getInt32(0x28, true);
  const checkSum = input[0x2c];
  const checkXor = input[0x2d];
  const version = view.getUint16(0x2e, true);
  if (version >= 2 || (bpp !== 32 && bpp !== 24 && bpp !== 8) || width <= 0 || height <= 0 || width > 4096 || height > 4096) {
    return null;
  }
  if (0x30 + encLen > input.length || intermediateLen <= 0 || intermediateLen > 32 * 1024 * 1024) return null;

  const updateKey = () => {
    const v0 = Math.imul(20021, key & 0xffff) >>> 0;
    let v1 = (key >>> 16) >>> 0;
    v1 = (Math.imul(v1, 20021) + Math.imul(key, 346)) >>> 0;
    v1 = (v1 + (v0 >>> 16)) & 0xffff;
    key = (((v1 << 16) >>> 0) + (v0 & 0xffff) + 1) >>> 0;
    return v1 & 0xff;
  };

  const encData = new Uint8Array(encLen);
  let sum = 0;
  let xor = 0;
  for (let i = 0; i < encLen; i++) {
    const b = (input[0x30 + i] - updateKey()) & 0xff;
    encData[i] = b;
    sum = (sum + b) & 0xff;
    xor ^= b;
  }
  if (sum !== checkSum || xor !== checkXor) return null;

  let encPos = 0;
  const readInt = () => {
    let v = 0;
    let shift = 0;
    let code;
    do {
      if (encPos >= encData.length) return 0;
      code = encData[encPos++];
      v |= (code & 0x7f) << shift;
      shift += 7;
    } while (code & 0x80);
    return v >>> 0;
  };

  const weights = new Uint32Array(256);
  for (let i = 0; i < 256; i++) weights[i] = readInt();

  const nodes = [];
  let rootWeight = 0;
  for (let i = 0; i < 256; i++) {
    const w = weights[i];
    nodes.push({ valid: w !== 0, isParent: false, weight: w, left: -1, right: -1 });
    rootWeight += w;
  }
  if (!rootWeight) return null;
  const childIdx = [-1, -1];
  while (true) {
    let weight = 0;
    for (let i = 0; i < 2; i++) {
      let minW = 0xffffffff;
      childIdx[i] = -1;
      for (let n = 0; n < nodes.length; n++) {
        if (nodes[n].valid && nodes[n].weight < minW) {
          minW = nodes[n].weight;
          childIdx[i] = n;
        }
      }
      if (childIdx[i] === -1) continue;
      nodes[childIdx[i]].valid = false;
      weight += nodes[childIdx[i]].weight;
    }
    nodes.push({ valid: true, isParent: true, weight, left: childIdx[0], right: childIdx[1] });
    if (weight >= rootWeight) break;
  }

  const rootIdx = nodes.length - 1;
  let bitPos = (0x30 + encLen) * 8;
  const packed = new Uint8Array(intermediateLen);
  for (let dst = 0; dst < intermediateLen; dst++) {
    let nodeIndex = rootIdx;
    while (nodes[nodeIndex]?.isParent) {
      const byteIdx = bitPos >> 3;
      const bit = byteIdx < input.length ? ((input[byteIdx] >> (7 - (bitPos & 7))) & 1) : 0;
      bitPos++;
      nodeIndex = bit === 0 ? nodes[nodeIndex].left : nodes[nodeIndex].right;
    }
    packed[dst] = nodeIndex & 0xff;
  }

  const pixelSize = bpp >> 3;
  const stride = width * pixelSize;
  const rawPixels = new Uint8Array(stride * height);
  let pDst = 0;
  let decZero = 0;
  let pSrc = 0;
  while (pDst < rawPixels.length) {
    let shift = 0;
    let count = 0;
    let code;
    do {
      if (pSrc >= packed.length) break;
      code = packed[pSrc++];
      count |= (code & 0x7f) << shift;
      shift += 7;
    } while (code & 0x80);
    if (pDst + count > rawPixels.length) break;
    if (decZero === 0) {
      if (pSrc + count > packed.length) break;
      rawPixels.set(packed.subarray(pSrc, pSrc + count), pDst);
      pSrc += count;
    }
    decZero ^= 1;
    pDst += count;
  }

  for (let y = 0; y < height; y++) {
    const line = y * stride;
    for (let x = 0; x < width; x++) {
      const pixel = line + x * pixelSize;
      for (let p = 0; p < pixelSize; p++) {
        let avg = 0;
        if (x > 0) avg += rawPixels[pixel + p - pixelSize];
        if (y > 0) avg += rawPixels[pixel + p - stride];
        if (x > 0 && y > 0) avg >>= 1;
        if (avg !== 0) rawPixels[pixel + p] = (rawPixels[pixel + p] + avg) & 0xff;
      }
    }
  }

  const outChannels = pixelSize === 4 ? 4 : 3;
  const rowLen = 1 + width * outChannels;
  const rawIdat = new Uint8Array(rowLen * height);
  for (let y = 0; y < height; y++) {
    const srcLine = y * stride;
    const dstLine = y * rowLen;
    rawIdat[dstLine] = 0;
    for (let x = 0; x < width; x++) {
      const s = srcLine + x * pixelSize;
      const d = dstLine + 1 + x * outChannels;
      if (pixelSize === 4) {
        rawIdat[d] = rawPixels[s + 2];
        rawIdat[d + 1] = rawPixels[s + 1];
        rawIdat[d + 2] = rawPixels[s];
        rawIdat[d + 3] = rawPixels[s + 3];
      } else if (pixelSize === 3) {
        rawIdat[d] = rawPixels[s + 2];
        rawIdat[d + 1] = rawPixels[s + 1];
        rawIdat[d + 2] = rawPixels[s];
      } else {
        rawIdat[d] = rawIdat[d + 1] = rawIdat[d + 2] = rawPixels[s];
      }
    }
  }

  return encodeRawIdatToPng(width, height, outChannels, rawIdat);
}

async function encodeRawIdatToPng(width, height, outChannels, rawIdat) {
  const ihdr = new Uint8Array(13);
  const ihdrView = viewOf(ihdr);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdr[8] = 8;
  ihdr[9] = outChannels === 4 ? 6 : 2;

  const compressedIdat = new Uint8Array(
    await new Response(new Blob([rawIdat]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer()
  );
  const sig = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);
  const cIhdr = makePngChunk('IHDR', ihdr);
  const cIdat = makePngChunk('IDAT', compressedIdat);
  const cIend = makePngChunk('IEND', new Uint8Array(0));
  const out = new Uint8Array(sig.length + cIhdr.length + cIdat.length + cIend.length);
  out.set(sig, 0);
  out.set(cIhdr, sig.length);
  out.set(cIdat, sig.length + cIhdr.length);
  out.set(cIend, sig.length + cIhdr.length + cIdat.length);
  return out;
}

async function decodeGeneratedPngIdat(pngBytes) {
  if (!pngBytes || pngBytes.length < 33) return null;
  const view = viewOf(pngBytes);
  let pos = 8;
  let width = 0;
  let height = 0;
  let colorType = 0;
  const idatParts = [];
  while (pos + 12 <= pngBytes.length) {
    const len = view.getUint32(pos, false);
    const tag = String.fromCharCode(pngBytes[pos + 4], pngBytes[pos + 5], pngBytes[pos + 6], pngBytes[pos + 7]);
    const dataEnd = pos + 8 + len;
    if (dataEnd + 4 > pngBytes.length) break;
    if (tag === 'IHDR' && len >= 10) {
      width = view.getUint32(pos + 8, false);
      height = view.getUint32(pos + 12, false);
      colorType = pngBytes[pos + 17];
    } else if (tag === 'IDAT') {
      idatParts.push(pngBytes.subarray(pos + 8, dataEnd));
    } else if (tag === 'IEND') {
      break;
    }
    pos = dataEnd + 4;
  }
  if (!width || !height || colorType !== 6 || !idatParts.length) return null;
  const rawIdat = new Uint8Array(
    await new Response(new Blob(idatParts).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer()
  );
  return rawIdat.length >= height * (1 + width * 4) ? { width, height, rawIdat } : null;
}

async function compositePngOver(basePngBytes, overlayPngBytes) {
  const base = await decodeGeneratedPngIdat(basePngBytes);
  const over = await decodeGeneratedPngIdat(overlayPngBytes);
  if (!base || !over || base.width !== over.width || base.height !== over.height) return overlayPngBytes;
  const { width, height, rawIdat: dst } = base;
  const ov = over.rawIdat;
  const rowLen = 1 + width * 4;
  for (let y = 0; y < height; y++) {
    if (dst[y * rowLen] !== 0 || ov[y * rowLen] !== 0) return overlayPngBytes;
    const rowOff = y * rowLen + 1;
    for (let x = 0; x < width; x++) {
      const p = rowOff + x * 4;
      const sa = ov[p + 3];
      if (sa === 0) continue;
      const da = dst[p + 3];
      if (sa === 255 || da === 0) {
        dst[p] = ov[p];
        dst[p + 1] = ov[p + 1];
        dst[p + 2] = ov[p + 2];
        dst[p + 3] = sa;
        continue;
      }
      const saN = sa / 255;
      const invSa = 1 - saN;
      const daN = da / 255;
      const outA = saN + daN * invSa;
      dst[p] = Math.min(255, Math.round((ov[p] * saN + dst[p] * daN * invSa) / outA));
      dst[p + 1] = Math.min(255, Math.round((ov[p + 1] * saN + dst[p + 1] * daN * invSa) / outA));
      dst[p + 2] = Math.min(255, Math.round((ov[p + 2] * saN + dst[p + 2] * daN * invSa) / outA));
      dst[p + 3] = Math.min(255, Math.round(outA * 255));
    }
  }
  return encodeRawIdatToPng(width, height, 4, dst);
}

export function parseBgiBsi(rawBytes) {
  const bytes = decodeBgiDsc(rawBytes);
  if (bytes.length < 16) return null;
  const view = viewOf(bytes);
  const secCount = view.getUint32(0, true);
  if (secCount <= 0 || secCount > 200) return null;
  let pos = 4;
  const readCStr = () => {
    if (pos >= bytes.length) return '';
    let end = pos;
    while (end < bytes.length && bytes[end] !== 0) end++;
    let s = '';
    try { s = utf8.decode(bytes.subarray(pos, end)); }
    catch { try { s = shiftJis.decode(bytes.subarray(pos, end)); } catch {} }
    pos = end + 1;
    return s;
  };
  const sections = Object.create(null);
  for (let s = 0; s < secCount && pos < bytes.length; s++) {
    const secName = readCStr();
    if (!secName || pos + 4 > bytes.length) break;
    const pairCount = view.getUint32(pos, true);
    pos += 4;
    if (pairCount > 50000) break;
    const pairs = [];
    for (let i = 0; i < pairCount && pos < bytes.length; i++) {
      pairs.push([readCStr(), readCStr()]);
    }
    sections[secName] = pairs;
  }
  return Object.keys(sections).length ? sections : null;
}

const stripBgiRuby = text => String(text || '')
  .replace(/<r[^>]*>([^<]*)<\/r>/gi, '$1')
  .replace(/<[^>]+>/g, '')
  .trim();

export function extractBgiScriptNodes(rawBytes, chapterName, bsiSections = null) {
  const bytes = decodeBgiDsc(rawBytes);
  const view = viewOf(bytes);
  let hdrSize = 0;
  const asciiHead = bytes.length > 0x20 ? new TextDecoder('ascii').decode(bytes.subarray(0, 28)) : '';
  if (asciiHead.startsWith('BurikoCompiledScriptVer')) {
    hdrSize = 0x1c + view.getUint32(0x1c, true);
    if (hdrSize >= bytes.length || hdrSize < 0x1c) hdrSize = 0x1c;
  } else if (asciiHead.startsWith('BurikoCompiledScriptData')) {
    hdrSize = 0x1c + view.getUint32(0x18, true);
    if (hdrSize >= bytes.length || hdrSize < 0x1c) hdrSize = 0x1c;
  }
  const gbk = (() => { try { return new TextDecoder('gbk', { fatal: true }); } catch { return null; } })();
  const decodeCString = pos => {
    if (pos <= 0 || pos >= bytes.length) return '';
    let end = pos;
    while (end < bytes.length && bytes[end] !== 0 && end - pos < 800) end++;
    if (end === pos || end >= bytes.length) return '';
    const slice = bytes.subarray(pos, end);
    for (const dec of [shiftJis, utf8, gbk].filter(Boolean)) {
      try {
        const s = dec.decode(slice).trim();
        if (s) return s;
      } catch {}
    }
    return '';
  };

  // Optional translation table from sc._bsi / tc._bsi
  const nameMap = new Map();
  if (bsiSections) {
    for (const [k, v] of (bsiSections['[name]'] || [])) nameMap.set(k, v.replace(/・[Ａ-ＺA-Z]$/u, ''));
    for (const [k, v] of (bsiSections['[name2]'] || [])) nameMap.set(k, v);
  }
  const chapterTranslations = bsiSections
    ? (bsiSections[chapterName] ||
       Object.entries(bsiSections).find(([k]) => k.toLowerCase() === chapterName.toLowerCase())?.[1] ||
       null)
    : null;

  // Check if this is a Ver1.00 script with 0x140 dialogue print opcodes
  let has140 = false;
  for (let p = hdrSize; p + 12 <= bytes.length; p += 4) {
    if (view.getUint32(p, true) === 3 && view.getUint32(p + 8, true) === 0x140) {
      has140 = true;
      break;
    }
  }

  if (has140) {
    const nodes = [];
    let currentBg = '';
    let currentBgm = '';
    let pendingSfx = '';
    let pendingVoice = '';
    const currentSprites = new Map();
    const slotToChar = new Map();
    const recentInts = [];
    let lastPushedStr = '';
    let lastSpriteSlot = -1;
    let lineIdx = 0;

    const charNameForPrefix = prefix => {
      const p = prefix.toLowerCase();
      if (p.startsWith('chi')) return nameMap.get('千絵莉') || '千绘莉';
      if (p.startsWith('mik')) return nameMap.get('みくり') || '美久栗';
      if (p.startsWith('ich')) return nameMap.get('苺華') || '莓华';
      if (p.startsWith('nan')) return nameMap.get('ナナ') || '娜娜';
      return prefix;
    };

    const normalizeBgiSpriteName = raw => {
      // Collapse camera zoom prefixes (mik11A_102 / mik12A_102 -> mik01A_102) so stage resolves a canonical portrait
      return raw.replace(/^(chi|mik|ich|nan)1[12]([a-z]_\d+)/i, '$101$2');
    };

    const bgiSpriteExpressionLabel = raw => {
      const m = raw.match(/^(?:chi|mik|ich|nan)\d{2}([a-z])_(\d)(\d{2})([a-z]?)/i);
      if (!m) return raw;
      const [, outfitCode, moodGroup, subIdx, blush] = m;
      const outfit = outfitCode.toUpperCase() === 'B' ? '便服·' : outfitCode.toUpperCase() === 'C' ? '居家·' : '';
      const moodMap = {
        '0': '微笑',
        '1': '开心',
        '2': '害羞',
        '3': '困扰',
        '4': '惊讶',
        '5': '认真',
        '6': '疑惑',
        '7': '撒娇',
        '8': '闭眼',
        '9': '叹气'
      };
      const mood = moodMap[moodGroup] || '表情';
      const blushSuffix = blush ? '（脸红）' : '';
      const numSuffix = subIdx !== '01' ? `#${Number(subIdx)}` : '';
      return `${outfit}${mood}${blushSuffix}${numSuffix}`;
    };

    const isCgName = name => /^(?:ex_)?(?:ev|hv|cg)\d/i.test(name);
    const isBackgroundName = name => /^(?:(?:br|ex)_)?bg\d/i.test(name);
    const applyDrawSprite = () => {
      if (isCgName(lastPushedStr)) {
        currentBg = `${lastPushedStr}.png`;
        currentSprites.clear();
        slotToChar.clear();
        lastPushedStr = '';
      } else if (/^(?:chi|mik|ich|nan)\d/i.test(lastPushedStr) && !isCgName(currentBg)) {
        const canonical = normalizeBgiSpriteName(lastPushedStr);
        const charKey = charNameForPrefix(canonical);
        currentSprites.set(charKey, {
          characterKey: charKey,
          expression: bgiSpriteExpressionLabel(canonical),
          src: `${canonical}.png`
        });
        if (lastSpriteSlot >= 0) slotToChar.set(lastSpriteSlot, charKey);
        lastPushedStr = '';
      } else if (/^(?:black|white)$/i.test(lastPushedStr)) {
        currentSprites.clear();
        slotToChar.clear();
        lastPushedStr = '';
      }
    };

    for (let p = hdrSize; p + 8 <= bytes.length; ) {
      const op = view.getUint32(p, true);
      if (op === 0) {
        recentInts.push(view.getInt32(p + 4, true));
        if (recentInts.length > 24) recentInts.shift();
        p += 8;
        continue;
      }
      if (op === 0x2c0) {
        applyDrawSprite();
        p += 4;
        continue;
      }
      if (op !== 3) {
        p += 4;
        continue;
      }
      const rel = view.getUint32(p + 4, true);
      const target = hdrSize + rel;
      if (target <= hdrSize || target >= bytes.length) {
        p += 8;
        continue;
      }
      const str = decodeCString(target);
      const nextOp = p + 8 < bytes.length ? view.getUint32(p + 8, true) : 0;

      if (nextOp === 0x140) {
        let prevSpeaker = '';
        if (p >= hdrSize + 8 && view.getUint32(p - 8, true) === 3) {
          const spTarget = hdrSize + view.getUint32(p - 4, true);
          if (spTarget > hdrSize && spTarget < bytes.length) {
            const cand = decodeCString(spTarget);
            if (cand && cand !== str && !/^[A-Za-z]:\\/.test(cand) && cand.length <= 16) {
              prevSpeaker = nameMap.get(cand) || cand;
            }
          }
        }
        const translated = chapterTranslations?.[lineIdx]?.[1];
        const rawText = stripBgiRuby(translated || str);
        lineIdx++;
        if (rawText) {
          const hideSpritesForCg = isCgName(currentBg);
          nodes.push({
            id: `${chapterName.toLowerCase()}-${String(lineIdx).padStart(6, '0')}`,
            chapter: chapterName,
            speaker: prevSpeaker,
            text: rawText.replace(/^[「『]([\s\S]+)[」』]$/, '$1'),
            bgm: currentBgm,
            ...(currentBg ? { bg: currentBg } : {}),
            ...(pendingSfx ? { sfx: pendingSfx } : {}),
            ...(pendingVoice ? { voice: pendingVoice } : {}),
            ...(!hideSpritesForCg && currentSprites.size ? { sprites: [...currentSprites.values()] } : {})
          });
          pendingSfx = '';
          pendingVoice = '';
        }
        p += 12;
        continue;
      }

      if (!str || /^[A-Za-z]:\\/.test(str)) {
        p += 8;
        continue;
      }

      if (str === '_PlayBGM' && /^bgm\d/i.test(lastPushedStr)) {
        currentBgm = `${lastPushedStr.toLowerCase()}.ogg`;
        lastPushedStr = '';
      } else if (str === '_StopBGM' || str === '_FadeBGM') {
        currentBgm = '';
      } else if (str === '_PlaySE' && /^(?:se_|chi_|mik_|ich_|nan_)/i.test(lastPushedStr)) {
        pendingSfx = `${lastPushedStr.toLowerCase()}.ogg`;
        lastPushedStr = '';
      } else if (str === '_PlayVoice' && /^(?:chi|mik|ich|nan|all|mob\d*)_/i.test(lastPushedStr)) {
        pendingVoice = `${lastPushedStr.toLowerCase()}.ogg`;
        lastPushedStr = '';
      } else if (str === '_DrawScene' || str === '_FadeScene' || str === '_DrawSPR'
        || str === '_PresetBG' || str === '_PresetEV'
        || (str === '_DrawBS' && isBackgroundName(lastPushedStr))) {
        if (isCgName(lastPushedStr)) {
          currentBg = `${lastPushedStr}.png`;
          currentSprites.clear();
          slotToChar.clear();
          lastPushedStr = '';
        } else if (isBackgroundName(lastPushedStr)) {
          currentBg = `${lastPushedStr}.png`;
          lastPushedStr = '';
          if (str === '_FadeScene') {
            currentSprites.clear();
            slotToChar.clear();
          }
        } else if (str === '_FadeScene') {
          currentSprites.clear();
          slotToChar.clear();
        }
      } else if (str === '_DrawBS' || str === '_SetBS') {
        applyDrawSprite();
      } else if (str === '_FadeBS') {
        const slot = recentInts.at(-9);
        const fadeFlag = recentInts.at(-1);
        if (fadeFlag === 0 && slotToChar.has(slot)) {
          currentSprites.delete(slotToChar.get(slot));
          slotToChar.delete(slot);
        }
      } else if (str === '_ClearBS' || str === '_EraseBS') {
        currentSprites.clear();
        slotToChar.clear();
      } else if (!str.startsWith('_') && !/^(?:mask\d|ac_wipe)/i.test(str)) {
        lastPushedStr = str;
        if (/^(?:chi|mik|ich|nan)\d/i.test(str)) lastSpriteSlot = recentInts.at(-1) ?? -1;
      }
      p += 8;
    }
    return nodes;
  }

  // Fallback for older BGI scripts without 0x140
  const rawStrings = [];
  for (let p = hdrSize; p + 8 <= bytes.length; p += 4) {
    const op = view.getUint32(p, true);
    if (op === 3) {
      const rel = view.getUint32(p + 4, true);
      const target = hdrSize + rel;
      if (target > p && target < bytes.length) {
        const str = decodeCString(target);
        if (str) rawStrings.push(str);
      }
      p += 4;
    }
  }

  const nodes = [];
  let pendingSpeaker = '';
  for (const s of rawStrings) {
    const clean = stripBgiRuby(s.replace(/[\x00-\x1f\x7f]+/g, ''));
    if (!clean || /^[A-Za-z]:\\/.test(clean) || /^[A-Za-z0-9_./:\\-]+$/.test(clean)) continue;
    if (!/[\u3040-\u30ff\u4e00-\u9fff「」『』【】、。！？]/.test(clean)) continue;
    if (clean.length <= 10 && !/[，。！？、…「」『』]/.test(clean)) {
      pendingSpeaker = nameMap.get(clean) || clean;
      continue;
    }
    const bracketMatch = clean.match(/^([\p{L}\p{N}_· -]{1,16})\s*[「『]([\s\S]+)[」』]$/u);
    if (bracketMatch) {
      nodes.push({ chapter: chapterName, speaker: bracketMatch[1].trim(), text: bracketMatch[2].trim() });
      pendingSpeaker = '';
    } else {
      nodes.push({
        chapter: chapterName,
        ...(pendingSpeaker ? { speaker: pendingSpeaker } : {}),
        text: clean.replace(/^[「『]|[」』]$/g, '')
      });
      pendingSpeaker = '';
    }
    if (nodes.length >= 2500) break;
  }
  return nodes;
}

// BGI / Ethornell PackFile & BURIKO ARC20 unpacker (Reference: GARbro ArcBGI.cs, ImageCBG.cs & AudioBGI.cs, MIT)
export async function unpackBgi(input, { maxBytes = limit, bsiSections = null, maxSpritesPerChar = 24, maxBgs = 48, maxCgs = 96, maxVoicesPerChar = Infinity, maxSfx = Infinity } = {}) {
  const blob = input instanceof Blob ? input : new Blob([input]);
  const read = xp3Reader(blob);
  const head = await read(0, Math.min(16, blob.size));
  if (!hasBgiMagic(head)) throw new Error('无法识别 BGI 归档头');
  const magic = new TextDecoder('ascii').decode(head.subarray(0, 12));
  const v2 = magic === 'BURIKO ARC20';
  const count = viewOf(head).getUint32(12, true);
  const stride = v2 ? 0x80 : 0x20;
  const nameFieldLen = v2 ? 0x60 : 0x10;
  const indexSize = count * stride;
  const baseOffset = 0x10 + indexSize;
  if (!count || count > 30000 || indexSize > indexLimit || baseOffset > blob.size) {
    throw new Error('BGI 归档索引无效或超出上限');
  }
  const index = await read(0x10, indexSize);
  const iv = viewOf(index);
  const files = new Map();
  const seenNames = new Set();
  const bgiScriptsByChapter = new Map();
  let discoveredBsi = bsiSections;
  let remaining = maxBytes;
  const spriteCounts = new Map();
  const voiceCountsByChar = new Map();
  let bgCount = 0;
  let cgCount = 0;
  let sfxCount = 0;

  const bgiFolderPrefix = rawName => {
    if (rawName.includes('/')) return '';
    if (/^(?:ev|cg|h_?ev|hv)/i.test(rawName)) return 'cg/';
    if (/^bgm/i.test(rawName)) return 'bgm/';
    if (/^bg/i.test(rawName)) return 'bg/';
    if (/^chi\d/i.test(rawName)) return 'sprites/千绘莉/';
    if (/^mik\d/i.test(rawName)) return 'sprites/美久栗/';
    if (/^ich\d/i.test(rawName)) return 'sprites/莓华/';
    if (/^nan\d/i.test(rawName)) return 'sprites/娜娜/';
    if (/^(?:st|ch|bs|stand|char)/i.test(rawName)) return 'sprites/';
    if (/^se/i.test(rawName)) return 'se/';
    return '';
  };

  // First pass: check if this archive contains a ._bsi localization script table (prefer sc._bsi > tc._bsi > jp._bsi > en._bsi)
  const rawEntries = [];
  for (let i = 0; i < count; i++) {
    const row = i * stride;
    const nameSlice = index.subarray(row, row + nameFieldLen);
    const nul = nameSlice.indexOf(0);
    const name = decodeEntryName(nameSlice.subarray(0, nul >= 0 ? nul : nameSlice.length));
    if (seenNames.has(name)) throw new Error('归档包含重复路径');
    seenNames.add(name);
    const offset = baseOffset + iv.getUint32(row + nameFieldLen, true);
    const size = iv.getUint32(row + nameFieldLen + 4, true);
    if (offset + size > blob.size) throw new Error('归档文件数据越界');
    rawEntries.push({ name, offset, size });
  }

  const bsiCandidates = rawEntries.filter(e => /\._bsi$/i.test(e.name));
  if (bsiCandidates.length) {
    const order = ['sc._bsi', 'tc._bsi', 'jp._bsi', 'en._bsi'];
    bsiCandidates.sort((a, b) => {
      const ia = order.indexOf(a.name.toLowerCase());
      const ib = order.indexOf(b.name.toLowerCase());
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });
    const bestBsi = bsiCandidates[0];
    const bsiRaw = await read(bestBsi.offset, bestBsi.size);
    const parsed = parseBgiBsi(bsiRaw);
    if (parsed) {
      discoveredBsi = parsed;
      files.set('bgi-bsi.json', new Blob([JSON.stringify(parsed)], { type: 'application/json' }));
    }
  }

  const bgiBaseByPrefix = new Map();
  const bgiBasePngCache = new Map();
  for (const entry of rawEntries) {
    const bm = entry.name.match(/^((?:chi|mik|ich|nan)\d{2}[a-z])_base$/i);
    if (bm) bgiBaseByPrefix.set(bm[1].toLowerCase(), entry);
  }

  for (const { name, offset, size } of rawEntries) {
    if (/\._bsi$/i.test(name)) continue;
    // Skip thumbnails, transition masks, and video streams in BGI archives
    if (/^(?:ac_tmb_|mask\d|ac_wipe|black|white|shuchu)/i.test(name) || /\.(?:mpg|avi|wmv|mp4|bm)$/i.test(name)) {
      continue;
    }

    // If entry already has a standard file extension (e.g. 0.txt, .png, .ogg, .ks), keep it directly
    if (/\.[a-z0-9]{2,5}$/i.test(name)) {
      if (size > remaining) throw new Error('归档展开体积超过可导入上限');
      files.set(name, blob.slice(offset, offset + size));
      remaining -= size;
      continue;
    }

    if (size < 8) continue;
    const probe = await read(offset, Math.min(64, size));
    const folder = bgiFolderPrefix(name);

    // 1. PNG
    if (probe[0] === 0x89 && probe[1] === 0x50 && probe[2] === 0x4e && probe[3] === 0x47) {
      if (size > remaining) throw new Error('归档展开体积超过可导入上限');
      files.set(`${folder}${name}.png`, blob.slice(offset, offset + size, 'image/png'));
      remaining -= size;
      continue;
    }
    // 2. BMP
    if (probe[0] === 0x42 && probe[1] === 0x4d) {
      if (size > remaining) throw new Error('归档展开体积超过可导入上限');
      files.set(`${folder}${name}.bmp`, blob.slice(offset, offset + size, 'image/bmp'));
      remaining -= size;
      continue;
    }
    // 3. JPEG
    if (probe[0] === 0xff && probe[1] === 0xd8 && probe[2] === 0xff) {
      if (size > remaining) throw new Error('归档展开体积超过可导入上限');
      files.set(`${folder}${name}.jpg`, blob.slice(offset, offset + size, 'image/jpeg'));
      remaining -= size;
      continue;
    }
    // 4. OggS
    if (probe[0] === 0x4f && probe[1] === 0x67 && probe[2] === 0x67 && probe[3] === 0x53) {
      if (size > remaining) throw new Error('归档展开体积超过可导入上限');
      files.set(`${folder}${name}.ogg`, blob.slice(offset, offset + size, 'audio/ogg'));
      remaining -= size;
      continue;
    }
    // 5. RIFF (WAV or WEBP)
    if (probe[0] === 0x52 && probe[1] === 0x49 && probe[2] === 0x46 && probe[3] === 0x46 && probe.length >= 12) {
      const riffTag = String.fromCharCode(probe[8], probe[9], probe[10], probe[11]);
      if (riffTag === 'WAVE' || riffTag === 'WEBP') {
        if (size > remaining) throw new Error('归档展开体积超过可导入上限');
        const ext = riffTag === 'WAVE' ? 'wav' : 'webp';
        const mime = riffTag === 'WAVE' ? 'audio/wav' : 'image/webp';
        files.set(`${folder}${name}.${ext}`, blob.slice(offset, offset + size, mime));
        remaining -= size;
        continue;
      }
    }
    // 6. BGI Audio ('@\0\0\0bw  ' or 'bw  ' header wrapping OggS or RIFF)
    const isBwAt4 = probe.length >= 8 && probe[4] === 0x62 && probe[5] === 0x77 && probe[6] === 0x20 && probe[7] === 0x20;
    const isBwAt0 = probe.length >= 8 && probe[0] === 0x62 && probe[1] === 0x77 && probe[2] === 0x20 && probe[3] === 0x20;
    if (isBwAt4 || isBwAt0) {
      const audioFolder = folder === 'bgm/' || folder === 'se/' ? folder : 'voice/';
      const voiceGroup = (name.match(/^([a-z]+)_/i)?.[1] || 'other').toLowerCase();
      if (audioFolder === 'voice/' && (voiceCountsByChar.get(voiceGroup) || 0) >= maxVoicesPerChar) continue;
      if (audioFolder === 'se/' && sfxCount >= maxSfx) continue;
      const bwHeaderSize = isBwAt4 ? viewOf(probe).getUint32(0, true) : viewOf(probe).getUint32(4, true);
      if (bwHeaderSize >= 8 && bwHeaderSize < size) {
        const payloadSize = size - bwHeaderSize;
        if (payloadSize > remaining) throw new Error('归档展开体积超过可导入上限');
        const innerProbe = await read(offset + bwHeaderSize, Math.min(4, payloadSize));
        const ext = (innerProbe[0] === 0x52 && innerProbe[1] === 0x49) ? 'wav' : 'ogg';
        const mime = ext === 'wav' ? 'audio/wav' : 'audio/ogg';
        files.set(`${audioFolder}${name}.${ext}`, blob.slice(offset + bwHeaderSize, offset + size, mime));
        remaining -= payloadSize;
        if (audioFolder === 'voice/') voiceCountsByChar.set(voiceGroup, (voiceCountsByChar.get(voiceGroup) || 0) + 1);
        if (audioFolder === 'se/') sfxCount++;
        continue;
      }
    }
    // 7. BGI CompressedBG___ image -> decode to PNG
    if (probe.length >= 16 && new TextDecoder('ascii').decode(probe.subarray(0, 15)) === 'CompressedBG___') {
      // Skip duplicate zoom levels (11/12), blurred BG copies, or minor CG sub-frames (>a) so unpack stays fast & diverse
      if (/^(?:chi|mik|ich|nan)1[12]/i.test(name)) continue;
      const imgFolder = folder || 'cg/';
      if (imgFolder === 'bg/') {
        if (/_(?:br|ex\d*|sp|sp_br)$/i.test(name) || bgCount >= maxBgs) continue;
        bgCount++;
      } else if (imgFolder === 'cg/') {
        if (/^hv/i.test(name) || cgCount >= maxCgs) continue;
        cgCount++;
      } else if (imgFolder.startsWith('sprites/')) {
        if (/_base$/i.test(name)) continue;
        const cur = spriteCounts.get(imgFolder) || 0;
        if (cur >= maxSpritesPerChar) continue;
        const m = name.match(/^(?:chi|mik|ich|nan)\d{2}([a-z])_(\d)\d{2}([a-z]?)/i);
        const bucketKey = m ? `${imgFolder}:${m[1].toUpperCase()}_${m[2]}_${m[3].toLowerCase()}` : `${imgFolder}:${name}`;
        if (spriteCounts.has(bucketKey)) continue;
        spriteCounts.set(bucketKey, 1);
        spriteCounts.set(imgFolder, cur + 1);
      }
      const cbgBytes = await read(offset, size);
      let pngBytes = await decodeBgiCbgToPng(cbgBytes);
      if (pngBytes && imgFolder.startsWith('sprites/')) {
        const baseKey = name.match(/^((?:chi|mik|ich|nan)\d{2}[a-z])_/i)?.[1]?.toLowerCase();
        const baseEntry = baseKey ? bgiBaseByPrefix.get(baseKey) : null;
        if (baseEntry) {
          let basePng = bgiBasePngCache.get(baseKey);
          if (!basePng) {
            basePng = await decodeBgiCbgToPng(await read(baseEntry.offset, baseEntry.size));
            if (basePng) bgiBasePngCache.set(baseKey, basePng);
          }
          if (basePng) pngBytes = await compositePngOver(basePng, pngBytes);
        }
      }
      if (pngBytes) {
        if (pngBytes.length > remaining) throw new Error('归档展开体积超过可导入上限');
        files.set(`${imgFolder}${name}.png`, new Blob([pngBytes], { type: 'image/png' }));
        remaining -= pngBytes.length;
      }
      continue;
    }

    // 8. BGI compiled script entry (either raw BurikoCompiledScript or DSC FORMAT 1.00 compressed)
    const baseName = name.split('/').at(-1);
    if (!/^_|^(?:main|makerlogo|sys|config|title|setupfor|hscene)/i.test(baseName) && size <= 4 * 1024 * 1024) {
      const scriptBytes = await read(offset, size);
      const extractedNodes = extractBgiScriptNodes(scriptBytes, baseName, discoveredBsi);
      if (extractedNodes.length) {
        bgiScriptsByChapter.set(baseName.toLowerCase(), extractedNodes);
      }
    }
  }

  if (bgiScriptsByChapter.size) {
    const nodes = buildBgiStoryGraph(bgiScriptsByChapter, discoveredBsi);
    files.set('bgi-script.json', new Blob([JSON.stringify({ nodes })], { type: 'application/json' }));
  } else if (discoveredBsi && !files.size) {
    // Standalone data06000.arc (._bsi only): build playable script directly from ._bsi sections
    const nodes = buildNodesFromBsiOnly(discoveredBsi);
    if (nodes.length) {
      files.set('bgi-script.json', new Blob([JSON.stringify({ nodes })], { type: 'application/json' }));
    }
  }

  return files;
}

export function buildBgiStoryGraph(scriptsByChapter, bsiSections = null) {
  const chapterLabels = {
    ac_00common: '共通线 · 夕渚镇与咖啡厅 Setaria',
    ac_01mikuri: '美久栗线 · 神社巫女与神乐之舞',
    ac_02chieri: '千绘莉线 · 幼驯染女仆的心意',
    ac_03harem: '全员线 · 圣诞派对后的温暖同居',
    ac_06general: '特别篇 · 甜蜜日常与后日谈'
  };
  const endingLabels = {
    ac_01mikuri: '美久栗线结局 · 神乐铃音与相伴的四季',
    ac_02chieri: '千绘莉线结局 · 盛开在 Setaria 的甜蜜誓言',
    ac_03harem: '全员线结局 · 圣诞夜的温暖同居',
    ac_06general: '特别篇结局 · 夕渚镇最温暖的归宿'
  };
  const orderedKeys = [...scriptsByChapter.keys()].sort((a, b) => a.localeCompare(b));
  const allNodes = [];
  for (const key of orderedKeys) {
    const list = scriptsByChapter.get(key) || [];
    const label = chapterLabels[key] || key;
    for (let i = 0; i < list.length; i++) {
      const isLast = i === list.length - 1;
      const node = {
        ...list[i],
        chapter: label,
        ...(isLast && endingLabels[key] ? { endingTitle: endingLabels[key] } : {})
      };
      node.nextNodeId = i + 1 < list.length ? list[i + 1].id : null;
      allNodes.push(node);
    }
  }
  // Link route choices at the end of ac_00common if route chapters exist
  const commonList = scriptsByChapter.get('ac_00common');
  if (commonList?.length) {
    const lastCommon = allNodes.find(n => n.id === commonList.at(-1).id);
    const chieriFirst = scriptsByChapter.get('ac_02chieri')?.[0]?.id;
    const mikuriFirst = scriptsByChapter.get('ac_01mikuri')?.[0]?.id;
    const haremFirst = scriptsByChapter.get('ac_03harem')?.[0]?.id || scriptsByChapter.get('ac_06general')?.[0]?.id;
    const selMap = new Map(bsiSections?.['[selection]'] || []);
    const choices = [];
    if (chieriFirst) {
      choices.push({ text: selMap.get('千絵莉ちゃんと一緒に') || '和千绘莉一起去（进入千绘莉线）', targetNodeId: chieriFirst });
    }
    if (mikuriFirst) {
      choices.push({ text: selMap.get('みくりと一緒に') || '和美久栗一起去（进入美久栗线）', targetNodeId: mikuriFirst });
    }
    if (haremFirst) {
      choices.push({ text: selMap.get('みんなで一緒に') || '和大家一起去（进入全员线）', targetNodeId: haremFirst });
    }
    if (lastCommon && choices.length > 1) {
      lastCommon.choices = choices;
      lastCommon.nextNodeId = null;
    }
  }
  return allNodes;
}

function buildNodesFromBsiOnly(bsiSections) {
  const skip = new Set(['[name]', '[name2]', '[selection]', '[system]', '_languageselect']);
  const scriptsByChapter = new Map();
  for (const [secName, pairs] of Object.entries(bsiSections)) {
    if (skip.has(secName.toLowerCase()) || !Array.isArray(pairs)) continue;
    const nodes = pairs.map(([, rawText], idx) => {
      const text = stripBgiRuby(rawText);
      const isSpoken = /^[「『]/.test(text);
      return {
        id: `${secName.toLowerCase()}-${String(idx + 1).padStart(6, '0')}`,
        chapter: secName,
        speaker: isSpoken ? '对话' : '',
        text: text.replace(/^[「『]([\s\S]+)[」』]$/, '$1')
      };
    }).filter(n => n.text);
    if (nodes.length) scriptsByChapter.set(secName.toLowerCase(), nodes);
  }
  return buildBgiStoryGraph(scriptsByChapter, bsiSections);
}

/**
 * Aggressive binary signature carver (暴力特征解包):
 * Scans unknown / proprietary / headerless archive blobs for embedded PNG, JPEG, BMP, WebP, WAV, OGG,
 * and readable Shift-JIS / UTF-8 dialogue text blocks.
 */
export async function carveArchiveEntries(input, { maxBytes = limit } = {}) {
  const blob = input instanceof Blob ? input : new Blob([input]);
  if (blob.size > maxBytes || blob.size < 8) return new Map();
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const view = viewOf(bytes);
  const carved = new Map();
  const occupied = [];
  let remaining = maxBytes;
  let imgCount = 0;
  let audioCount = 0;

  let firstImageName = '';
  const addCarved = (start, end, ext, mime) => {
    const size = end - start;
    if (size <= 0 || size > remaining) return false;
    const isAudio = ext === 'wav' || ext === 'ogg';
    const idx = isAudio ? ++audioCount : ++imgCount;
    const folder = isAudio ? 'bgm' : 'bg';
    const prefix = isAudio ? 'audio' : 'bg';
    const name = `carved/${folder}/${prefix}-${String(idx).padStart(3, '0')}.${ext}`;
    if (!isAudio && !firstImageName) firstImageName = name;
    carved.set(name, new Blob([bytes.subarray(start, end)], mime ? { type: mime } : undefined));
    occupied.push([start, end]);
    remaining -= size;
    return true;
  };

  for (let i = 0; i <= bytes.length - 12;) {
    // 1. PNG: 89 50 4E 47 0D 0A 1A 0A ... IEND (49 45 4E 44 AE 42 60 82)
    if (bytes[i] === 0x89 && bytes[i + 1] === 0x50 && bytes[i + 2] === 0x4e && bytes[i + 3] === 0x47 &&
        bytes[i + 4] === 0x0d && bytes[i + 5] === 0x0a && bytes[i + 6] === 0x1a && bytes[i + 7] === 0x0a) {
      let end = -1;
      for (let j = i + 8; j <= bytes.length - 8; j++) {
        if (bytes[j] === 0x49 && bytes[j + 1] === 0x45 && bytes[j + 2] === 0x4e && bytes[j + 3] === 0x44 &&
            bytes[j + 4] === 0xae && bytes[j + 5] === 0x42 && bytes[j + 6] === 0x60 && bytes[j + 7] === 0x82) {
          end = j + 8;
          break;
        }
      }
      if (end > i) {
        addCarved(i, end, 'png', 'image/png');
        i = end;
        continue;
      }
    }

    // 2. RIFF (WEBP or WAVE)
    if (bytes[i] === 0x52 && bytes[i + 1] === 0x49 && bytes[i + 2] === 0x46 && bytes[i + 3] === 0x46) {
      const riffSize = view.getUint32(i + 4, true);
      const end = i + 8 + riffSize;
      if (riffSize >= 12 && end <= bytes.length) {
        const tag = String.fromCharCode(bytes[i + 8], bytes[i + 9], bytes[i + 10], bytes[i + 11]);
        if (tag === 'WEBP') {
          addCarved(i, end, 'webp', 'image/webp');
          i = end;
          continue;
        }
        if (tag === 'WAVE') {
          addCarved(i, end, 'wav', 'audio/wav');
          i = end;
          continue;
        }
      }
    }

    // 3. BMP: 'BM' + valid size + reserved 0 + standard DIB header (40/108/124)
    if (bytes[i] === 0x42 && bytes[i + 1] === 0x4d && i + 54 <= bytes.length) {
      const bmpSize = view.getUint32(i + 2, true);
      const reserved = view.getUint32(i + 6, true);
      const dataOff = view.getUint32(i + 10, true);
      const dibSize = view.getUint32(i + 14, true);
      const planes = view.getUint16(i + 26, true);
      const bpp = view.getUint16(i + 28, true);
      if (reserved === 0 && bmpSize >= 58 && i + bmpSize <= bytes.length &&
          dataOff >= 54 && dataOff < bmpSize && [40, 108, 124].includes(dibSize) &&
          planes === 1 && [1, 4, 8, 16, 24, 32].includes(bpp)) {
        addCarved(i, i + bmpSize, 'bmp', 'image/bmp');
        i += bmpSize;
        continue;
      }
    }

    // 4. JPEG: FF D8 FF (E0/E1/DB/C0/EE) ... FF D9
    if (bytes[i] === 0xff && bytes[i + 1] === 0xd8 && bytes[i + 2] === 0xff &&
        [0xe0, 0xe1, 0xdb, 0xc0, 0xee].includes(bytes[i + 3])) {
      let end = -1;
      for (let j = i + 4; j <= bytes.length - 2; j++) {
        if (bytes[j] === 0xff && bytes[j + 1] === 0xd9) {
          end = j + 2;
          break;
        }
      }
      if (end > i + 32) {
        addCarved(i, end, 'jpg', 'image/jpeg');
        i = end;
        continue;
      }
    }

    // 5. OGG stream pages: 'OggS\0'
    if (bytes[i] === 0x4f && bytes[i + 1] === 0x67 && bytes[i + 2] === 0x67 && bytes[i + 3] === 0x53 && bytes[i + 4] === 0x00 && i + 27 <= bytes.length) {
      let pagePos = i;
      while (pagePos + 27 <= bytes.length &&
             bytes[pagePos] === 0x4f && bytes[pagePos + 1] === 0x67 && bytes[pagePos + 2] === 0x67 && bytes[pagePos + 3] === 0x53 && bytes[pagePos + 4] === 0x00) {
        const segCount = bytes[pagePos + 26];
        if (pagePos + 27 + segCount > bytes.length) break;
        let bodyLen = 0;
        for (let s = 0; s < segCount; s++) bodyLen += bytes[pagePos + 27 + s];
        const nextPos = pagePos + 27 + segCount + bodyLen;
        if (nextPos > bytes.length) break;
        const headerType = bytes[pagePos + 5];
        pagePos = nextPos;
        if (headerType & 0x04) break; // EOS page
      }
      if (pagePos > i + 27) {
        addCarved(i, pagePos, 'ogg', 'audio/ogg');
        i = pagePos;
        continue;
      }
    }

    i++;
  }

  // 6. Carve readable dialogue lines from non-media gaps
  const isOccupied = pos => occupied.some(([s, e]) => pos >= s && pos < e);
  const textChunks = [];
  let runStart = -1;
  for (let i = 0; i < bytes.length; i++) {
    if (isOccupied(i)) {
      if (runStart >= 0 && i - runStart >= 12) textChunks.push(bytes.subarray(runStart, i));
      runStart = -1;
      continue;
    }
    const b = bytes[i];
    const isTextByte = b === 9 || b === 10 || b === 13 || (b >= 0x20 && b <= 0x7e) || b >= 0x80;
    if (isTextByte) {
      if (runStart < 0) runStart = i;
    } else {
      if (runStart >= 0 && i - runStart >= 12) textChunks.push(bytes.subarray(runStart, i));
      runStart = -1;
    }
  }
  if (runStart >= 0 && bytes.length - runStart >= 12) textChunks.push(bytes.subarray(runStart));

  const dialogueLines = [];
  const looseUtf8 = new TextDecoder('utf-8', { fatal: false });
  const looseSjis = new TextDecoder('shift_jis', { fatal: false });
  const countCjk = str => (str.match(/[\u3040-\u30ff\u4e00-\u9fff「」『』【】、。！？]/g) || []).length - (str.match(/\ufffd/g) || []).length * 2;
  for (const chunk of textChunks) {
    let decoded = '';
    try { decoded = utf8.decode(chunk); }
    catch {
      try { decoded = shiftJis.decode(chunk); }
      catch {
        const asUtf8 = looseUtf8.decode(chunk);
        const asSjis = looseSjis.decode(chunk);
        decoded = countCjk(asUtf8) >= countCjk(asSjis) ? asUtf8 : asSjis;
      }
    }
    for (const rawLine of decoded.split(/\r?\n/)) {
      const line = rawLine.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\ufffd]+/g, '').trim();
      if (line.length < 4 || line.length > 400) continue;
      if (/^(?:BM|RIFF|OggS|PackFile|BURIKO|ESC-ARC|XP3)/.test(line)) continue;
      // Keep lines with CJK characters, dialogue brackets, or clear sentence punctuation
      if (/[\u3040-\u30ff\u4e00-\u9fff「」『』【】]/.test(line) || (/[A-Za-z]{3,}/.test(line) && /[.,!?"':]/.test(line))) {
        dialogueLines.push(line);
        if (dialogueLines.length >= 5000) break;
      }
    }
    if (dialogueLines.length >= 5000) break;
  }

  if (dialogueLines.length) {
    const nodes = dialogueLines.map((rawText, idx) => {
      const m = rawText.match(/^([\p{L}\p{N}_· -]{1,18})\s*[「『]([\s\S]+)[」』]$/u);
      return {
        chapter: '特征提取剧本',
        ...(m ? { speaker: m[1].trim(), text: m[2].trim() } : { text: rawText }),
        ...(idx === 0 && firstImageName ? { bg: firstImageName } : {})
      };
    });
    carved.set('carved-script.json', new Blob([JSON.stringify({ nodes })], { type: 'application/json' }));
  }

  return carved;
}
