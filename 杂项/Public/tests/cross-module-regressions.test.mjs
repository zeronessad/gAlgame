import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {initialState, pushStageCheckpoint, makeSave, commitTurn, commitTurnWithMemory, extractPartialTurn, parseStageTurn, parseTurn, defaultWorld,
  STAGE_CHECKPOINT_LIMIT, SAVED_CHECKPOINT_LIMIT, validateWorld, validateCharacter} from '../src/engine.js';
import {addSave, AUTO_SAVE_LIMIT, stageTimelineSource} from '../src/story-save.js';
import {archiveTimeline, openGameTimeline, forkGameTimeline, convergeBranchToCanon, replayStep, buildScriptHistory,
  restoreWorkspaceSnapshot, rollbackScriptTo, resolveForkCursor} from '../src/game-session.js';
import {startReplay, advanceReplay, jumpReplay, replayReachedNode} from '../src/story-graph.js';
import {enrollVoice, callMcpTool, streamText} from '../src/providers.js';
import {captureConfig, restoreConfig, connectionStore} from '../src/local-config.js';
import {validatePluginManifest, pluginInstallNotices} from '../src/plugins.js';

function stage() {
  const state = initialState();
  const nodes = Array.from({length:5}, (_,i) => ({
    id:'n'+i, speaker:'旁白', text:'台词'+i, nextNodeId:i===4 ? null : 'n'+(i+1),
    choices:[], flagsDelta:{}, flagsSet:{}, chapter:'开篇',sceneTitle:'窗前'
  }));
  const game = {id:'game', manifest:{title:'验证样例', entryNodeId:'n0', assets:{}, mediaCatalog:{}, endings:[], initialFlags:{}},
    graph:{entryNodeId:'n0', nodes}, timelines:[], replayHistory:[], exploredNodeIds:[],
    lore:{world:validateWorld({...defaultWorld, id:'test-world',name:'场景',background:'测试背景', initialFlags:{},endings:[]}),
      characters:[validateCharacter({id:'a',name:'甲',age:23,personality:'认真'})],subworlds:[]}};
  state.games[game.id]=game;
  game.replay=startReplay(game);
  openGameTimeline(state,game);
  forkGameTimeline(state,game,{name:'分支',instruction:'问候',nodeId:'n0',id:'fork'});
  return {game,state};
}
const say = (state, text, player='') => commitTurn(state, parseTurn(JSON.stringify({speaker:'甲',text})),player);

test('旧数据有 100 个检查点，下一次推进后应收敛到现行上限',()=>{
  const story=initialState().story;
  story.checkpoints=Array.from({length:100},(_,turn)=>({turn}));
  pushStageCheckpoint(story);
  assert.equal(story.checkpoints.length,STAGE_CHECKPOINT_LIMIT);
});
test('存档中分支的第二份剧情记录也遵循检查点预算',()=>{
  const {game,state}=stage();
  for(let i=0;i<60;i++)say(state,'句'+i,'问'+i);
  archiveTimeline(state,state.games);
  const snap=makeSave(state,'test');
  assert.equal(snap.story.checkpoints.length,SAVED_CHECKPOINT_LIMIT);
  const archived=snap.timelineState.timelines.find(t=>t.id==='fork');
  assert.ok(!archived?.story || archived.story.checkpoints.length<=SAVED_CHECKPOINT_LIMIT,
    '分支副本仍有 '+archived?.story?.checkpoints?.length+' 个检查点');
  assert.equal(game.timelines[0].story.checkpoints.length,STAGE_CHECKPOINT_LIMIT);
});
test('保存并读回当前 AI 分支保留节点名、节点颜色和结局颜色',()=>{
  const {game,state}=stage();
  const metadata={name:'名字已修改',badgeColor:'#cc1122',endingBadgeColor:'#22cc33'};
  Object.assign(game.timelines[0],metadata);
  const saved=makeSave(state,'test');
  restoreWorkspaceSnapshot(state,saved);
  for (const [key,value] of Object.entries(metadata)) {
    assert.equal(state.stageTimeline.timelines[0][key],value);
  }
});
function insertMany(key) {
  let records=[{id:'manual',kind:'manual',story:key(0)}];
  for(let i=0;i<90;i++)records=addSave(records,{id:String(i),kind:'auto',turningKey:'turn-'+i,story:key(i)});
  assert.ok(records.some(r=>r.id==='manual'));
  return records.filter(r=>r.kind==='auto').length;
}
test('同一分支的自动档数量有限，手动档不受影响',()=>{
  assert.equal(insertMany(()=>({gameId:'g',timelineId:'one'})),AUTO_SAVE_LIMIT);
});
test('不同作品分别计数且空转折键不清空其他转折',()=>{
  let set=[];
  for(let i=0;i<80;i++)set=addSave(set,{kind:'auto',story:{gameId:'g'+i%2,id:'session'},turningKey:'turn-'+i});
  assert.equal(set.length,2*AUTO_SAVE_LIMIT);
  const base={kind:'auto',story:{gameId:'g',id:'s'}};
  const replaced=addSave([{...base,turningKey:'key'},base],base);
  assert.equal(replaced.length,2);
  assert.ok(replaced.some(r=>r.turningKey==='key'));
});
test('同一作品的不同 AI 分支合计应遵守每作品预算',()=>{
  assert.equal(insertMany(i=>({gameId:'g',timelineId:'fork'+i})),AUTO_SAVE_LIMIT);
});
test('同一自建故事重开多次也遵守每作品预算',()=>{
  assert.equal(insertMany(i=>({storyProjectId:'project',id:'session'+i})),AUTO_SAVE_LIMIT);
});
function rejoin() {
  const {state,game}=stage();
  say(state,'收到。','试一下');
  say(state,'好。');
  convergeBranchToCanon(state,game);
  replayStep(state,game);
  return {state,game};
}
const inserts=(game,cursor)=>buildScriptHistory(game,cursor).filter(e=>e.inserted).map(e=>e.text);
test('正常回归原作后，故事回看保留玩家插话与两次回复',()=>{
  const {game,state}=rejoin();
  assert.equal(state.story.id,game.id);
  assert(!state.story.fork);
  assert.equal(game.timelines[0].story.fork.status,'converged');
  assert.deepEqual(inserts(game,game.replay),['试一下','收到。','好。']);
});
test('沿同一线性路径从后续节点再插话，保留之前已经发生的插话',()=>{
  const {game,state}=rejoin();
  const before=inserts(game,game.replay);
  openGameTimeline(state,game,state.story.timelineId||'');
  forkGameTimeline(state,game,{name:'第二次',instruction:'再问',nodeId:'n3',id:'fork2'});
  assert.deepEqual(inserts(game,state.story.fork.sourceCursor),before);
  assert.ok(state.story.history.some(row=>row.role==='user' && row.content==='试一下'));
  say(state,'可以。','再问');
  convergeBranchToCanon(state,game);
  assert.deepEqual(inserts(game,game.replay),[...before,'再问','可以。']);
});

test('跳转长剧本保留开篇数值、背景、插话、指令路径，并能回退',()=>{
  const {game}=rejoin();
  const extra=Array.from({length:6410},(_,i)=>({
    id:'e'+i,choices:[],flagsDelta:{steps:1},flagsSet:{},nextNodeId:i===6409?null:'e'+(i+1)
  }));
  game.graph.nodes[4].nextNodeId='e0';
  extra[0].bg='room';
  extra[1].internal=true;
  extra[1].callNodeId='sub';
  game.graph={nodes:[...game.graph.nodes,...extra,{id:'sub',internal:true,return:true,flagsDelta:{events:1},flagsSet:{}}]};
  const last=jumpReplay(game,'e6409');
  assert.equal(last.path.length,6416);
  assert.equal(last.flags.steps,6410);
  assert.equal(last.flags.events,1);
  assert.equal(last.stage.bg,'room');
  assert.deepEqual(last.stack,[]);
  assert.deepEqual(last.interludes,game.replay.interludes);
  assert.equal(replayReachedNode(game,last.path,'e6400').flags.steps,6401);
  assert.equal(game.replay.nodeId,'n2');
});
test('相同跳转目标的选项保持各自的数值和文案，独立路线不串入旧插话',()=>{
  const {game}=stage();
  const [a,b,c,d,e]=game.graph.nodes;
  a.choices=[{text:'甲',targetNodeId:b.id,effects:{x:1}},{text:'乙',targetNodeId:b.id,effects:{x:2}},{text:'丙',targetNodeId:d.id}];
  c.nextNodeId=e.id;
  const saved=advanceReplay(game,startReplay(game),1);
  saved.interludes=[{pathIndex:1,nodeId:b.id,lines:[{text:'插话'}]}];
  game.replay=saved;
  const later=jumpReplay(game,c.id);
  assert.equal(buildScriptHistory(game,later)[0].chosenText,'乙');
  assert.equal(replayReachedNode(game,later.path,b.id,later).flags.x,2);
  assert.equal(inserts(game,jumpReplay(game,d.id)).length,0);
  game.replay=null;
  assert.equal(jumpReplay(game,c.id).flags.x,1);
});

test('回退、读档和再插话均按存档的选择重建相同节点路径',()=>{
  const {game,state}=stage();
  const [a,b,c]=game.graph.nodes;
  a.choices=[{text:'甲',targetNodeId:b.id,effects:{x:1}},{text:'乙',targetNodeId:b.id,effects:{x:2}}];
  openGameTimeline(state,game);
  replayStep(state,game,1);
  replayStep(state,game);
  const save=makeSave(state,'乙路线');
  const other=advanceReplay(game,startReplay(game),0);
  game.replay=advanceReplay(game,other);
  game.replayHistory=[other];
  for (const history of [[], undefined, [other]]) {
    save.timelineState.replayHistory=history;
    restoreWorkspaceSnapshot(state,save);
    const staged=stageTimelineSource(state,game,'game');
    assert.equal(staged.replay.nodeId,c.id);
    assert.ok(rollbackScriptTo(state,staged));
    assert.equal(state.story.flags.x,2);
    assert.equal(buildScriptHistory(staged)[0].chosenText,'乙');
  }
  game.replay=other;
  const origin=save.story.sourceReplay;
  state.story.fork={sourcePath:origin.path,sourceCursor:origin};
  assert.equal(resolveForkCursor(state,game,b.id).flags.x,2);
  const replay=jumpReplay({...game,replay:origin},b.id);
  assert.equal(replay.flags.x,2);
});
test('不可达的节点不能用初始数值绕过，也不能把未合流分支标成已合流',()=>{
  const {game,state}=stage();
  game.graph.nodes[2].nextNodeId='n1';
  const before=structuredClone(state.story);
  assert.throws(()=>convergeBranchToCanon(state,game,'n4'),/不可达/);
  assert.deepEqual(state.story,before);
  assert.equal(game.replay.nodeId,'n0');
});

test('流式台词不误读嵌套选项、思考片段和未完成的 Unicode 字符',()=>{
  const prefix = '<think>{"text":"计划"}</think>{"choices":[{"text":"选项"}],"speaker":"甲",';
  assert.equal(extractPartialTurn(prefix).text,null);
  assert.equal(extractPartialTurn(prefix+'"text":"欢迎\\uD83C\\uDF').text,'欢迎');
  assert.equal(extractPartialTurn(prefix+'"text":"欢迎\\uD83C\\uDF19').text,'欢迎🌙');
  assert.equal(parseStageTurn(prefix+'"text":"到了。"}').text,'到了。');
  assert.throws(()=>parseStageTurn('<think>{"text":"计划"}'));
});
test('在总结阶段中止不会改变剧情、动态数值、记忆和回溯检查点',async()=>{
  const {state}=stage();
  const turn=parseTurn(JSON.stringify({speaker:'甲',text:'晚点见。',branchImpact:'major',
    newFlags:[{key:'承诺',initial:0,delta:1}]}));
  const before=structuredClone(state);
  const abort=new AbortController();
  await assert.rejects(commitTurnWithMemory(state,turn,'再见',{},async record=>{
    record.memory='不应写入';
    abort.abort();
  },abort.signal),{name:'AbortError'});
  assert.deepEqual(state,before);
  const ok=new AbortController();
  await commitTurnWithMemory(state,turn,'再见',{},async record=>{record.memory='约定再见';},ok.signal);
  assert.equal(state.story.turn,1);
  assert.equal(state.story.checkpoints.length,1);
  assert.equal(Object.values(state.story.roleLongMemories)[0].memory,'约定再见');
});

const gateway={protocol:'openai',model:'mock',baseUrl:'https://mock.invalid/v1'};
test('MCP 有副作用的 tools/call 遭遇网关错误时不可静默重复执行',async()=>{
  let calls=0;
  const rpc=async(_url,options)=>{
    const req=JSON.parse(options.body);
    if(req.method==='tools/call' && ++calls<3)return Response.json({error:'temporary'},{status:503});
    return Response.json({jsonrpc:'2.0',id:req.id,result:{content:[{type:'text',text:'ok'}]}});
  };
  try {await callMcpTool(gateway,'save_item',{},undefined,rpc);} catch {}
  assert.equal(calls,1);
});
test('创建音色提交后连接中断时不自动重建',async()=>{
  let calls=0;
  const mock=async()=>{
    if(++calls===1) throw new TypeError('reply lost after processing');
    return Response.json({output:{voice_id:'test'}});
  };
  try {await enrollVoice({model:'test',audio:'data:audio/wav;base64,YQ==',apiKey:'dummy'},undefined,mock);} catch {}
  assert.equal(calls,1);
});
const event=piece=>'data: '+JSON.stringify({choices:[{delta:{content:piece}}]})+'\n\n';
const query=mock=>streamText(gateway,[{role:'user',content:'test'}],{},undefined,()=>{},mock);
const sse=body=>new Response(body,{headers:{'content-type':'text/event-stream'}});
test('普通 HTTP 404 不重复提交',async()=>{
  let calls=0;
  await assert.rejects(query(async()=>{calls++;return Response.json({error:{message:'missing'}},{status:404});}),/404/);
  assert.equal(calls,1);
});
test('流式输出已有文本后上游再报错，不应把不完整内容标成成功',async()=>{
  await assert.rejects(query(async()=>sse(event('partial')+'data: {"error":{"message":"quota"}}\n\n')));
});
test('流式数据收到 [DONE] 后及时结束，不再读取尾部内容',async()=>{
  const reply=await query(async()=>sse(event('first')+'data: [DONE]\n\n'+event('tail')));
  assert.equal(reply,'first');
});
test('按界面提示的 4 MiB 字节上限拦截超量中文响应',async()=>{
  const oversized=event('汉'.repeat(2*1024*1024));
  await assert.rejects(query(async()=>sse(oversized)));
});
test('两部作品用同一角色 ID 时独立恢复角色连接',()=>{
  const s=initialState();
  const role=id=>({id:'same',gameMediaId:id,modelOverrides:{llm:{...gateway,model:'model-'+id,apiKey:'dummy-'+id}}});
  s.characterLibrary=[role('a'),role('b')];
  const captured=captureConfig(s.settings,s);
  for(const card of s.characterLibrary)card.modelOverrides.llm.apiKey='';
  restoreConfig(s.settings,captured,s);
  assert.deepEqual(s.characterLibrary.map(c=>c.modelOverrides.llm.model),['model-a','model-b']);
  assert.ok(s.characterLibrary.every(c=>c.modelOverrides.llm.apiKey==='dummy-'+c.gameMediaId));
});
test('配置第一次读取失败，随后保存连接不能静默成功',async()=>{
  const state=initialState();
  const client=connectionStore(async()=>{throw Error('offline')});
  await assert.rejects(client.load(state.settings,state),/offline/);
  state.settings.llm.apiKey='dummy';
  await assert.rejects(client.save(captureConfig(state.settings,state)));
});
test('解包插件的安装提示说明本机工具需另行保留',()=>{
  const raw=JSON.parse(readFileSync(new URL('../plugins/galgame-unpacker/manifest.json', import.meta.url),'utf8'));
  assert.match(pluginInstallNotices(validatePluginManifest(raw)).join('\n'),/bin\/garbro-mod/);
});
