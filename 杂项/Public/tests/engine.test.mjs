import test from 'node:test';
import assert from 'node:assert/strict';
import { initialState, emptyStory, clearStoryStage, removeStageCharacters, clone, validateWorld, validateCharacter, isValidStoryFlagKey, storyFlagLabel, resolveStoryFlagKey, applyDelta, checkEnding, buildMessages, buildStoryHistoryEntries, collectSelectableCharacters, resolveCharacterCoverState, sanitizeNameColor, normalizeUnifiedCard, resolveSpeakerNameColor, resolveAutoInjectionProfile, buildAiAssistReplyMessages, buildLocalAssistReply, parseStageTurn, parseTurn, commitTurn, demoTurn, rollback, makeSave, restoreSave, cgPrompt, cleanWorkspace, pushStageCheckpoint, trimStageCheckpointsForSave, STAGE_CHECKPOINT_LIMIT, SAVED_CHECKPOINT_LIMIT } from '../src/engine.js';
import { BGM_OFF, createAudioEngine } from '../src/audio.js';
import { characterFixture, worldFixture } from './workspace-fixtures.mjs';

test('only live stage replies recover plain speech and surrounding prose', () => {
  assert.throws(() => parseTurn('小雨：好呀。'));
  const line = parseStageTurn('小雨：好呀。');
  assert.equal(line.speaker, '小雨');
  assert.equal(line.text, '好呀。');
  assert.deepEqual(line.delta, {});
  assert.equal(parseStageTurn('明天见。','小林').speaker, '小林');
  assert.equal(parseStageTurn('结果 {"text":"走吧"} 完毕').text, '走吧');
  for (const raw of ['{"text":1}', '{"text":"坏', '', '<html>']) assert.throws(() => parseStageTurn(raw));
});

function storyState() {
  const s = initialState();
  s.world = clone(worldFixture);
  s.characters = [clone(characterFixture)];
  s.story = {
    ...emptyStory(), id: 'test-story', active: true, title: worldFixture.name,
    chapter: '测试章节', scene: '午夜记忆修复铺',
    flags: clone(worldFixture.initialFlags),
    line: { speaker: characterFixture.name, text: '蓝玻璃棱镜', mood: '' },
    choices: [{ text: '继续', delta: {} }]
  };
  return s;
}

test('initial state starts on a completely empty stage with no preloaded script', () => {
  const s = initialState();
  assert.equal(s.story.active, false);
  assert.equal(s.story.title, '');
  assert.equal(s.story.background, '');
  assert.equal(s.characters.length, 0);
  assert.equal(s.world.entries.length, 0);
});

test('demo choices reach a deterministic ending; rollback restores every branch variable', () => {
  const s = storyState();
  commitTurn(s, demoTurn(s, '检查棱镜'), '检查棱镜', { sync: 1 });
  commitTurn(s, demoTurn(s, '追查白鸦号'), '追查白鸦号', { sync: 1, truth: 1 });
  const save = makeSave(s, 'before ending');
  const ending = commitTurn(s, demoTurn(s, '一起出逃'), '一起出逃', { sync: 1, truth: 1 });
  assert.equal(ending.id, 'dawn-escape'); assert.equal(s.story.endingId, 'dawn-escape'); assert.equal(s.unlockedEndings.length, 1);
  assert.equal(rollback(s), true); assert.equal(s.story.turn, 2); assert.equal(s.story.endingId, null); assert.deepEqual(s.story.flags, { sync: 2, truth: 1, erasure: 0 });
  commitTurn(s, demoTurn(s, '格式化抹除'), '格式化抹除', { erasure: 2 }); assert.equal(s.story.endingId, 'nameless-morning');
  restoreSave(s, save); assert.equal(s.story.endingId, null); assert.equal(s.story.history.length, 4); assert.equal(s.story.checkpoints.length, 2);
});
test('stage checkpoints share one budget and a save keeps only a bounded slice of them', () => {
  assert.equal(STAGE_CHECKPOINT_LIMIT, 48);
  assert.equal(SAVED_CHECKPOINT_LIMIT, 12);
  const s = storyState();
  for (let i = 0; i < 60; i++) {
    s.story.turn = i;
    pushStageCheckpoint(s.story);
  }
  // The live stage keeps exactly one budget, newest last.
  assert.equal(s.story.checkpoints.length, STAGE_CHECKPOINT_LIMIT);
  assert.equal(s.story.checkpoints.at(-1).turn, 59);
  const save = makeSave(s, '里程碑');
  assert.equal(save.story.checkpoints.length, SAVED_CHECKPOINT_LIMIT);
  assert.equal(save.story.checkpoints.at(-1).turn, 59);
  assert.equal(s.story.checkpoints.length, STAGE_CHECKPOINT_LIMIT, 'saving must not truncate the live stage');
  // A trimmed copy is a deep clone: mutating the save cannot reach the live stage.
  save.story.checkpoints.at(-1).turn = -1;
  assert.equal(s.story.checkpoints.at(-1).turn, 59);
  assert.equal(trimStageCheckpointsForSave(null).checkpoints.length, 0);
});

test('save snapshots are independent and include character references and world rules', () => {
  const s = storyState(), saved = makeSave(s, 'test'); s.world.background = 'changed'; s.characters[0].reference = 'changed';
  restoreSave(s, saved); assert.notEqual(s.world.background, 'changed'); assert.equal(s.characters[0].reference, characterFixture.reference);
  assert.throws(() => restoreSave(s, { ...saved, schema: 'bad' })); assert.throws(() => restoreSave(s, { ...saved, story: {} }));
});
test('world book rejects unknown variables, invalid operators and duplicate ending IDs', () => {
  const sampleWorld = worldFixture;
  assert.equal(validateWorld(sampleWorld).endings.length, 2);
  for (const mutate of [w => w.endings[0].conditions[0].flag = 'missing', w => w.endings[0].conditions[0].op = 'eval', w => w.endings[1].id = w.endings[0].id, w => w.endings[0].conditions = [], w => w.initialFlags.sync = Infinity]) { const w = clone(sampleWorld); mutate(w); assert.throws(() => validateWorld(w)); }
});
test('any/all ending criteria are respected', () => {
  const w = clone(worldFixture); assert.equal(checkEnding(w, { sync: 3, truth: 0, erasure: 0 }), null);
  w.endings[0].mode = 'any'; assert.equal(checkEnding(w, { sync: 3, truth: 0, erasure: 0 }).id, 'dawn-escape');
});
test('numeric deltas are limited and do not create variables', () => {
  assert.deepEqual(applyDelta({ trust: 0 }, JSON.parse('{"trust":100,"unknown":2,"__proto__":{"polluted":true}}')), { trust: 5 });
  assert.deepEqual(applyDelta({ trust: 1 }, { trust: '10' }), { trust: 1 }); assert.equal({}.polluted, undefined);
});
test('context obeys selected complete turn count and injects relevant world entries', () => {
  const s = storyState(); s.settings.memoryLength = 2; s.story.history = Array.from({ length: 10 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `${i}` }));
  const m = buildMessages(s, '那枚碎裂的棱镜'); assert.equal(m.length, 6); assert.equal(m[1].content, '6'); assert.match(m[0].content, /玻璃棱镜与记忆税/); assert.doesNotMatch(m[0].content, /data:image/);
  const other = buildMessages(s, '你好'); assert.doesNotMatch(other[0].content, /白鸦号事件/);
});
test('AI response parsing rejects malformed output and normalizes optional fields', () => {
  assert.equal(parseTurn('```json\n{"text":"你好","choices":[{"text":"继续"}]}\n```').choices.length, 1);
  assert.throws(() => parseTurn('a story')); assert.throws(() => parseTurn('{"text":123}'));
  assert.equal(parseTurn('{"text":"你好","choices":[1,{},null]}').choices.length, 0);
});
test('CG prompts retain identity tags and include the current scene and dialogue', () => {
  const s = storyState(); assert.match(cgPrompt(s, 'tags'), /silver wavy short hair/); assert.match(cgPrompt(s), /蓝玻璃棱镜/); assert.match(cgPrompt(s), /午夜记忆修复铺/);
});
test('character cards validate age and string fields', () => {
  const character = validateCharacter({ name: '测试', age: 22 });
  assert.equal(character.age, 22); assert.equal(character.reference, ''); assert.equal(character.portrait, '');
  assert.throws(() => validateCharacter({ name: '测试', age: -1 })); assert.throws(() => validateCharacter({ name: '测试', tags: [] }));
});
test('clean workspace discards old content and preserves only connection coordinates', () => {
  const previous = storyState();
  previous.assets.push({ name: 'uploaded' });
  previous.audioAssets.push({ id: 'audio' });
  previous.plugins.push({ id: 'plugin' });
  previous.regexScripts.push({ id: 'regex' });
  previous.saves.push(makeSave(previous, 'old save'));
  previous.games.game = { id: 'game' };
  previous.characterLibrary.push(characterFixture);
  previous.userCards.push({ id: 'user' });
  previous.worldLibrary.push(worldFixture);
  previous.settings.audio.bgmId = 'audio';
  previous.settings.llm = { protocol: 'openai', baseUrl: 'http://127.0.0.1:8000/v1', model: 'local-model', apiKey: 'secret' };
  const expected = initialState();
  expected.settings.llm = { ...previous.settings.llm, apiKey: '' };
  assert.deepEqual(cleanWorkspace(previous), expected);
});

test('stage reset clears all loaded character cards, world books and factions while retaining source packages and manual saves', () => {
  const state = initialState();
  const actor = { id: 'actor', name: '澄', gameMediaId: 'work' };
  const libraryActor = { id: 'guide', name: '向导' };
  state.story = { ...emptyStory(), id: 'stage', title: '作品', gameId: 'work', active: true };
  state.world = { ...state.world, id: 'world', name: '作品世界' };
  state.characters = [actor];
  state.games.work = { lore: { characters: [actor], subworlds: [{ id: 'book' }] } };
  state.characterLibrary = [clone(actor), libraryActor];
  state.worldLibrary = [clone(state.world), { id: 'other', name: '作品世界' }];
  state.worldUnits = [{ id: 'group', name: '旧组织', type: 'organization' }];
  state.subWorlds = [
    { id: 'book', boundCharacterIds: ['actor'] },
    { id: 'child', parentWorldId: 'world' },
    { id: 'legacy-child', parentWorldName: '作品世界' },
    { id: 'private', boundCharacterIds: ['澄'] },
    { id: 'shared', boundCharacterIds: ['actor', 'guide'] },
    { id: 'other-child', parentWorldId: 'other', parentWorldName: '作品世界' }
  ];
  state.libraryLocations.characters = { 'character:actor': 'folder', 'character:guide': 'folder' };
  state.saves = [makeSave(state, '自动存档'), makeSave(state, '手动存档'), { label: '自动存档', story: { id: 'another' } }];
  state.settings.audio.bgmId = 'selected-track';

  clearStoryStage(state);

  assert.deepEqual(state.story, emptyStory());
  assert.deepEqual(state.world, initialState().world);
  assert.deepEqual(state.characters, []);
  assert.deepEqual(state.characterLibrary, []);
  assert.deepEqual(state.worldLibrary, []);
  assert.deepEqual(state.subWorlds, []);
  assert.deepEqual(state.worldUnits, []);
  assert.deepEqual(state.libraryLocations.characters, {});
  assert.deepEqual(state.saves.map(save => save.story.id), ['stage', 'another']);
  assert.equal(state.settings.audio.bgmId, '');
  assert.ok(state.games.work);
});

test('deleting the last stage character leaves a playable narration stage and keeps the library card', () => {
  const state = storyState();
  const actor = state.characters[0];
  state.characterLibrary = [clone(actor)];
  state.story.mode = 'chat';
  state.story.chatCharacterId = actor.id;

  removeStageCharacters(state, 0);

  assert.deepEqual(state.characters, []);
  assert.deepEqual(state.characterLibrary, [actor]);
  assert.equal(state.story.mode, undefined);
  assert.equal(state.story.chatCharacterId, undefined);
  assert.equal(state.story.active, true);
  const turn = demoTurn(state, '继续调查');
  assert.equal(turn.speaker, '旁白');
  assert.ok(turn.choices.length);
  assert.match(buildMessages(state, '继续调查')[0].content, /speaker 固定为 "旁白"/);
  commitTurn(state, turn, '继续调查');
  assert.equal(state.story.turn, 1);
});

test('private prompts and conditional lore follow the requested speaker and stay scoped in group narration', () => {
  const state = initialState();
  state.characters = [
    { id: 'a', name: '澄', system_prompt: 'entry-a', post_history_instructions: 'style-a' },
    { id: 'b', name: '和', system_prompt: 'entry-b', post_history_instructions: 'style-b' }
  ];
  state.world.entries = [{ name: '共同设定', keys: [], content: 'public-history', alwaysOn: true }];
  state.subWorlds = [
    { id: 'book-a', name: '澄的视角', boundCharacterIds: ['a'], entries: [{ name: '秘闻', content: 'lore-a', keys: [], alwaysOn: true }] },
    { id: 'book-b', name: '和的视角', boundCharacterIds: ['b'], entries: [{ name: '秘闻', content: 'lore-b', keys: [], alwaysOn: true }] }
  ];
  const group = buildMessages(state, '继续')[0].content;
  assert.match(group, /"name":"澄","roleInstructions":{"system":"entry-a","afterHistory":"style-a"}/);
  assert.match(group, /"name":"和","roleInstructions":{"system":"entry-b","afterHistory":"style-b"}/);
  assert.equal(group.match(/entry-a/g).length, 1);
  assert.doesNotMatch(group, /system_prompt|post_history_instructions/);
  for (const [target, included, excluded] of [['澄', 'a', 'b'], ['和', 'b', 'a']]) {
    const messages = buildMessages(state, `@${target} 你好`);
    assert.match(messages[0].content, new RegExp(`entry-${included}`));
    assert.match(messages[0].content, new RegExp(`lore-${included}`));
    assert.match(messages[0].content, /public-history/);
    assert.doesNotMatch(messages[0].content, new RegExp(`(?:entry|style|lore)-${excluded}`));
  }
  state.story = { ...state.story, mode: 'chat', chatCharacterId: 'b' };
  const chat = buildMessages(state, '@澄 你好')[0].content;
  assert.match(chat, /entry-b/);
  assert.doesNotMatch(chat, /entry-a|style-a|lore-a/);
});

test('manual stage music takes precedence over replay cues until changed or turned off', t => {
  let player;
  const previousAudio = globalThis.Audio;
  globalThis.Audio = class {
    constructor() {
      this.paused = true;
      player = this;
    }
    async play() { this.paused = false; }
    pause() { this.paused = true; }
  };
  const audio = createAudioEngine();
  t.after(() => {
    audio.stopAll();
    globalThis.Audio = previousAudio;
  });
  const tracks = [{ id: 'custom', data: 'blob:track' }];

  audio.sync({}, tracks, 'blob:opening');
  assert.equal(player.src, 'blob:opening');
  audio.sync({ bgmId: 'custom' }, tracks, 'blob:opening');
  audio.sync({ bgmId: 'custom' }, tracks, 'blob:next-scene');
  assert.equal(player.src, 'blob:track');
  assert.equal(player.paused, false);

  audio.sync({ bgmId: BGM_OFF }, tracks, 'blob:next-scene');
  assert.equal(player.src, '');
  assert.equal(player.paused, true);
  audio.sync({}, tracks, 'blob:next-scene');
  assert.equal(player.src, 'blob:next-scene');

  audio.sync({ bgmId: 'custom', muted: true }, tracks, 'blob:next-scene');
  assert.equal(player.paused, true);
  audio.sync({ bgmId: 'custom' }, tracks, 'blob:next-scene');
  assert.equal(player.src, 'blob:track');
  assert.equal(player.paused, false);
});

test('buildStoryHistoryEntries maps every checkpoint 1-to-1 across standard, authored, and hijack modes', () => {
  const s = storyState();
  const t1 = demoTurn(s, '问候澄');
  commitTurn(s, t1, '问候澄');
  const t2 = demoTurn(s, '调查阁楼');
  commitTurn(s, t2, '调查阁楼');

  const entries = buildStoryHistoryEntries(s.story);
  const assistantEntries = entries.filter(e => e.kind === 'assistant');
  assert.equal(assistantEntries.length, 3);
  assert.equal(assistantEntries[0].badge, '开篇');
  assert.equal(assistantEntries[0].text, '蓝玻璃棱镜');
  assert.equal(assistantEntries[0].checkpointIndex, 0);
  assert.equal(assistantEntries[1].checkpointIndex, 1);
  assert.equal(assistantEntries[2].isCurrent, true);
  assert.equal(assistantEntries[2].checkpointIndex, -1);

  assert.equal(rollback(s, assistantEntries[1].checkpointIndex), true);
  assert.equal(s.story.turn, 1);
  assert.equal(s.story.line.text, t1.text);
  assert.equal(rollback(s, assistantEntries[0].checkpointIndex), true);
  assert.equal(s.story.turn, 0);
  assert.equal(s.story.line.text, '蓝玻璃棱镜');

  // Authored / hijack mixed history (pre-seeded canon lines + assistant-only turns + plain "角色: 台词" lines)
  const hijack = {
    ...emptyStory(),
    active: true,
    mode: 'hijack',
    turn: 0,
    chapter: '第一章',
    scene: '咖啡厅',
    line: { speaker: '千绘莉', text: '欢迎光临！', mood: '' },
    history: [
      { role: 'assistant', content: '千绘莉：早上的准备已经完成了。' },
      { role: 'assistant', content: '千绘莉：欢迎光临！' }
    ],
    checkpoints: []
  };
  const { checkpoints: _cp, ...snapStart } = hijack;
  hijack.checkpoints.push(clone(snapStart));
  hijack.history.push({ role: 'assistant', content: '千绘莉: 第一句分叉台词' });
  hijack.line = { speaker: '千绘莉', text: '第一句分叉台词', mood: '' };
  hijack.turn = 1;
  const { checkpoints: _cp2, ...snapTurn1 } = hijack;
  hijack.checkpoints.push(clone(snapTurn1));
  hijack.history.push({ role: 'user', content: '走向吧台' }, { role: 'assistant', content: JSON.stringify({ speaker: '千绘莉', text: '第二句分叉台词' }) });
  hijack.line = { speaker: '千绘莉', text: '第二句分叉台词', mood: '' };
  hijack.turn = 2;

  const hEntries = buildStoryHistoryEntries(hijack).filter(e => e.kind === 'assistant');
  assert.equal(hEntries.length, 4);
  assert.equal(hEntries[0].badge, '原作前情');
  assert.equal(hEntries[0].checkpointIndex, -1);
  assert.equal(hEntries[1].badge, '分叉起点');
  assert.equal(hEntries[1].checkpointIndex, 0);
  assert.equal(hEntries[2].speaker, '千绘莉');
  assert.equal(hEntries[2].text, '第一句分叉台词');
  assert.equal(hEntries[2].checkpointIndex, 1);
  assert.equal(hEntries[3].isCurrent, true);
  assert.equal(hEntries[3].text, '第二句分叉台词');
});

test('collectSelectableCharacters deduplicates stage/library pairs and keeps distinct library or cross-game entries', () => {
  const stageChars = [
    { id: 'c1', name: '千绘莉', gameMediaId: 'game-1' },
    { id: 'c2', name: '莓华', gameMediaId: 'game-1' }
  ];
  const libraryChars = [
    { id: 'c1', name: '千绘莉', gameMediaId: 'game-1' }, // exact stage duplicate -> skip
    { id: 'c2', name: '莓华' }, // legacy missing gameMediaId sharing id+name -> skip
    { id: 'c3', name: '娜娜', gameMediaId: 'game-1' }, // library-only -> keep with original index 2
    { id: 'c1', name: '千绘莉', gameMediaId: 'game-2' } // same name in a different game -> keep with original index 3
  ];

  const items = collectSelectableCharacters(stageChars, libraryChars);
  assert.deepEqual(
    items.map(item => ({ scope: item.scope, index: item.index, value: item.value, label: item.label })),
    [
      { scope: 'story', index: 0, value: 'story:0', label: '千绘莉' },
      { scope: 'story', index: 1, value: 'story:1', label: '莓华' },
      { scope: 'library', index: 2, value: 'library:2', label: '娜娜 · 角色库' },
      { scope: 'library', index: 3, value: 'library:3', label: '千绘莉 · 角色库' }
    ]
  );
});

test('resolveCharacterCoverState prioritizes custom cover and falls back cleanly to portrait', () => {
  assert.deepEqual(
    resolveCharacterCoverState({ cover: 'cg/cover.png', portrait: 'sp/default.png' }),
    { cover: 'cg/cover.png', portrait: 'sp/default.png', effectiveCover: 'cg/cover.png', isCustomCover: true }
  );
  assert.deepEqual(
    resolveCharacterCoverState({ cover: '', portrait: 'sp/default.png' }),
    { cover: '', portrait: 'sp/default.png', effectiveCover: 'sp/default.png', isCustomCover: false }
  );
  assert.deepEqual(
    resolveCharacterCoverState({}),
    { cover: '', portrait: '', effectiveCover: '', isCustomCover: false }
  );
});

test('story flag names accept Chinese identifiers and translate English keys into Chinese labels', () => {
  assert.equal(isValidStoryFlagKey('千绘莉羁绊'), true);
  assert.equal(isValidStoryFlagKey('信任度'), true);
  assert.equal(isValidStoryFlagKey('chieri_bond'), true);
  assert.equal(isValidStoryFlagKey('123非法'), false);
  assert.equal(isValidStoryFlagKey('含 空格'), false);
  assert.equal(isValidStoryFlagKey('__proto__'), false);

  assert.equal(storyFlagLabel('chieri_bond'), '千绘莉羁绊');
  assert.equal(storyFlagLabel('mikuri_bond'), '美久栗羁绊');
  assert.equal(storyFlagLabel('ichika_trust'), '莓华信任度');
  assert.equal(storyFlagLabel('nana_trust'), '娜娜信任度');
  assert.equal(storyFlagLabel('setaria_warmth'), '咖啡厅温馨度');
  assert.equal(storyFlagLabel('trust'), '信任度');
  assert.equal(storyFlagLabel('heroAffection'), '主角好感度');
  assert.equal(storyFlagLabel('千绘莉好感'), '千绘莉好感');

  const cnWorld = validateWorld({
    name: '中文数值测试世界',
    background: '测试世界观',
    entries: [],
    initialFlags: { 千绘莉羁绊: 2, 咖啡厅温馨度: 1 },
    endings: [{ id: 'end-1', title: '甜蜜结局', mode: 'all', conditions: [{ flag: '千绘莉羁绊', op: '>=', value: 5 }] }]
  });
  assert.equal(cnWorld.initialFlags['千绘莉羁绊'], 2);
  assert.equal(checkEnding(cnWorld, { 千绘莉羁绊: 5, 咖啡厅温馨度: 1 }).id, 'end-1');
});

test('AI dynamic story flags & ending conditions respect rationality guards, resolve Chinese labels and reach endings', () => {
  const s = storyState();
  s.world.initialFlags = { chieri_bond: 1, sync: 0 };
  s.world.endings = [{ id: 'orig-1', title: '既有结局', mode: 'all', conditions: [{ flag: 'sync', op: '>=', value: 5 }] }];
  s.story.flags = { chieri_bond: 1, sync: 0 };

  // Prompt reflects allowAiDynamicRules toggle & avoids leaking rules in chat mode
  const dynamicPrompt = buildMessages(s, '一起去海边散步吧')[0].content;
  assert.match(dynamicPrompt, /"newFlags":\[\],"newEndings":\[\]/);
  assert.match(dynamicPrompt, /当前已有结局条件：既有结局/);
  s.settings.allowAiDynamicRules = false;
  const strictPrompt = buildMessages(s, '一起去海边散步吧')[0].content;
  assert.match(strictPrompt, /只能增减已定义数值/);
  assert.doesNotMatch(strictPrompt, /"newFlags"/);

  // parseTurn parses & clamps valid newFlags / newEndings and drops malformed entries
  const parsed = parseTurn(JSON.stringify({
    speaker: '千绘莉',
    text: '今晚的风很温柔，我们约好半夜再去海边走走吧。',
    delta: { 千绘莉羁绊: 1, 夜游约定: 1 },
    newFlags: [
      { key: '夜游约定', initial: 0, delta: 2, reason: '深夜散步的新约定' },
      { key: '123非法', initial: 99 },
      { key: '__proto__', initial: 5 },
      { key: '千绘莉羁绊', initial: 2, delta: 1 }, // duplicate of chieri_bond label
      { key: '海风线索', initial: 15, delta: 9, reason: '边界裁剪测试' },
      { key: '第三项超限', initial: 0 }
    ],
    newEndings: [
      {
        title: '月下海滨之约',
        description: '履行夜游约定并深化羁绊后迎来的专属结局。',
        mode: 'all',
        conditions: [
          { flag: '夜游约定', op: '>=', value: 3 },
          { flag: '千绘莉羁绊', op: '>=', value: 2 }
        ]
      }
    ]
  }));
  assert.equal(parsed.newFlags.length, 4);
  assert.equal(parsed.newFlags.find(f => f.key === '海风线索')?.initial, 10);
  assert.equal(parsed.newFlags.find(f => f.key === '海风线索')?.delta, 2);
  assert.equal(parsed.newEndings.length, 1);

  // Disabled allowAiDynamicRules ignores newFlags & newEndings completely
  commitTurn(s, parsed, '约定半夜再去海边');
  assert.equal(Object.hasOwn(s.world.initialFlags, '夜游约定'), false);
  assert.equal(s.world.endings.length, 1);
  // Existing flag label delta still resolves cleanly to chieri_bond
  assert.equal(s.story.flags.chieri_bond, 2);

  // Enable AI dynamic rules and apply turn cleanly
  s.settings.allowAiDynamicRules = true;
  const ending1 = commitTurn(s, parsed, '约定半夜再去海边');
  assert.equal(ending1, null);
  assert.equal(resolveStoryFlagKey(s.world.initialFlags, '千绘莉羁绊'), 'chieri_bond');
  assert.equal(Object.hasOwn(s.world.initialFlags, '夜游约定'), true);
  assert.equal(Object.hasOwn(s.world.initialFlags, '千绘莉羁绊'), false); // did not duplicate chieri_bond
  assert.equal(Object.hasOwn(s.world.initialFlags, '第三项超限'), false); // capped at 2 new flags per turn
  assert.equal(s.story.flags['夜游约定'], 1); // uses result.delta (1) without double-counting nf.delta
  assert.equal(s.story.flags.chieri_bond, 3);
  assert.equal(s.world.aiFlags['夜游约定'].reason, '深夜散步的新约定');
  assert.equal(s.story.lastDynamicChanges.addedFlags.length, 2);
  assert.equal(s.story.lastDynamicChanges.addedEndings.length, 1);

  const aiEnding = s.world.endings.find(e => e.title === '月下海滨之约');
  assert.ok(aiEnding);
  assert.equal(aiEnding.source, 'ai');
  assert.deepEqual(aiEnding.conditions, [
    { flag: '夜游约定', op: '>=', value: 3 },
    { flag: 'chieri_bond', op: '>=', value: 2 }
  ]);
  assert.ok(validateWorld(s.world));

  // Rejects trivially already-met ending on creation turn (prevents accidental instant game over)
  const instantEndingTurn = parseTurn(JSON.stringify({
    speaker: '旁白',
    text: '一阵海风吹过。',
    newEndings: [{
      title: '不该立刻达成的结局',
      mode: 'all',
      conditions: [{ flag: 'chieri_bond', op: '>=', value: 1 }]
    }]
  }));
  const shouldNotEnd = commitTurn(s, instantEndingTurn, '继续');
  assert.equal(shouldNotEnd, null);
  assert.equal(s.world.endings.some(e => e.title === '不该立刻达成的结局'), false);

  // Subsequent turn reaching the AI-defined ending threshold unlocks it cleanly
  const reachTurn = parseTurn(JSON.stringify({
    speaker: '千绘莉',
    text: '夜色下我们终于站在了约定好的海岸边。',
    delta: { 夜游约定: 2 }
  }));
  const ending2 = commitTurn(s, reachTurn, '赴约前往海滨');
  assert.equal(ending2?.title, '月下海滨之约');
  assert.equal(s.story.endingId, aiEnding.id);

  // Rollback restores pre-ending turn state cleanly
  assert.equal(rollback(s), true);
  assert.equal(s.story.endingId, null);
  assert.equal(s.story.flags['夜游约定'], 1);
  assert.equal({}.polluted, undefined);
});

test('unified character & user cards sync custom nameColor, auto injection depth, and AI-assist reply context', () => {
  assert.equal(sanitizeNameColor('#E1B'), '#ee11bb');
  assert.equal(sanitizeNameColor('invalid'), '');

  const legacyUser = { id: 'u-1', name: '沈夜', bio: '夜班修复师', identity: '冷静观察', avatar: 'data:image/png;base64,abc', nameColor: '#059669', position: 2, depth: 7 };
  const unified = normalizeUnifiedCard(legacyUser);
  assert.equal(unified.subtitle, '夜班修复师');
  assert.equal(unified.description, '冷静观察');
  assert.equal(unified.portrait, 'data:image/png;base64,abc');
  assert.equal(unified.bio, '夜班修复师');
  assert.equal(unified.identity, '冷静观察');
  assert.equal(unified.nameColor, '#059669');
  assert.equal('position' in unified, false);
  assert.equal('depth' in unified, false);

  const s = initialState();
  s.settings.memoryLength = 4;
  s.userCards = [unified];
  s.activeUserCardId = 'u-1';
  s.characters = [validateCharacter({ id: 'c-1', name: '千绘莉', age: 18, personality: '温柔', nameColor: '#e11d48' })];
  s.story.active = true;
  s.story.title = '夕渚镇';
  s.story.player = unified;
  s.story.line = { speaker: '千绘莉', text: '欢迎回来，今天想先喝点什么？', mood: '微笑' };
  s.story.history = Array.from({ length: 8 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `round ${i}` }));

  assert.equal(resolveSpeakerNameColor(s, '沈夜', { isPlayer: true }), '#059669');
  assert.equal(resolveSpeakerNameColor(s, '千绘莉'), '#e11d48');
  assert.equal(resolveSpeakerNameColor(s, '旁白'), '');

  assert.equal(resolveAutoInjectionProfile(unified, { usageRole: 'user', mode: 'story', historyLength: 8 }).depth, 2);
  assert.equal(resolveAutoInjectionProfile(unified, { usageRole: 'user', mode: 'chat', historyLength: 2 }).depth, 1);
  assert.equal(resolveAutoInjectionProfile(s.characters[0], { usageRole: 'character', mode: 'story', historyLength: 8 }).depth, 3);

  const msgs = buildMessages(s, '一杯热可可');
  assert.equal(msgs.length, 10);
  assert.doesNotMatch(msgs[0].content, /data:image/);
  assert.match(msgs[0].content, /自动人设锚定：主角=长剧情主角人设保鲜\(深度2\)，角色=群像剧情角色锚定\(深度3\)/);

  const assistMsgs = buildAiAssistReplyMessages(s, { userCard: unified });
  assert.equal(assistMsgs.length, 2);
  assert.match(assistMsgs[0].content, /沈夜/);
  assert.match(assistMsgs[1].content, /夜班修复师/);
  assert.match(assistMsgs[1].content, /千绘莉：欢迎回来/);

  const localReply = buildLocalAssistReply(s, { userCard: unified });
  assert.match(localReply, /千绘莉/);
  assert.ok(localReply.length > 10);
});
