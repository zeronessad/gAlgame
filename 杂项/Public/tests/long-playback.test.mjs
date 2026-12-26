import { historyIndex, historyPage } from '../src/history-view.js';
import { createStoryProject, getActiveTimelineWorkflow, createTimelineWorkflow, deleteTimelineWorkflow,
  resolveTimelineRenderTree, syncActiveTimelineToStoryProject, compactGameGraphForTree, normalizeStoryNode } from '../src/story-studio.js';
import { stageTimelineSource, isResumeSlot } from '../src/story-save.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { clearStoryStage, buildStoryHistoryEntries, commitTurn, initialState, makeSave, restoreSave, rollback, validateSaveSnapshot } from '../src/engine.js';
import { beginTimelineRun, compileTimeline, currentTimelineWorkflow, retainPlayingWorkflow, stepTimelineRun } from '../src/story-timeline-runtime.js';
import { appendPlayback, capturePlayback, playbackBase, restorePlayback } from '../src/playback-log.js';
import { refreshProjectProgress, savesOnStorySwitch, buildScriptHistory, forkGameTimeline, openGameTimeline, replayStep, restoreWorkspaceSnapshot, rollbackScriptTo } from '../src/game-session.js';
import { snapshotWorkspace, readGraphs } from '../src/workspace-graphs.js';

function fixture(count = 700) {
  const state = initialState();
  const nodes = Array.from({ length: count }, (_, i) => ({
    id: 'n' + i, text: '第' + i + '句', speaker: '旁白', nextNodeId: i + 1 < count ? 'n' + (i + 1) : null,
    nodeKind: 'dialogue', choices: [], flagsDelta: { 计数: 1 }, flagsSet: {}
  }));
  const flow = { id: 'timeline', name: '线路', entryNodeId: 'n0', nodes: [
    { ...nodes[0], canonNodeId: 'n0', canonNextId: null, nextNodeId: null }
  ] };
  const game = state.games.test = { id: 'test', graph: { nodes }, timelines: [], timelineWorkflows: [flow],
    manifest: { id: 'sample', title: '测试', entryNodeId: 'n0', initialFlags: {}, assets: {}, endings: [] },
    lore: { world: state.world, characters: [], subworlds: [] } };
  state.world.name = '测试';
  state.world.initialFlags = { 计数: 0 };
  state.story.active = true;
  state.story.id = 'stage';
  beginTimelineRun(state, flow, game);
  return { state, game, flow, plan: compileTimeline(flow, game, state.world.initialFlags) };
}

test('长篇回看保留开篇，存档和回溯保留插话、路径、标记与独立记忆', () => {
  const { state, plan } = fixture();
  for (let i = 0; i < 500; i++) assert.ok(stepTimelineRun(state, plan));
  state.story.memory = '旧记忆';
  commitTurn(state, { speaker: '旁白', text: '回应', choices: [], delta: {} }, '插话');
  state.story.memory = '新记忆';
  assert.ok(stepTimelineRun(state, plan));
  assert.equal(state.story.checkpoints.length, 48);
  const save = JSON.parse(JSON.stringify(makeSave(state, '里程碑')));
  assert.equal(save.story.checkpoints.length, 12);
  for (const point of save.story.checkpoints) {
    assert.equal(point.history.length, 0);
    assert.equal(point.sourceReplay.path.length, 1);
  }
  restoreSave(state, save);
  const entries = buildStoryHistoryEntries(state.story);
  assert.equal(entries.length, 504);
  assert.equal(entries[0].text, '第0句');
  assert.equal(entries[0].checkpointIndex, -1);
  assert.equal(entries.at(-3).text, '插话');
  assert.ok(rollback(state, entries.at(-2).checkpointIndex));
  assert.equal(state.story.memory, '新记忆');
  assert.equal(state.story.line.text, '回应');
  assert.equal(state.story.history.length, 502);
  assert.ok(rollback(state));
  assert.equal(state.story.history.length, 500);
  assert.equal(state.story.memory, '旧记忆');
  assert.equal(state.story.line.text, '第500句');
  assert.equal(state.story.sourceReplay.path.length, 501);
  assert.equal(state.story.flags.计数, 501);
  assert.ok(stepTimelineRun(state, plan));
  assert.equal(state.story.line.text, '第501句');
  assert.equal(save.story.history.length, 503);
  for (const invalid of [{ path: 1234567 }, { path: -1 }, { path: 3 }, { messages: 999999 }]) {
    const broken = structuredClone(save);
    Object.assign(broken.story.checkpoints[0].checkpointPrefix, invalid);
    assert.throws(() => validateSaveSnapshot(broken), /回溯/);
  }
});

test('旧式完整回溯点和新式回溯点可在同一存档中连续回滚', () => {
  const { state, plan } = fixture();
  const { checkpoints, ...old } = structuredClone(state.story);
  stepTimelineRun(state, plan);
  delete state.story.historyOpening;
  state.story.checkpoints = [old];
  stepTimelineRun(state, plan);
  restoreSave(state, makeSave(state, '兼容旧格式'));
  assert.equal(buildStoryHistoryEntries(state.story).length, 3);
  assert.ok(rollback(state));
  assert.equal(state.story.nodeId, 'n1');
  assert.ok(rollback(state));
  assert.equal(state.story.nodeId, 'n0');
});

test('插话分支的原作锚点始终固定，回溯和恢复不会丢失原作路径', () => {
  const { state, game } = fixture();
  openGameTimeline(state, game);
  for (let i = 0; i < 300; i++) replayStep(state, game);
  forkGameTimeline(state, game, { name: '交流', nodeId: game.replay.nodeId });
  for (let i = 0; i < 55; i++) commitTurn(state, { speaker: '旁白', text: '回应' + i, choices: [], delta: {} }, '插话');
  restoreSave(state, makeSave(state, '长分支'));
  const anchored = buildStoryHistoryEntries(state.story).filter(e => e.badge === '分叉起点');
  assert.equal(anchored.length, 1);
  assert.equal(anchored[0].text, '第300句');
  assert.ok(rollback(state, 0));
  assert.deepEqual(state.story.fork.sourcePath, game.replay.path);
  assert.equal(state.story.fork.sourceCursor.nodeId, 'n300');
});

for (const mode of ['script', 'timeline', 'project']) test(mode + ' 跨页增量读写、并发点击、重启、合并完整保存后准确回溯', () => {
  const { state, game, plan: importedPlan } = fixture();
  let plan = importedPlan;
  if (mode === 'script') openGameTimeline(state, game);
  if (mode === 'project') {
    const project = createStoryProject({ title: '自建', id:'route', nodes: game.graph.nodes, entryNodeId:'n0' });
    state.stories = [project];
    state.story.storyProjectId = project.id;
    const flow = getActiveTimelineWorkflow(project);
    beginTimelineRun(state, flow, null);
    plan = compileTimeline(flow,null,state.world.initialFlags);
    refreshProjectProgress(state);
  }
  const baseline = structuredClone(state);
  let marker = playbackBase(state);
  const chunks = [], captured = [];
  let head;
  const db = { put(value, key) {
    if (key === 'playback') head = structuredClone(value);
    else chunks[key[1]] = structuredClone(value);
  } };
  for (let i = 0; i < 400; i++) {
    assert.ok(mode === 'script' ? replayStep(state, game) : stepTimelineRun(state, plan));
    if (i === 133) continue; // Simulate an aborted transaction.
    const frame = capturePlayback(state, marker);
    assert.ok(frame);
    captured.push(frame);
    if (captured.length === 5 || i === 399) {
      for (const entry of captured.splice(0)) marker = appendPlayback(db, marker, entry, 'v1');
    }
  }
  assert.equal(chunks.length, 3);
  assert.ok(head.tail.path.length < 128);
  assert.equal(head.story.sourceReplay.path, undefined);
  const stale = structuredClone(baseline);
  restorePlayback(stale, head, chunks, 'other');
  assert.equal(stale.story.nodeId, 'n0');
  let warnings = 0;
  const warn = () => warnings++;
  assert.equal(restorePlayback(stale, head, chunks.slice(1), 'v1', warn), null);
  const corrupt = structuredClone(head);
  if (mode === 'script') corrupt.story.sourceReplay.stack = null;
  else corrupt.story.checkpoints[0] = null;
  assert.equal(restorePlayback(stale, corrupt, chunks, 'v1', warn), null);
  assert.equal(warnings, 2);
  assert.equal(stale.story.nodeId, 'n0');
  const restored = structuredClone(baseline);
  marker = restorePlayback(restored, head, chunks, 'v1');
  assert.deepEqual(restored.story.sourceReplay, state.story.sourceReplay);
  assert.deepEqual(restored.story.history, state.story.history);
  assert.equal(restored.story.line.text, '第400句');
  const live = restored.games.test;
  if (mode === 'project') {
    assert.equal(restored.stories[0].currentNodeId, 'n400');
    refreshProjectProgress(restored);
    const slot = restored.stories[0].snapshot;
    validateSaveSnapshot(slot);
    assert.equal(slot.story.nodeId, 'n400');
    assert.equal(slot.story.history.length, 400);
  }
  if (mode === 'script') {
    assert.deepEqual(live.exploredNodeIds, game.exploredNodeIds);
    assert.equal(live.replayHistory.at(-1).path.length, 400);
    assert.ok(replayStep(restored, live));
  } else assert.ok(stepTimelineRun(restored, plan));
  appendPlayback(db, marker, capturePlayback(restored, marker), 'v2');
  restorePlayback(baseline, head, chunks, 'v2');
  assert.equal(baseline.story.nodeId, 'n401');
  restoreWorkspaceSnapshot(baseline, makeSave(baseline, '进度'));
  if (mode === 'script') {
    assert.ok(rollbackScriptTo(baseline, stageTimelineSource(baseline, baseline.games.test, 'game')));
    assert.equal(buildScriptHistory(game, baseline.story.sourceReplay).length, 401);
  } else {
    assert.ok(rollback(baseline));
    const compile = () => {
      const { workflow, source } = currentTimelineWorkflow(baseline);
      return compileTimeline(workflow, source, baseline.world.initialFlags);
    };
    assert.equal(compile(), compile(), '存档外层 Proxy 变化不应触发重新编译');
  }
  assert.equal(baseline.story.nodeId, 'n400');
});

test('完整保存仅压缩相同原作路径，载入后不同路线相同落点仍可区分', () => {
  const { state, game } = fixture();
  openGameTimeline(state, game);
  for (let i = 0; i < 300; i++) replayStep(state, game);
  const wrong = structuredClone(game.replayHistory[0]);
  wrong.path[1] = 'other';
  game.replayHistory[0] = wrong;
  const { clean } = snapshotWorkspace(state);
  assert.equal(clean.games.test.replayHistory.at(-1).pathLength, 300);
  assert.deepEqual(clean.games.test.replayHistory[0].path, wrong.path);
  clean.games.test.graph = game.graph;
  readGraphs({}, clean, new Map(), assert.fail);
  assert.deepEqual(clean.games.test.replayHistory, game.replayHistory);
});

test('新建时间轴后切换并删除最后一份自定义流程，保留原始开篇和选择', () => {
  const story = createStoryProject({ title: '周末', summary: '清晨' });
  const original = getActiveTimelineWorkflow(story);
  const flow = createTimelineWorkflow(story, { name: '傍晚' });
  assert.ok(story.timelineWorkflows.includes(flow));
  flow.nodes[0].text = '落日';
  syncActiveTimelineToStoryProject(story, flow);
  assert.equal(getActiveTimelineWorkflow(story).id, flow.id);
  assert.equal(story.nodes[0].text, '落日');
  assert.equal(deleteTimelineWorkflow(story, flow.id), true);
  assert.equal(getActiveTimelineWorkflow(story).id, original.id);
  assert.equal(story.nodes[0].text, '清晨');

  const { game } = fixture(200);
  const custom = createTimelineWorkflow(game, { kind: 'game', name: '新路线' });
  assert.equal(getActiveTimelineWorkflow(game, { kind: 'game' }).id, custom.id);
  assert.deepEqual(JSON.parse(JSON.stringify(game)).timelineWorkflows.map(w => w.id), ['default-timeline', 'timeline', custom.id]);
});

test('时间轴总览和旧节点有后续时不显示结局，长篇总览包含无标题的终点', () => {
  for (const length of [4, 400]) {
    const { game } = fixture(length);
    game.manifest.endings = [{ nodeId: 'n1', title: '中场' }];
    const tree = compactGameGraphForTree(game);
    assert.equal(tree.nodes.find(n => n.id === 'n1').isEnding, false);
    assert.equal(tree.nodes.find(n => n.id === 'n' + (length - 1)).isEnding, true);
  }
  const legacy = normalizeStoryNode({ id: 'part', nodeKind: 'ending', isEnding: true,
    isCanonEnding: true, nextNodeId: 'next', canonNodeId: 'part' });
  assert.equal(legacy.nodeKind, 'dialogue');
  assert.equal(legacy.isEnding, false);
});

test('回看按页保留原始回溯索引，多次插入的台词只出现一次', () => {
  const { state, game } = fixture();
  openGameTimeline(state, game);
  for (let i = 0; i < 240; i++) replayStep(state, game);
  game.replay.interludes = [{ pathIndex: 238, nodeId: 'n238', lines: [
    { kind: 'user', text: '第一次插话', speaker: '旅人' }, { kind: 'assistant', text: '第一次回复', speaker: '旁白' }
  ] }];
  const index = historyIndex(state.story, game);
  assert.equal(index.length, 243);
  const last = historyPage(index, true);
  assert.equal(last.match(/class="history-item /g).length, 80);
  assert.ok(last.includes('data-path-index="239"'));
  assert.ok(!last.includes('data-path-index="240"'));
  assert.ok(historyPage(index, true, 3).includes('data-path-index="0"'));
  forkGameTimeline(state, game, { name: '再次插入', nodeId: game.replay.nodeId });
  commitTurn(state, { speaker: '旁白', text: '第二次回复', choices: [], delta: {} }, '第二次插话');
  const branch = historyIndex(state.story, game);
  assert.equal(branch.length, 245);
  const visible = branch.slice(235).map(e => e.text);
  assert.deepEqual(visible.slice(-7), ['第238句','第一次插话','第一次回复','第239句','第240句','第二次插话','第二次回复']);
  assert.equal(branch.slice(242, 243)[0].checkpointIndex, 0);
});


test('重开时间轴只保留身份，先前回溯点、记忆、立绘和结局不会串入新路线', () => {
  const { state, flow, plan, game } = fixture(80);
  for (let i = 0; i < 60; i++) assert.ok(stepTimelineRun(state, plan));
  const previous = state.story.timelineId;
  Object.assign(state.story, {
    memory: '已发生', roleLongMemories: { one: { memory: '旧路线' } }, background: '旧景', backgroundId: '旧图',
    endingTitle: '旧结局', endingId: 'old', fork: { name: '旧分支' }, lastDecisionTurn: 60
  });
  beginTimelineRun(state, flow, game, 'n3');
  assert.notEqual(state.story.timelineId, previous);
  assert.equal(state.story.id, 'stage');
  assert.deepEqual(state.story.sourceReplay.path, ['n3']);
  assert.equal(state.story.memory, '');
  assert.equal(state.story.background, '');
  assert.equal(state.story.backgroundId, null);
  assert.equal(state.story.endingId, null);
  for (const k of ['roleLongMemories', 'fork', 'lastDecisionTurn', 'endingTitle', 'historyOpening']) assert.equal(state.story[k], undefined);
  assert.equal(state.story.turn, 0);
  assert.deepEqual(state.story.history, []);
  assert.deepEqual(state.story.checkpoints, []);
  assert.equal(state.story.flags.计数, 1);
  assert.ok(stepTimelineRun(state, plan));
  validateSaveSnapshot(makeSave(state, '新路线'));
  assert.equal(buildStoryHistoryEntries(state.story)[0].text, '第3句');
});

test('删改当前工作流后，游玩、回溯和存档保有独立路线，重开才使用新版', () => {
  const { state, flow, game, plan } = fixture(20);
  assert.ok(stepTimelineRun(state, plan));
  assert.equal(retainPlayingWorkflow(state, { id: 'other' }, flow, 'game'), false);
  assert.equal(retainPlayingWorkflow(state, game, flow, 'game'), true);
  flow.nodes[0].text = '后来修改';
  game.timelineWorkflows = [];
  const wf = currentTimelineWorkflow(state).workflow;
  assert.notEqual(wf, flow);
  assert.equal(wf.nodes[0].text, '第0句');
  assert.ok(stepTimelineRun(state, compileTimeline(wf, game, state.world.initialFlags)));
  assert.ok(state.story.checkpoints.every(point => !point.retainedWorkflow));
  const save = makeSave(state, '删除后的进度');
  assert.equal(save.story.retainedWorkflow, undefined);
  validateSaveSnapshot(save);
  assert.ok(rollback(state));
  assert.equal(currentTimelineWorkflow(state).workflow.nodes[0].text, '第0句');
  restoreWorkspaceSnapshot(state, save);
  assert.equal(game.timelineWorkflows.length, 0);
  assert.equal(state.story.nodeId, 'n2');
  const loaded = currentTimelineWorkflow(state);
  assert.equal(loaded.workflow.nodes[0].text, '第0句');
  assert.ok(stepTimelineRun(state, compileTimeline(loaded.workflow, loaded.source, state.world.initialFlags)));
  assert.equal(state.story.nodeId, 'n3');
});

test('切换用户卡时按当前名字渲染时间轴、对白、选项和回看，默认旅人保留原名', () => {
  const { state, game } = fixture(3);
  game.lore.protagonist = { name: '林澈' };
  game.graph = { nodes: game.graph.nodes.map((node,i) => i ? node : {
    ...node, text: '林澈的伞。', speaker: '林澈', choices: [{ text: '请林澈进来', targetNodeId: 'n1' }]
  }) };
  game.timelineWorkflows = [];
  const wf = getActiveTimelineWorkflow(game, { kind: 'game', playerName: '小川' });
  const tree = resolveTimelineRenderTree(game, wf, { kind: 'game', playerName: '小川' });
  assert.equal(tree.nodes[0].speaker, '小川');
  assert.equal(wf.nodes[0].speaker, '林澈');
  assert.equal(wf.nodes[0].choices[0].text, '请林澈进来');
  for (const name of ['阿夏', '旅人']) {
    state.story.player.name = name;
    const expected = name === '旅人' ? '林澈' : name;
    beginTimelineRun(state, wf, game);
    assert.equal(state.story.line.speaker, expected);
    assert.equal(state.story.line.text, expected+'的伞。');
    assert.equal(state.story.line.isPlayer, true);
    assert.equal(state.story.choices[0].text, '请'+expected+'进来');
    assert.ok(stepTimelineRun(state, compileTimeline(wf, game, state.world.initialFlags), 0));
    assert.equal(buildStoryHistoryEntries(state.story)[0].text, expected+'的伞。');
    assert.equal(state.story.history[0].content, '请'+expected+'进来');
  }
});


test('跨作品继续保留最新断点，手动保存与其它作品独立，重置后不恢复旧断点', () => {
  const { state, plan, game } = fixture(10);
  state.story.title = '旅途';
  const manual = makeSave(state, '保留');
  const other = { id: 'second', kind: 'switch', turningKey: 'resume', story: { gameId: 'second' } };
  state.saves = [manual, other];
  assert.equal(savesOnStorySwitch(state, { gameId: game.id }), state.saves);
  for (const memory of ['第一次', '第二次']) {
    assert.ok(stepTimelineRun(state, plan));
    state.story.memory = memory;
    state.saves = savesOnStorySwitch(state, { gameId: 'second' });
  }
  assert.equal(state.saves.length, 3);
  const slot = state.saves.find(item => isResumeSlot(item, state.story));
  assert.equal(slot.story.memory, '第二次');
  assert.equal(slot.story.nodeId, 'n2');
  assert.equal(manual.story.memory, '');
  assert.equal(manual.story.nodeId, 'n0');
  state.story.memory = '不应写回';
  restoreWorkspaceSnapshot(state, slot);
  assert.equal(state.story.memory, '第二次');
  assert.equal(state.story.flags.计数, 3);
  clearStoryStage(state);
  assert.deepEqual(state.saves.map(s=>s.id), [manual.id, other.id]);
});


test('旧版单帧进度完整恢复一次，下一次改为完整保存，不重复追加', () => {
  const {state,game} = fixture(7);
  openGameTimeline(state,game);
  const baseline = structuredClone(state);
  const base = playbackBase(baseline);
  for (let i=0; i<5; i++) assert.ok(replayStep(state,game));
  const legacy = {
    key:base.key,revision:'old', story: structuredClone(state.story), exploredNodeIds:game.exploredNodeIds,
    history:game.replayHistory.map(({path,...entry})=>({...entry,pathLength:path.length})),
    unlockedEndings:[]
  };
  const marker = restorePlayback(baseline, legacy, [], 'old', () => assert.fail('旧版完整进度不应报错'));
  assert.equal(marker,null);
  assert.equal(baseline.story.nodeId,'n5');
  assert.equal(baseline.games.test.replayHistory.length,5);
  assert.equal(capturePlayback(baseline,marker),null);
  assert.ok(rollbackScriptTo(baseline, baseline.games.test));
  assert.equal(baseline.story.nodeId,'n4');
});
