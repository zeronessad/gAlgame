import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { readPsb } from '../src/psb-reader.js';

const le = (n, width) => Array.from({ length: width }, (_, i) => (n >>> (8 * i)) & 255);
const vec = (values, width = 1) => [14, ...le(values.length, 2), 12 + width, ...values.flatMap(n => le(n, width))];
function list(...items) {
  const data = [], offsets = [];
  for (const item of items) {
    offsets.push(data.length);
    data.push(...item);
  }
  return [32, ...vec(offsets, 2), ...data];
}
function sample(version, value, { name = '图', cycle = false, terminate = true } = {}) {
  const size = [0, 0, 40, 44, 56][version];
  const header = Buffer.alloc(size);
  header.write('PSB');
  header.writeUInt16LE(version, 4);
  header.writeUInt32LE(size, 8);
  const data = [];
  function section(field, bytes) {
    header.writeUInt32LE(size + data.length, field);
    data.push(...bytes);
  }
  // Give each byte of the single field name a separate 256-slot trie row.
  const bases = [], parents = [];
  let node = 0, row = 0;
  for (const b of Buffer.from(name)) {
    bases[node] = row;
    const child = row + b;
    parents[child] = node;
    node = child;
    row += 256;
  }
  bases[node] = row;
  parents[row] = node;
  if (cycle) parents[node] = node;
  const dense = a => Array.from(a, x => x ?? 0);
  section(12, [...vec(dense(bases), 2), ...vec(dense(parents), 2), ...vec([row], 2)]);
  section(36, [33, ...vec([0]), ...vec([0]), ...value]);
  section(16, vec([0]));
  section(20, [...Buffer.from('文字'), ...(terminate ? [0] : [])]);
  if (version === 4) {
    section(44, vec([0]));
    section(48, vec([1]));
    section(52, [77]);
  }
  section(24, vec([1]));
  section(28, vec([2]));
  section(32, [0, 71, 72]);
  return Buffer.concat([header, Buffer.from(data)]);
}

for (const version of [2, 3, 4]) {
  test('PSB v' + version + ' reads UTF-8 keys, lists and shared resource views', async () => {
    const input = sample(version, list([21, 0], [25, 0], [28, 0, 0, 0, 0], version === 4 ? [34, 0] : [1]));
    const padded = Buffer.concat([Buffer.alloc(13), input, Buffer.alloc(7)]);
    const result = await readPsb(padded.subarray(13, 13 + input.length));
    assert.equal(result.version, version);
    const [s, a, b, extra] = result.root.图;
    assert.equal(s, '文字');
    assert.equal(a, result.resources[0]);
    assert.equal(a, b);
    assert.equal(a.buffer, padded.buffer);
    assert.deepEqual([...a], [71, 72]);
    if (version === 4) {
      assert.equal(extra, result.extraResources[0]);
      assert.deepEqual([...extra], [77]);
    } else assert.equal(extra, null);
  });
}

test('values retain precision and user keys cannot modify prototypes', async () => {
  const decimals = Buffer.alloc(12);
  decimals.writeFloatLE(1.25);
  decimals.writeDoubleLE(-3.75, 4);
  const input = sample(3, list([2], [3], [4], [5, 255], [7, 0, 0, 128], [12, ...Array(7).fill(255), 127],
    [29], [30, ...decimals.subarray(0, 4)], [31, ...decimals.subarray(4)], vec([257, 9], 2),
    [33, ...vec([]), ...vec([])]), { name: '__proto__' });
  const { root } = await readPsb(Uint8Array.from(input).buffer);
  assert.equal(Object.getPrototypeOf(root), null);
  assert.deepEqual(root.__proto__, [false, true, 0, -1, -8388608, 9223372036854775807n,
    0, 1.25, -3.75, [257, 9], Object.create(null)]);
});

test('MDF zlib wrapper enforces declared and maximum output length', async () => {
  const psb = sample(4, [34, 0]);
  const mdf = Buffer.concat([Buffer.from('mdf\0'), Buffer.from(le(psb.length, 4)), deflateSync(psb)]);
  assert.equal((await readPsb(mdf)).root.图[0], 77);
  for (const size of [psb.length - 1, psb.length + 1, 0xffffffff]) {
    mdf.writeUInt32LE(size, 4);
    await assert.rejects(readPsb(mdf));
  }
});

test('rejects invalid headers, tables, strings, offsets, cycles and excessive nesting', async () => {
  const file = sample(3, [1]);
  await assert.rejects(readPsb(file.subarray(0, -1)), /资源越界/);
  file[6] = 1;
  await assert.rejects(readPsb(file), /未加密/);
  file[6] = 0;
  file.writeUInt32LE(0xffffffff, 12);
  await assert.rejects(readPsb(file), /偏移/);
  for (const value of [[25, 1], [34, 0], [21, 1], [31], [255], [32, ...vec([255])], [16, 255, 255, 255, 255, 13]]) {
    await assert.rejects(readPsb(sample(3, value)), /PSB/);
  }
  await assert.rejects(readPsb(sample(3, [21, 0], { terminate: false })), /字符串/);
  await assert.rejects(readPsb(sample(3, [1], { cycle: true })), /循环/);
  let value = [1];
  for (let i = 0; i < 130; i++) value = list(value);
  await assert.rejects(readPsb(sample(3, value)), /过深/);
});
