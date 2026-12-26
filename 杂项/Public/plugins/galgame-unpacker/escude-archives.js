import { archivePath, GAME_MAX_BYTES } from '../../src/story-graph.js';
import { readArchiveBits } from './game-archives.js';

const signature = [69, 83, 67, 45, 65, 82, 67];
const mdbSignature = [0x6d, 0x64, 0x62, 0x00];
const dataView = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const namesDecoder = new TextDecoder('shift_jis', { fatal: true });
const indexLimit = 32 * 1024 * 1024;
export const hasEscudeMagic = bytes => bytes.length >= 7 && signature.every((value, i) => bytes[i] === value);
export const hasEscudeMdbMagic = bytes => bytes.length >= 4 && mdbSignature.every((value, i) => bytes[i] === value);
const scriptMagic = [64, 99, 111, 100, 101, 58, 95, 95];
const protectedMessageMagic = [64, 109, 101, 115, 115, 58, 95, 95];
export const hasEscudeScriptMagic = bytes => bytes.length >= 8 && scriptMagic.every((value, i) => bytes[i] === value);
export const hasEscudeMessMagic = bytes => bytes.length >= 8 && protectedMessageMagic.every((value, i) => bytes[i] === value);

function decodeCStringWithFallback(bytes, primaryDecoder, fallbackDecoder) {
  try {
    return primaryDecoder.decode(bytes);
  } catch (err) {
    if (fallbackDecoder) return fallbackDecoder.decode(bytes);
    throw err;
  }
}

export function decodeEscudeMessBytes(rawBytes, { encoding = 'shift_jis', password = '' } = {}) {
  const maxTextBytes = 16 * 1024 * 1024;
  const maxLines = 30000;
  if (rawBytes.length < 16 || !hasEscudeMessMagic(rawBytes)) throw new Error('Escu:de 消息文件头不完整');
  const view = dataView(rawBytes);
  const count = view.getUint32(8, true);
  const size = view.getUint32(12, true);
  const tableEnd = 16 + count * 4;
  if (!count || count > maxLines || size > maxTextBytes || tableEnd + size > rawBytes.length) {
    throw new Error('Escu:de 消息表尺寸超出范围');
  }
  const keyBytes = password
    ? new TextEncoder().encode(password)
    : new Uint8Array([0x55]);
  const decrypted = new Uint8Array(size);
  for (let i = 0; i < size; i++) {
    decrypted[i] = rawBytes[tableEnd + i] ^ keyBytes[i % keyBytes.length];
  }
  const primaryDecoder = new TextDecoder(encoding || 'shift_jis', { fatal: true });
  const fallbackDecoder = (!encoding || encoding === 'shift_jis') ? new TextDecoder('utf-8', { fatal: true }) : null;
  const lines = [];
  for (let i = 0; i < count; i++) {
    const start = view.getUint32(16 + i * 4, true);
    if (start >= decrypted.length) throw new Error('Escu:de 消息偏移超出范围');
    const end = decrypted.indexOf(0, start);
    const slice = decrypted.subarray(start, end >= 0 ? end : decrypted.length);
    const line = decodeCStringWithFallback(slice, primaryDecoder, fallbackDecoder).trim();
    if (line) lines.push(line);
  }
  return lines;
}

export async function readEscudeMdbText(input, { encoding = 'shift_jis' } = {}) {
  const maxTextBytes = 16 * 1024 * 1024;
  const blob = input instanceof Blob ? input : new Blob([input]);
  if (blob.size > maxTextBytes * 2) throw new Error('Escu:de 数据库体积超过上限');
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (!hasEscudeMdbMagic(bytes) || bytes.length < 8) throw new Error('Escu:de mdb 文件头无效');
  const view = dataView(bytes);
  const primaryDecoder = new TextDecoder(encoding || 'shift_jis', { fatal: true });
  const fallbackDecoder = (!encoding || encoding === 'shift_jis') ? new TextDecoder('utf-8', { fatal: true }) : null;
  const readStr = (buf, offset) => {
    if (offset >= buf.length) return '';
    const end = buf.indexOf(0, offset);
    const slice = buf.subarray(offset, end >= 0 ? end : buf.length);
    return decodeCStringWithFallback(slice, primaryDecoder, fallbackDecoder).trim();
  };
  const lines = [];
  let pos = 4;
  while (pos + 4 <= bytes.length) {
    const structSize = view.getUint32(pos, true);
    pos += 4;
    if (structSize === 0) break;
    if (pos + structSize + 4 > bytes.length) break;
    const structView = dataView(bytes.subarray(pos, pos + structSize));
    pos += structSize;
    const dataSize = view.getUint32(pos, true);
    pos += 4;
    if (pos + dataSize + 4 > bytes.length) break;
    const sheetData = bytes.subarray(pos, pos + dataSize);
    const dataV = dataView(sheetData);
    pos += dataSize;
    const textSize = view.getUint32(pos, true);
    pos += 4;
    if (pos + textSize > bytes.length) break;
    const sheetText = bytes.subarray(pos, pos + textSize);
    pos += textSize;

    if (structSize < 8) continue;
    const cols = structView.getUint32(4, true);
    if (!cols || cols > 256 || 8 + cols * 8 > structSize) continue;
    const columns = [];
    let rowStride = 0;
    for (let c = 0; c < cols; c++) {
      const type = structView.getUint16(8 + c * 8, true);
      const size = structView.getUint16(8 + c * 8 + 2, true);
      columns.push({ type, size });
      rowStride += size;
    }
    if (rowStride <= 0) continue;
    const rows = Math.floor(sheetData.length / rowStride);
    for (let r = 0; r < rows; r++) {
      let cellOffset = r * rowStride;
      const rowTexts = [];
      for (const col of columns) {
        if (col.type === 4 && col.size === 4 && cellOffset + 4 <= sheetData.length) {
          const strOffset = dataV.getUint32(cellOffset, true);
          const s = readStr(sheetText, strOffset);
          if (s) rowTexts.push(s);
        }
        cellOffset += col.size;
      }
      if (rowTexts.length) lines.push(rowTexts.join(' · '));
    }
  }
  return lines;
}

export async function readEscudeScriptText(input, message, { encoding = 'shift_jis', password = '', onProtectedMessage = () => {} } = {}) {
  const maxTextBytes = 16 * 1024 * 1024;
  const maxLines = 30000;
  const primaryDecoder = new TextDecoder(encoding || 'shift_jis', { fatal: true });
  const fallbackDecoder = (!encoding || encoding === 'shift_jis') ? new TextDecoder('utf-8', { fatal: true }) : null;
  const script = input instanceof Blob ? input : new Blob([input]);
  const header = new Uint8Array(await script.slice(0, 24).arrayBuffer());
  if (!hasEscudeScriptMagic(header) || header.length < 24) throw new Error('Escu:de 脚本文件头不完整');
  const meta = dataView(header);
  const count = meta.getUint32(12, true);
  const size = meta.getUint32(16, true);
  const indexStart = 24 + meta.getUint32(8, true);
  const textStart = indexStart + count * 4;
  if (count > maxLines || size > maxTextBytes || textStart + size > script.size) throw new Error('Escu:de 文本表损坏或超出上限');
  if (meta.getUint32(20, true) && message) {
    const sidecar = message instanceof Blob ? message : new Blob([message]);
    if (sidecar.size > maxTextBytes) throw new Error('Escu:de 消息文件超过体积上限');
    const rawSidecar = new Uint8Array(await sidecar.arrayBuffer());
    if (hasEscudeMessMagic(rawSidecar)) {
      try {
        const messLines = decodeEscudeMessBytes(rawSidecar, { encoding, password });
        if (messLines.length) return messLines;
      } catch {
        onProtectedMessage();
      }
    } else {
      const lines = decodeCStringWithFallback(rawSidecar, primaryDecoder, fallbackDecoder).split(/\r\n?|\n/).filter(text => text.trim());
      if (lines.length > maxLines) throw new Error('Escu:de 消息文件条目过多');
      if (lines.length) return lines;
    }
  }
  const offsets = new DataView(await script.slice(indexStart, textStart).arrayBuffer());
  const text = new Uint8Array(await script.slice(textStart, textStart + size).arrayBuffer());
  const lines = [];
  let outputBytes = 0;
  for (let i = 0; i < count; i++) {
    const start = offsets.getUint32(i * 4, true);
    if (start >= text.length) throw new Error('Escu:de 文本偏移超出范围');
    const end = text.indexOf(0, start);
    if (end < 0) throw new Error('Escu:de 文本条目不完整');
    outputBytes += end - start;
    if (outputBytes > maxTextBytes) throw new Error('Escu:de 文本表展开后超过体积上限');
    const line = decodeCStringWithFallback(text.subarray(start, end), primaryDecoder, fallbackDecoder);
    if (line.trim()) lines.push(line);
  }
  return lines;
}

// ESC-ARC index layout and ACP compression reference: GARbro, MIT.
function unpackAcp(input, size) {
  const bits = readArchiveBits(input);
  const output = new Uint8Array(size);
  const offsets = new Uint32Array(0x8900);
  let width = 9;
  let next = 0;
  let written = 0;
  while (written < size) {
    const token = bits(width);
    if (token === 256) break;
    if (token === 257) {
      if (++width > 24) throw new Error('ACP 压缩标记无效');
      continue;
    }
    if (token === 258) {
      width = 9;
      next = 0;
      continue;
    }
    if (next >= offsets.length) throw new Error('ACP 字典超出范围');
    if (token < 256) {
      offsets[next++] = written;
      output[written++] = token;
      continue;
    }
    const entry = token - 259;
    if (entry >= next) throw new Error('ACP 字典引用无效');
    offsets[next++] = written;
    const start = offsets[entry];
    const length = Math.min(size - written, offsets[entry + 1] - start + 1);
    for (let i = 0; i < length; i++) output[written++] = output[start + i];
  }
  if (written !== size) throw new Error('ACP 条目展开长度错误');
  return output;
}

export async function unpackEscudeArchive(input, { maxBytes = GAME_MAX_BYTES } = {}) {
  const blob = input instanceof Blob ? input : new Blob([input]);
  const read = async (start, size) => new Uint8Array(await blob.slice(start, start + size).arrayBuffer());
  const header = await read(0, 20);
  if (!hasEscudeMagic(header) || header.length < 16) throw new Error('ESC-ARC 文件头无效');
  const version = header[7] - 48;
  if (version !== 1 && version !== 2) throw new Error('此 ESC-ARC 版本不受支持');
  if (version === 2 && header.length < 20) throw new Error('ESC-ARC 文件头不完整');
  const metadata = dataView(header);
  let seed = metadata.getUint32(8, true);
  const nextMask = () => {
    const base = seed ^ 0x65ac9365;
    seed = base ^ (((base >>> 1) ^ base) >>> 3) ^ (((base << 1) ^ base) << 3);
    return seed;
  };
  const count = (metadata.getUint32(12, true) ^ nextMask()) >>> 0;
  if (!count || count > 30000) throw new Error('ESC-ARC 条目数无效');
  const recordsStart = version === 1 ? 16 : 20;
  const recordSize = version === 1 ? 136 : 12;
  const recordsSize = count * recordSize;
  const namesSize = version === 1 ? 0 : (metadata.getUint32(16, true) ^ nextMask()) >>> 0;
  const endOfIndex = recordsStart + recordsSize + namesSize;
  if (endOfIndex > blob.size || recordsSize + namesSize > indexLimit) throw new Error('ESC-ARC 索引超出范围');
  const bytes = await read(recordsStart, recordsSize + namesSize);
  const index = dataView(bytes);
  for (let offset = 0; offset < recordsSize; offset += 4) index.setUint32(offset, index.getUint32(offset, true) ^ nextMask(), true);

  const files = new Map();
  let remaining = maxBytes;
  for (let row = 0; row < recordsSize; row += recordSize) {
    const nameStart = version === 1 ? row : recordsSize + index.getUint32(row, true);
    const nameLimit = version === 1 ? row + 128 : bytes.length;
    const nameEnd = bytes.indexOf(0, nameStart);
    if (nameEnd <= nameStart || nameEnd >= nameLimit) throw new Error('ESC-ARC 文件名无效');
    const name = archivePath(namesDecoder.decode(bytes.subarray(nameStart, nameEnd)).replaceAll('\\', '/'));
    if (files.has(name)) throw new Error('归档包含重复路径');
    const offset = index.getUint32(row + recordSize - 8, true);
    const stored = index.getUint32(row + recordSize - 4, true);
    if (offset < endOfIndex || offset + stored > blob.size) throw new Error('ESC-ARC 文件数据越界');
    const peek = await read(offset, Math.min(stored, 8));
    let data = blob.slice(offset, offset + stored);
    if (peek.length === 8 && peek[0] === 97 && peek[1] === 99 && peek[2] === 112 && peek[3] === 0) {
      const expanded = dataView(peek).getUint32(4, false);
      if (expanded > remaining || stored > GAME_MAX_BYTES) throw new Error('归档展开体积超过可导入上限');
      data = new Blob([unpackAcp(await read(offset + 8, stored - 8), expanded)]);
    }
    if (data.size > remaining) throw new Error('归档展开体积超过可导入上限');
    files.set(name, data);
    remaining -= data.size;
  }
  return files;
}
