import test from 'node:test';
import assert from 'node:assert/strict';
import { hasNoaMagic, inspectNoa, unpackNoa } from '../plugins/galgame-unpacker/noa.js';

// Keep the payload separate so large absolute offsets can be tested without
// allocating a multi-gigabyte buffer or depending on any game assets.
function fixture(names = ['dir\\test.psb', 'data.bin'], gap = 0) {
  const paths = names.map(n => Buffer.from(n + '\0'));
  const indexLength = paths.reduce((n, p) => n + 40 + p.length, 4);
  const head = Buffer.alloc(80 + indexLength);
  const chunks = Buffer.alloc(paths.length * 20);
  const size = head.length + gap + chunks.length;
  head.write('Entis\x1a');
  head.writeUInt32LE(0x02000400, 8);
  head.write('ERISA-Archive file', 16);
  head.writeBigUInt64LE(BigInt(size - 64), 56);
  head.write('DirEntry', 64);
  head.writeBigUInt64LE(BigInt(indexLength), 72);
  head.writeUInt32LE(paths.length, 80);
  let p = 84;
  for (const [i, path] of paths.entries()) {
    head.writeUInt32LE(4, p);
    head.writeUInt32LE(0x01000000, p + 8);
    head.writeBigUInt64LE(BigInt(head.length + gap + i * 20 - 64), p + 16);
    head.writeUInt32LE(path.length, p + 36);
    path.copy(head, p + 40);
    p += 40 + path.length;
    chunks.write('filedata', i * 20);
    chunks.writeUInt32LE(4, i * 20 + 8);
    chunks.write('PSB\0', i * 20 + 16);
  }
  return { head, chunks, size };
}

test('NOA supports sliced buffers, Blob ranges and a budget applied after filtering', async () => {
  const { head, chunks } = fixture();
  const bytes = Buffer.concat([Buffer.alloc(7), head, chunks]).subarray(7);
  assert.ok(hasNoaMagic(bytes));
  for (const input of [bytes, new Blob([bytes])]) {
    await assert.rejects(unpackNoa(input, { maxBytes: 4 }), /体积上限/);
    const files = await unpackNoa(input, { maxBytes: 4, filter: e => e.path.endsWith('.psb') });
    assert.deepEqual([...files.keys()], ['dir/test.psb']);
    assert.equal(await files.get('dir/test.psb').text(), 'PSB\0');
  }
});

test('NOA reads only metadata when inspecting entries beyond 4 GiB', async () => {
  const gap = 2 ** 32;
  const { head, chunks, size } = fixture(['file.psb'], gap);
  const input = { size, async read(offset, length) {
    if (offset < head.length) return head.subarray(offset, offset + length);
    assert.equal(offset, head.length + gap);
    assert.equal(length, 16);
    return chunks.subarray(0, 16);
  } };
  assert.deepEqual(await inspectNoa(input), [{ path: 'file.psb', offset: size - 4, size: 4 }]);
});

test('NOA rejects unsafe paths, duplicates, unsupported methods and invalid bounds', async () => {
  for (const names of [['../file'], ['a', 'a']]) {
    const { head, chunks } = fixture(names);
    await assert.rejects(inspectNoa(Buffer.concat([head, chunks])), /路径/);
  }
  const { head, chunks } = fixture(['file']);
  const good = Buffer.concat([head, chunks]);
  for (const [at, value, reason] of [[96, 0x80000010, /压缩或受保护/], [104, 0xffffffff, /损坏/],
    [120, 65535, /损坏/], [head.length + 8, 5, /损坏/]]) {
    const bad = Buffer.from(good);
    bad.writeUInt32LE(value, at);
    await assert.rejects(inspectNoa(bad), reason);
  }
  await assert.rejects(inspectNoa(good.subarray(0, -1)), /损坏/);
});

import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { importGame } from '../plugins/galgame-unpacker/unpacker.js';
import { unpackDesktop, unpackAutoFiles } from '../plugins/galgame-unpacker/desktop-unpack.mjs';

test('NOA browser import reads slices and never registers PSB as a picture', async () => {
  const { head, chunks } = fixture(['chara/model.psb', 'chara/renamed.png', 'bgm/sample.ogg']);
  chunks.write('OggS', 56);
  const archive = new Blob([head, chunks]);
  archive.arrayBuffer = () => assert.fail('whole archive read');
  const log = [];
  const game = await importGame(new Map([['assets.noa', archive]]), { log: s => log.push(s) });
  assert.equal(game.media.size, 1);
  assert.equal(await [...game.media.values()][0].text(), 'OggS');
  assert.match(log.join(' '), /素材库 → 导入 → 动态立绘/);
});

test('NOA and PSB guidance skips fallback, even for renamed containers or protected entries', async () => {
  const { head, chunks } = fixture(['model.psb']);
  const archive = new Blob([head, chunks]);
  for (const name of ['PSB.NOA', 'game/one.psb', 'other.noa']) {
    await assert.rejects(importGame(new Map([[name, archive]])), /素材库 → 导入 → 动态立绘/);
  }
  await assert.rejects(unpackAutoFiles({ files: [{ name: 'psb.noa' }] }), /素材库 → 导入 → 动态立绘/);
  head.writeUInt32LE(0x80000010, 96);
  await assert.rejects(importGame(new Map([['bad.noa', new Blob([head, chunks])]])), /压缩或受保护/);
});

test('desktop NOA uses range reads, without invoking external tools', async t => {
  const source = await mkdtemp(path.join(tmpdir(), 'noa-test-'));
  t.after(() => rm(source, { recursive: true, force: true }));
  const { head, chunks } = fixture(['bgm/test.ogg', 'skip.psb']);
  chunks.write('OggS', 16);
  await writeFile(path.join(source, 'data.noa'), Buffer.concat([head, chunks]));
  const run = preview => unpackDesktop({ tool: 'noa', source, preview, authorized: true }, undefined, () => assert.fail());
  assert.deepEqual((await run(true)).reports, [{ name: 'data.noa', count: 2, psbCount: 1 }]);
  const { bytes, log } = await run(false);
  assert.ok(bytes.length > 0);
  assert.match(log.join(' '), /1 个可用条目/);
});

test('NOA picker on PC and Android keeps errors local and routes PSB directly', async t => {
  const { createPluginRuntime } = await import('../plugins/galgame-unpacker/client.js');
  const previous = globalThis.window;
  t.after(() => {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  });
  const runtime = createPluginRuntime({
    getModal: () => ({ open: true }),
    showModal: () => assert.fail('desktop fallback modal'),
    runGameFileTask: (files, form, title, task) => task({ title, log() {} }, [])
  });
  for (const platform of [{}, { AndroidBridge: {} }]) {
    globalThis.window = platform;
    for (const name of ['psb.noa', 'sample.psb', 'bad.noa']) {
      const file = new File(['short'], name);
      const form = { id: 'game-unpack-form', isConnected: true, elements: { files: { files: [file] } } };
      await assert.rejects(runtime.handleSubmit(form), name === 'bad.noa' ? /NOA 归档/ : /素材库 → 导入 → 动态立绘/);
    }
  }
});
