import { archivePath, GAME_MAX_BYTES } from '../../src/story-graph.js';

const ascii = new TextDecoder('ascii');
const utf8 = new TextDecoder('utf-8', { fatal: true });
const sjis = new TextDecoder('shift_jis', { fatal: true });
const view = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const invalid = () => new Error('NOA 归档目录或数据块损坏');
function u64(data, offset) {
  const n = Number(data.getBigUint64(offset, true));
  if (!Number.isSafeInteger(n)) throw invalid();
  return n;
}

export function hasNoaMagic(bytes) {
  return bytes.length >= 34 && ascii.decode(bytes.subarray(0, 8)) === 'Entis\x1a\0\0'
    && ascii.decode(bytes.subarray(16, 34)) === 'ERISA-Archive file';
}

function reader(input) {
  const size = input instanceof Uint8Array ? input.length : input.size;
  if (!Number.isSafeInteger(size) || size < 84) throw invalid();
  return async (offset, length) => {
    if (offset < 0 || length < 0 || length > size - offset) throw invalid();
    const bytes = input instanceof Uint8Array ? input.subarray(offset, offset + length)
      : input instanceof Blob ? new Uint8Array(await input.slice(offset, offset + length).arrayBuffer())
      : await input.read(offset, length);
    if (!(bytes instanceof Uint8Array) || bytes.length !== length) throw invalid();
    return bytes;
  };
}

// Entis offsets are relative to the end of the 64-byte header. A filedata
// chunk has its own 16-byte header. Public offsets point at the payload.
export async function inspectNoa(input, { signal } = {}) {
  const read = reader(input);
  const header = await read(0, 80);
  if (!hasNoaMagic(header) || ascii.decode(header.subarray(64, 72)) !== 'DirEntry')
    throw new Error('无法识别 NOA 明文归档头或目录');
  const size = u64(view(header), 56);
  const length = u64(view(header), 72);
  if (size !== (input instanceof Uint8Array ? input.length : input.size) - 64
    || length < 4 || length > 32 * 1024 * 1024) throw invalid();
  const index = await read(80, length);
  const data = view(index);
  const count = data.getUint32(0, true);
  if (count > 30000 || count * 41 > length - 4) throw invalid();
  const entries = [];
  const paths = new Set();
  let p = 4;
  for (let i = 0; i < count; i++) {
    if (p + 36 > length) throw invalid();
    const bytes = u64(data, p);
    const attributes = data.getUint32(p + 8, true);
    const method = data.getUint32(p + 12, true);
    if (method !== 0) throw new Error('不支持压缩或受保护的 NOA 条目');
    if (attributes !== 0x01000000 && attributes !== 0) throw new Error('不支持此 NOA 条目属性或子目录');
    const relative = u64(data, p + 16);
    if (relative < 16 + length || relative > size - 16 - bytes) throw invalid();
    p += 36 + data.getUint32(p + 32, true);
    if (p + 4 > length) throw invalid();
    const n = data.getUint32(p, true);
    p += 4;
    if (!n || n > 4096 || n > length - p) throw invalid();
    const name = index.subarray(p, p + n - (index[p + n - 1] === 0 ? 1 : 0));
    const path = archivePath((attributes ? utf8 : sjis).decode(name).replaceAll('\\', '/'));
    if (paths.has(path)) throw new Error('NOA 归档包含重复路径');
    paths.add(path);
    entries.push(Object.freeze({ path, offset: relative + 80, size: bytes }));
    p += n;
  }
  if (p !== length) throw invalid();
  let previousEnd = 80 + length;
  for (const entry of [...entries].sort((a, b) => a.offset - b.offset)) {
    if (entry.offset - 16 < previousEnd) throw invalid();
    signal?.throwIfAborted();
    const chunk = await read(entry.offset - 16, 16);
    if (ascii.decode(chunk.subarray(0, 8)) !== 'filedata' || u64(view(chunk), 8) !== entry.size) throw invalid();
    previousEnd = entry.offset + entry.size;
  }
  return entries;
}

export async function unpackNoa(input, { maxBytes = GAME_MAX_BYTES, filter = () => true, onSkipPsb } = {}) {
  const read = reader(input);
  const entries = (await inspectNoa(input)).filter(filter);
  if (entries.reduce((total, e) => total + e.size, 0) > maxBytes)
    throw new Error('NOA 所选条目超过可导入体积上限，请减少选择');
  const files = new Map();
  for (const { path, offset, size } of entries) {
    if (onSkipPsb && size >= 4 && ascii.decode(await read(offset, 4)) === 'PSB\0') {
      onSkipPsb(path);
      continue;
    }
    if (input instanceof Blob) {
      files.set(path, input.slice(offset, offset + size));
      continue;
    }
    const parts = [];
    const chunk = 4 * 1024 * 1024;
    for (let p = 0; p < size; p += chunk) {
      parts.push(new Blob([await read(offset + p, Math.min(chunk, size - p))]));
    }
    files.set(path, new Blob(parts));
  }
  return files;
}
