import assert from 'node:assert/strict';
import test from 'node:test';
import {
  initialState, makeSave, restoreSave, defaultWorld, characterIdentityKey, validateCharacter, validateWorld, buildMessages,
  resolveCharacterModelConfig, resolveCharacterSprite, parseTurn, demoTurn, commitTurn, rollback
} from '../src/engine.js';
import {
  DEFAULT_TIMELINE_WORKFLOW_ID,
  createStoryProject, addStoryChildNode, deleteStoryNode, connectStoryNodes, disconnectStoryNodes,
  renameStoryEdge,
  createCustomTimelinePreset, applyCustomTimelinePresetToStory, applyCustomTimelinePresetToWorkflow,
  ensureStoryTimelineWorkflows, getActiveTimelineWorkflow, createTimelineWorkflow,
  deleteTimelineWorkflow, resetTimelineWorkflowToDefault, resolveTimelineRenderTree,
  compactGameGraphForTree, buildStoryTreeLayout, resolveStoryWorkspaceConfig
} from '../src/story-studio.js';
import {
  ASSET_CATEGORIES, assetPackKeyForGame, collectNormalizedAssets,
  collectCoverPickerCandidates, filterCoverPickerCandidates,
  listAssetPacks, listCharacterPacks, listNodeContents, createAssetTreeFolder, deleteAssetTreeFolder
} from '../src/asset-tree.js';
import {
  applyHijackStageDirection, buildGameBackgroundCatalog, buildHijackStageContext,
  buildScriptHistory, convergeBranchToCanon, forkGameTimeline, openGameTimeline, rollbackScriptTo,
  replaceProtagonistNamesInText, resolveGameBackgroundKey, resolveProtagonistSpeaker
} from '../src/game-session.js';
import { computeStageAspectRatio, syncStageBackgroundAspect } from '../src/motion.js';
import { layoutWorkflowNodes } from '../src/workflow-layout.js';

test('timeline connection names survive presets and follow a main link when it becomes a branch', () => {
  const project = createStoryProject({ title: '连线命名' });
  const root = project.nodes[0];
  const opening = addStoryChildNode(project, root.id);
  const edgeTo = id => buildStoryTreeLayout(project.nodes, root.id).edges.find(edge => edge.toId === id);
  assert.equal(renameStoryEdge(project, edgeTo(opening.id), '  进入咖啡厅  '), true);
  const side = addStoryChildNode(project, root.id);
  assert.equal(edgeTo(opening.id).label, '进入咖啡厅');
  assert.equal(renameStoryEdge(project, edgeTo(side.id), '到码头'), true);
  assert.equal(root.choices[1].text, '分支 2');
  assert.equal(renameStoryEdge(project, { ...edgeTo(side.id), kind: 'generated' }, '不应改名'), false);
  const preset = createCustomTimelinePreset({ kind: 'story', nodes: project.nodes, entryNodeId: root.id });
  assert.equal(buildStoryTreeLayout(preset.nodes, root.id).edges.find(edge => edge.toId === side.id).label, '到码头');

  assert.equal(deleteStoryNode(project, side.id), true);
  assert.equal(edgeTo(opening.id).kind, 'next');
  assert.equal(edgeTo(opening.id).label, '进入咖啡厅');
  assert.equal(disconnectStoryNodes(project, root.id, opening.id, edgeTo(opening.id)), true);
  assert.equal(connectStoryNodes(project, root.id, opening.id).ok, true);
  assert.equal(edgeTo(opening.id).label, '');
});

test('a labelled condition edge can be cleared without changing its result or its sibling', () => {
  const project = createStoryProject({ title: '判定连线' });
  const root = project.nodes[0];
  root.nodeKind = 'condition';
  const adult = addStoryChildNode(project, root.id);
  const child = addStoryChildNode(project, root.id);
  const edges = () => buildStoryTreeLayout(project.nodes, root.id).edges;
  assert.equal(renameStoryEdge(project, edges().find(edge => edge.toId === adult.id), '达标'), true);
  assert.equal(renameStoryEdge(project, edges().find(edge => edge.toId === child.id), '未达标'), true);
  assert.equal(renameStoryEdge(project, edges().find(edge => edge.toId === adult.id), ''), true);
  assert.equal(edges().find(edge => edge.toId === adult.id).label, '满足');
  assert.equal(edges().find(edge => edge.toId === child.id).label, '未达标');
  assert.equal(root.condition.trueNodeId, adult.id);
  assert.equal(root.condition.falseNodeId, child.id);
});

test('workflow layout keeps branches on stable lanes through joins and detached nodes', () => {
  const nodes = ['start', 'detached', 'end', 'lower', 'lower-middle', 'upper', 'upper-middle', 'join']
    .map(id => ({ id, x: 100, y: 100 }));
  const edges = [
    ['start', 'upper'], ['start', 'lower'], ['upper', 'upper-middle'], ['lower', 'lower-middle'],
    ['upper-middle', 'join'], ['lower-middle', 'join'], ['join', 'end']
  ].map(([source, target]) => ({ source, target }));
  const slots = () => Object.fromEntries(layoutWorkflowNodes(nodes, edges)
    .map(({ id, depth, row }) => [id, [depth, row]]));
  const arranged = slots();
  assert.deepEqual(arranged, {
    start: [0, 0], upper: [1, 0], 'upper-middle': [2, 0], lower: [1, 1], 'lower-middle': [2, 1],
    join: [3, 0], end: [4, 0], detached: [0, 2]
  });
  nodes.forEach((node, index) => { node.x = 200 - index * 100; node.y = index * 30; });
  assert.deepEqual(slots(), arranged);
  edges.push({ source: 'end', target: 'start' });
  const cyclic = Object.values(slots());
  assert.equal(new Set(cyclic.map(slot => String(slot))).size, nodes.length);
  assert.equal(edges.at(-1).target, 'start');
});

test('story-studio builds branching Yuzusoft-style flowchart layout and prunes deleted children cleanly', () => {
  const proj = createStoryProject({
    title: '星夜咖啡馆',
    chapter: '第一章',
    scene: '门前街道',
    summary: '细雨中的初遇',
    initialFlags: { trust: 0 },
    endings: [{ id: 'e1', title: 'True End', mode: 'all', conditions: [{ flag: 'trust', op: '>=', value: 2 }], description: '' }]
  });
  assert.equal(proj.nodes.length, 1);
  const rootId = proj.entryNodeId;

  const branchA = addStoryChildNode(proj, rootId, {
    asChoice: true,
    choiceText: '推门进入',
    title: '咖啡厅吧台',
    speaker: '艾拉',
    text: '欢迎光临，今天想喝点什么？'
  });
  const branchB = addStoryChildNode(proj, rootId, {
    asChoice: true,
    choiceText: '在屋檐避雨',
    title: '雨中等待',
    isEnding: true,
    endingTitle: '错过的雨夜'
  });
  const followA = addStoryChildNode(proj, branchA.id, {
    title: '点一杯手冲',
    text: '香气四溢。'
  });

  assert.equal(proj.nodes.length, 4);
  const layout = buildStoryTreeLayout(proj.nodes, proj.entryNodeId);
  assert.equal(layout.items.length, 4);
  assert.equal(layout.orphans.length, 0);
  assert.ok(layout.cols >= 3);
  assert.ok(layout.rows >= 2);
  assert.ok(layout.edges.some(e => e.fromId === rootId && e.toId === branchA.id && e.label === '推门进入'));
  assert.ok(layout.edges.some(e => e.fromId === branchA.id && e.toId === followA.id));

  assert.equal(deleteStoryNode(proj, rootId), false);
  assert.equal(deleteStoryNode(proj, branchB.id), true);
  assert.equal(proj.nodes.some(n => n.id === branchB.id), false);
});

test('compactGameGraphForTree summarizes linear dialogue chains while preserving branch & ending nodes', () => {
  const game = {
    graph: {
      entryNodeId: 'n1',
      nodes: [
        { id: 'n1', chapter: '序', sceneTitle: '街角', speaker: 'A', text: '1', nextNodeId: 'n2', choices: [] },
        { id: 'n2', chapter: '序', sceneTitle: '街角', speaker: 'A', text: '2', nextNodeId: 'n3', choices: [] },
        { id: 'n3', chapter: '序', sceneTitle: '咖啡店', speaker: 'B', text: '选择', choices: [{ text: '左', targetNodeId: 'n4' }, { text: '右', targetNodeId: 'n5' }] },
        { id: 'n4', chapter: '结', sceneTitle: '结局A', speaker: 'A', text: 'end A', isEnding: true, choices: [] },
        { id: 'n5', chapter: '结', sceneTitle: '结局B', speaker: 'B', text: 'end B', isEnding: true, choices: [] }
      ]
    }
  };
  const compacted = compactGameGraphForTree(game, { maxNodes: 4 });
  assert.equal(compacted.summarized, true);
  assert.ok(compacted.nodes.some(n => n.id === 'n3'));
  assert.ok(compacted.nodes.some(n => n.id === 'n4'));
  assert.ok(compacted.nodes.some(n => n.id === 'n5'));
});

test('resolveStoryWorkspaceConfig pulls world, factions, and characters cleanly', () => {
  const state = initialState();
  const libWorld = validateWorld({
    id: 'w1',
    name: '雾海群岛',
    background: '蒸汽与海风交织的世界',
    factions: [{ id: 'f1', name: '灯塔守望团', description: '守护航道' }],
    entries: [{ id: 'we1', name: '潮汐', keys: ['潮汐'], content: '每六小时涨落一次', alwaysOn: false }],
    initialFlags: { legacy: 99 },
    endings: []
  });
  const charA = validateCharacter({ id: 'c1', name: '诺亚', age: 21, role: '向导', personality: '沉着' });
  state.worldLibrary.push(libWorld);
  state.characterLibrary.push(charA);

  const proj = createStoryProject({
    title: '雾海航行',
    worldId: 'w1',
    characterIds: ['c1'],
    initialFlags: { courage: 3 },
    endings: [{ id: 'end-hero', title: '航线重开', mode: 'all', conditions: [{ flag: 'courage', op: '>=', value: 3 }], description: '' }]
  });
  const resolved = resolveStoryWorkspaceConfig(proj, state);
  assert.equal(resolved.world.name, '雾海群岛');
  assert.equal(resolved.world.initialFlags.courage, 3);
  assert.equal(resolved.world.endings.length, 1);
  assert.equal(resolved.worldFactions?.length, 1);
  assert.equal(resolved.characters.length, 1);
  assert.equal(resolved.characters[0].name, '诺亚');
});

test('asset-tree supports 3+ levels of infinite recursive custom subfolders and clean cascade deletion', () => {
  const state = initialState();
  state.assetPacks.push({ id: 'pack:my-pack', name: '自制立绘包', cover: '' });
  state.assets.push({ id: 'a1', name: '女主默认立绘', kind: 'portrait', category: 'portrait', packId: 'pack:my-pack', data: 'data:image/png;base64,AA==' });
  state.audioAssets.push({ id: 'au1', name: '雨夜主题曲', category: 'audio', packId: 'pack:my-pack', data: 'data:audio/wav;base64,AA==' });

  const entries0 = collectNormalizedAssets(state, []);
  const packs = listAssetPacks(state, entries0);
  assert.equal(packs.some(p => p.id === 'pack:my-pack' && p.count === 2), true);

  // Level 2 categories check
  const catView = listNodeContents(state, entries0, { packId: 'pack:my-pack', category: '' });
  assert.equal(catView.mode, 'categories');
  assert.equal(catView.categories.length, ASSET_CATEGORIES.length);
  assert.equal(catView.categories.find(c => c.id === 'portrait')?.count, 1);
  assert.equal(catView.categories.find(c => c.id === 'audio')?.count, 1);

  // Level 3 -> Level 4 -> Level 5 infinite recursive tree
  const fCharacter = createAssetTreeFolder(state, { packId: 'pack:my-pack', category: 'portrait', parentId: null, name: '角色A' });
  const fSummer = createAssetTreeFolder(state, { packId: 'pack:my-pack', category: 'portrait', parentId: fCharacter.id, name: '夏装' });
  const fNight = createAssetTreeFolder(state, { packId: 'pack:my-pack', category: 'portrait', parentId: fSummer.id, name: '夜间表情' });

  state.libraryLocations.assets['asset:a1'] = fNight.id;
  const entries1 = collectNormalizedAssets(state, []);

  // Top folder sees recursive count = 1
  const lvl3 = listNodeContents(state, entries1, { packId: 'pack:my-pack', category: 'portrait', folderId: null });
  assert.equal(lvl3.folders.find(f => f.id === fCharacter.id)?.itemCount, 1);

  // Deepest subfolder sees breadcrumb of length 3 and direct item
  const lvl5 = listNodeContents(state, entries1, { packId: 'pack:my-pack', category: 'portrait', folderId: fNight.id });
  assert.deepEqual(lvl5.breadcrumb.map(b => b.name), ['角色A', '夏装', '夜间表情']);
  assert.equal(lvl5.items.length, 1);

  // Deleting mid-level folder cascades children & moves item cleanly to parent fCharacter
  assert.equal(deleteAssetTreeFolder(state, fSummer.id), true);
  assert.equal(state.libraryLocations.assets['asset:a1'], fCharacter.id);
  assert.equal(state.libraryFolders.assetTree.some(f => f.id === fNight.id), false);
  assert.equal(assetPackKeyForGame('g1'), 'game:g1');
});

test('resolveCharacterModelConfig supports per-character llm/image/tts overrides and buildMessages omits internal UI metadata', () => {
  const state = initialState();
  state.settings.mode = 'demo';
  state.settings.llm = { protocol: 'openai', baseUrl: 'https://global.example/v1', apiKey: 'g-key', model: 'global-model' };
  state.settings.image = { protocol: 'openai', baseUrl: 'https://img.example/v1', apiKey: 'img-key', model: 'img-1' };
  state.settings.tts = { protocol: 'browser', baseUrl: '', apiKey: '', model: 'tts-1', voice: 'alloy', speed: 1 };

  const char = validateCharacter({
    id: 'c-override',
    name: '莉娜',
    age: 19,
    personality: '活泼',
    cover: 'data:image/png;base64,AA==',
    directChat: { messages: [{ role: 'user', text: 'hi' }], greetingIndex: 0 },
    modelOverrides: {
      llm: { enabled: true, protocol: 'anthropic', model: 'claude-3-7', apiKey: 'char-secret' },
      image: { enabled: true, protocol: 'gemini', model: 'gemini-image' },
      tts: { enabled: true, protocol: 'elevenlabs', voice: 'voice-99', speed: 1.15 }
    }
  });

  const fallbackChar = validateCharacter({ id: 'c-plain', name: '普通', age: 20, personality: '平静' });
  const globalLlm = resolveCharacterModelConfig(fallbackChar, 'llm', state.settings);
  assert.equal(globalLlm.isCustom, false);
  assert.equal(globalLlm.mode, 'demo');
  assert.equal(globalLlm.config.model, 'global-model');

  const customLlm = resolveCharacterModelConfig(char, 'llm', state.settings);
  assert.equal(customLlm.isCustom, true);
  assert.equal(customLlm.mode, 'live');
  assert.equal(customLlm.config.protocol, 'anthropic');
  assert.equal(customLlm.config.model, 'claude-3-7');
  assert.equal(customLlm.config.apiKey, 'char-secret');

  const customImg = resolveCharacterModelConfig(char, 'image', state.settings);
  assert.equal(customImg.config.protocol, 'gemini');
  assert.equal(customImg.config.model, 'gemini-image');

  const customTts = resolveCharacterModelConfig(char, 'tts', state.settings);
  assert.equal(customTts.config.protocol, 'elevenlabs');
  assert.equal(customTts.config.voice, 'voice-99');
  assert.equal(customTts.config.speed, 1.15);

  state.characters = [char];
  const msgs = buildMessages(state, '你好');
  const sysText = msgs.map(m => m.content).join('\n');
  assert.equal(sysText.includes('char-secret'), false);
  assert.equal(sysText.includes('directChat'), false);
  assert.equal(sysText.includes('modelOverrides'), false);
});

function makeCanonGameFixture() {
  const nodes = [
    { id: 'n1', chapter: '序章', sceneTitle: '站前广场', speaker: '柚希', text: '初到小镇的清晨微风。', nextNodeId: 'n2', choices: [], flagsSet: {}, flagsDelta: {} },
    { id: 'n2', chapter: '序章', sceneTitle: '商店街', speaker: '千绘莉', text: '发传单时险些撞在一起。', nextNodeId: 'n3', choices: [], flagsSet: {}, flagsDelta: {} },
    { id: 'n3', chapter: '第一章', sceneTitle: 'Setaria 门口', speaker: '莓华', text: '欢迎来到咖啡厅 Setaria。', nextNodeId: 'n4', choices: [], flagsSet: {}, flagsDelta: {} },
    { id: 'n4', chapter: '第一章', sceneTitle: '大厅吧台', speaker: '娜娜', text: '试吃刚出炉的巧克力蛋糕。', nextNodeId: 'n5', choices: [], flagsSet: {}, flagsDelta: {} },
    { id: 'n5', chapter: '第一章', sceneTitle: '宿舍走廊', speaker: '美久栗', text: '今晚请多多指教♪', nextNodeId: null, choices: [], flagsSet: {}, flagsDelta: {} }
  ];
  return {
    id: 'g-canon',
    manifest: { title: '夕渚咖啡馆', entryNodeId: 'n1', assets: {}, mediaCatalog: {}, endings: [], initialFlags: { trust: 0 } },
    graph: { entryNodeId: 'n1', nodes },
    timelines: [],
    exploredNodeIds: [],
    replay: { nodeId: 'n1', path: ['n1'], flags: { trust: 0 }, stack: [], stage: { sprites: [] } },
    replayHistory: [],
    lore: {
      world: validateWorld({ ...defaultWorld, id: 'g-canon-world', name: '夕渚咖啡馆', background: '海滨小镇物语。', initialFlags: { trust: 0 }, endings: [] }),
      characters: [validateCharacter({ id: 'ch-1', name: '千绘莉', age: 18, personality: '温柔害羞' })],
      subworlds: []
    }
  };
}

test('compactGameGraphForTree retains AI branch anchors across large graphs and builds fork/rejoin layout edges', () => {
  const game = makeCanonGameFixture();
  game.timelines = [
    {
      id: 'tl-active',
      name: '广场闲聊分支',
      nodeId: 'n2',
      story: {
        scene: '商店街',
        turn: 1,
        line: { speaker: '千绘莉', text: '稍微聊了几句天气。' },
        fork: { name: '广场闲聊分支', instruction: '聊聊今天天气', sourceNodeId: 'n2', status: 'converged', rejoinedNodeId: 'n4' }
      }
    }
  ];

  // Compact below total nodes (maxNodes: 4 < 5 nodes) while preserving mid-chain anchor n2 and rejoin target n4
  const compacted = compactGameGraphForTree(game, { maxNodes: 4 });
  assert.equal(compacted.summarized, true);
  assert.ok(compacted.nodes.some(n => n.id === 'n2'), 'Exact branch anchor node n2 must be preserved');
  assert.ok(compacted.nodes.some(n => n.id === 'n4'), 'Converged canon rejoin target n4 must be preserved');
  assert.ok(compacted.nodes.some(n => n.id === 'fork:tl-active' && n.isFork), 'Timeline branch node must be attached');

  const layout = buildStoryTreeLayout(compacted.nodes, compacted.entryNodeId);
  assert.ok(layout.items.some(item => item.id === 'fork:tl-active'));
  assert.ok(layout.edges.some(e => e.fromId === 'n2' && e.toId === 'fork:tl-active' && e.isFork), 'Should emit fork edge from anchor node');
  assert.ok(layout.edges.some(e => e.fromId === 'fork:tl-active' && e.toId === 'n4' && e.isMerge && e.isRejoin), 'Converged fork should emit rejoin curve back to canon');
});

test('forkGameTimeline evaluates minor vs major branch impact and converges minor branches cleanly back to canon', () => {
  const game = makeCanonGameFixture();
  const state = initialState();
  state.games[game.id] = game;
  openGameTimeline(state, game);

  // Minor-impact inserted branch
  const minorFork = forkGameTimeline(state, game, { id: 'tl-minor', name: '夸奖晴天', instruction: '顺口夸了一句天气真好', nodeId: 'n1' });
  assert.equal(minorFork.fork.resumeNodeId, 'n2');
  assert.ok(minorFork.fork.upcomingCanon.length >= 2);

  const msgs = buildMessages(state, '继续对话');
  assert.match(msgs[0].content, /后续可衔接原作节点 ID/);
  assert.doesNotMatch(msgs[0].content, /发传单时险些撞在一起/);
  assert.match(msgs[0].content, /branchImpact/);
  assert.match(msgs[0].content, /rejoinCanonNodeId/);

  const parsedTurn = parseTurn('{"speaker":"千绘莉","text":"顺着刚才的话题走进商店街。","branchImpact":"minor","rejoinCanonNodeId":"n2"}');
  assert.equal(parsedTurn.branchImpact, 'minor');
  assert.equal(parsedTurn.rejoinCanonNodeId, 'n2');

  const d1 = demoTurn(state, '顺口夸了一句天气真好');
  assert.equal(d1.branchImpact, 'minor');
  assert.equal(d1.rejoinCanonNodeId, '');
  commitTurn(state, d1, '顺口夸了一句天气真好');
  assert.equal(state.story.fork.status, 'converging');

  const d2 = demoTurn(state, '嗯');
  assert.equal(d2.branchImpact, 'minor');
  assert.equal(d2.rejoinCanonNodeId, 'n2');
  commitTurn(state, d2, '嗯');

  convergeBranchToCanon(state, game, d2.rejoinCanonNodeId);
  assert.equal(state.story.mode, 'script');
  assert.equal(state.story.nodeId, 'n2');
  const archivedMinor = game.timelines.find(t => t.id === 'tl-minor');
  assert.equal(archivedMinor.story.fork.status, 'converged');
  assert.equal(archivedMinor.story.fork.rejoinedNodeId, 'n2');

  // Major-impact inserted branch diverges independently
  forkGameTimeline(state, game, { id: 'tl-major', name: '重大决定', instruction: '当场告白并决定彻底离开小镇', nodeId: 'n2' });
  const majorTurn = demoTurn(state, '我们离开这里吧');
  assert.equal(majorTurn.branchImpact, 'major');
  assert.equal(majorTurn.rejoinCanonNodeId, '');
  commitTurn(state, majorTurn, '我们离开这里吧');
  assert.equal(state.story.fork.status, 'diverged');
  assert.equal(state.story.fork.impactLevel, 'major');
});

test('listAssetPacks prioritizes manifest.assetCover and openGameTimeline syncs world factions', () => {
  const state = initialState();
  const game = makeCanonGameFixture();
  game.manifest.cover = 'media/other/story-cover.png';
  game.manifest.assetCover = 'media/bg/asset-cover.png';
  game.lore.world.factions = [
    { id: 'f-setaria', name: '咖啡厅 Setaria', description: '海滨小镇的欧风咖啡厅' }
  ];
  state.games[game.id] = game;

  const packs = listAssetPacks(state, []);
  const gamePack = packs.find(p => p.id === assetPackKeyForGame(game.id));
  assert.equal(gamePack?.cover, 'media/bg/asset-cover.png');

  openGameTimeline(state, game);
  assert.equal(state.worldUnits.length, 1);
  assert.equal(state.worldUnits[0].id, 'f-setaria');
});

test('resolveCharacterSprite resolves mood synonyms, blush cues, and outfit continuity/context', () => {
  const chieri = validateCharacter({
    id: 'chieri',
    name: '千绘莉',
    portrait: 'media/sprites/chieri_work_smile.png',
    expressions: [
      { id: 'w-smile', name: '微笑', tags: ['微笑'], image: 'media/sprites/chieri_work_smile.png' },
      { id: 'w-shy', name: '害羞', tags: ['害羞'], image: 'media/sprites/chieri_work_shy.png' },
      { id: 'w-shy-blush', name: '害羞（脸红）#2', tags: ['害羞（脸红）#2'], image: 'media/sprites/chieri_work_shy_blush.png' },
      { id: 'c-smile', name: '便服·微笑', tags: ['便服·微笑'], image: 'media/sprites/chieri_casual_smile.png' },
      { id: 'c-shy', name: '便服·害羞', tags: ['便服·害羞'], image: 'media/sprites/chieri_casual_shy.png' },
      { id: 'c-shy-blush', name: '便服·害羞（脸红）#2', tags: ['便服·害羞（脸红）#2'], image: 'media/sprites/chieri_casual_shy_blush.png' },
      { id: 'c-happy', name: '便服·开心', tags: ['便服·开心'], image: 'media/sprites/chieri_casual_happy.png' }
    ]
  });

  // Synonym ("羞怯") + everyday café work scene picks work shy without blush
  assert.equal(
    resolveCharacterSprite(chieri, { mood: '羞怯', scene: '咖啡厅 Setaria 吧台' }).src,
    'media/sprites/chieri_work_shy.png'
  );
  // Explicit blush cue + casual beach scene picks casual shy with blush
  assert.equal(
    resolveCharacterSprite(chieri, { mood: '羞涩', text: '千绘莉害羞得脸红了', scene: '夕渚镇海滨步道（黄昏）' }).src,
    'media/sprites/chieri_casual_shy_blush.png'
  );
  // Outfit continuity: without a new scene override, inherits casual outfit from currentSrc
  assert.equal(
    resolveCharacterSprite(chieri, { mood: '兴奋', currentSrc: 'media/sprites/chieri_casual_shy.png' }).src,
    'media/sprites/chieri_casual_happy.png'
  );
  // Silent listener at beach adapts to casual outfit automatically
  assert.equal(
    resolveCharacterSprite(chieri, { mood: '', text: '', scene: '夕渚镇广场（白天）' }).src,
    'media/sprites/chieri_casual_smile.png'
  );
});

test('hijack stage direction updates backgrounds and cast by context and restores cleanly on rollback', () => {
  const assets = {
    'bg/bg02DAY.png': 'media/bg/场景背景/02号场景·白天.png',
    'bg/bg34DAY.png': 'media/bg/场景背景/34号场景·白天.png',
    'bg/bg34EVE.png': 'media/bg/场景背景/34号场景·黄昏.png',
    'cg/ev201a.png': 'media/other/事件插画/事件201/事件201·差分甲.png',
    'sp/chieri_work_smile': 'media/sprites/千绘莉/千绘莉·姿势01·服装甲·微笑.png',
    'sp/chieri_casual_shy': 'media/sprites/千绘莉/千绘莉·姿势01·服装乙·害羞.png',
    'sp/mikuri_work_happy': 'media/sprites/美久栗/美久栗·姿势01·服装甲·开心.png'
  };
  const mediaCatalog = {
    'media/bg/场景背景/02号场景·白天.png': { source: 'bg/bg02DAY.png', roles: ['bg'] },
    'media/bg/场景背景/34号场景·白天.png': { source: 'bg/bg34DAY.png', roles: ['bg'] },
    'media/bg/场景背景/34号场景·黄昏.png': { source: 'bg/bg34EVE.png', roles: ['bg'] },
    'media/other/事件插画/事件201/事件201·差分甲.png': { source: 'cg/ev201a.png', roles: ['cg'] },
    'media/sprites/千绘莉/千绘莉·姿势01·服装甲·微笑.png': { source: 'sprites/chi01a_001.png', roles: ['portrait'] },
    'media/sprites/千绘莉/千绘莉·姿势01·服装乙·害羞.png': { source: 'sprites/chi01b_201.png', roles: ['portrait'] },
    'media/sprites/美久栗/美久栗·姿势01·服装甲·开心.png': { source: 'sprites/mik01a_101.png', roles: ['portrait'] }
  };
  const chieri = validateCharacter({
    id: 'ch-c',
    name: '千绘莉',
    portrait: 'media/sprites/千绘莉/千绘莉·姿势01·服装甲·微笑.png',
    expressions: [
      { id: 'c1', name: '微笑', tags: ['微笑'], image: 'media/sprites/千绘莉/千绘莉·姿势01·服装甲·微笑.png' },
      { id: 'c2', name: '便服·害羞', tags: ['便服·害羞'], image: 'media/sprites/千绘莉/千绘莉·姿势01·服装乙·害羞.png' }
    ]
  });
  const mikuri = validateCharacter({
    id: 'ch-m',
    name: '美久栗',
    portrait: 'media/sprites/美久栗/美久栗·姿势01·服装甲·开心.png',
    expressions: [
      { id: 'm1', name: '开心', tags: ['开心'], image: 'media/sprites/美久栗/美久栗·姿势01·服装甲·开心.png' }
    ]
  });
  const game = {
    id: 'g-amairo',
    manifest: { title: '巧克甜恋', entryNodeId: 'n1', assets, mediaCatalog, endings: [], initialFlags: { trust: 0 } },
    graph: {
      entryNodeId: 'n1',
      nodes: [
        { id: 'n1', chapter: '序章', bg: 'bg/bg02DAY.png', speaker: '千绘莉', text: '欢迎来到 Setaria。', sprites: [{ characterKey: '千绘莉', src: 'sp/chieri_work_smile', position: 'center' }], nextNodeId: 'n2', choices: [], flagsSet: {}, flagsDelta: {} },
        { id: 'n2', chapter: '序章', speaker: '旁白', text: '原作未来保密对白文本', nextNodeId: null, choices: [], flagsSet: {}, flagsDelta: {} }
      ]
    },
    timelines: [],
    exploredNodeIds: [],
    replay: { nodeId: 'n1', path: ['n1'], flags: { trust: 0 }, stack: [], stage: { sprites: [{ characterKey: '千绘莉', src: 'sp/chieri_work_smile', position: 'center' }], bg: 'bg/bg02DAY.png' } },
    replayHistory: [],
    lore: {
      world: validateWorld({ ...defaultWorld, id: 'w-a', name: '巧克甜恋', background: '夕渚镇。', initialFlags: { trust: 0 }, endings: [] }),
      characters: [chieri, mikuri],
      subworlds: []
    }
  };

  const catalog = buildGameBackgroundCatalog(game);
  assert.equal(catalog.length, 3);
  assert.equal(resolveGameBackgroundKey(game, { input: '我们一起去海边看黄昏晚霞吧', currentBg: 'bg/bg02DAY.png' }), 'bg/bg34EVE.png');
  // Time-of-day shift on same location without moving
  assert.equal(resolveGameBackgroundKey(game, { text: '夜幕还没降临，只是来到了傍晚黄昏', currentBg: 'bg/bg34DAY.png' }), 'bg/bg34EVE.png');
  // Stable when no location or time change exists
  assert.equal(resolveGameBackgroundKey(game, { text: '她只是轻轻笑了笑', currentBg: 'bg/bg02DAY.png' }), 'bg/bg02DAY.png');

  const state = initialState();
  state.games[game.id] = game;
  openGameTimeline(state, game);
  forkGameTimeline(state, game, { id: 'tl-dir', name: '海边散步', instruction: '和千绘莉去海边看黄昏晚霞', nodeId: 'n1' });

  const stageCtx = buildHijackStageContext(state, game);
  const msgs = buildMessages(state, '去海边', null, stageCtx);
  assert.match(msgs[0].content, /可用场景背景/);
  assert.match(msgs[0].content, /bg\/bg34EVE\.png/);
  assert.doesNotMatch(msgs[0].content, /原作未来保密对白文本/);

  const parsed = parseTurn('{"speaker":"千绘莉","mood":"羞怯","scene":"夕渚镇海滨步道（黄昏）","bg":"bg/bg34EVE.png","present":["千绘莉","美久栗"],"text":"海风吹起她的长发。"}');
  assert.equal(parsed.bg, 'bg/bg34EVE.png');
  assert.deepEqual(parsed.present, ['千绘莉', '美久栗']);

  commitTurn(state, parsed, '和千绘莉去海边看黄昏晚霞');
  applyHijackStageDirection(state, game, parsed, '和千绘莉去海边看黄昏晚霞');
  assert.equal(state.story.sourceStage.bg, 'bg/bg34EVE.png');
  const chieriOnStage = state.story.sourceStage.sprites.find(s => s.characterKey === '千绘莉');
  assert.equal(chieriOnStage?.src, 'sp/chieri_casual_shy');
  assert.equal(chieriOnStage?.activeSpeaker, true);
  assert.equal(state.story.sourceStage.sprites.some(s => s.characterKey === '美久栗'), true);

  assert.equal(rollback(state), true);
  assert.equal(state.story.sourceStage.bg, 'bg/bg02DAY.png');
  assert.equal(state.story.sourceStage.sprites.find(s => s.characterKey === '千绘莉')?.src, 'sp/chieri_work_smile');
});

test('cover picker collects all library images without the 48-item cap and filters cleanly', () => {
  const gameA = { id: 'game-a', manifest: { title: '巧克甜恋' } };
  const gameB = { id: 'game-b', manifest: { title: '另一部作品' } };
  const rows = [];
  for (let i = 0; i < 60; i++) {
    rows.push({
      game: gameA,
      ref: `game-media:game-a:media/bg/scene_${i}.png`,
      name: `scene_${i}.png`,
      source: `bg/scene_${i}.png`,
      roles: ['bg'],
      bindings: []
    });
  }
  rows.push({
    game: gameA,
    ref: 'game-media:game-a:media/other/cg_star.png',
    name: 'cg_star.png',
    source: 'cg/cg_star.png',
    roles: ['other', 'cg'],
    bindings: []
  });
  rows.push({
    game: gameB,
    ref: 'game-media:game-b:media/sprites/chieri_smile.png',
    name: 'chieri_smile.png',
    source: 'fg/chieri_smile.png',
    roles: ['portrait'],
    bindings: [{ characterKey: '千绘莉' }]
  });
  rows.push({
    game: gameA,
    ref: 'game-media:game-a:media/audio/bgm01.ogg',
    name: 'bgm01.ogg',
    source: 'audio/bgm01.ogg',
    roles: ['bgm'],
    bindings: []
  });

  const state = {
    gallery: [{ scene: '星空屋顶', data: 'data:image/png;base64,AAA' }],
    assets: [{ name: '自定义咖啡馆.png', data: 'data:image/png;base64,BBB' }]
  };

  const candidates = collectCoverPickerCandidates(state, rows);
  assert.equal(candidates.length, 64);
  assert.equal(candidates.find(c => c.val.includes('scene_59'))?.label, 'scene_59.png');
  assert.equal(candidates.find(c => c.val.includes('cg_star'))?.category, 'cg');
  assert.equal(filterCoverPickerCandidates(candidates, { category: 'bg' }).length, 60);
  assert.equal(filterCoverPickerCandidates(candidates, { category: 'cg' }).length, 2);
  assert.equal(filterCoverPickerCandidates(candidates, { packId: 'game:game-b' }).length, 1);
  assert.equal(filterCoverPickerCandidates(candidates, { query: '千绘莉' }).length, 1);
  assert.equal(filterCoverPickerCandidates(candidates, { query: 'scene_55' }).length, 1);
});

test('listAssetPacks respects explicit coverCleared across game, custom, and manual packs', () => {
  const state = initialState();
  const game = {
    id: 'g-clear',
    manifest: { title: '测试包', cover: 'media/bg/story.png', assetCover: '' },
    graph: { nodes: [] }
  };
  state.games[game.id] = game;
  state.assetPacks = [{ id: 'pack:cp1', name: '个人包', cover: '' }];
  state.assets = [
    { id: 'a1', name: 'bg1.png', kind: 'bg', packId: 'pack:cp1', data: 'data:image/png;base64,AAA' },
    { id: 'a2', name: 'bg2.png', kind: 'bg', data: 'data:image/png;base64,BBB' }
  ];

  const entries = collectNormalizedAssets(state, [
    { game, path: 'media/bg/story.png', ref: 'game-media:g-clear:media/bg/story.png', name: 'story.png', source: 'bg/story.png', roles: ['bg'], bindings: [] }
  ]);

  let packs = listAssetPacks(state, entries);
  assert.equal(packs.find(p => p.id === 'game:g-clear')?.cover, 'media/bg/story.png');
  assert.equal(packs.find(p => p.id === 'pack:cp1')?.cover, 'data:image/png;base64,AAA');
  assert.equal(packs.find(p => p.id === 'manual')?.cover, 'data:image/png;base64,BBB');

  // Clear all three explicitly
  game.manifest.assetCoverCleared = true;
  state.assetPacks[0].coverCleared = true;
  state.manualAssetPackCoverCleared = true;

  packs = listAssetPacks(state, entries);
  assert.equal(packs.find(p => p.id === 'game:g-clear')?.cover, '');
  assert.equal(packs.find(p => p.id === 'game:g-clear')?.coverCleared, true);
  assert.equal(packs.find(p => p.id === 'pack:cp1')?.cover, '');
  assert.equal(packs.find(p => p.id === 'pack:cp1')?.coverCleared, true);
  assert.equal(packs.find(p => p.id === 'manual')?.cover, '');
  assert.equal(packs.find(p => p.id === 'manual')?.coverCleared, true);

  // Re-uploading a custom cover clears the cleared flag behavior
  game.manifest.assetCover = 'data:image/png;base64,CCC';
  game.manifest.assetCoverCleared = false;
  packs = listAssetPacks(state, entries);
  assert.equal(packs.find(p => p.id === 'game:g-clear')?.cover, 'data:image/png;base64,CCC');
  assert.equal(packs.find(p => p.id === 'game:g-clear')?.coverCleared, false);
});

test('listCharacterPacks groups cards by folder, uses game cover fallback, and honors coverCleared', () => {
  const state = initialState();
  const game = {
    id: 'game-cp',
    manifest: { title: '夕渚咖啡馆', cover: 'media/bg/story.png', assetCover: '' },
    graph: { nodes: [] }
  };
  state.games[game.id] = game;
  state.characterLibrary = [
    { id: 'c1', name: '千绘莉', gameMediaId: 'game-cp', group: '夕渚咖啡馆', portrait: 'media/sprites/c1.png' },
    { id: 'c2', name: '莓华', gameMediaId: 'game-cp', group: '夕渚咖啡馆', portrait: 'media/sprites/c2.png' }
  ];
  const folders = [
    { id: 'group:夕渚咖啡馆', name: '夕渚咖啡馆' },
    { id: 'custom:empty', name: '待创作角色' }
  ];
  const getFolderId = c => `group:${c.group || ''}`;

  let packs = listCharacterPacks(state, folders, getFolderId);
  assert.equal(packs.length, 2);
  assert.equal(packs[0].cover, 'media/bg/story.png');
  assert.equal(packs[0].count, 2);
  assert.equal(packs[0].subtitle, '千绘莉 · 莓华');
  assert.equal(packs[1].count, 0);
  assert.equal(packs[1].cover, '');
  assert.match(packs[1].subtitle, /空角色包/);

  folders[0].coverCleared = true;
  packs = listCharacterPacks(state, folders, getFolderId);
  assert.equal(packs[0].cover, '');
  assert.equal(packs[0].coverCleared, true);

  folders[0].cover = 'data:image/png;base64,DDD';
  delete folders[0].coverCleared;
  packs = listCharacterPacks(state, folders, getFolderId);
  assert.equal(packs[0].cover, 'data:image/png;base64,DDD');
  assert.equal(packs[0].coverCleared, false);
});

test('computeStageAspectRatio and syncStageBackgroundAspect clamp ratios and handle non-image states', () => {
  assert.equal(computeStageAspectRatio(1280, 720), Number((16 / 9).toFixed(6)));
  assert.equal(computeStageAspectRatio(1024, 768), Number((4 / 3).toFixed(6)));
  assert.equal(computeStageAspectRatio(3000, 900), 2.4);
  assert.equal(computeStageAspectRatio(400, 900), 0.75);
  assert.equal(computeStageAspectRatio(0, 720), null);
  assert.equal(computeStageAspectRatio(Number.NaN, 720), null);

  const props = new Map([['--stage-bg-aspect', '1.5']]);
  const stage = {
    isConnected: true,
    style: {
      setProperty(k, v) { props.set(k, v); },
      removeProperty(k) { props.delete(k); }
    },
    querySelector() { return null; }
  };

  syncStageBackgroundAspect(stage, { tagName: 'DIV' });
  assert.equal(props.has('--stage-bg-aspect'), false);

  syncStageBackgroundAspect(stage, { tagName: 'IMG', complete: true, naturalWidth: 1280, naturalHeight: 720 });
  assert.equal(props.get('--stage-bg-aspect'), String(Number((16 / 9).toFixed(6))));

  let loadHandler = null;
  const asyncImg = {
    tagName: 'IMG',
    complete: false,
    naturalWidth: 0,
    naturalHeight: 0,
    addEventListener(type, fn) { if (type === 'load') loadHandler = fn; }
  };
  syncStageBackgroundAspect(stage, asyncImg);
  assert.equal(typeof loadHandler, 'function');
  asyncImg.naturalWidth = 1024;
  asyncImg.naturalHeight = 768;
  loadHandler();
  assert.equal(props.get('--stage-bg-aspect'), String(Number((4 / 3).toFixed(6))));
});

test('protagonist user card name replaces original protagonist alias dynamically across replay, history, fork and timeline', () => {
  const game = makeCanonGameFixture();
  game.graph.nodes[0].isPlayer = true;
  game.lore.protagonist = { id: 'protagonist-amairo-yuzuki', name: '城川柚希', alias: '柚希' };

  const state = initialState();
  state.games[game.id] = game;
  state.story.player = { name: '刘承柱', identity: '', avatar: '' };

  openGameTimeline(state, game);
  assert.equal(state.story.line.speaker, '刘承柱');
  assert.equal(state.story.line.isPlayer, true);

  const mappedText = replaceProtagonistNamesInText('欢迎城川先生、柚希君以及城川柚希来到 Setaria！', { game, playerName: '刘承柱' });
  assert.equal(mappedText, '欢迎刘承柱先生、刘承柱以及刘承柱来到 Setaria！');
  assert.equal(resolveProtagonistSpeaker('柚希＆千绘莉', { game, playerName: '刘承柱' }), '刘承柱＆千绘莉');

  const history = buildScriptHistory(game, game.replay, '刘承柱');
  assert.equal(history[0].speaker, '刘承柱');

  const forked = forkGameTimeline(state, game, { id: 'tl-name', name: '对话', instruction: '我答应你', nodeId: 'n1' });
  assert.equal(forked.line.speaker, '刘承柱');

  // Switching back to an existing branch preserves the currently active user card player name
  state.story.player.name = '新主角';
  openGameTimeline(state, game, 'tl-name');
  assert.equal(state.story.player.name, '新主角');

  const compacted = compactGameGraphForTree(game, { maxNodes: 50, playerName: '刘承柱' });
  assert.equal(compacted.nodes[0].speaker, '刘承柱');
});

test('independent branch endings emit fork-ending nodes and converging branches emit rejoin edges in ReactFlow timeline layout', () => {
  const game = makeCanonGameFixture();
  const state = initialState();
  state.games[game.id] = game;
  openGameTimeline(state, game);

  forkGameTimeline(state, game, { id: 'tl-indep', name: '独自离开', instruction: '决定带着千绘莉一起离开夕渚镇', nodeId: 'n2' });
  const parsed = parseTurn(JSON.stringify({
    speaker: '千绘莉',
    text: '无论走到哪里，我都跟着你。',
    mood: '微笑',
    choices: [],
    delta: {},
    branchImpact: 'major',
    independentEnding: { title: '独立结局 · 远方的黎明', description: '两人乘上清晨第一班列车离开小镇。' }
  }));
  const setup = { ...parsed, newFlags: [{key:'远行准备', initial:0, delta:1, reason:'准备出发'}],
    newEndings: [{title:parsed.independentEnding.title, description:parsed.independentEnding.description,
      mode:'all', conditions:[{flag:'远行准备',op:'>=',value:2}]}] };
  assert.equal(commitTurn(state, setup, '准备出发'), null);
  assert.equal(state.story.lastDynamicChanges.addedEndings.length, 1);
  assert.equal(commitTurn(state, parsed, '再等等'), null);
  assert.equal(commitTurn(state, {...parsed, independentEnding:null, delta:{远行准备:1}}, '买好车票'), null);
  const ending = commitTurn(state, parsed, '一起出发吧');
  assert.equal(ending?.title, '独立结局 · 远方的黎明');
  assert.equal(state.story.fork.status, 'ended');
  game.timelines[0].story = structuredClone(state.story);

  // Add a second converging branch to test preview rejoin edge as well
  game.timelines.push({
    id: 'tl-conv',
    name: '顺口寒暄',
    nodeId: 'n1',
    story: {
      scene: '商店街',
      turn: 1,
      line: { speaker: '千绘莉', text: '那我们进店吧。' },
      fork: { name: '顺口寒暄', instruction: '聊聊蛋糕', sourceNodeId: 'n1', status: 'converging', pendingRejoinNodeId: 'n3' }
    }
  });

  const compacted = compactGameGraphForTree(game, { maxNodes: 50 });
  const endNode = compacted.nodes.find(n => n.id === 'fork-ending:tl-indep');
  assert.ok(endNode, 'Independent ending node must exist');
  assert.equal(endNode.isForkEnding, true);
  assert.equal(endNode.title, '独立结局 · 远方的黎明');

  const layout = buildStoryTreeLayout(compacted.nodes, compacted.entryNodeId);
  assert.ok(layout.edges.some(e => e.fromId === 'fork:tl-indep' && e.toId === 'fork-ending:tl-indep' && e.isForkEnding));
  assert.ok(layout.edges.some(e => e.fromId === 'fork:tl-conv' && e.toId === 'n3' && e.isRejoin && e.rejoinState === 'converging'));
});

test('story timeline supports expanded node kinds, drag-connect helper, rejoin edges, and user custom presets', () => {
  const proj = createStoryProject({ title: '时间轴扩展测试', chapter: '序章' });
  const rootId = proj.entryNodeId;

  const freeNode = addStoryChildNode(proj, rootId, { nodeKind: 'player-free', choiceText: '主角自由插话' });
  const condNode = addStoryChildNode(proj, freeNode.id, { nodeKind: 'condition', condition: { flag: '信任度', op: '>=', value: 3 } });
  const rejoinNode = addStoryChildNode(proj, condNode.id, { nodeKind: 'rejoin', rejoinTargetId: rootId });
  const endNode = addStoryChildNode(proj, freeNode.id, { nodeKind: 'ending', asChoice: true, choiceText: '独自分线', endingTitle: '风铃约定' });

  assert.equal(freeNode.nodeKind, 'player-free');
  assert.equal(freeNode.speaker, '主角');
  assert.equal(condNode.nodeKind, 'condition');
  assert.equal(condNode.condition.flag, '信任度');
  assert.equal(rejoinNode.nodeKind, 'rejoin');
  assert.equal(rejoinNode.rejoinTargetId, rootId);
  assert.equal(endNode.isEnding, true);

  const extra = addStoryChildNode(proj, endNode.id, { nodeKind: 'dialogue' });
  const conn = connectStoryNodes(proj, condNode.id, extra.id);
  assert.equal(conn.ok, true);

  const layout = buildStoryTreeLayout(proj.nodes, proj.entryNodeId);
  assert.ok(layout.edges.some(e => e.fromId === rejoinNode.id && e.toId === rootId && e.isRejoin));

  const preset = createCustomTimelinePreset({
    name: '多分支汇流模板',
    kind: 'story',
    nodes: proj.nodes,
    entryNodeId: proj.entryNodeId,
    timelineLayout: { positions: { [rootId]: { x: 100, y: 120 } }, viewport: { x: 0, y: 0, zoom: 1 } }
  });
  const freshProj = createStoryProject({ title: '空白工程' });
  applyCustomTimelinePresetToStory(freshProj, preset);
  assert.equal(freshProj.nodes.length, proj.nodes.length);
  assert.equal(freshProj.timelineLayout.positions[rootId].x, 100);
});

test('timeline multi-workflows support editing, disconnecting, badge colors and default/custom presets for both games and stories', () => {
  const game = {
    id: 'g-tl-edit',
    manifest: { title: '测试原作', entryNodeId: 'n1', endings: [{ nodeId: 'n2', title: '原作结局' }] },
    graph: {
      nodes: [
        { id: 'n1', chapter: '序章', sceneTitle: '开端', speaker: '旁白', text: '开幕台词', nextNodeId: 'n2' },
        { id: 'n2', chapter: '终章', sceneTitle: '终点', speaker: '千绘莉', text: '原作终点', endingTitle: '原作结局', nextNodeId: null }
      ]
    },
    timelines: [],
    replay: { nodeId: 'n1' }
  };

  const wfs = ensureStoryTimelineWorkflows(game, { kind: 'game' });
  assert.equal(wfs.length, 1);
  assert.equal(wfs[0].id, DEFAULT_TIMELINE_WORKFLOW_ID);
  assert.equal(wfs[0].isDefault, true);
  assert.equal(wfs[0].nodes.find(n => n.id === 'n2')?.isCanonEnding, true);

  // Create custom timeline workflow on imported game, add & connect/disconnect nodes, set badge colors
  const customWf = createTimelineWorkflow(game, { kind: 'game', name: '魔改线', fromWorkflow: wfs[0] });
  assert.equal(customWf.isDefault, false);
  assert.equal(game.activeTimelineWorkflowId, customWf.id);
  customWf.defaultBadgeColor = '#7c3aed';
  customWf.nodes[0].badgeColor = '#db2777';

  const added = addStoryChildNode(customWf, 'n1', { nodeKind: 'player-free', asChoice: true, choiceText: '插话路线' });
  assert.ok(added);
  assert.equal(disconnectStoryNodes(customWf, 'n1', added.id), true);
  assert.equal(connectStoryNodes(customWf, 'n1', added.id).ok, true);

  // Save custom preset, apply to a fresh workflow, then reset default workflow back to canon
  const preset = createCustomTimelinePreset({
    name: '魔改预设',
    kind: 'game',
    defaultBadgeColor: customWf.defaultBadgeColor,
    nodes: customWf.nodes,
    entryNodeId: customWf.entryNodeId
  });
  assert.equal(preset.defaultBadgeColor, '#7c3aed');
  assert.equal(preset.nodes[0].badgeColor, '#db2777');

  const rendered = resolveTimelineRenderTree(game, customWf, { kind: 'game' });
  assert.ok(rendered.nodes.some(n => n.id === added.id));

  resetTimelineWorkflowToDefault(game, customWf, { kind: 'game' });
  assert.equal(customWf.nodes.some(n => n.id === added.id), false);
  assert.equal(customWf.defaultBadgeColor, '');

  applyCustomTimelinePresetToWorkflow(customWf, preset);
  assert.equal(customWf.defaultBadgeColor, '#7c3aed');
  assert.equal(customWf.nodes[0].badgeColor, '#db2777');

  assert.equal(deleteTimelineWorkflow(game, customWf.id, { kind: 'game' }), true);
  assert.equal(getActiveTimelineWorkflow(game, { kind: 'game' }).id, DEFAULT_TIMELINE_WORKFLOW_ID);
});

test('disconnecting a timeline edge keeps detached chains visible and preserves other links to the same node', () => {
  const story = createStoryProject({
    entryNodeId: 'entry',
    nodes: [
      { id: 'entry', choices: [
        { text: '白天', targetNodeId: 'town' },
        { text: '晚上', targetNodeId: 'town', effects: { night: 1 } }
      ] },
      { id: 'return', nodeKind: 'rejoin', rejoinTargetId: 'entry' },
      { id: 'town', nextNodeId: 'return' }
    ]
  });
  const layout = () => buildStoryTreeLayout(story.nodes, story.entryNodeId);
  const edges = () => layout().edges.filter(edge => edge.fromId === 'entry');
  assert.equal(new Set(edges().map(edge => edge.id)).size, 2);
  assert.ok(disconnectStoryNodes(story, 'entry', 'town', edges().find(edge => edge.label === '白天')));
  assert.deepEqual(story.nodes[0].choices, [{ text: '晚上', targetNodeId: 'town', effects: { night: 1 } }]);
  assert.ok(disconnectStoryNodes(story, 'entry', 'town', edges()[0]));
  const detached = layout();
  assert.equal(detached.items.length, 3);
  assert.equal(detached.items.find(item => item.id === 'town').depth, 0);
  assert.equal(detached.items.find(item => item.id === 'return').depth, 1);
  assert.ok(disconnectStoryNodes(story, 'return', 'entry', detached.edges.find(edge => edge.kind === 'rejoin')));
  assert.equal(layout().edges.length, 1);
  assert.ok(connectStoryNodes(story, 'entry', 'town').ok);
  assert.equal(layout().orphans.length, 0);
});

test('story cast selection distinguishes cards from different packages with the same original ID', () => {
  const state = initialState();
  const first = { id: 'character-1', name: '林', gameMediaId: 'pack-1' };
  const second = { ...first, gameMediaId: 'pack-2' };
  state.characterLibrary = [first, second];
  const castIds = ids => resolveStoryWorkspaceConfig(createStoryProject({ characterIds: ids }), state)
    .characters.map(card => card.gameMediaId);
  assert.deepEqual(castIds([characterIdentityKey(second)]), ['pack-2']);
  assert.deepEqual(castIds([first.id, characterIdentityKey(second)]), ['pack-1', 'pack-2']);
});

test('AI interruptions return to the immediate canon node and gate consequential choices', () => {
  const game = makeCanonGameFixture();
  const state = initialState();
  state.games[game.id] = game;
  openGameTimeline(state, game);
  const start = () => forkGameTimeline(state, game, { name: '插话', instruction: '早安', nodeId: 'n1' });
  start();
  const turn = parseTurn(JSON.stringify({ text:'早安。', choices:['问候','继续','离开'].map(text => ({text})),
    independentEnding:{title:'无条件结局'} }));
  assert.equal(commitTurn(state, turn, '早安'), null);
  assert.deepEqual(state.story.choices, []);
  assert.equal(commitTurn(state, {...turn, rejoinCanonNodeId:'n999'}, ''), null);
  assert.equal(state.story.fork.pendingRejoinNodeId, 'n2');
  convergeBranchToCanon(state, game);
  assert.equal(state.story.nodeId, 'n2');
  start();
  const key = {...turn, branchImpact:'major', decisionPoint:true};
  commitTurn(state, key, '离开这里');
  assert.equal(state.story.choices.length, 2);
  commitTurn(state, key, '继续');
  assert.deepEqual(state.story.choices, []);
  assert.equal(state.story.fork.pendingRejoinNodeId, '');
});

test('script history interleaves player and AI turns across convergence, save and rollback', () => {
  const game = makeCanonGameFixture(), state = initialState();
  state.games[game.id] = game;
  openGameTimeline(state, game);
  forkGameTimeline(state, game, {name:'问候', instruction:'早安', nodeId:'n1'});
  commitTurn(state, parseTurn('{"speaker":"千绘莉","text":"早上好。"}'), '早安');
  commitTurn(state, parseTurn('{"speaker":"千绘莉","text":"进来吧。"}'), '');
  convergeBranchToCanon(state, game);
  const read = cursor => buildScriptHistory(game, cursor).map(e => e.inserted ? e.text : e.nodeId);
  const expected = ['n1','早安','早上好。','进来吧。','n2'];
  assert.deepEqual(read(game.replay), expected);
  const snapshot = makeSave(state, '插话后');
  assert.ok(rollbackScriptTo(state, game, 0));
  assert.deepEqual(read(game.replay), ['n1']);
  restoreSave(state, snapshot);
  assert.deepEqual(read(state.story.sourceReplay), expected);
});
