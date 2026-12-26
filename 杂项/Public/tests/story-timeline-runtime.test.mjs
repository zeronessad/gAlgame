import test from 'node:test';
import assert from 'node:assert/strict';
import { applyDelta, commitTurn, initialState, makeSave, rollback } from '../src/engine.js';
import { GAME_SCHEMA, startReplay, validateGame } from '../src/story-graph.js';
import { deriveGameLore, restoreWorkspaceSnapshot, showReplay } from '../src/game-session.js';
import { buildStoryTreeLayout, createStoryProject, getActiveTimelineWorkflow, disconnectStoryNodes } from '../src/story-studio.js';
import { beginTimelineRun, compileTimeline, currentTimelineWorkflow, refreshTimelineChoices, stepTimelineRun } from '../src/story-timeline-runtime.js';

test('plays six authored node types, branches on flags, takes a reply, rejoins, then restores and rewinds', () => {
  const state = initialState();
  const project = createStoryProject({ id: 'cafe', title: '夜班', entryNodeId: 'intro', nodes: [
    { id: 'intro', title: '开场', text: '拉开窗帘。', nextNodeId: 'choose' },
    { id: 'choose', nodeKind: 'choice', text: '要怎么办？', choices: [
      { text: '帮忙', targetNodeId: 'check', effects: { 好感: 2 } },
      { text: '离开', targetNodeId: 'check', effects: {} }
    ] },
    { id: 'check', nodeKind: 'condition', condition: { flag: '好感', op: '>=', value: 2, trueNodeId: 'reply', falseNodeId: 'early' } },
    { id: 'reply', nodeKind: 'player-free', text: '你想说些什么？', nextNodeId: 'join' },
    { id: 'join', nodeKind: 'rejoin', text: '回到店里。', rejoinTargetId: 'late' },
    { id: 'early', nodeKind: 'ending', text: '你独自回家。', endingTitle: '道别' },
    { id: 'late', nodeKind: 'ending', text: '你们一起关灯。', endingTitle: '再会' }
  ] });
  state.stories = [project];
  state.world.initialFlags = { 好感: 0 };
  const workflow = getActiveTimelineWorkflow(project);
  const game = compileTimeline(workflow, null, state.world.initialFlags);
  const edges = buildStoryTreeLayout(workflow.nodes, workflow.entryNodeId).edges;
  assert.deepEqual(edges.filter(edge => edge.kind === 'condition').map(edge => edge.label).sort(), ['不满足', '满足']);
  state.story = { ...state.story, active: true, title: project.title, storyProjectId: project.id };
  beginTimelineRun(state, workflow, null);
  assert.ok(stepTimelineRun(state, game));
  assert.deepEqual(state.story.choices.map(choice => choice.text), ['帮忙', '离开']);
  const pathBeforeReply = [...state.story.sourceReplay.path];
  commitTurn(state, {speaker:'旁白', text:'她等着你的决定。', choices:[], delta:{}}, '请稍等一下');
  refreshTimelineChoices(state, game);
  assert.deepEqual(state.story.sourceReplay.path, pathBeforeReply);
  assert.deepEqual(state.story.choices.map(choice => choice.text), ['帮忙', '离开']);
  const save = makeSave(state, '抉择前');
  assert.ok(stepTimelineRun(state, game, 1));
  assert.equal(state.story.endingTitle, '道别');
  assert.ok(rollback(state));
  assert.equal(state.story.flags.好感, 0);
  assert.ok(stepTimelineRun(state, game, 0));
  assert.equal(state.story.timelineNodeKind, 'player-free');
  assert.deepEqual(state.story.sourceReplay.path, ['intro', 'choose', 'check', 'reply']);
  commitTurn(state, { speaker: '旁白', text: '店长点点头。', delta: {}, choices: [], mood: '', action: '' }, '我来收拾吧');
  state.story.flags = applyDelta(state.story.flags, { 好感: 1 });
  refreshTimelineChoices(state, game);
  const freeSave = makeSave(state, '插话后');
  assert.ok(stepTimelineRun(state, game));
  assert.equal(state.story.timelineNodeKind, 'rejoin');
  assert.ok(stepTimelineRun(state, game));
  assert.equal(state.story.flags.好感, 3);
  assert.equal(state.story.endingTitle, '再会');
  assert.equal(state.unlockedEndings.length, 2);
  restoreWorkspaceSnapshot(state, freeSave);
  assert.equal(state.story.line.text, '店长点点头。');
  assert.equal(currentTimelineWorkflow(state).workflow.id, workflow.id);
  const otherDevice = initialState();
  restoreWorkspaceSnapshot(otherDevice, freeSave);
  const imported = currentTimelineWorkflow(otherDevice).workflow;
  assert.equal(imported.id, workflow.id);
  assert.ok(stepTimelineRun(otherDevice, compileTimeline(imported, null, otherDevice.world.initialFlags)));
  assert.equal(otherDevice.story.nodeId, 'join');
  restoreWorkspaceSnapshot(state, save);
  assert.equal(state.story.timelineNodeKind, 'choice');
  assert.equal(state.story.flags.好感, 0);
});

test('loaded stage uses the saved presentation and editable graph while leaving the source project intact', () => {
  const state = initialState();
  const project = createStoryProject({ id: 'project', title: '舞台', entryNodeId: 'first', nodes: [
    { id: 'first', text: '保存时的开端', nextNodeId: 'next' }, { id: 'next', text: '保存时的后续' }
  ] });
  state.stories = [project];
  state.story = { ...state.story, id: 'story', title: project.title, active: true, storyProjectId: project.id };
  state.world.factions = [{ id: 'unit', name: '剧团' }];
  state.characters = [{ id: 'actor', name: '角色', modelOverrides: { llm: { apiKey: 'fixture-only', model: 'test' } } }];
  const workflow = getActiveTimelineWorkflow(project);
  workflow.defaultBadgeColor = '#443388';
  workflow.timelineLayout = { positions: { first: { x: 36, y: 71 } }, viewport: { x: 8, y: 14, zoom: 0.85 } };
  beginTimelineRun(state, workflow, null);
  assert.ok(stepTimelineRun(state, compileTimeline(workflow)));
  state.story.player.name = '保存时玩家';
  state.story.spriteManualOverrides = { actor: 'smile' };
  state.theme.opacity = 68;
  state.settings.audio.bgmId = 'saved-score';
  state.settings.dialogueMemory = { enabled: true, strategy: 'rolling' };
  const snapshot = makeSave(state, '测试');
  assert.equal(snapshot.characters[0].modelOverrides.llm.apiKey, '');
  assert.equal(state.characters[0].modelOverrides.llm.apiKey, 'fixture-only');

  project.nodes[1].text = '编辑器的新文本';
  workflow.nodes[1].text = '编辑器的新文本';
  workflow.timelineLayout.viewport.zoom = 1.2;
  state.theme.opacity = 95;
  state.worldUnits = [{ id: 'other', name: '另一作品' }];
  state.settings.dialogueMemory.strategy = 'inline';
  restoreWorkspaceSnapshot(state, snapshot);
  assert.equal(state.story.line.text, '保存时的后续');
  assert.equal(state.story.player.name, '保存时玩家');
  assert.equal(state.story.spriteManualOverrides.actor, 'smile');
  assert.equal(state.theme.opacity, 68);
  assert.equal(state.settings.audio.bgmId, 'saved-score');
  assert.equal(state.settings.dialogueMemory.strategy, 'rolling');
  assert.equal(state.worldUnits[0].id, 'unit');
  assert.equal(currentTimelineWorkflow(state).workflow.timelineLayout.viewport.zoom, 0.85);
  assert.equal(currentTimelineWorkflow(state).workflow.defaultBadgeColor, '#443388');
  assert.equal(project.nodes[1].text, '编辑器的新文本');
  assert.ok(rollback(state));
  assert.equal(state.story.loadedSaveId, snapshot.id);
  assert.equal(currentTimelineWorkflow(state).workflow.nodes[1].text, '保存时的后续');
});

test('the compiled timeline preserves omitted original dialogue, conditions and stage cues until the edge is edited', () => {
  const input = validateGame({ schema: GAME_SCHEMA, title: '夜班', entryNodeId: 'intro', assets: { cafe: 'media/bg/cafe.png' } }, { nodes: [
    { id: 'intro', text: '开场', bg: 'cafe', nextNodeId: 'init' },
    { id: 'init', internal: true, flagsSet: { trust: 3 }, nextNodeId: 'hidden' },
    { id: 'hidden', text: '省略台词', nextNodeId: 'choose' },
    { id: 'choose', choices: [
      { text: '进去', targetNodeId: 'walk', conditions: [{ flag: 'trust', op: '>=', value: 3 }], effects: { trust: 2 } },
      { text: '走开', targetNodeId: 'leave' }
    ] },
    { id: 'walk', text: '经过门口', nextNodeId: 'end' },
    { id: 'end', text: '到站', endingTitle: '顺利到站' },
    { id: 'leave', text: '离开', endingTitle: '提前道别' }
  ] });
  const state = initialState();
  const source = { ...input, id: 'game', replay: startReplay(input), timelines: [] };
  state.games.game = source;
  const workflow = { id: 'edit', entryNodeId: 'intro', nodes: [
    { id: 'intro', canonNodeId: 'intro', nextNodeId: 'choose', canonNextId: 'choose', choices: [] },
    { id: 'choose', canonNodeId: 'choose', choices: [
      { text: '进去', targetNodeId: 'end', canonTargetId: 'end', canonChoiceIndex: 0, effects: { trust: 2 } },
      { text: '走开', targetNodeId: 'leave', canonTargetId: 'leave', canonChoiceIndex: 1 }
    ] },
    { id: 'end', canonNodeId: 'end', nodeKind: 'ending' },
    { id: 'leave', canonNodeId: 'leave', nodeKind: 'ending' }
  ] };
  source.timelineWorkflows = [workflow];
  beginTimelineRun(state, workflow, source);
  const compiled = compileTimeline(workflow, source, state.world.initialFlags);
  assert.ok(stepTimelineRun(state, compiled));
  assert.deepEqual(state.story.sourceReplay.path, ['intro', 'init', 'hidden']);
  assert.equal(state.story.sourceStage.bg, 'cafe');
  assert.ok(stepTimelineRun(state, compiled));
  assert.ok(stepTimelineRun(state, compiled, 0));
  assert.equal(state.story.nodeId, 'walk');
  assert.equal(state.story.flags.trust, 5);
  assert.equal(source.replay.nodeId, 'intro');
  assert.ok(disconnectStoryNodes(workflow, 'intro', 'choose'));
  beginTimelineRun(state, workflow, source);
  assert.equal(stepTimelineRun(state, compileTimeline(workflow, source, state.world.initialFlags)), false);
  assert.equal(source.graph.nodes[0].nextNodeId, 'init');
});

function endingFixture({ bound = true, threshold = 1 } = {}) {
  const conditions = [{ flag: '温度', op: '>=', value: threshold }];
  const final = { nodeId: 'end', title: '回家', conditions };
  const game = validateGame({
    schema: GAME_SCHEMA, title: '路线验证', entryNodeId: 'first', initialFlags: { 温度: 1 },
    endings: [{ nodeId: 'part', title: '第一部结束' }, final]
  }, { nodes: [
    { id: 'first', text: '出发', nextNodeId: 'part' },
    { id: 'part', text: '未完待续', nextNodeId: 'choice' },
    { id: 'choice', text: '抉择', choices: [
      { text: '走小路', targetNodeId: 'end', effects: { 温度: 1 } },
      { text: '走大路', targetNodeId: 'end' }
    ] },
    { id: 'end', text: '到家了', endingTitle: '回家' }
  ] });
  const state = initialState();
  const source = state.games.route = { ...game, id: 'route', timelines: [] };
  state.story = { ...state.story, id: 'run', title: game.manifest.title, active: true };
  state.world = { ...state.world, name: '路线验证', initialFlags: { 温度: 1 },
    endings: [{ id: 'rule', title: '回家', mode: 'all', conditions, ...(bound && { nodeId: 'end' }) }] };
  const workflow = getActiveTimelineWorkflow(source, {kind:'game'});
  const compiled = compileTimeline(workflow, source, state.world.initialFlags);
  return { state, source, workflow, compiled };
}

test('a destination-bound ending cannot fire at launch, a chapter transition, a choice or a free reply', () => {
  const { state, source, workflow, compiled } = endingFixture();
  for (const id of ['first', 'part', 'choice']) {
    beginTimelineRun(state, workflow, source, id);
    assert.equal(state.story.nodeId, id);
    assert.equal(state.story.endingId, null);
    assert.equal(state.story.scriptFinished, false);
  }
  assert.equal(commitTurn(state, {speaker:'旁白', text:'等等', delta:{}, choices:[]}, '停一下'), null);
  refreshTimelineChoices(state, compiled);
  assert.equal(state.story.choices.length, 2);
  assert.deepEqual(state.unlockedEndings, []);
  assert.ok(stepTimelineRun(state, compiled, 1));
  assert.equal(state.story.endingId, 'end');
  assert.equal(state.story.endingTitle, '回家');
  assert.equal(state.unlockedEndings.length, 1);
  const saved = makeSave(state, '真正终点');
  beginTimelineRun(state, workflow, source, 'first');
  assert.equal(state.story.endingId, null);
  assert.equal(state.story.endingTitle, undefined);
  restoreWorkspaceSnapshot(state, saved);
  assert.equal(state.story.endingId, 'end');
});

test('terminal text cannot bypass a missing flag requirement, including on original replay', () => {
  const { state, source, workflow, compiled } = endingFixture({threshold:2});
  beginTimelineRun(state, workflow, source, 'choice');
  assert.ok(stepTimelineRun(state, compiled, 1));
  assert.equal(state.story.scriptFinished, true);
  assert.equal(state.story.endingId, null);
  showReplay(state, source, startReplay(source, 'end'));
  assert.equal(state.unlockedEndings.length, 0);
  beginTimelineRun(state, workflow, source, 'choice');
  assert.ok(stepTimelineRun(state, compiled, 0));
  assert.equal(state.story.endingId, 'end');
  assert.equal(state.unlockedEndings.length, 1);
});

test('loading a legacy false ending recovers its exact cursor and choices without mutating the slot', () => {
  const {state, source, workflow, compiled} = endingFixture();
  beginTimelineRun(state, workflow, source, 'part');
  assert.ok(stepTimelineRun(state, compiled));
  const save = makeSave(state, '旧进度');
  Object.assign(save.story, { endingId:'rule', endingTitle:'回家', endingDescription:'错误结局' });
  restoreWorkspaceSnapshot(state, save);
  assert.equal(save.story.endingId, 'rule');
  assert.equal(state.story.endingId, null);
  assert.equal(state.story.endingDescription, undefined);
  assert.deepEqual(state.story.sourceReplay.path, ['part','choice']);
  assert.equal(state.story.choices.length, 2);
  assert.ok(stepTimelineRun(state, compiled, 0));
  assert.equal(state.story.endingId,'end');
  assert.ok(rollback(state));
  assert.equal(state.story.endingId,null);
});

test('derived rules retain node bindings and older rule IDs still resolve through the manifest', () => {
  const {state,source,workflow,compiled} = endingFixture({threshold:2});
  state.world = deriveGameLore(source).world;
  assert.equal(state.world.endings[0].nodeId, 'end');
  delete state.world.endings[0].nodeId;
  beginTimelineRun(state, workflow, source);
  commitTurn(state, {speaker:'旁白',text:'升温',delta:{温度:1},choices:[]},'升温');
  assert.equal(state.story.endingId,null);
  assert.ok(stepTimelineRun(state,compiled));
  assert.equal(state.story.nodeId,'part');
  assert.equal(state.story.endingId,null);
});

test('global timeline rules require a new threshold crossing and remain independent of destination rules', () => {
  const {state,source,workflow,compiled} = endingFixture({bound:false});
  beginTimelineRun(state, workflow, source);
  assert.ok(stepTimelineRun(state,compiled));
  assert.equal(state.story.endingId,null);
  commitTurn(state, {speaker:'旁白',text:'降温',delta:{温度:-1},choices:[]},'降温');
  assert.equal(state.story.endingId,null);
  commitTurn(state, {speaker:'旁白',text:'升温',delta:{温度:1},choices:[]},'升温');
  assert.equal(state.story.endingId,'rule');
});

test('旧进度的全局门槛不能遮住起点，途中真正触发的结局仍可读回', () => {
  const {state,source,workflow,compiled} = endingFixture({bound:false});
  beginTimelineRun(state,workflow,source,'choice');
  const stale = makeSave(state,'旧的起点');
  Object.assign(stale.story,{endingId:'rule',endingTitle:'回家',endingDescription:'提前结束'});
  restoreWorkspaceSnapshot(state,stale);
  assert.equal(state.story.endingId,null);
  assert.equal(state.story.endingTitle,undefined);
  assert.equal(stale.story.endingId,'rule');
  assert.deepEqual(state.story.choices.map(c=>c.text),['走小路','走大路']);
  beginTimelineRun(state,workflow,source);
  stepTimelineRun(state,compiled);
  commitTurn(state,{speaker:'旁白',text:'降温',delta:{温度:-1},choices:[]},'降温');
  commitTurn(state,{speaker:'旁白',text:'升温',delta:{温度:1},choices:[]},'升温');
  const actual=makeSave(state,'途中触发');
  restoreWorkspaceSnapshot(state,actual);
  assert.equal(state.story.endingId,'rule');
});

test('旧存档停在最后一句也要核验该结局的条件，保留合法的同位置结局', () => {
  for (const choice of [0,1]) {
    const {state,source,workflow,compiled}=endingFixture({threshold:2});
    beginTimelineRun(state,workflow,source,'choice');
    assert.ok(stepTimelineRun(state,compiled,choice));
    const slot=makeSave(state,'原作末句');
    Object.assign(slot.story,{endingId:'end',endingTitle:'回家'});
    restoreWorkspaceSnapshot(state,slot);
    assert.equal(state.story.scriptFinished,true);
    assert.equal(state.story.endingId,choice===0?'end':null);
    assert.equal(state.story.nodeId,'end');
    assert.equal(slot.story.endingId,'end');
    assert.ok(rollback(state));
    assert.equal(state.story.nodeId,'choice');
  }
});
