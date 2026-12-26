// Zero-dependency standard ZIP reader & writer (UTF-8 filenames, Store & Deflate-Raw via Web Streams)

const CRC_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    tbl[n] = c >>> 0;
  }
  return tbl;
})();

// Slice by eight so large, uncompressed media entries need only one
// dependent lookup chain per eight bytes. The tail handles unaligned slices.
const crcSlices = [CRC_TABLE];
for (let i = 1; i < 8; i++) {
  crcSlices.push(crcSlices[i - 1].map(c => CRC_TABLE[c & 255] ^ (c >>> 8)));
}
const [t0, t1, t2, t3, t4, t5, t6, t7] = crcSlices;
function updateCrc(c, bytes) {
  let i = 0;
  if (bytes.length >= 64 && bytes.BYTES_PER_ELEMENT === 1) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const end = bytes.length - 7;
    for (; i < end; i += 8) {
      const a = c ^ view.getUint32(i, true);
      const b = view.getUint32(i + 4, true);
      c = t7[a & 255] ^ t6[(a >>> 8) & 255] ^ t5[(a >>> 16) & 255] ^ t4[a >>> 24]
        ^ t3[b & 255] ^ t2[(b >>> 8) & 255] ^ t1[(b >>> 16) & 255] ^ t0[b >>> 24];
    }
  }
  for (; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return c;
}

export function crc32(bytes) {
  return (updateCrc(0xffffffff, bytes) ^ 0xffffffff) >>> 0;
}

async function blobCrc(blob) {
  const chunkSize = 4 * 1024 * 1024;
  if (blob.size <= chunkSize) return crc32(new Uint8Array(await blob.arrayBuffer()));
  let crc = 0xffffffff;
  const reader = blob.stream?.()?.getReader?.();
  if (reader) {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        crc = updateCrc(crc, value);
      }
    } finally {
      reader.releaseLock();
    }
  } else {
    for (let offset = 0; offset < blob.size; offset += chunkSize) {
      const chunk = await blob.slice(offset, offset + chunkSize).arrayBuffer();
      crc = updateCrc(crc, new Uint8Array(chunk));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

async function runStream(bytes, StreamCtor, format, limit = Infinity) {
  const source = new Blob([bytes]).stream?.() ?? new ReadableStream({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    }
  });
  const stream = source.pipeThrough(new StreamCtor(format));
  const reader = stream.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > limit) {
        await reader.cancel().catch(() => {});
        throw new Error('压缩数据展开后超过声明或允许的大小');
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

export function inflate(bytes, format, limit) {
  return runStream(bytes, DecompressionStream, format, limit);
}

async function deflateRaw(bytes) {
  if (typeof CompressionStream === 'undefined') return null;
  try {
    return await runStream(bytes, CompressionStream, 'deflate-raw');
  } catch {
    return null;
  }
}

/**
 * Create a standard .zip archive from a map or array of { name, data }.
 * @param {Record<string, string | Uint8Array>} files
 * @param {{ compress?: boolean }} opts
 * @returns {Promise<Uint8Array>}
 */
export async function createZip(files, { compress = true, asBlob = false } = {}) {
  const enc = new TextEncoder();
  const entries = Array.isArray(files)
    ? files
    : Object.entries(files).map(([name, data]) => ({ name, data }));

  if (entries.length >= 65535) throw new Error('ZIP 文件条目超过 ZIP32 上限');
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  // Group small IndexedDB files into bounded reads. A long voice archive
  // otherwise pays one round-trip to Chromium's Blob store per line.
  const sums = new Map();
  for (const [index, entry] of entries.entries()) {
    const cleanName = String(entry.name || '').replace(/^\/+/, '');
    if (!cleanName || cleanName.includes('..')) throw new Error(`非法 ZIP 文件路径：${entry.name}`);
    const nameBytes = enc.encode(cleanName);
    if (nameBytes.length > 65535) throw new Error('ZIP 路径过长');
    const rawBytes = entry.data instanceof Blob ? entry.data : typeof entry.data === 'string'
      ? enc.encode(entry.data)
      : (entry.data instanceof Uint8Array ? entry.data : new Uint8Array(entry.data));

    const isBlob = rawBytes instanceof Blob;
    const rawSize = isBlob ? rawBytes.size : rawBytes.length;
    if (isBlob && !sums.has(index)) {
      const group = [rawBytes];
      let size = rawSize;
      for (let j = index + 1; j < entries.length && group.length < 64; j++) {
        const next = entries[j].data;
        if (!(next instanceof Blob) || size + next.size > 4 * 1024 * 1024) break;
        group.push(next);
        size += next.size;
      }
      if (group.length === 1) sums.set(index, await blobCrc(rawBytes));
      else {
        const bytes = new Uint8Array(await new Blob(group).arrayBuffer());
        let start = 0;
        for (const [i, blob] of group.entries()) {
          sums.set(index + i, crc32(bytes.subarray(start, start + blob.size)));
          start += blob.size;
        }
      }
    }
    const sum = isBlob ? sums.get(index) : crc32(rawBytes);
    sums.delete(index);
    let method = 0;
    let payload = rawBytes;
    if (compress && !isBlob && rawSize > 64) {
      const deflated = await deflateRaw(rawBytes);
      if (deflated && deflated.length < rawSize) {
        method = 8;
        payload = deflated;
      }
    }

    const packedSize = isBlob ? payload.size : payload.length;
    if (offset + packedSize + nameBytes.length + 30 >= 0xffffffff) throw new Error('ZIP 内容超过 ZIP32 上限');

    // Local file header (30 bytes + filename)
    const lh = new Uint8Array(30 + nameBytes.length);
    const ldv = new DataView(lh.buffer);
    ldv.setUint32(0, 0x04034b50, true);
    ldv.setUint16(4, 20, true); // version needed
    ldv.setUint16(6, 0x0800, true); // UTF-8 flag
    ldv.setUint16(8, method, true);
    ldv.setUint16(10, 0, true); // mod time
    ldv.setUint16(12, 0, true); // mod date
    ldv.setUint32(14, sum, true);
    ldv.setUint32(18, packedSize, true);
    ldv.setUint32(22, rawSize, true);
    ldv.setUint16(26, nameBytes.length, true);
    ldv.setUint16(28, 0, true);
    lh.set(nameBytes, 30);

    // Central directory header (46 bytes + filename)
    const ch = new Uint8Array(46 + nameBytes.length);
    const cdv = new DataView(ch.buffer);
    cdv.setUint32(0, 0x02014b50, true);
    cdv.setUint16(4, 20, true); // version made by
    cdv.setUint16(6, 20, true); // version needed
    cdv.setUint16(8, 0x0800, true); // UTF-8
    cdv.setUint16(10, method, true);
    cdv.setUint16(12, 0, true);
    cdv.setUint16(14, 0, true);
    cdv.setUint32(16, sum, true);
    cdv.setUint32(20, packedSize, true);
    cdv.setUint32(24, rawSize, true);
    cdv.setUint16(28, nameBytes.length, true);
    cdv.setUint16(30, 0, true);
    cdv.setUint16(32, 0, true);
    cdv.setUint16(34, 0, true);
    cdv.setUint16(36, 0, true);
    cdv.setUint32(38, 0, true);
    cdv.setUint32(42, offset, true);
    ch.set(nameBytes, 46);

    localParts.push(lh, payload);
    centralParts.push(ch);
    offset += lh.length + packedSize;
  }

  const centralSize = centralParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const edv = new DataView(eocd.buffer);
  edv.setUint32(0, 0x06054b50, true);
  edv.setUint16(4, 0, true);
  edv.setUint16(6, 0, true);
  edv.setUint16(8, entries.length, true);
  edv.setUint16(10, entries.length, true);
  edv.setUint32(12, centralSize, true);
  edv.setUint32(16, offset, true);
  edv.setUint16(20, 0, true);

  const all = [...localParts, ...centralParts, eocd];
  if (asBlob) return new Blob(all, { type: 'application/zip' });
  if (all.some(part => part instanceof Blob)) return new Uint8Array(await new Blob(all).arrayBuffer());
  const total = all.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of all) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}

/**
 * Parse a standard .zip archive into { [filename]: Uint8Array }.
 */
export async function readZip(bytes, { maxEntries = 500, maxBytes = 48 * 1024 * 1024, asMap = false, asBlobs = false, filter = null, progress, storedRanges = false, onEntry } = {}) {
  const file = bytes instanceof Blob ? bytes : null;
  const u8 = file ? null : bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const length = file?.size ?? u8.length;
  const slice = async (start, size) => file ? new Uint8Array(await file.slice(start, start + size).arrayBuffer()) : u8.subarray(start, start + size);
  // ZIPs usually list adjacent local records together. Reuse a bounded read for
  // nearby headers and payloads while retaining the original Blob for stored media.
  const readWindow = filter ? 1024 * 1024 : 4 * 1024 * 1024;
  let windowStart = -1;
  let windowBytes = new Uint8Array();
  const readLocal = async (start, size, prefetch = true) => {
    if (!file || size > readWindow / 2) return slice(start, size);
    if (start < windowStart || start + size > windowStart + windowBytes.length) {
      if (!prefetch) return slice(start, size);
      windowStart = start;
      windowBytes = await slice(start, Math.min(readWindow, length - start));
    }
    const offset = start - windowStart;
    return windowBytes.subarray(offset, offset + size);
  };
  if (length < 22) throw new Error('无效的 ZIP 压缩包');
  const tailStart = Math.max(0, length - 65557);
  const tail = await slice(tailStart, length - tailStart);
  const tailView = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  let eocdOffset = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tailView.getUint32(i, true) === 0x06054b50 && i + 22 + tailView.getUint16(i + 20, true) === tail.length) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) throw new Error('未找到 ZIP 中央目录，文件可能已损坏');
  const count = tailView.getUint16(eocdOffset + 10, true);
  const cdSize = tailView.getUint32(eocdOffset + 12, true);
  const cdOffset = tailView.getUint32(eocdOffset + 16, true);
  if (count > maxEntries || cdSize > 32 * 1024 * 1024 || cdOffset + cdSize > tailStart + eocdOffset) throw new Error('ZIP 中央目录超出限制');
  if (tailView.getUint16(eocdOffset + 4, true) || tailView.getUint16(eocdOffset + 6, true) || tailView.getUint16(eocdOffset + 8, true) !== count) throw new Error('不支持分卷 ZIP');
  const central = await slice(cdOffset, cdSize);
  const dv = new DataView(central.buffer, central.byteOffset, central.byteLength);
  const dec = new TextDecoder('utf-8');
  const files = new Map();
  let pos = 0;
  let totalUncompressed = 0;
  let previousProgress = 0;
  for (let i = 0; i < count; i++) {
    if (pos + 46 > central.length || dv.getUint32(pos, true) !== 0x02014b50) throw new Error('ZIP 中央目录格式无效');
    const flags = dv.getUint16(pos + 8, true);
    const method = dv.getUint16(pos + 10, true);
    const expectedCrc = dv.getUint32(pos + 16, true);
    const compSize = dv.getUint32(pos + 20, true);
    const uncompSize = dv.getUint32(pos + 24, true);
    const nameLen = dv.getUint16(pos + 28, true);
    const next = pos + 46 + nameLen + dv.getUint16(pos + 30, true) + dv.getUint16(pos + 32, true);
    const localOffset = dv.getUint32(pos + 42, true);
    if (next > central.length) throw new Error('ZIP 路径记录不完整');
    const rawName = dec.decode(central.subarray(pos + 46, pos + 46 + nameLen));
    pos = next;
    if (rawName.endsWith('/') || rawName.startsWith('__MACOSX/')) continue;
    const normalized = rawName.replace(/\\/g, '/');
    if (/[:\x00-\x1f]/.test(normalized) || normalized.split('/').some(s => !s || s === '.' || s === '..')) throw new Error(`ZIP 包含不安全路径：${rawName}`);
    if (typeof filter === 'function' && !filter(normalized)) continue;
    totalUncompressed += uncompSize;
    if (totalUncompressed > maxBytes) throw new Error('ZIP 解压体积超过上限');
    if (localOffset + 30 > cdOffset || files.has(normalized) || (flags & 1)) throw new Error('ZIP 条目重复、损坏或受保护');
    const header = await readLocal(localOffset, 30, compSize <= readWindow / 2);
    const lv = new DataView(header.buffer, header.byteOffset, header.byteLength);
    if (lv.getUint32(0, true) !== 0x04034b50 || (lv.getUint16(6, true) & 1)) throw new Error(`ZIP 条目损坏：${normalized}`);
    const start = localOffset + 30 + lv.getUint16(26, true) + lv.getUint16(28, true);
    if (start + compSize > cdOffset || (method === 0 && compSize !== uncompSize)) throw new Error(`ZIP 条目越界：${normalized}`);
    let raw;
    if (method === 0 && file && asBlobs) {
      const end = start + compSize;
      const checksum = compSize > readWindow / 2
        ? await blobCrc(file.slice(start, end))
        : crc32(await readLocal(start, compSize));
      if (checksum !== expectedCrc) throw new Error(`ZIP 文件校验失败：${normalized}`);
      // Workers can send offsets instead of thousands of Blob handles.
      raw = storedRanges ? [start, end] : file.slice(start, end);
    } else {
      if (method === 0) raw = await readLocal(start, compSize);
      else if (method === 8) raw = await inflate(await readLocal(start, compSize), 'deflate-raw', uncompSize);
      else throw new Error(`不支持的 ZIP 压缩算法（method=${method}）`);
      if (raw.length !== uncompSize || crc32(raw) !== expectedCrc) throw new Error(`ZIP 文件校验失败：${normalized}`);
      if (asBlobs) raw = new Blob([raw]);
      else if (file && method === 0) raw = raw.slice();
    }
    files.set(normalized, raw);
    onEntry?.(normalized, raw);
    if (progress) {
      const percent = Math.floor((i + 1) * 100 / count);
      if (percent < 100 && percent >= previousProgress + 2) {
        progress(percent);
        previousProgress = percent;
      }
    }
  }
  // Ignore directory and filtered records, but always signal successful EOF once.
  progress?.(100);
  return asMap ? files : Object.fromEntries(files);
}
