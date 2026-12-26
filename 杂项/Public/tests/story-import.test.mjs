import test from 'node:test';
import assert from 'node:assert/strict';
import { importStoryFiles } from '../src/story-import.js';
import { startReplay, advanceReplay, replayNode, packGameZip, unpackGameZip } from '../src/story-graph.js';
import { createZip } from '../src/zip.js';
import { packPluginZip } from '../src/plugins.js';
import { embedTavernCharacterIntoPng } from '../src/tavern.js';
import { deriveGameLore } from '../src/game-session.js';
import { initialState, makeSave } from '../src/engine.js';

const file = (data, name) => new File([data], name);

test('unified import dispatches native save JSON and standard ZIP', async () => {
  const snapshot = makeSave(initialState(), 'snapshot');
  const save = await importStoryFiles([file(JSON.stringify(snapshot), 'save.json')]);
  assert.deepEqual(save, { type: 'save', save: snapshot });

  const bytes = await packGameZip({ manifest: { schema: 'galgame-game/1', title: '游戏', entryNodeId: 'opening' }, graph: { nodes: [{ id: 'opening', text: '开场' }] }, media: new Map() });
  const result = await importStoryFiles([file(bytes, 'game.zip')]);
  assert.equal(result.type, 'game');
  assert.equal(result.preview, false);
  assert.equal(replayNode(result.game, startReplay(result.game)).text, '开场');
  await assert.rejects(importStoryFiles([file(bytes, 'game.zip'), file(bytes, 'second.zip')]), /单独选择/);
});

test('save import rejects malformed memories and timeline workflows before storing them', async () => {
  const saved = makeSave(initialState(), '旧进度');
  const attempt = value => importStoryFiles([file(JSON.stringify(value), 'save.json')]);
  await assert.rejects(attempt({ ...saved, story: { ...saved.story, memory: {} } }), /舞台记忆格式无效/);
  await assert.rejects(attempt({ ...saved, timelineState: { kind: 'story', timelineWorkflows: {} } }), /时间轴数据格式无效/);
  await assert.rejects(attempt({ ...saved, timelineState: { kind: 'story', timelineWorkflows: [{ id: 'bad', nodes: [null] }] } }),
    /时间轴工作流格式无效/);
});

test('standard ZIP ignores standalone-card lookalikes and validates cached media reads', async () => {
  const signature = new TextEncoder().encode('unique-media-payload');
  const bytes = await createZip({
    'manifest.json': JSON.stringify({ schema: 'galgame-game/1', title: '作品', entryNodeId: 'opening' }),
    'script/graph.json': JSON.stringify({ nodes: [{ id: 'opening', text: '开场' }] }),
    'extras/card.json': JSON.stringify({ name: '背景角色资料', first_mes: '只是附带资料' }),
    'media/bg/first.png': new Uint8Array(520000),
    'media/bg/second.png': new Uint8Array(510000),
    'media/bg/third.png': signature
  }, { compress: false });
  const result = await importStoryFiles([file(bytes, 'standard.zip')]);
  assert.equal(result.game.media.size, 3);
  assert.equal(await result.game.media.get('media/bg/third.png').text(), 'unique-media-payload');
  const position = Buffer.from(bytes).indexOf(signature);
  assert.ok(position > 0);
  bytes[position] ^= 1;
  await assert.rejects(importStoryFiles([file(bytes, 'bad.zip')]), /校验失败.*third\.png/);
});

test('replays transcript exports without system or hidden rows and excludes the player from the cast', async () => {
  const rows = [
    { user_name: '玩家甲', character_name: '澄', chat_metadata: {} },
    { mes: '原作对白', is_user: false },
    { name: '玩家甲', mes: '你好', is_user: true, swipes: ['你好', '替补台词'] },
    { role: 'system', content: '内部设定' },
    { role: 'assistant', content: '隐藏', hidden: true },
    { role: 'assistant', character: { name: '小满' }, content: '下一幕' }
  ];
  const jsonl = rows.map(row => JSON.stringify(row)).join('\n');
  for (const source of [
    file(jsonl, '对话.jsonl'),
    file(await createZip({ 'nested/对话.jsonl': jsonl }), 'chat.zip')
  ]) {
    const { game, preview } = await importStoryFiles([source]);
    assert.equal(preview, false);
    assert.deepEqual(game.graph.nodes.map(n => [n.speaker, n.text]), [['澄', '原作对白'], ['玩家甲', '你好'], ['小满', '下一幕']]);
    const cursor = advanceReplay(game, startReplay(game));
    assert.equal(replayNode(game, cursor).isPlayer, true);
    assert.deepEqual(deriveGameLore({ ...game, id: 'chat' }).characters.map(c => c.name), ['澄', '小满']);
    assert.equal((await unpackGameZip(await packGameZip(game))).graph.nodes[1].text, '你好');
  }
});

test('opens both JSON card and card PNG with preserved alternate openings and lore', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+XbTkAAAAASUVORK5CYII=', 'base64');
  const card = { name: '旅伴', description: '人物描述', first_mes: '开场一', alternate_greetings: ['开场二'] };
  const json = { spec: 'chara_card_v3', data: { ...card, character_book: { entries: [{ keys: ['地点'], content: '世界设定', enabled: true }] } } };
  const result = await importStoryFiles([file(JSON.stringify(json), 'card.json')]);
  assert.equal(result.type, 'card');
  assert.equal(result.worldBook.entries[0].content, '世界设定');
  const embedded = embedTavernCharacterIntoPng(png, card);
  const withPortrait = await importStoryFiles([file(embedded, 'card.png')]);
  assert.equal(withPortrait.type, 'card');
  assert.match(withPortrait.character.portrait, /^data:image\/png;base64,/);
  assert.deepEqual(withPortrait.character.alternate_greetings, ['开场二']);
});

test('keeps structured scripts on the existing path and reports bad or ambiguous transcript files', async () => {
  const data = { name: '标题', description: '', nodes: [{ text: '开场' }] };
  const result = await importStoryFiles([file(JSON.stringify(data), 'script.json')]);
  assert.equal(result.type, 'game');
  assert.equal(result.preview, true);
  await assert.rejects(importStoryFiles([file('{"mes":"一"}\nbroken', 'broken.jsonl')]), /第 2 行/);
  await assert.rejects(importStoryFiles([file(await createZip({ 'a.jsonl': '{"mes":"甲"}', 'b.jsonl': '{"mes":"乙"}' }), 'two.zip')]), /多个/);
});

test('recognizes plain PNG assets, world and persona JSON, and plugin ZIP by content', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+XbTkAAAAASUVORK5CYII=', 'base64');
  const asset = await importStoryFiles([file(png, 'image.png')]);
  assert.equal(asset.game.manifest.assetOnly, true);
  assert.deepEqual(Object.values(asset.game.manifest.mediaCatalog).map(item => item.source), ['image.png']);

  const world = await importStoryFiles([file(JSON.stringify({ entries: { 0: { key: ['place'], content: 'A library' } } }), 'data.json')]);
  assert.equal(world.type, 'world');
  assert.equal(world.world.entries[0].content, 'A library');
  const persona = await importStoryFiles([file(JSON.stringify({ type: 'persona', name: 'Reader', identity: 'Visitor' }), 'data.json')]);
  assert.equal(persona.type, 'persona');
  assert.equal(persona.personas[0].name, 'Reader');

  const plugin = await importStoryFiles([file(await packPluginZip({ id: 'demo-plugin', name: 'Demo plugin', version: '1.0.0' }), 'package.zip')]);
  assert.equal(plugin.type, 'plugin');
  assert.equal(plugin.plugin.id, 'demo-plugin');
});
