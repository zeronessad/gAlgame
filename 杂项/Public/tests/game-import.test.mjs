import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { GAME_SCHEMA, validateGame, startReplay, advanceReplay, replayNode, unpackGameZip, packGameZip } from '../src/story-graph.js';
import { detectGameEngine, importGame } from '../plugins/galgame-unpacker/unpacker.js';
import { applySaveTimelineState, buildScriptHistory, canRollbackScript, deriveGameLore, extractGameLore, forkGameTimeline, openGameTimeline, replayStep, restoreWorkspaceSnapshot, rollbackScriptTo } from '../src/game-session.js';
import { buildMessages, clearStoryStage, collectActiveWorldEntries, commitTurn, demoTurn, initialState, makeSave, parseTurn, resolveCharacterSprite, restoreSave, rollback } from '../src/engine.js';
import { characterTimelineMemories } from '../src/story-memory.js';
import { classifyMedia, gameMediaRows, mediaReference, parseMediaReference, resolveMediaIssue } from '../src/game-media.js';
import { activeStageSnapshot, addSave, applySceneBackgroundUpdate, detectPlotTurningPoint, rebindSavePackage, resolveSavePackage, saveKind, savedPackageKey, stageTimelineSource } from '../src/story-save.js';
import { XP3_MAGIC, inspectXp3, unpackRpa, unpackXp3 } from '../plugins/galgame-unpacker/game-archives.js';
import { createZip, readZip } from '../src/zip.js';

test('same-package background revisions update the displayed scene and saved replay without overwriting edits', () => {
  const game = {
    id: 'local', manifest: { id: 'demo-scene', entryNodeId: 'start', assets: { day: 'media/bg/day.png', night: 'media/bg/night.png' } },
    graph: { nodes: [{ id: 'start', text: '开门' }, { id: 'end', text: '打烊', bg: 'day' }] },
    replay: { nodeId: 'start', stage: {} },
    timelineWorkflows: [{ nodes: [
      { id: 'start', canonNodeId: 'start', bg: '' },
      { id: 'end', canonNodeId: 'end', bg: 'custom.webp' }
    ] }]
  };
  const story = { gameId: 'local', nodeId: 'start', sourceStage: {}, sourceReplay: structuredClone(game.replay) };
  const other = { story: { gameId: 'another', nodeId: 'start', sourceStage: {} } };
  const before = savedPackageKey(game);
  const state = { games: { local: game }, story, saves: [
    { story: structuredClone(story), package: { key: before } }, other
  ] };
  const revision = { manifest: { ...game.manifest, sceneUpdateBase: before },
    graph: { nodes: [{ id: 'start', text: '开门', bg: 'day' }, { id: 'end', text: '打烊', bg: 'night' }] } };
  const edited = structuredClone(revision);
  edited.graph.nodes[0].text = '其他文本';
  assert.throws(() => applySceneBackgroundUpdate(state, edited), /其他改动/);
  assert.equal(state.story.sourceStage.bg, undefined);
  const result = applySceneBackgroundUpdate(state, revision);
  assert.equal(result.count, 2);
  assert.equal(result.game.id, 'local');
  assert.equal(result.game.replay.stage.bg, 'day');
  assert.equal(state.story.sourceStage.bg, 'day');
  assert.equal(state.saves[0].story.sourceReplay.stage.bg, 'day');
  assert.equal(resolveSavePackage(state.saves[0], state.games), result.game);
  assert.equal(other.story.sourceStage.bg, undefined);
  assert.deepEqual(result.game.timelineWorkflows[0].nodes.map(n => n.bg), ['day', 'custom.webp']);
  assert.equal(applySceneBackgroundUpdate(state, revision).count, 0);
});

const createFiles = pairs => new Map(pairs.map(([path, data]) => [path, new Blob([data])]));
const data = {
  initialFlags: { trust: 0 },
  nodes: [
    { id: 'start', speaker: '澄', text: '这封信是谁写的？', bg: 'room.png', chapter: '车站',
      sprites: [{ characterKey: '澄', expression: '疑惑', src: '澄.png' }], nextNodeId: 'choose' },
    { id: 'choose', speaker: '澄', text: '你想把信交给谁？', choices: [
      { text: '交给澄', targetNodeId: 'a', effects: { trust: 2 } },
      { text: '拿走信', targetNodeId: 'b' }
    ] },
    { id: 'a', speaker: '澄', text: '我等这封信很久了。', endingTitle: '收到信' },
    { id: 'b', text: '末班车离开了车站。', endingTitle: '末班车' }
  ]
};
async function sample() {
  const game = await importGame(createFiles([['script.json', JSON.stringify(data)], ['bg/room.png', 'background'], ['sprites/澄.png', 'sprite']]), { title: '车站的来信' });
  game.id = 'test-game';
  return game;
}
const textAt = (g, c) => replayNode(g, c).text;

test('loading a save keeps later world books and display rules out of its stage without modifying the library', () => {
  const state = initialState();
  Object.assign(state.story, { id: 'show', active: true, title: '时差' });
  Object.assign(state.world, { id: 'world', name: '时差' });
  state.characters = [{ id: 'actor', name: '甲' }];
  const book = (id, value) => ({ id, name: id, parentWorldId: 'world', boundCharacterIds: ['actor'],
    entries: [{ name: id, content: value, keys: [], alwaysOn: true }] });
  state.subWorlds = [book('old', '旧世界资料')];
  state.regexScripts = [{ id: 'regex', findRegex: '台词', replaceString: '旧台词' }];
  state.plugins = [{ id: 'plugin', widgets: [{ id: 'hud', html: '<p>旧组件</p>' }], subWorlds: [book('old-plugin', '旧插件资料')] }];
  const snapshot = makeSave(state, '旧');
  state.subWorlds = [book('new', '新世界资料')];
  state.regexScripts[0].replaceString = '新台词';
  state.plugins[0].widgets[0].html = '<p>新组件</p>';
  const laterPluginBook = book('new-plugin', '新插件资料');
  restoreWorkspaceSnapshot(state, { ...snapshot, kind: 'import' });
  const request = buildMessages(state, '继续', { subWorlds: [laterPluginBook] }).map(message => message.content).join('\n');
  assert.match(request, /旧世界资料/);
  assert.match(request, /旧插件资料/);
  assert.doesNotMatch(request, /新世界资料|新插件资料/);
  assert.equal(state.subWorlds[0].id, 'new');
  const stage = activeStageSnapshot(state);
  assert.equal(stage.renderer.regexScripts[0].replaceString, '旧台词');
  assert.equal(stage.renderer.widgets[0].html, '<p>旧组件</p>');
  assert.equal(stage.allowWidgetScripts, false);
  assert.deepEqual(makeSave(state, '重新保存').presentation.renderer, snapshot.presentation.renderer);
  assert.equal(makeSave(state, '重新保存').presentation.allowWidgetScripts, false);
});

test('stage reset clears live memory and each save restores its own memory and summary cursor', async () => {
  const game = { ...await sample(), timelines: [], exploredNodeIds: [] };
  const state = initialState();
  state.games[game.id] = game;
  openGameTimeline(state, game);
  const legacy = makeSave(state, '空白旧档');
  delete legacy.story.memory;
  state.story.memory = '澄收到了一封信。';
  state.story.memoryCursor = 2;
  const first = makeSave(state, '收信');
  replayStep(state, game);
  state.story.memory = '旅人决定自己保存来信。';
  state.story.memoryCursor = 4;
  const second = makeSave(state, '留下');
  state.saves = [first, second, legacy];

  clearStoryStage(state);
  assert.equal(state.story.memory, '');
  assert.equal(state.story.memoryCursor, undefined);
  assert.equal(state.saves.length, 3);
  restoreWorkspaceSnapshot(state, second);
  assert.equal(state.story.memory, '旅人决定自己保存来信。');
  assert.equal(state.story.memoryCursor, 4);
  restoreWorkspaceSnapshot(state, first);
  assert.equal(state.story.memory, '澄收到了一封信。');
  assert.equal(state.story.memoryCursor, 2);
  restoreWorkspaceSnapshot(state, legacy);
  assert.equal(state.story.memory, '');
  assert.equal(state.story.memoryCursor, undefined);
});

test('repairing missing media keeps old saves readable without accepting different scripts or guessing between copies', async () => {
  const state = initialState();
  const game = await importGame(createFiles([['script.json', JSON.stringify(data)], ['bg/other.png', 'bg']]), { title: '缺图的信' });
  game.id = 'repair';
  state.games[game.id] = game;
  openGameTimeline(state, game);
  replayStep(state, game);
  const old = makeSave(state, '补图前');
  const originalKey = savedPackageKey(game);
  const [bg, sprite] = ['bg', 'portrait'].map(role => Object.keys(game.manifest.mediaIssues).find(id => game.manifest.mediaIssues[id].role === role));
  const other = Object.values(game.manifest.assets)[0];
  game.manifest = resolveMediaIssue(game.manifest, bg, other);
  assert.notEqual(savedPackageKey(game), originalKey, 'installation still distinguishes different media');
  restoreWorkspaceSnapshot(state, old);
  assert.equal(state.story.nodeId, 'choose');
  const half = makeSave(state, '补图中');
  const legacyHalf = structuredClone(half);
  delete legacyHalf.package.sourceKey;
  const added = 'media/other/补传/unique/sprite.png';
  game.manifest = resolveMediaIssue({ ...game.manifest, assets: { ...game.manifest.assets, [added]: added } }, sprite, added);
  const copy = structuredClone({ ...game, id: 'new' });
  state.games = { new: copy };
  for (const save of [old, half, legacyHalf]) {
    restoreWorkspaceSnapshot(state, save);
    assert.equal(state.story.gameId, 'new');
    assert.equal(state.story.sourceStage.bg, bg);
    assert.equal(state.story.choices.length, 2);
  }
  assert.equal(old.package.key, originalKey);
  assert.equal(resolveSavePackage(old, { new: copy, exact: { ...copy, id: 'exact', manifest: {
    ...copy.manifest, assets: { [other]: other } } } }).id, 'exact');
  assert.equal(resolveSavePackage(old, { new: copy, alternate: { ...copy, id: 'alternate',
    manifest: { ...copy.manifest, assets: { ...copy.manifest.assets, [bg]: added } } } }), null);
  const changed = structuredClone(copy);
  changed.graph.nodes[0].text = '另一版剧本';
  assert.equal(resolveSavePackage(half, { new: changed }), null);
  assert.equal(resolveSavePackage(legacyHalf, { new: changed }), null);
  const differentBinding = structuredClone(copy);
  differentBinding.manifest.assets[bg] = other.replace(/\.png$/, '.jpg');
  assert.equal(resolveSavePackage(legacyHalf, { new: differentBinding }), null);
  const unrelated = { ...copy, manifest: { ...copy.manifest, assets: { ...copy.manifest.assets, other: 'media/bg/different.png' } } };
  assert.equal(resolveSavePackage(old, { new: unrelated }), null);
});

test('旧版补图存档按上传次序校验，支持空素材库和中文路径', () => {
  const game = { id: 'g', graph: { nodes: [{ id: 'a', bg: 'media-ref-2' }] },
    manifest: { entryNodeId: 'a', assets: {}, mediaIssues: {
      'media-ref-1': { role: 'bg' }, 'media-ref-2': { role: 'bg' }
    } } };
  const upload = (id, name) => {
    const path = 'media/other/补传/示例/' + name + '.png';
    game.manifest = resolveMediaIssue({ ...game.manifest, assets: { ...game.manifest.assets, [path]: path } }, id, path);
  };
  upload('media-ref-2', '雨夜');
  delete game.manifest.repairedMediaIds;
  const save = { story: { gameId: game.id }, package: { key: savedPackageKey(game) } };
  upload('media-ref-1', '清晨');
  assert.equal(resolveSavePackage(save, { g: game }), game);
  const other = structuredClone(game);
  other.graph.nodes[0].bg = 'media-ref-1';
  assert.equal(resolveSavePackage(save, { g: other }), null);
});

test('restores the original scene and its choices when the same package was reimported', async () => {
  const game = { ...await sample(), timelines: [], exploredNodeIds: [] };
  const state = initialState();
  state.games[game.id] = game;
  openGameTimeline(state, game);
  replayStep(state, game);
  replayStep(state, game, 0);
  state.characters[0].portrait = mediaReference(game.id, 'media/sprites/澄.png');
  state.characters[0].cover = state.characters[0].portrait;
  state.world.cover = mediaReference(game.id, 'media/bg/站台.png');
  for (const kind of ['image', 'tts', 'decision']) {
    state.characters[0][kind + 'WorkflowId'] = `pack-${game.id}-actor-${kind}`;
  }
  state.story.player.cover = mediaReference('other', 'media/bg/player.png');
  state.story.player.ttsWorkflowId = 'personal-voice';
  const snapshot = makeSave(state, '收信路线');
  const replacement = { ...await sample(), id: 'reimported', timelines: [], exploredNodeIds: [] };
  state.games = { [replacement.id]: replacement };
  restoreWorkspaceSnapshot(state, snapshot);
  const staged = () => stageTimelineSource(state, replacement, 'game');
  assert.equal(state.story.gameId, replacement.id);
  assert.equal(state.story.id, replacement.id);
  assert.equal(state.story.line.text, '我等这封信很久了。');
  assert.deepEqual(staged().replay.path, ['start', 'choose', 'a']);
  assert.equal(state.story.flags.trust, 2);
  assert.equal(state.story.sourceStage.bg, game.graph.nodes[0].bg);
  assert.equal(state.characters[0].portrait, mediaReference(replacement.id, 'media/sprites/澄.png'));
  assert.equal(state.characters[0].cover, state.characters[0].portrait);
  assert.equal(state.world.cover, mediaReference(replacement.id, 'media/bg/站台.png'));
  assert.equal(snapshot.world.cover, mediaReference(game.id, 'media/bg/站台.png'));
  for (const kind of ['image', 'tts', 'decision']) {
    assert.equal(state.characters[0][kind + 'WorkflowId'], `pack-${replacement.id}-actor-${kind}`);
    assert.equal(snapshot.characters[0][kind + 'WorkflowId'], `pack-${game.id}-actor-${kind}`);
  }
  assert.equal(state.story.player.cover, mediaReference('other', 'media/bg/player.png'));
  assert.equal(state.story.player.ttsWorkflowId, 'personal-voice');
  assert.equal(snapshot.story.gameId, game.id);
  assert.equal(staged().replayHistory.at(-1).nodeId, 'choose');

  const legacy = { ...snapshot, story: { ...snapshot.story, sourceReplay: undefined } };
  delete legacy.package;
  restoreWorkspaceSnapshot(state, legacy);
  assert.deepEqual(state.story.sourceReplay.path, ['start', 'choose', 'a']);
  assert.equal(state.story.flags.trust, 2);

  const earlier = { ...legacy, story: { ...legacy.story, nodeId: 'choose', line: { text: '你想把信交给谁？' } } };
  staged().replayHistory.push(staged().replay);
  restoreWorkspaceSnapshot(state, earlier);
  assert.deepEqual(state.story.sourceReplay.path, ['start', 'choose']);
  assert.ok(staged().replayHistory.every(previous => previous.path.length < 2));
  assert.ok(replayStep(state, staged(), 1));
  assert.equal(state.story.nodeId, 'b');
  assert.equal(state.story.flags.trust, 0);
});

test('restores a reimported AI timeline and its saved role memories without changing an unrelated timeline', async () => {
  const game = { ...await sample(), timelines: [], exploredNodeIds: [] };
  const state = initialState();
  state.games[game.id] = game;
  openGameTimeline(state, game);
  forkGameTimeline(state, game, { id: 'ai-branch', name: '车站重逢', instruction: '留下来', nodeId: 'start' });
  commitTurn(state, parseTurn('{"speaker":"澄","text":"我会记得这封信。"}'), '继续');
  const snapshot = makeSave(state, '车站');
  const replacement = { ...await sample(), id: 'second-import', timelines: [], exploredNodeIds: [] };
  state.games = { [replacement.id]: replacement };
  restoreWorkspaceSnapshot(state, snapshot);
  assert.equal(state.story.timelineId, 'ai-branch');
  assert.equal(state.story.gameId, replacement.id);
  assert.equal(state.story.checkpoints[0].gameId, replacement.id);
  const staged = stageTimelineSource(state, replacement, 'game');
  assert.deepEqual(staged.timelines.map(timeline => timeline.id), ['ai-branch']);
  assert.deepEqual(replacement.timelines, []);
  assert.match(characterTimelineMemories(state, state.characters[0]).at(-1).text, /记得这封信/);
  openGameTimeline(state, staged, 'ai-branch');
  assert.equal(state.story.line.text, '我会记得这封信。');
  const current = state.story;
  const changed = { ...replacement, id: 'other-version', manifest: { ...replacement.manifest, initialFlags: { trust: 5 } } };
  state.games = { [changed.id]: changed };
  assert.throws(() => restoreWorkspaceSnapshot(state, snapshot), /同版本 ZIP/);
  assert.equal(state.story, current);
});

test('only rotates automatic snapshots and keeps snapshots from separate standalone stories', () => {
  const save = (id, label, kind, storyId = id) => ({ id, label, kind, story: { id: storyId } });
  const records = [save('legacy', '旧档'), save('renamed', '分歧前', 'auto', 'one'), save('other', '自动存档', undefined, 'two'),
    ...Array.from({ length: 32 }, (_, i) => save(`auto-${i}`, '自动存档')),
    ...Array.from({ length: 35 }, (_, i) => save(`manual-${i}`, '手动存档'))];
  const updated = addSave(records, save('latest', '自动存档', 'auto', 'one'));
  assert.equal(updated[0].id, 'latest');
  assert.ok(!updated.some(save => save.id === 'renamed'));
  assert.ok(updated.some(save => save.id === 'other'));
  // The budget is per story: other stories never evict this one, and manual saves are untouched.
  assert.equal(updated.filter(save => saveKind(save) === 'auto').length, 34);
  assert.equal(updated.filter(save => saveKind(save) === 'manual').length, 36);
  const crowded = Array.from({ length: 40 }, (_, i) => ({ ...save(`one-${i}`, '自动快照', 'auto', 'one'), turningKey: `k-${i}` }));
  const trimmed = addSave(crowded, { ...save('fresh', '自动快照', 'auto', 'one'), turningKey: 'k-fresh' });
  assert.equal(trimmed[0].id, 'fresh');
  assert.equal(trimmed.filter(save => saveKind(save) === 'auto').length, 30);
  assert.ok(trimmed.some(save => save.id === 'one-28'));
  assert.ok(!trimmed.some(save => save.id === 'one-29'));
});

test('a keyed automatic snapshot never wipes unkeyed or differently keyed snapshots of the same story', () => {
  const save = (id, turningKey, storyId = 'one') => ({ id, kind: 'auto', label: '自动快照', story: { id: storyId }, ...(turningKey ? { turningKey } : {}) });
  const records = [save('generic'), save('hub', 'script-hub:n1'), save('fork', 'fork-start:tl-1')];
  const updated = addSave(records, save('ending', 'script-end:e1'));
  // Only the same turning slot is replaced, so all three earlier snapshots stay.
  assert.deepEqual(updated.map(item => item.id), ['ending', 'generic', 'hub', 'fork']);
  const replaced = addSave(updated, save('hub-again', 'script-hub:n1'));
  assert.deepEqual(replaced.map(item => item.id), ['hub-again', 'ending', 'generic', 'fork']);
});

function rpa(version, malicious = false) {
  const script = Buffer.from('label start:\n    "Archive line."\n');
  const size = version === 3 ? 34 : 25;
  const indexOffset = size + script.length;
  const key = version === 3 ? 0xdeadbeef : 0;
  const header = Buffer.from(`RPA-${version}.0 ${indexOffset.toString(16).padStart(16, '0')}${version === 3 ? ' deadbeef' : ''}\n`);
  assert.equal(header.length, size);
  const position = Buffer.alloc(5, 0x4a); position.writeInt32LE(size ^ key, 1);
  const count = Buffer.alloc(5, 0x4a); count.writeInt32LE(script.length ^ key, 1);
  const index = Buffer.concat([Buffer.from([0x80, 4, 0x7d, 0x8c, 10]), Buffer.from('script.rpy'), Buffer.from([0x5d]), position, count, Buffer.from([0x86, 0x61, 0x73, 0x2e])]);
  return Buffer.concat([header, script, deflateSync(malicious ? Buffer.from('cos\nsystem\n.') : index)]);
}

function xp3(protectedEntry = false, { extraTag = '', chained = false } = {}) {
  const script = Buffer.from('*start|Station\nOriginal line.[p]\n[link target=*end]Continue[endlink][s]\n*end\nEnding.[p]');
  const name = Buffer.from('first.ks', 'utf16le');
  const compressed = deflateSync(script);
  const header = Buffer.alloc(19);
  header.set(XP3_MAGIC);
  header.writeBigUInt64LE(BigInt(header.length + compressed.length), 11);
  function chunk(name, value) {
    const tag = Buffer.alloc(12);
    tag.write(name);
    tag.writeBigUInt64LE(BigInt(value.length), 4);
    return Buffer.concat([tag, value]);
  }
  const info = Buffer.alloc(22 + name.length);
  info.writeUInt32LE(protectedEntry ? 0x80000000 : 0);
  info.writeBigUInt64LE(BigInt(script.length), 4);
  info.writeBigUInt64LE(BigInt(compressed.length), 12);
  info.writeUInt16LE(name.length / 2, 20);
  info.set(name, 22);
  const segm = Buffer.alloc(28);
  segm.writeUInt32LE(1);
  segm.writeBigUInt64LE(19n, 4);
  segm.writeBigUInt64LE(BigInt(script.length), 12);
  segm.writeBigUInt64LE(BigInt(compressed.length), 20);
  const entries = chunk('File', Buffer.concat([chunk('info', info), chunk('segm', segm)]));
  const extra = extraTag ? chunk(extraTag, Buffer.from('fixture')) : Buffer.alloc(0);
  const index = chained ? entries : Buffer.concat([extra, entries]);
  const packedIndex = deflateSync(index);
  const indexHeader = Buffer.alloc(17);
  indexHeader[0] = 1;
  indexHeader.writeBigUInt64LE(BigInt(packedIndex.length), 1);
  indexHeader.writeBigUInt64LE(BigInt(index.length), 9);
  if (!chained) return Buffer.concat([header, compressed, indexHeader, packedIndex]);
  const firstIndex = Buffer.alloc(9);
  firstIndex[0] = 0x80;
  firstIndex.writeBigUInt64LE(BigInt(extra.length), 1);
  const next = Buffer.alloc(8);
  next.writeBigUInt64LE(BigInt(header.length + compressed.length + firstIndex.length + extra.length + next.length));
  return Buffer.concat([header, compressed, firstIndex, extra, next, indexHeader, packedIndex]);
}

test('detects format from magic, directory structure, names and standard manifest', async () => {
  for (const [files, engine] of [
    [[['data.bin', rpa(3)]], 'renpy'],
    [[['data.bin', xp3()]], 'kag'],
    [[['game/dialogue.rpyc', '']], 'renpy'],
    [[['folder/data.ast', '']], 'artemis'],
    [[['folder/data.arc', '']], 'bgi'],
    [[['folder/data.int', '']], 'catsystem2'],
    [[['folder/0.txt', '']], 'onscripter'],
    [[['folder/manifest.json', '{"schema":"galgame-game/1"}']], 'standard']
  ]) assert.equal((await detectGameEngine(createFiles(files))).engine, engine);
});

test('reads both RPA versions and rejects executable pickle instructions', async () => {
  for (const version of [2, 3]) {
    const files = await unpackRpa(rpa(version));
    assert.match(await files.get('script.rpy').text(), /Archive line/);
    const game = await importGame(createFiles([['renamed.data', rpa(version)]]));
    assert.equal(textAt(game, startReplay(game)), 'Archive line.');
  }
  await assert.rejects(unpackRpa(rpa(3, true)), /不支持/);
});

test('reads compressed XP3 index and scripts and rejects protected entries', async () => {
  const game = await importGame(createFiles([['game.xp3', xp3()]]));
  const opening = startReplay(game);
  assert.equal(textAt(game, opening), 'Original line.');
  const choice = advanceReplay(game, opening);
  assert.equal(replayNode(game, choice).choices[0].text, 'Continue');
  assert.equal(textAt(game, advanceReplay(game, choice, 0)), 'Ending.');
  await assert.rejects(unpackXp3(xp3(true)), /受保护/);
});

test('reports extension chunks in chained XP3 indexes and reads the standard entries', async () => {
  const sample = new Blob([xp3(false, { extraTag: 'Ext1', chained: true })]);
  const { entries, protectedEntries, extraIndexChunks } = await inspectXp3(sample);
  assert.deepEqual({ entries, protectedEntries, extraIndexChunks }, { entries: 1, protectedEntries: 0, extraIndexChunks: ['Ext1'] });
  assert.match(await (await unpackXp3(sample)).get('first.ks').text(), /Original line/);
});

test('preflights XP3 from index slices and keeps valid scripts and media when another archive is protected', async () => {
  const bytes = xp3(true);
  const indexOffset = Number(bytes.readBigUInt64LE(11));
  class IndexOnlyBlob extends Blob {
    slice(start, end) {
      assert.ok(end <= 19 || start >= indexOffset, 'preflight must not read entry payloads');
      return super.slice(start, end);
    }
  }
  const stats = await inspectXp3(new IndexOnlyBlob([bytes]));
  assert.equal(stats.entries, 1);
  assert.equal(stats.protectedEntries, 1);
  assert.equal(stats.exceedsLimit, false);
  await assert.rejects(unpackXp3(new Blob([xp3()]), { maxBytes: 1 }), /展开体积/);

  const files = createFiles([['01-protected.xp3', bytes], ['02-open.xp3', xp3()], ['bg/station.png', 'background']]);
  const log = [];
  const game = await importGame(files, { log: line => log.push(line) });
  assert.match(log.join('\n'), /跳过 01-protected\.xp3.*受保护/);
  assert.equal(textAt(game, startReplay(game)), 'Original line.');
  const mediaPath = Object.keys(game.manifest.mediaCatalog).find(path => game.manifest.mediaCatalog[path].source === 'bg/station.png');
  assert.ok(mediaPath);
  assert.equal(await game.media.get(mediaPath).text(), 'background');
  await assert.rejects(importGame(new Map([['01-protected.xp3', new Blob([bytes])]])), /01-protected\.xp3.*受保护/);
});

test('desktop XP3 mode reports protected archives and returns a playable ZIP without external tools', async () => {
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { unpackDesktop } = await import('../plugins/galgame-unpacker/desktop-unpack.mjs');
  const source = await mkdtemp(join(tmpdir(), 'galgame-xp3-test-'));
  try {
    await writeFile(join(source, 'protected.xp3'), xp3(true));
    await writeFile(join(source, 'standard.xp3'), xp3());
    await writeFile(join(source, 'station.png'), 'background');
    const args = { tool: 'xp3', authorized: true, source };
    const external = () => assert.fail('the built-in reader must not run external tools');
    const { reports } = await unpackDesktop({ ...args, preview: true }, undefined, external);
    assert.deepEqual(reports.map(({ name, protectedEntries }) => [name, protectedEntries]).sort(), [['protected.xp3', 1], ['standard.xp3', 0]]);
    const { bytes, log } = await unpackDesktop(args, undefined, external);
    const game = await unpackGameZip(bytes);
    assert.match(log.join('\n'), /跳过 protected\.xp3/);
    assert.equal(textAt(game, startReplay(game)), 'Original line.');
    assert.ok(Object.values(game.manifest.mediaCatalog).some(item => item.source === 'station.png'));
  } finally {
    await rm(source, { recursive: true, force: true });
  }
});

test('preserves indentation, menu conditions, assignments, display commands and call/return', async () => {
  const script = `define a = Character("Ada")
default trust = 0
image room = "images/room.png"
label start:
    scene room
    a "At the station."
    call greeting
    menu:
        "Earn trust":
            $ trust += 7
        "Leave now" if trust > 0:
            jump leave
    if trust >= 7:
        a "Good ending."
    else:
        "Try again."
    return
label greeting:
    "Welcome."
    return
label leave:
    "Goodbye."
    return
`;
  const game = await importGame(createFiles([['game/script.rpy', script], ['game/images/room.png', 'image']]), { root: 'game' });
  let cursor = startReplay(game);
  assert.equal(replayNode(game, cursor).speaker, 'Ada');
  assert.match(cursor.stage.bg, /room.png$/);
  cursor = advanceReplay(game, cursor);
  assert.equal(textAt(game, cursor), 'Welcome.');
  cursor = advanceReplay(game, cursor);
  assert.equal(advanceReplay(game, cursor, 1), null);
  cursor = advanceReplay(game, cursor, 0);
  assert.equal(textAt(game, cursor), 'Good ending.');
  assert.equal(cursor.flags.trust, 7);
  assert.equal(replayNode(game, advanceReplay(game, cursor)).endingTitle, '原作终幕');
});

test('uses manual adapter and Shift-JIS decoding', async () => {
  const script = Buffer.concat([Buffer.from('*start\n'), Buffer.from([0x82, 0xa0]), Buffer.from('[p]')]);
  const game = await importGame(createFiles([['0.txt', ''], ['first.ks', script]]), { engine: 'kag', encoding: 'shift_jis' });
  assert.equal(textAt(game, startReplay(game)), 'あ');
});

test('game ZIP media, lore and branch metadata survive serialization', async () => {
  const game = await sample();
  game.lore = deriveGameLore(game);
  game.timeline = { branches: [{ name: '分叉' }] };
  const unpacked = await unpackGameZip(await packGameZip(game));
  assert.deepEqual(unpacked.manifest, game.manifest);
  assert.deepEqual(unpacked.timeline, game.timeline);
  assert.equal(await unpacked.media.get('media/bg/bg/room.png').text(), 'background');
  assert.equal(unpacked.lore.characters[0].name, '澄');
  assert.equal(textAt(unpacked, startReplay(unpacked)), data.nodes[0].text);
});

test('heuristic lore supplies flags, cards, variants and character-bound subworlds', async () => {
  const lore = await extractGameLore(await sample());
  assert.equal(lore.world.initialFlags.trust, 0);
  assert.match(lore.characters[0].mes_example, /交给谁/);
  assert.equal(lore.characters[0].expressions[0].name, '疑惑');
  assert.equal(lore.subworlds[0].parentWorldId, lore.world.id);
  assert.deepEqual(lore.subworlds[0].boundCharacterIds, [lore.characters[0].id]);
});

test('AI extraction resumes from the persisted chunk after a model error', async () => {
  const game = await sample();
  game.graph.nodes[0].text = '甲'.repeat(3500);
  game.graph.nodes[1].text = '乙'.repeat(3500);
  game.graph.nodes[2].text = '丙'.repeat(3500);
  const response = JSON.stringify({ summary: '信件是车站的线索', characters: [{ name: '澄', description: '语气克制' }], entries: [] });
  let calls = 0;
  await assert.rejects(extractGameLore(game, { generate: async () => {
    if (++calls === 2) throw new Error('网络中断');
    return response;
  } }), /网络中断/);
  assert.equal(game.extraction.next, 1);
  const resumed = [];
  const lore = await extractGameLore(game, { generate: async messages => { resumed.push(messages[1].content); return response; } });
  assert.equal(resumed.length, 1);
  assert.match(resumed[0], /丙/);
  assert.match(lore.world.extractionSummary, /信件/);
  assert.doesNotMatch(lore.world.background, /信件/);
  assert.match(lore.characters[0].personality, /语气克制/);
});

test('replay and two AI timelines have isolated choice effects, dialogue, rollback and progress', async () => {
  const game = { ...await sample(), timelines: [], exploredNodeIds: [] };
  const state = initialState();
  state.games = { [game.id]: game };
  openGameTimeline(state, game);
  assert.ok(replayStep(state, game));
  assert.equal(state.story.choices.length, 2);
  assert.ok(replayStep(state, game, 0));
  assert.equal(state.story.flags.trust, 2);
  forkGameTimeline(state, game, { id: 'one', name: '未来信物', instruction: '打开未来的信', nodeId: 'choose' });
  assert.equal(state.story.mode, 'hijack');
  assert.equal(state.story.flags.trust, 0);
  assert.match(buildMessages(state, '继续')[0].content, /打开未来的信/);
  assert.match(buildMessages(state, '继续')[0].content, /这封信是谁写的/);
  commitTurn(state, demoTurn(state, '打开未来的信'), '打开未来的信');
  const generated = state.story.line.text;
  openGameTimeline(state, game);
  assert.equal(state.story.nodeId, 'a');
  forkGameTimeline(state, game, { id: 'two', name: '赶上列车', instruction: '登上列车', nodeId: 'b' });
  assert.equal(state.story.nodeId, 'b');
  openGameTimeline(state, game, 'one');
  assert.equal(state.story.line.text, generated);
  assert.ok(rollback(state));
  assert.equal(state.story.nodeId, 'choose');
  openGameTimeline(state, game, 'two');
  assert.equal(state.story.fork.instruction, '登上列车');
});

test('replays the basic numbered plaintext format with a labeled choice', async () => {
  const game = await importGame(createFiles([['0.txt', '*define\ngame\n*start\n入口@\nselect "去海边",*sea,"回家",*home\n*sea\n到了海边。\\\nend\n*home\n到家了。\\\nend']]));
  const start = startReplay(game);
  assert.equal(textAt(game, start), '入口');
  const menu = advanceReplay(game, start);
  assert.equal(textAt(game, advanceReplay(game, menu, 1)), '到家了。');
});

test('role memories follow the actual route before a merge, and branch-only facts rewind and survive a save', () => {
  const nodes = [
    { id: 'start', speaker: '澄', text: '共同过去', choices: [{ text: '向左', targetNodeId: 'left' }, { text: '向右', targetNodeId: 'right' }] },
    { id: 'left', speaker: '澄', text: '左线经历', nextNodeId: 'merge' },
    { id: 'right', speaker: '澄', text: '右线经历', nextNodeId: 'merge' },
    { id: 'merge', speaker: '和', text: '两条路线汇合', nextNodeId: 'future' },
    { id: 'future', speaker: '澄', text: '原作未来' }
  ];
  const state = initialState();
  const actor = { id: 'a', name: '澄' };
  const witness = { id: 'b', name: '和' };
  const entry = (name, unlock) => ({ id: name, name, content: name, keys: [], alwaysOn: true, unlock });
  const entries = [
    entry('左线知识', { nodeId: 'left' }), entry('右线知识', { nodeId: 'right' }),
    entry('未来才知道', { nodeId: 'future' }), entry('分叉一限定知识', { timelineId: 'fork-a', turn: 1 })
  ];
  const lore = { world: { ...state.world, id: 'world', name: '世界' }, characters: [actor, witness],
    subworlds: [{ id: 'book', name: '澄的视角', parentWorldId: 'world', boundCharacterIds: ['a'], entries }] };
  const game = { ...validateGame({ schema: GAME_SCHEMA, title: '测试', entryNodeId: 'start' }, { nodes }), id: 'game',
    timelines: [], exploredNodeIds: [], lore };
  state.games.game = game;
  openGameTimeline(state, game);
  const visible = (s = state) => collectActiveWorldEntries(s).map(e => e.name);
  assert.deepEqual(visible(), []);
  assert.ok(replayStep(state, game, 1));
  assert.ok(replayStep(state, game));
  assert.ok(replayStep(state, game));
  assert.deepEqual(visible(), ['右线知识', '未来才知道']);
  game.replayHistory = [];
  forkGameTimeline(state, game, { id: 'fork-a', name: '分叉一', instruction: '从这里接管', nodeId: 'merge' });
  assert.deepEqual(state.story.fork.sourcePath, ['start', 'right', 'merge']);
  assert.deepEqual(visible(), ['右线知识']);
  const prompt = buildMessages(state, '@澄 继续')[0].content;
  assert.match(prompt, /右线经历/);
  assert.doesNotMatch(prompt, /左线经历|原作未来|未来才知道|分叉一限定知识/);
  commitTurn(state, parseTurn('{"speaker":"澄","text":"分叉一见到灯塔","witnesses":["b","unknown"]}'), '继续');
  assert.deepEqual(visible(), ['右线知识', '分叉一限定知识']);
  assert.match(characterTimelineMemories(state, witness).at(-1).text, /灯塔/);
  const snapshot = makeSave(state, '分叉一');
  const restored = initialState();
  restored.games.game = game;
  restoreSave(restored, snapshot);
  assert.deepEqual(visible(restored), ['右线知识', '分叉一限定知识']);
  assert.match(characterTimelineMemories(restored, actor).at(-1).text, /灯塔/);
  assert.ok(rollback(restored));
  assert.deepEqual(visible(restored), ['右线知识']);
  assert.doesNotMatch(buildMessages(restored, '继续')[0].content, /灯塔/);
  forkGameTimeline(state, game, { id: 'fork-b', name: '分叉二', instruction: '另一种选择', nodeId: 'merge' });
  commitTurn(state, parseTurn('{"speaker":"和","text":"分叉二抵达车站"}'), '继续');
  assert.deepEqual(visible(), ['右线知识']);
  assert.doesNotMatch(buildMessages(state, '继续')[0].content, /灯塔|分叉一限定知识/);
  openGameTimeline(state, game, 'fork-a');
  assert.match(characterTimelineMemories(state, actor).at(-1).text, /灯塔/);
  assert.doesNotMatch(buildMessages(state, '继续')[0].content, /分叉二抵达车站/);
});

test('supports Blob-backed ZIP read and write', async () => {
  const game = await sample();
  const zip = await packGameZip(game, { asBlob: true });
  assert.equal(zip.type, 'application/zip');
  const roundtrip = await unpackGameZip(zip);
  assert.equal(await roundtrip.media.get('media/bg/bg/room.png').text(), 'background');
});

test('reads and verifies large ZIP assets with older Blob stream APIs', async () => {
  const asset = new Uint8Array(4 * 1024 * 1024 + 1);
  asset[asset.length - 1] = 42;
  const script = '场景对白\n'.repeat(100);
  const zip = await createZip({ 'media/asset.bin': new Blob([asset]), 'script.txt': script }, { asBlob: true });
  const stream = Object.getOwnPropertyDescriptor(Blob.prototype, 'stream');
  const dataOffset = 30 + 'media/asset.bin'.length;
  const damaged = new Blob([
    zip.slice(0, dataOffset + asset.length - 1),
    Uint8Array.of(43),
    zip.slice(dataOffset + asset.length)
  ]);

  try {
    for (const legacyStream of [function () {
      const source = stream.value.call(this);
      return { getReader: source.getReader.bind(source), pipeThrough: source.pipeThrough.bind(source) };
    }, undefined]) {
      Object.defineProperty(Blob.prototype, 'stream', { ...stream, value: legacyStream });
      const files = await readZip(zip, { asBlobs: true });
      assert.equal(files['media/asset.bin'].size, asset.length);
      assert.equal(await files['script.txt'].text(), script);
      await assert.rejects(readZip(damaged, { asBlobs: true }), /ZIP 文件校验失败/);
    }
  } finally {
    Object.defineProperty(Blob.prototype, 'stream', stream);
  }
});

test('desktop archive bridge stages source data, runs fixed adapters and returns playable standard ZIP', async () => {
  const { mkdtemp, mkdir, readFile, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { default: path } = await import('node:path');
  const { unpackDesktop } = await import('../plugins/galgame-unpacker/desktop-unpack.mjs');
  const dir = await mkdtemp(path.join(tmpdir(), 'galgame-test-'));
  try {
    const source = path.join(dir, 'sample');
    const arc = path.join(dir, 'arc_unpacker.exe');
    const script = path.join(dir, 'VNTextPatch.exe');
    const converter = path.join(dir, 'ffmpeg.exe');
    await mkdir(source);
    for (const file of [arc, script, converter]) await writeFile(file, '');
    await writeFile(path.join(source, 'story.arc'), 'source archive bytes');
    await assert.rejects(unpackDesktop({ source, tool: 'archive' }), /授权/);
    const calls = [];
    const result = await unpackDesktop({ source, tool: 'archive', toolPath: arc, scriptTool: 'scripts', scriptToolPath: script, converterPath: converter, authorized: true, engine: 'structured' }, undefined, async (file, args, options) => {
      calls.push(file);
      assert.equal(options.shell, false);
      if (file === arc) {
        assert.equal(await readFile(args[0], 'utf8'), 'source archive bytes');
        assert.notEqual(args[0], path.join(source, 'story.arc'));
        await writeFile(path.join(options.cwd, 'room.bmp'), 'bitmap');
      } else if (file === script) {
        assert.equal(args[0], 'extractlocal');
        await writeFile(path.join(args[2], 'story.json'), JSON.stringify([{ text: '桌面转换后的台词', bg: 'room.bmp' }]));
      } else {
        assert.equal(args[0], '-nostdin');
        await writeFile(args.at(-1), 'converted');
      }
    });
    assert.deepEqual(calls, [arc, script, converter]);
    const game = await unpackGameZip(result.bytes);
    assert.equal(textAt(game, startReplay(game)), '桌面转换后的台词');
    assert.equal(game.media.size, 1);
    assert.equal(await readFile(path.join(source, 'story.arc'), 'utf8'), 'source archive bytes');
  } finally {
    if (path.dirname(dir) === path.resolve(tmpdir()) && path.basename(dir).startsWith('galgame-test-')) await rm(dir, { recursive: true, force: true });
  }
});

const mediaEntries = data => new Map(Object.entries(data).map(([name, value]) => [name, new Blob([typeof value === 'string' ? value : JSON.stringify(value)])]));

test('indexes unreferenced media, assigns script roles and associates folder variants without a model', async () => {
  const game = await importGame(mediaEntries({
    'script.json': [{ text: '你好', speaker: '澄', bg: 'room.png', bgm: 'main.ogg', sfx: 'click.ogg', voice: 'first.ogg',
      sprites: [{ characterKey: '澄', expression: '微笑', action: '招手', src: 'dialogue.png' }] }],
    'bg/room.png': 'room', 'music/main.ogg': 'music', 'se/click.ogg': 'click',
    'voice/first.ogg': 'voice', 'stand/dialogue.png': 'main',
    'sprites/澄/哭泣.png': 'cry', 'sprites/澄/差分/微笑.png': 'smile',
    'cg/event.png': 'cg', 'se/unused.ogg': 'other se', 'photo.jpeg': 'photo', 'old/data.tlg': 'raw'
  }));
  assert.equal(game.media.size, 10);
  const rows = new Map(gameMediaRows(game).map(row => [row.source, row]));
  assert.deepEqual(rows.get('cg/event.png').roles, ['cg']);
  assert.deepEqual(rows.get('se/unused.ogg').roles, ['sfx']);
  assert.equal(rows.has('old/data.tlg'), false);
  assert.deepEqual(rows.get('photo.jpeg').roles, ['image']);
  assert.deepEqual(rows.get('voice/first.ogg').roles, ['voice']);
  const { characters: [character] } = deriveGameLore({ ...game, id: 'gallery' });
  assert.equal(character.expressions.length, 3);
  assert.equal(new Set(character.expressions.map(v => v.image)).size, 3);
  assert.match(resolveCharacterSprite(character, { mood: '哭泣' }).src, /哭泣\.png$/);
  assert.match(resolveCharacterSprite(character, { action: '招手' }).src, /dialogue\.png$/);
});

test('defers ambiguous or differently qualified references and persists explicit binding in game ZIP', async () => {
  const game = await importGame(mediaEntries({
    'script.json': [{ text: '开场', bg: 'room.png', bgm: 'music/unused.wav' }],
    'one/room.png': 'one', 'two/room.png': 'two', 'sound/unused.ogg': 'other audio'
  }));
  const bg = game.graph.nodes[0].bg;
  const bgm = game.graph.nodes[0].bgm;
  assert.equal(Object.hasOwn(game.manifest.assets, bg), false);
  assert.equal(Object.hasOwn(game.manifest.assets, bgm), false);
  assert.deepEqual(game.manifest.mediaIssues[bg].candidates.length, 2);
  await assert.rejects(async () => resolveMediaIssue(game.manifest, bg, game.manifest.mediaIssues[bgm].candidates[0]), /不能用于/);
  const selected = game.manifest.mediaIssues[bg].candidates[1];
  game.manifest = resolveMediaIssue(game.manifest, bg, selected);
  const restored = await unpackGameZip(await packGameZip(game));
  assert.equal(restored.manifest.assets[startReplay(restored).stage.bg], selected);
  assert.equal(await restored.media.get(selected).text(), 'two');
  assert.equal(Object.hasOwn(restored.manifest.mediaIssues, bg), false);
  assert.equal(Object.hasOwn(restored.manifest.mediaIssues, bgm), true);
});

test('honors exact relative paths and includes unindexed ZIP members', async () => {
  const raw = await importGame(mediaEntries({
    'chapter/script.json': [{ text: '分场', bg: './room.png' }, { text: '上一层', bg: '../bg/parent.png' }, { text: '缺少相对文件', bg: './missing.png' }],
    'room.png': 'root', 'chapter/room.png': 'local', 'bg/parent.png': 'parent', 'missing.png': 'wrong directory'
  }));
  assert.equal(await raw.media.get(raw.graph.nodes[0].bg).text(), 'local');
  assert.equal(await raw.media.get(raw.graph.nodes[1].bg).text(), 'parent');
  assert.ok(Object.hasOwn(raw.manifest.mediaIssues, raw.graph.nodes[2].bg));
  const packed = await createZip({
    'manifest.json': '{"schema":"galgame-game/1","title":"历史包","entryNodeId":"first"}',
    'script/graph.json': '{"nodes":[{"id":"first","text":"开场"}]}',
    'media/bg/unused.png': 'unindexed'
  });
  const legacy = await unpackGameZip(packed);
  assert.equal(await legacy.media.get('media/bg/unused.png').text(), 'unindexed');
  assert.deepEqual(gameMediaRows(legacy)[0].roles, ['bg']);
});

test('persists script-free classification by reference and preserves all blobs in ZIP', async () => {
  const game = await importGame(mediaEntries({ 'script.json': [{ text: '开场' }], 'audio/song.ogg': 'song', 'other/a.png': 'a' }));
  const track = gameMediaRows(game).find(row => row.source.endsWith('song.ogg'));
  const ref = mediaReference('test:source', track.path);
  assert.deepEqual(parseMediaReference(ref), { gameId: 'test:source', path: track.path });
  game.manifest = classifyMedia(game.manifest, track.path, 'bgm');
  game.manifest.mediaCatalog[track.path].displayName = '背景音乐001.ogg';
  assert.throws(() => classifyMedia(game.manifest, track.path, 'bg'), /不匹配/);
  const roundtrip = await unpackGameZip(await packGameZip(game));
  const restoredTrack = gameMediaRows(roundtrip).find(row => row.path === track.path);
  assert.deepEqual(restoredTrack.roles, ['bgm']);
  assert.equal(restoredTrack.name, '背景音乐001.ogg');
  assert.equal(restoredTrack.source, 'audio/song.ogg');
  assert.equal(roundtrip.media.size, 2);
});

test('retains a media-only directory or archive without requiring an executable script', async () => {
  const game = await importGame(mediaEntries({ 'cg/CG.png': 'image', 'voice/unused.ogg': 'voice' }));
  assert.equal(game.manifest.assetOnly, true);
  assert.equal((await unpackGameZip(await packGameZip(game))).media.size, 2);
});

test('builds script dialogue history and rolls back selectively across multiple nodes even without cached replayHistory', async () => {
  const game = { ...await sample(), timelines: [], exploredNodeIds: [] };
  const state = initialState();
  state.games[game.id] = game;
  openGameTimeline(state, game);

  assert.equal(canRollbackScript(game), false);
  assert.equal(buildScriptHistory(game).length, 1);

  assert.equal(replayStep(state, game), true);
  assert.equal(replayStep(state, game, 0), true);
  assert.equal(state.story.nodeId, 'a');
  assert.equal(state.story.flags.trust, 2);
  assert.equal(canRollbackScript(game), true);

  const history = buildScriptHistory(game);
  assert.deepEqual(history.map(h => h.nodeId), ['start', 'choose', 'a']);
  assert.equal(history[1].chosenText, '交给澄');
  assert.equal(history[2].isCurrent, true);

  // Selective rollback jumping back 2 steps to 'start'
  assert.equal(rollbackScriptTo(state, game, history[0].pathIndex), true);
  assert.equal(state.story.nodeId, 'start');
  assert.equal(state.story.line.text, '这封信是谁写的？');
  assert.equal(state.story.flags.trust, 0);
  assert.equal(game.replayHistory.length, 0);
  assert.equal(canRollbackScript(game), false);

  // Advance again and clear replayHistory cache to verify deterministic reconstruction rollback
  replayStep(state, game);
  replayStep(state, game, 0);
  game.replayHistory = [];
  assert.equal(canRollbackScript(game), true);
  assert.equal(rollbackScriptTo(state, game, 0), true);
  assert.equal(state.story.nodeId, 'start');
  assert.equal(state.story.flags.trust, 0);
});

test('detectPlotTurningPoint triggers only on canon/AI turning points and addSave keeps distinct turningKeys', () => {
  assert.equal(detectPlotTurningPoint({ mode: 'script', prevChapter: '序章', nextChapter: '序章', nextChoicesCount: 0, nodeId: 'n2' }), null);
  assert.equal(detectPlotTurningPoint({ mode: 'hijack', prevTurn: 2, prevImpact: 'minor', nextImpact: 'minor', prevChapter: '序章', nextChapter: '序章' }), null);
  assert.equal(detectPlotTurningPoint({ mode: 'chat', prevTurn: 0 }), null);

  const hub = detectPlotTurningPoint({ mode: 'script', prevChapter: '序章', nextChapter: '序章', nextChoicesCount: 2, nodeId: 'hub1' });
  assert.equal(hub.turningKey, 'script-hub:hub1');
  const forkStart = detectPlotTurningPoint({ mode: 'hijack', prevTurn: 0, timelineId: 'tl-1', nodeId: 'n1' });
  assert.equal(forkStart.turningKey, 'fork-start:tl-1');
  const majorShift = detectPlotTurningPoint({ mode: 'hijack', prevTurn: 1, prevImpact: 'minor', nextImpact: 'major', timelineId: 'tl-1' });
  assert.equal(majorShift.turningKey, 'fork-impact:tl-1:major');
  const rejoin = detectPlotTurningPoint({ mode: 'hijack', prevTurn: 2, prevRejoinNodeId: '', nextRejoinNodeId: 'canon-5', timelineId: 'tl-1' });
  assert.equal(rejoin.turningKey, 'fork-rejoin:tl-1:canon-5');
  const dynRule = detectPlotTurningPoint({ mode: 'hijack', prevTurn: 3, addedFlagsCount: 1 });
  assert.equal(dynRule.turningKey, 'ai-rules:4');
  const ending = detectPlotTurningPoint({ mode: 'script', endingId: 'end-1', endingTitle: '真结局' });
  assert.equal(ending.turningKey, 'script-end:end-1');

  const baseState = initialState();
  baseState.story = { ...baseState.story, active: true, title: '测试', gameId: 'g1', timelineId: 'tl-1' };
  const s1 = makeSave(baseState, `自动快照 · ${forkStart.reason}`, { kind: 'auto', turningKey: forkStart.turningKey });
  const s2 = makeSave(baseState, `自动快照 · ${majorShift.reason}`, { kind: 'auto', turningKey: majorShift.turningKey });
  const s2Dup = makeSave(baseState, `自动快照 · ${majorShift.reason}`, { kind: 'auto', turningKey: majorShift.turningKey });
  assert.equal(saveKind(s1), 'auto');
  let list = addSave([], s1);
  list = addSave(list, s2);
  assert.equal(list.length, 2);
  list = addSave(list, s2Dup);
  assert.equal(list.length, 2);
});

test('per-save timelineState restores distinct timelines on save switch and inherits across package rebind', async () => {
  const game = await sample();
  const state = initialState();
  state.games[game.id] = game;
  openGameTimeline(state, game);
  const saveA = makeSave(state, '原作线存档');

  forkGameTimeline(state, game, { id: 'fork-branch', name: '站台告白分支', instruction: '把信直接塞进澄手里', nodeId: 'start' });
  commitTurn(state, parseTurn('{"speaker":"澄","text":"你突然塞过来的是什么？","branchImpact":"major"}'), '把信直接塞进澄手里');
  game.timelineWorkflows = [{ id: 'wf-custom', name: '自定义分支视图', isDefault: false, nodes: [{ id: 'start', title: '起点' }], entryNodeId: 'start' }];
  game.activeTimelineWorkflowId = 'wf-custom';
  const saveB = makeSave(state, '分支存档');

  // Switch back to Save A on stage while preserving the later authored branch.
  restoreWorkspaceSnapshot(state, saveA);
  assert.equal(stageTimelineSource(state, game, 'game').timelines.length, 0);
  assert.equal(state.games[game.id].timelines.length, 1);
  assert.equal(makeSave(state, '再次保存').timelineState.timelines.length, 0);
  restoreWorkspaceSnapshot(state, saveB);
  assert.equal(stageTimelineSource(state, game, 'game').timelines.length, 1);

  // Reimport same game under a new ID and rebind Save B: timelineState & media should inherit cleanly
  const reboundGame = await sample();
  reboundGame.id = 'rebound-game';
  const targetState = initialState();
  targetState.games[reboundGame.id] = reboundGame;
  const boundSaveB = rebindSavePackage(saveB, reboundGame.id);
  assert.equal(boundSaveB.timelineState.timelines[0].story.gameId, reboundGame.id);
  assert.equal(applySaveTimelineState(targetState, boundSaveB), true);
  assert.equal(reboundGame.timelines.length, 1);
  assert.equal(reboundGame.timelines[0].id, 'fork-branch');
  assert.equal(reboundGame.activeTimelineWorkflowId, 'wf-custom');
});
