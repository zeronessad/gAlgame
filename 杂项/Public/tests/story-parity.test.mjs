import test from 'node:test';
import assert from 'node:assert/strict';
import { initialState, makeSave, rollback, validateSaveSnapshot } from '../src/engine.js';
import { beginTimelineRun, compileTimeline, currentTimelineWorkflow, stepTimelineRun } from '../src/story-timeline-runtime.js';
import { getActiveTimelineWorkflow } from '../src/story-studio.js';
import { advanceReplay, GAME_SCHEMA, packGameZip, startReplay, unpackGameZip, validateGame, visibleChoices, replayNode } from '../src/story-graph.js';
import { deriveGameLore, restoreWorkspaceSnapshot } from '../src/game-session.js';

function synthetic(count, endings) {
  const id = 'parity';
  const manifest = { schema: GAME_SCHEMA, id, title: '山路', entryNodeId: 'n0', assets: {},
    initialFlags: { 步数: 0, 暖意: 0 }, endings };
  const nodes = Array.from({length:count}, (_,i) => {
    const last = i === count - 1;
    const next = last ? null : 'n' + (i+1);
    const node = { id: 'n'+i, speaker: '旁白', text: '路标'+i, chapter: '山路'+Math.floor(i/83),
      flagsDelta: { 步数: 1 }, nextNodeId: next };
    if (i && !last && i%37===0) {
      node.internal = true;
      node.branches = [{ targetNodeId: next, conditions: [{flag:'步数',op:'>',value:0}] }];
    } else if (i && !last && i%47===0) {
      node.choices = [
        {text:'休息',targetNodeId:next},
        {text:'点一盏灯',targetNodeId:next,effects:{暖意:1},conditions:[{flag:'步数',op:'>=',value:i}]}
      ];
    }
    return node;
  });
  return { id, ...validateGame(manifest, { nodes }), media: new Map(), timelines: [] };
}

function setup(game) {
  const state = initialState();
  state.games[game.id] = game;
  game.lore = deriveGameLore(game);
  state.world = game.lore.world;
  Object.assign(state.story, { id:'stage', title:game.manifest.title, active:true });
  const flow = getActiveTimelineWorkflow(game, { kind:'game' });
  beginTimelineRun(state, flow, game);
  return {state, flow, plan:compileTimeline(flow, game, state.world.initialFlags)};
}

test('10,473 节点 ZIP 从开篇到结局逐句对照原作，含内部指令、同目标选项、中途读档和结局回溯', async () => {
  const count = 10473, end = 'n'+(count-1);
  const source = synthetic(count, [
    {nodeId:'n13', title:'路牌', conditions:[{flag:'步数',op:'>=',value:1}]},
    {nodeId:end, title:'灯火', conditions:[{flag:'暖意',op:'>=',value:80}]}
  ]);
  const game = { ...await unpackGameZip(await packGameZip(source)), id:'parity', timelines:[] };
  const {state, flow, plan} = setup(game);
  assert.equal(flow.summarized,true);
  let compiled=plan, cursor=startReplay(game), loaded=false, turns=0, forks=0;
  while (true) {
    assert.equal(state.story.nodeId,cursor.nodeId);
    assert.deepEqual(state.story.flags,cursor.flags);
    const raw = replayNode(game,cursor);
    assert.equal(state.story.line.text,raw.text);
    const choices = visibleChoices(raw,cursor.flags);
    assert.deepEqual(state.story.choices.map(c=>c.text),choices.map(c=>c.text));
    if (cursor.nodeId === end) break;
    assert.equal(state.story.endingId,null);
    if (!loaded && turns>=5000) {
      const slot = JSON.parse(JSON.stringify(makeSave(state,'山腰')));
      restoreWorkspaceSnapshot(state,slot);
      const run = currentTimelineWorkflow(state);
      compiled = compileTimeline(run.workflow,run.source,state.world.initialFlags);
      loaded=true;
    }
    const choice = choices.length ? ++forks%2 : undefined;
    cursor=advanceReplay(game,cursor,choice);
    assert.ok(stepTimelineRun(state,compiled,choice));
    assert.ok(++turns < count);
  }
  assert.ok(loaded && forks>200 && turns>10000);
  assert.deepEqual(state.story.sourceReplay.path,cursor.path);
  assert.deepEqual(state.story.sourceReplay.choiceIndices,cursor.choiceIndices);
  assert.equal(state.story.endingId,end);
  assert.equal(state.story.endingTitle,'灯火');
  assert.equal(state.unlockedEndings.length,1);
  assert.ok(rollback(state));
  assert.equal(state.story.endingId,null);
  assert.ok(stepTimelineRun(state,compiled));
  assert.equal(state.story.endingId,end);
  assert.equal(state.unlockedEndings.length,1);
  validateSaveSnapshot(makeSave(state,'山顶'));
});

test('未指定结局的原作末句只停止推进，不凭空创建独立结局', () => {
  const {state,plan} = setup(synthetic(2, []));
  assert.ok(stepTimelineRun(state,plan));
  assert.equal(state.story.scriptFinished,true);
  assert.equal(state.story.endingId,null);
  assert.equal(state.unlockedEndings.length,0);
});

test('同一落点的多个互斥结局按命中的条件展示，未达成时不解锁', () => {
  const game = synthetic(2, [
    {nodeId:'n1', title:'白昼', conditions:[{flag:'暖意',op:'>=',value:2}]},
    {nodeId:'n1', title:'夜雨', conditions:[{flag:'暖意',op:'==',value:0}]}
  ]);
  const {state,plan} = setup(game);
  assert.ok(stepTimelineRun(state,plan));
  assert.equal(state.story.endingTitle,'夜雨');
  assert.equal(state.unlockedEndings[0].title,'夜雨');
  validateSaveSnapshot(makeSave(state,'天色'));
  assert.ok(rollback(state));
  state.story.flags.暖意 = 1;
  assert.ok(stepTimelineRun(state,plan));
  assert.equal(state.story.endingId,null);
  assert.equal(state.unlockedEndings.length,1);
  assert.ok(rollback(state));
  state.story.flags.暖意 = 3;
  assert.ok(stepTimelineRun(state,plan));
  assert.equal(state.story.endingTitle,'白昼');
  assert.equal(state.unlockedEndings.length,2);
});

test('同一终点的条件结局优先，没命中时保留原作的普通结局并尊重修改后的门槛', () => {
  for (const normalFirst of [true, false]) {
    const normal = {nodeId:'n1', title:'原路返回'};
    const special = {nodeId:'n1', title:'点灯', conditions:[{flag:'暖意',op:'>=',value:2}]};
    const source = synthetic(2, normalFirst ? [normal, special] : [special, normal]);
    const {state, plan, flow} = setup(source);
    const normalId = normalFirst ? 'n1' : 'n1#2';
    const specialId = normalFirst ? 'n1#2' : 'n1';
    assert.ok(stepTimelineRun(state,plan));
    assert.equal(state.story.endingId,normalId);
    assert.equal(state.story.endingTitle,'原路返回');
    // The world editor can override a packaged rule without changing its ID.
    state.world.endings[0].conditions = [{flag:'暖意',op:'>=',value:0}];
    beginTimelineRun(state,flow,source);
    assert.equal(state.story.endingId,null);
    assert.ok(stepTimelineRun(state,plan));
    assert.equal(state.story.endingId,specialId);
    assert.equal(state.story.endingTitle,'点灯');
    assert.deepEqual(state.unlockedEndings.map(e=>e.id),[normalId,specialId]);
    state.world.endings[0].conditions = [{flag:'暖意',op:'>',value:0}];
    state.world.endings.push({ ...normal, id:normalId, mode:'all', conditions:[{flag:'步数',op:'>',value:5}] });
    beginTimelineRun(state,flow,source);
    assert.ok(stepTimelineRun(state,plan));
    assert.equal(state.story.endingId,null);
  }
});

function returnChoices(count) {
  const source = synthetic(count, [{nodeId:'n2', title:'到家'}]);
  const manifest = {...source.manifest, entryNodeId:'call'};
  const nodes = [
    {id:'call', internal:true, callNodeId:'n0', nextNodeId:'n2'},
    {id:'ret', internal:true, return:true},
    {id:'n0', text:'回去吗？', choices:[
      {text:'回家',targetNodeId:'ret',effects:{暖意:1}},
      {text:'再走走',targetNodeId:'n1'}
    ]},
    {id:'n1', text:'天亮了。', choices:[{text:'回家',targetNodeId:'ret'}]},
    {id:'n2', text:'到了。'},
    ...source.graph.nodes.slice(3)
  ];
  return { ...source, ...validateGame(manifest, {nodes}) };
}

for (const size of [3, 220]) test('时间轴保留脚本子程序的动态返回选项与存档返回位置，节点数 ' + size, () => {
  const source = returnChoices(size);
  const {state,flow,plan} = setup(source);
  assert.deepEqual(state.story.choices.map(c=>c.text),['回家','再走走']);
  assert.ok(stepTimelineRun(state,plan,1));
  assert.equal(state.story.nodeId,'n1');
  assert.equal(state.story.scriptFinished,false);
  assert.deepEqual(state.story.choices.map(c=>c.text),['回家']);
  const save=JSON.parse(JSON.stringify(makeSave(state,'半途')));
  validateSaveSnapshot(save);
  restoreWorkspaceSnapshot(state,save);
  const loaded=currentTimelineWorkflow(state);
  assert.ok(stepTimelineRun(state,compileTimeline(loaded.workflow,loaded.source,state.world.initialFlags),0));
  assert.equal(state.story.nodeId,'n2');
  assert.equal(state.story.endingId,'n2');
  assert.deepEqual(state.story.sourceReplay.stack,[]);
  const edited=structuredClone(flow);
  edited.nodes.find(n=>n.id==='n0').choices.splice(0,1);
  beginTimelineRun(state,edited,source);
  assert.deepEqual(state.story.choices.map(c=>c.text),['再走走']);
});

test('直接跳入子程序也有返回点，回看和数值只从选中的节点开始', () => {
  const source=returnChoices(3);
  const {state,flow,plan}=setup(source);
  beginTimelineRun(state,flow,source,'n1');
  assert.deepEqual(state.story.sourceReplay.path,['n1']);
  assert.equal(state.story.flags.暖意,0);
  assert.equal(state.story.endingId,null);
  assert.ok(stepTimelineRun(state,plan,0));
  assert.equal(state.story.nodeId,'n2');
  assert.equal(state.story.endingId,'n2');
});

test('旧时间轴遗漏的动态返回不会影响正常选项的指令顺序', () => {
  const source=returnChoices(3);
  const {state,flow}=setup(source);
  const legacy=structuredClone(flow);
  for (const node of legacy.nodes) {
    delete node.canonChoicesComplete;
    node.choices=node.choices.filter(choice=>choice.targetNodeId!=='ret');
  }
  beginTimelineRun(state,legacy,source);
  assert.deepEqual(state.story.choices.map(c=>c.text),['回家','再走走']);
  assert.ok(stepTimelineRun(state,compileTimeline(legacy,source,state.world.initialFlags),0));
  assert.equal(state.story.flags.暖意,1);
  assert.equal(state.story.nodeId,'n2');
});

test('读回同一个落点的错误结局时按存档数值修正，不影响其他路线和原存档', () => {
  const normal = {nodeId:'n1', title:'原路返回'};
  const special = {nodeId:'n1', title:'点灯', conditions:[{flag:'暖意',op:'>=',value:2}]};
  for (const normalFirst of [true, false]) {
    const game = synthetic(2, normalFirst ? [normal, special] : [special, normal]);
    const {state, plan} = setup(game);
    const normalId = normalFirst ? 'n1' : 'n1#2';
    const specialId = normalFirst ? 'n1#2' : 'n1';
    const start = makeSave(state, '起点');
    assert.ok(stepTimelineRun(state,plan));
    const slot = makeSave(state, '原路返回');
    Object.assign(slot.story,{endingId:specialId, endingTitle:'点灯', endingDescription:'不应出现'});
    restoreWorkspaceSnapshot(state,slot);
    assert.equal(state.story.endingId,normalId);
    assert.equal(state.story.endingTitle,'原路返回');
    assert.notEqual(state.story.endingDescription,'不应出现');
    assert.equal(slot.story.endingId,specialId);
    Object.assign(start.story,{endingId:normalId, endingTitle:'原路返回'});
    restoreWorkspaceSnapshot(state,start);
    assert.equal(state.story.endingId,null);
    assert.equal(start.story.endingId,normalId);
  }
});

test('旧存档里普通结局在前，派生的条件结局仍有独立编号并保留用户修改', () => {
  const game = synthetic(2, [
    { nodeId: 'n1', title: '原路返回', description: '普通描述' },
    { nodeId: 'n1', title: '点灯', conditions: [{ flag: '暖意', op: '>=', value: 2 }] }
  ]);
  const { state, plan, flow } = setup(game);
  const legacy = { ...state.world.endings[0], id: 'n1', title: '保留的标题', description: '特殊描述',
    conditions: [{ flag: '暖意', op: '>=', value: 1 }] };
  delete legacy.nodeId;
  state.world.endings = [legacy];
  const opening = makeSave(state, '旧开篇');
  const before = JSON.stringify(opening);
  for (const warmth of [0, 1]) {
    restoreWorkspaceSnapshot(state, opening);
    state.story.flags.暖意 = warmth;
    assert.ok(stepTimelineRun(state,plan));
    const id = warmth ? 'n1#2' : 'n1';
    const title = warmth ? '保留的标题' : '原路返回';
    assert.equal(state.story.endingId, id);
    assert.equal(state.story.endingTitle, title);
    assert.equal(state.world.endings[0].id, 'n1#2');
    const stale = makeSave(state,'旧终点');
    stale.world.endings = [structuredClone(legacy)];
    Object.assign(stale.story, { endingId: 'n1', endingTitle: '错放的结局', endingDescription: '旧描述' });
    restoreWorkspaceSnapshot(state,stale);
    assert.equal(state.story.endingId,id);
    assert.equal(state.story.endingTitle,title);
    assert.equal(state.story.endingDescription,warmth ? '特殊描述' : '普通描述');
    assert.equal(stale.story.endingTitle,'错放的结局');
  }
  assert.equal(JSON.stringify(opening),before);
  assert.deepEqual(state.unlockedEndings.map(e=>e.id),['n1','n1#2']);
  state.world=structuredClone(opening.world);
  beginTimelineRun(state,flow,game);
  assert.ok(stepTimelineRun(state,plan));
  assert.equal(state.story.endingTitle,'原路返回');
});

test('读取旧版动态返回选项时先校正当前页和回溯点，画面与执行顺序一致', () => {
  const game=returnChoices(3);
  const { state, plan }=setup(game);
  const legacy=snapshot=>{
    for (const node of snapshot.timelineState.timelineWorkflows[0].nodes) {
      delete node.canonChoicesComplete;
      node.choices=node.choices.filter(choice=>choice.targetNodeId!=='ret');
    }
    for (const point of [snapshot.story,...snapshot.story.checkpoints]) {
      point.choices=point.choices.filter(choice=>choice.targetNodeId!=='ret');
      point.scriptFinished=!point.choices.length;
      // Jumping into a subroutine in an old build also lost the return address.
      point.sourceReplay.stack=[];
    }
    return JSON.parse(JSON.stringify(snapshot));
  };
  const saved=legacy(makeSave(state,'遗漏第一项'));
  assert.ok(stepTimelineRun(state,plan,1));
  const nested=legacy(makeSave(state,'遗漏唯一一项'));
  restoreWorkspaceSnapshot(state,saved);
  assert.deepEqual(state.story.choices.map(c=>c.text),['回家','再走走']);
  assert.equal(saved.story.choices.length,1);
  const currentPlan=()=>{
    const run=currentTimelineWorkflow(state);
    return compileTimeline(run.workflow,run.source,state.world.initialFlags);
  };
  assert.ok(stepTimelineRun(state,currentPlan(),1));
  assert.equal(state.story.nodeId,'n1');
  assert.equal(state.story.history[0].content,'再走走');
  restoreWorkspaceSnapshot(state,nested);
  assert.equal(state.story.scriptFinished,false);
  assert.deepEqual(state.story.choices.map(c=>c.text),['回家']);
  assert.ok(rollback(state));
  assert.deepEqual(state.story.choices.map(c=>c.text),['回家','再走走']);
  assert.ok(stepTimelineRun(state,currentPlan(),0));
  assert.equal(state.story.nodeId,'n2');
  assert.equal(state.story.flags.暖意,1);
  assert.equal(nested.story.checkpoints[0].choices.length,1);
  restoreWorkspaceSnapshot(state,saved);
  // A stale button can arrive while the restored list is being painted.
  state.story.choices=structuredClone(saved.story.choices);
  assert.ok(stepTimelineRun(state,currentPlan(),0));
  assert.equal(state.story.nodeId,'n1');
  assert.equal(state.story.history[0].content,'再走走');
  assert.equal(state.story.flags.暖意,0);
});

// A 0.0.3 jump bypassed the call. Its return may be several lines or
// internal commands later, without a visible return choice at the jump.
test('旧档从子剧情中途进入后恢复顺序返回和指令链，保留回溯点', () => {
  for (const indirect of [false, true]) {
    const game = returnChoices(3);
    const node = game.graph.nodes.find(n => n.id === 'n1');
    if (indirect) {
      node.choices[0].targetNodeId = 'inc';
      game.graph.nodes.push({id:'inc',internal:true,flagsSet:{},flagsDelta:{暖意:1},nextNodeId:'ret',choices:[],branches:[]});
    } else {
      node.choices = [];
      node.nextNodeId = 'ret';
    }
    const {state,flow,plan} = setup(game);
    beginTimelineRun(state,flow,game,'n0');
    assert.ok(stepTimelineRun(state,plan,1));
    const save = JSON.parse(JSON.stringify(makeSave(state,'山间')));
    for (const point of [save.story,...save.story.checkpoints]) point.sourceReplay.stack = [];
    if (indirect) {
      const projected = save.timelineState.timelineWorkflows[0].nodes.find(n=>n.id==='n1');
      delete projected.canonChoicesComplete;
      projected.choices = [];
      save.story.choices = [];
      save.story.scriptFinished = true;
    }
    restoreWorkspaceSnapshot(state,save);
    const active = currentTimelineWorkflow(state);
    const loaded = compileTimeline(active.workflow,active.source,state.world.initialFlags);
    assert.deepEqual(state.story.sourceReplay.stack,['n2']);
    assert.deepEqual(state.story.checkpoints[0].sourceReplay.stack,['n2']);
    assert.ok(stepTimelineRun(state,loaded,indirect ? 0 : undefined));
    assert.equal(state.story.nodeId,'n2');
    assert.equal(state.story.flags.暖意,indirect ? 1 : 0);
    assert.deepEqual(save.story.sourceReplay.stack,[]);
    assert.ok(rollback(state,0));
    assert.ok(stepTimelineRun(state,loaded,0));
    assert.equal(state.story.nodeId,'n2');
  }
});

test('旧档删漏返回又新增选项，即使总数不变也不能混淆同一落点的增减效果', () => {
  const game=returnChoices(3);
  const base=game.graph.nodes.find(n=>n.id==='n0');
  const fork=base.choices[1];
  base.choices.splice(1,1,{...fork,text:'增加',effects:{暖意:1}},{...fork,text:'减少',effects:{暖意:-1}});
  const {state}=setup(game);
  const slot=JSON.parse(JSON.stringify(makeSave(state,'旧版选择')));
  const savedNode=slot.timelineState.timelineWorkflows[0].nodes.find(n=>n.id==='n0');
  delete savedNode.canonChoicesComplete;
  savedNode.choices.shift();
  savedNode.choices.push({text:'自定义',targetNodeId:'n2',effects:{}});
  slot.story.choices=savedNode.choices.map(({text,targetNodeId})=>({text,targetNodeId}));
  for(const stale of [false,true]){
    restoreWorkspaceSnapshot(state,slot);
    const {source,workflow}=currentTimelineWorkflow(state);
    if (stale) state.story.choices=structuredClone(slot.story.choices);
    else assert.deepEqual(state.story.choices.map(c=>c.text),['回家','增加','减少','自定义']);
    assert.ok(stepTimelineRun(state,compileTimeline(workflow,source,state.world.initialFlags),stale?1:2));
    assert.equal(state.story.flags.暖意,-1);
    assert.equal(state.story.history[0].content,'减少');
  }
});

test('同一段子剧情被两次调用，读档和回溯按实际经过的指令恢复各自的返回处', () => {
  const manifest = { schema:GAME_SCHEMA, id:'repeat', title:'候车亭', entryNodeId:'call1',
    assets:{}, initialFlags:{信任:1}, endings:[{nodeId:'last',title:'到站',conditions:[{flag:'信任',op:'>=',value:1}]}] };
  const nodes = [
    {id:'call1',internal:true,callNodeId:'bell',nextNodeId:'call2'},
    {id:'call2',internal:true,callNodeId:'bell',nextNodeId:'last'},
    {id:'bell',text:'一声铃响。',nextNodeId:'ret'},
    {id:'ret',internal:true,return:true},
    {id:'last',text:'门开了。'}
  ];
  const game = {id:manifest.id, ...validateGame(manifest,{nodes}), timelines:[]};
  const {state,plan}=setup(game);
  assert.ok(stepTimelineRun(state,plan));
  assert.equal(state.story.nodeId,'bell');
  state.story.history.push({role:'user',content:'是这辆车吗？'});
  const slot=JSON.parse(JSON.stringify(makeSave(state,'两声铃响')));
  for (const point of [slot.story,...slot.story.checkpoints]) point.sourceReplay.stack=[];
  slot.story.endingId='last';
  restoreWorkspaceSnapshot(state,slot);
  assert.equal(state.story.endingId,null);
  assert.equal(state.story.history.at(-1).content,'是这辆车吗？');
  assert.deepEqual(state.story.sourceReplay.stack,['last']);
  const {source,workflow}=currentTimelineWorkflow(state);
  const script=compileTimeline(workflow,source,state.world.initialFlags);
  assert.ok(rollback(state));
  assert.deepEqual(state.story.sourceReplay.stack,['call2']);
  assert.ok(stepTimelineRun(state,script));
  assert.equal(state.story.nodeId,'bell');
  assert.ok(stepTimelineRun(state,script));
  assert.equal(state.story.endingId,'last');
  assert.deepEqual(state.story.sourceReplay.stack,[]);
  const again=JSON.parse(JSON.stringify(makeSave(state,'到站')));
  restoreWorkspaceSnapshot(state,again);
  assert.deepEqual(state.story.sourceReplay.stack,[]);
  assert.equal(state.story.endingId,'last');
});
