import test from 'node:test';
import assert from 'node:assert/strict';
import { crc32 as referenceCrc } from 'node:zlib';
import { Worker as NodeWorker } from 'node:worker_threads';
import { createZip, readZip, crc32 } from '../src/zip.js';
import { copyMediaBlob, mediaReference } from '../src/game-media.js';
import { GAME_SCHEMA, packGameZip, unpackGameZip, unpackGameZipFromEntries, readGameEntries } from '../src/story-graph.js';
import { stageGameInstall, reserveLibraryIds } from '../src/game-install.js';
import { resolveCharacterModelConfig } from '../src/engine.js';
import { installCharacterFlows } from '../src/package-workflows.js';
import { findBoundImageWorkflow, resolveImageWorkflowForTask } from '../src/image-workflow.js';
import { findBoundTtsWorkflow, resolveTtsWorkflowForTask } from '../src/tts-workflow.js';

test('stored ZIP checksums match zlib for unaligned data and grouped Blob reads', async () => {
  const seed = Uint8Array.from({ length: 32782 }, (_, i) => i * i + i * 113);
  const input = {};
  for (let i = 0; i < 163; i++) {
    const value = seed.subarray(i % 8, (i % 8) + (i < 80 ? i : 32000 + i));
    assert.equal(crc32(value), referenceCrc(value));
    input['a' + i] = new Blob([value]);
  }
  const blob = await createZip(input, { compress: false, asBlob: true });
  const ranges = await readZip(blob, { asMap: true, asBlobs: true, storedRanges: true });
  assert.equal(ranges.size, 163);
  for (const [name, range] of ranges) {
    assert.deepEqual(await blob.slice(...range).arrayBuffer(), await input[name].arrayBuffer());
  }
  const bad = new Uint8Array(await blob.arrayBuffer());
  bad[ranges.get('a121')[0]] ^= 1;
  await assert.rejects(readZip(new Blob([bad]), { asBlobs: true, storedRanges: true }), /校验失败/);
});

test('ZIP progress reaches 100 only after validating all selected entries', async () => {
  const items = Object.fromEntries(Array.from({length: 220}, (_, i) => [String(i), 'hello']));
  const raw = await createZip(items, { compress:false });
  const progress = [];
  await readZip(raw, { filter:name => name !== '219', progress:n => progress.push(n) });
  assert.equal(progress.at(-1),100);
  assert.ok(progress.every((n,i) => !i || n > progress[i-1]));
  const ranges = await readZip(new Blob([raw]), { asMap:true, asBlobs:true, storedRanges:true });
  raw[ranges.get('219')[0]] ^= 1;
  progress.length = 0;
  await assert.rejects(readZip(raw,{ progress:n => progress.push(n) }),/校验失败/);
  assert.ok(!progress.includes(100));
});

test('large ZIP workers publish typed slices in order and reject a corrupt last item', async t => {
  const previous = globalThis.Worker;
  t.after(() => { if (previous) globalThis.Worker = previous; else delete globalThis.Worker; });
  let started = 0;
  // Run the actual worker module with just the browser messaging surface.
  globalThis.Worker = class extends NodeWorker {
    constructor(url) {
      const source = `
        import { parentPort, workerData } from 'node:worker_threads';
        globalThis.self = { postMessage: data => parentPort.postMessage(data) };
        await import(workerData);
        parentPort.on('message', data => self.onmessage({data}));
      `;
      super(new URL('data:text/javascript,' + encodeURIComponent(source)), { workerData: url.href });
      started++;
      this.on('message', data => this.onmessage({data}));
      this.on('error', error => this.onmessage({data:{error:error.message}}));
    }
  };
  const input = { 'media/bg/a.jpg': new Blob([new Uint8Array(16 * 1024 * 1024)]) };
  for (let n = 0; n < 70; n++) input['media/audio/' + n + '.wav'] = 'sample' + n;
  const file = await createZip(input, { compress:false, asBlob:true });
  const progress = [];
  const entries = await readGameEntries(file, p => progress.push(p));
  assert.equal(started, 1);
  assert.deepEqual([...entries.keys()], Object.keys(input));
  assert.equal(entries.get('media/bg/a.jpg').type, 'image/jpeg');
  assert.equal(await entries.get('media/audio/69.wav').text(), 'sample69');
  assert.equal(progress.at(-1), 100);
  assert.ok(progress.length > 2 && progress.every((n,i) => !i || n > progress[i-1]));
  const tail = new Uint8Array(await file.slice(-8192).arrayBuffer());
  const index = Buffer.from(tail).indexOf('sample69');
  assert.ok(index >= 0);
  tail[index] ^= 1;
  progress.length = 0;
  await assert.rejects(readGameEntries(new Blob([file.slice(0, -8192), tail]), p => progress.push(p)), /校验失败/);
  assert.equal(started, 2);
  assert.ok(!progress.includes(100));
});

test('ZIP cards and branch snapshots carry art and flags, never local API connections or chat logs', async () => {
  const path = 'media/sprites/a.png';
  const cover = mediaReference('local-id', path);
  const card = { id: 'a', name: '甲', portrait: cover, reference: cover, gameMediaId: 'local-id',
    directChat: { text: 'private-chat' }, imageWorkflowId: 'private-flow',
    modelOverrides: { llm: { enabled: true, baseUrl: 'https://private.invalid', apiKey: 'private-key' } } };
  const manifest = { schema: GAME_SCHEMA, entryNodeId: 'a', title: '包', cover,
    assets: { 'apiKey': path }, initialFlags: { baseUrl: 2 }, characterWorkflows: { roles: [{ id: 'a', graphs: {
      image: { nodes: [{ data: { endpointUrl: 'https://private.invalid', headers: { token: 'private-token' } } }] }
    } }] } };
  const graph = { nodes: [{ id: 'a', text: '需要保留正文。', flagsDelta: { baseUrl: 1 } }] };
  const media = new Map([[path, new Blob(['png'])]]);
  const zip = await packGameZip({ manifest, graph, media, lore: { characters: [card] },
    timeline: { branches: [{ story: { player: card, background: cover } }] } });
  assert.doesNotMatch(new TextDecoder().decode(zip), /private-|private\.invalid|local-id/);
  const unpacked = await unpackGameZip(zip);
  assert.equal(unpacked.manifest.cover, path);
  assert.equal(unpacked.manifest.assets.apiKey, path);
  assert.equal(unpacked.manifest.initialFlags.baseUrl, 2);
  assert.equal(unpacked.graph.nodes[0].flagsDelta.baseUrl, 1);
  assert.equal(unpacked.lore.characters[0].portrait, path);
  assert.equal(unpacked.timeline.branches[0].story.background, mediaReference('@this', path));
  const files = await readZip(zip, { asMap: true });
  files.set('lore/characters.json', new TextEncoder().encode(JSON.stringify([card])));
  const restored = await unpackGameZipFromEntries(files);
  assert.equal(restored.lore.characters[0].modelOverrides, undefined);
  assert.equal(restored.lore.characters[0].imageWorkflowId, undefined);
});

test('a new package cannot overwrite namesakes or mutate the live workspace before commit', () => {
  const state = { settings: { llm: { model: 'model' } }, story: { gameId: 'old', mode: 'hijack' },
    games: { old: { id: 'old', timelines: [{ id: 'f', story: { line: 'keep' } }] } },
    characterLibrary: [{ id: 'a', gameMediaId: 'old' }], userCards: [{ id: 'p', name: '我' }],
    worldLibrary: [{ id: 'w', name: '世界' }], subWorlds: [{ id: 's', parentWorldId: 'w' }] };
  const previous = structuredClone(state);
  const game = { id: 'new', lore: { world: { id: 'w', name: '世界' },
    subworlds: [{ id: 's', parentWorldId: 'w' }], characters: [{ id: 'a', name: '甲', gameMediaId: 'new' }],
    protagonist: { id: 'p', name: '我' } }, manifest: { characterWorkflows: { schema: 'galgame.token-plan.v1',
      roles: ['a','p'].map(id => ({ id, voice: 'longxiaochun', style: '温柔' })) } } };
  const draft = stageGameInstall(state, game);
  const id = reserveLibraryIds(draft, game);
  assert.notEqual(id, 'p');
  assert.notEqual(game.lore.world.id, 'w');
  assert.notEqual(game.lore.subworlds[0].id, 's');
  assert.equal(game.lore.subworlds[0].parentWorldId, game.lore.world.id);
  draft.games.old.timelines[0].story = {};
  draft.userCards.push({ id, gameMediaId: 'new', packageRoleId: 'p' });
  installCharacterFlows(draft, game);
  assert.equal(draft.userCards.at(-1).imageWorkflowId, 'pack-new-p-image');
  assert.equal(draft.userCards.at(-1).decisionWorkflowId, 'pack-new-p-decision');
  assert.deepEqual(state, previous);
});

test('same card ID in different packages resolves to its own workflow, including legacy IDs', () => {
  for (const [kind, find, resolve] of [['image',findBoundImageWorkflow,resolveImageWorkflowForTask],['tts',findBoundTtsWorkflow,resolveTtsWorkflowForTask]]) {
    const binding = { kind: 'character', targetId: 'same' };
    const flows = [{ id: 'local', binding }, { id: 'pack-A-same-' + kind, binding },
      { id: 'second', binding: { ...binding, gameMediaId: 'B' } }];
    assert.equal(find(flows, 'character', 'same', 'A').id, 'pack-A-same-' + kind);
    assert.equal(find(flows, 'character', 'same', 'B').id, 'second');
    assert.equal(find(flows, 'character', 'same', 'unknown'), null);
    assert.equal(find(flows, 'character', 'same').id, 'local');
    const settings = {};
    resolve(settings);
    const list = settings[kind + 'Workflows'];
    list.push(...flows.map(f => ({ ...structuredClone(list[0]), ...f })));
    assert.equal(resolve(settings, { kind: 'portrait', character: { id: 'same', gameMediaId: 'B' } }).workflow.id, 'second');
  }
});

test('changing a character endpoint never implicitly transfers global credentials', () => {
  const config = { protocol: 'openai', baseUrl: 'https://one.invalid', apiKey: 'global', headers: { key:'global' } };
  for (const kind of ['llm','image','tts']) {
    const resolve = overrides => resolveCharacterModelConfig({ modelOverrides: { [kind]: { enabled: true, ...overrides } } },kind,{ [kind]: config }).config;
    assert.equal(resolve({ model: 'another' }).apiKey, 'global');
    for (const change of [{ baseUrl: 'https://two.invalid' }, { protocol: 'custom-http' }, { endpointUrl: 'https://two.invalid' }]) {
      assert.equal(resolve(change).apiKey, '');
      assert.equal(resolve(change).headers, undefined);
      assert.equal(resolve({ ...change, apiKey: 'own' }).apiKey, 'own');
    }
  }
});

test('大素材脱离文件选择器地址时分段复制，保留边界字节、长度和媒体类型', async () => {
  const chunk=4*1024*1024;
  const bytes=new Uint8Array(2*chunk+3);
  bytes.set([3,4,5],chunk-1);
  bytes.set([8,9,10,11],2*chunk-1);
  const original=new Blob([bytes],{type:'application/octet-stream'});
  const reads=[];
  const file={
    size:original.size,
    arrayBuffer() { throw new Error('不能一次读取整个大文件'); },
    slice(start,end) { reads.push(end-start); return original.slice(start,end); }
  };
  const copy=await copyMediaBlob(file,'audio/wav');
  assert.deepEqual(reads,[chunk,chunk,3]);
  assert.equal(copy.type,'audio/wav');
  assert.equal(copy.size,original.size);
  assert.deepEqual(new Uint8Array(await copy.slice(chunk-1,chunk+2).arrayBuffer()),bytes.slice(chunk-1,chunk+2));
  assert.deepEqual(new Uint8Array(await copy.slice(-4).arrayBuffer()),bytes.slice(-4));
  const small=await copyMediaBlob(new Blob(['片段'],{type:'audio/ogg'}));
  assert.equal(await small.text(),'片段');
  assert.equal(small.type,'audio/ogg');
  await assert.rejects(copyMediaBlob({...file,slice:()=>new Blob([])}),/读取不完整/);
});
