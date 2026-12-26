import test from 'node:test';
import assert from 'node:assert/strict';
import { checkConnection, compileWorkflow, executeSteps, copyWorkflowGraph } from '../src/workflow-graph.js';
import { zoomAt, edgeCurve } from '../src/workflow-canvas.js';
import { readGraphs, snapshotWorkspace, writeGraphs } from '../src/workspace-graphs.js';
import { credentialStore, protectedConfig } from '../src/credential-store.js';
import { createStageMediaCache } from '../src/stage-media.js';
import { collectProtagonistAliases, replaceProtagonistNamesInText, resolveProtagonistSpeaker } from '../src/game-session.js';
import { connectionStore } from '../src/local-config.js';
import { initialState } from '../src/engine.js';
import { createLiveDialogue, dialogueServices, MEMORY_SERVICES_PLUGIN_ID } from '../src/live-dialogue.js';
import { createPluginRuntime } from '../plugins/memory-services/client.js';
import { DECISION_WORKFLOW_ID, memoryServiceSettings } from '../plugins/memory-services/workflow.js';

test('shared graph respects dependencies, spatial ties, edge names and cycle guards', () => {
  const nodes = ['c','b','a','d'].map((id,i) => ({id,type:'test', x:i===0?2:0,y:0,data:{nested:[1]}}));
  const edges = [{source:'a',target:'b',label:'路径甲'}, {source:'c',target:'b'}];
  const graph = {nodes,edges};
  assert.deepEqual(compileWorkflow(graph).ordered.map(n=>n.id), ['a','d','c','b']);
  assert.equal(checkConnection(graph,'b','a').ok,false);
  assert.equal(checkConnection(graph,'c','b').ok,false);
  const clone = copyWorkflowGraph(graph);
  assert.equal(clone.edges[0].label,'路径甲');
  assert.equal(clone.edges[0].source,clone.nodes[2].id);
  clone.nodes[0].data.nested.push(2);
  assert.deepEqual(nodes[0].data.nested,[1]);
  assert.throws(()=>compileWorkflow({nodes:[...nodes,nodes[0]],edges}),/重复/);
  assert.throws(()=>compileWorkflow({nodes,edges:[...edges,{source:'b',target:'a'}]}),/循环/);
});

test('late node results after abort cannot run a downstream step or emit done', async () => {
  const controller = new AbortController(), calls = [];
  await assert.rejects(executeSteps([{id:'source'},{id:'next'}], async () => controller.abort(), {
    signal:controller.signal, onStatus:(id,status)=>calls.push([id,status])
  }), {name:'AbortError'});
  assert.deepEqual(calls,[['source','running']]);
});

test('canvas cursor zoom and edge midpoint stay anchored', () => {
  const view = {x:-15,y:30,zoom:1};
  zoomAt(view,90,80,1.2);
  assert.equal((90-view.x)/view.zoom,105);
  assert.equal((80-view.y)/view.zoom,50);
  assert.equal(edgeCurve(20,10,140,10).my,10);
  assert.equal(edgeCurve(20,10,140,10,48,true).my,46);
});

test('inline source migrates once and stays separate from mutable playback and secrets', () => {
  const graph = {nodes:[{id:'1',modelOverrides:{llm:{apiKey:'private'}}}]};
  const state = {games:{book:{graph, replay:{nodeId:'1'}}}};
  const {clean,graphs} = snapshotWorkspace(state);
  const events = [];
  let record;
  const data = {put:(value,key)=>{ record=value; events.push(key); }, delete:key=>events.push(key)};
  assert(!clean.games.book.graph);
  state.games.book.replay.nodeId = '2';
  assert.equal(clean.games.book.replay.nodeId,'1');
  writeGraphs(data, new Map(), graphs);
  assert.equal(record.nodes[0].modelOverrides.llm.apiKey,'');
  assert.equal(graph.nodes[0].modelOverrides.llm.apiKey,'private');
  writeGraphs(data,graphs,snapshotWorkspace(state).graphs);
  assert.equal(events.length,1);
  const req = {result:record}, restored = new Map();
  readGraphs({get:()=>req},clean,restored,assert.fail);
  req.onsuccess();
  assert.equal(restored.get('book'),clean.games.book.graph);
  writeGraphs(data,restored,new Map());
  assert.deepEqual(events,[['graph','book'],['graph','book']]);
});

test('missing graph stops recovery rather than silently replacing a library', () => {
  const req = {};
  let error;
  readGraphs({get:()=>req},{games:{legacy:{storedGraph:true}}},new Map(), e=>{error=e});
  req.onsuccess();
  assert.match(error.message,/缺失/);
});

test('actor index tracks edited character data and source replacement', () => {
  const game = {graph:{nodes:[{speaker:'甲',isPlayer:true}]},lore:{characters:[]}};
  assert.deepEqual(collectProtagonistAliases(game),['甲']);
  game.lore.characters.push({name:'甲'});
  assert.deepEqual(collectProtagonistAliases(game),[]);
  game.graph.nodes=[{speaker:'乙',isPlayer:true}];
  assert.deepEqual(collectProtagonistAliases(game),['乙']);
});

test('主角全名、昵称和其他角色名字重叠时只替换一次，保留用户名字的特殊字符', () => {
  const game = { lore: { protagonist: {name:'林小木', alias:'小木'}, characters:[{name:'小木匠'}] } };
  game.lore.characters.push({name:'林小木＆小木匠'});
  assert.equal(resolveProtagonistSpeaker('林小木＆小木匠',{game,playerName:'阿白'}),'阿白＆小木匠');
  for (const playerName of ['林小木', '老小木', '木$&', '木(二)']) {
    const options = {game, playerName};
    const speaker = playerName+'（电话）＆小木匠';
    const line = playerName+'看着小木匠，小木匠叫了声“'+playerName+'”。';
    assert.equal(resolveProtagonistSpeaker('林小木（电话）＆小木匠', options),speaker);
    assert.equal(resolveProtagonistSpeaker(speaker, options),speaker);
    assert.equal(replaceProtagonistNamesInText('林小木看着小木匠，小木匠叫了声“小木”。', options),line);
    assert.equal(replaceProtagonistNamesInText(line, options),line);
    assert.equal(resolveProtagonistSpeaker('小木匠', options),'小木匠');
  }
});

test('credentials migrate per account, reuse encrypted records, replace and clear', async () => {
  let serial=0, snapshots=0, opened=0;
  const mock = new Map();
  const vault = credentialStore('fixture',(op,value)=>{
    if (op==='open') { opened++; return mock.get(value); }
    const key='sealed-'+ ++serial;
    mock.set(key,value);
    return key;
  });
  let disk = {version:1,llm:{apiKey:'initial',baseUrl:'https://example.test',model:'demo'}};
  const request = protectedConfig(async payload=>{
    if(payload.action==='read') return {config:disk,revision:String(snapshots)};
    disk=payload.config;
    return {revision:String(++snapshots)};
  },vault);
  const state=initialState();
  await connectionStore(request).load(state.settings,state);
  assert.equal(state.settings.llm.apiKey,'initial');
  assert.match(disk.llm.apiKey,/^galgame-protected:v1:fixture:/);
  assert.equal(serial,1);
  const encrypted=await vault.encode({llm:{apiKey:'initial'},workflows:{node:{apiKey:'initial'}}});
  assert.equal(serial,1);
  const decoded = await vault.decode(encrypted);
  assert.equal(decoded.config.workflows.node.apiKey,'initial');
  assert.equal(decoded.config.llm.apiKey,'initial');
  assert.equal(opened,1, 'a shared key needs one native call per load');
  await vault.encode({llm:{apiKey:'next'}});
  assert.equal((await vault.encode({llm:{apiKey:''}})).llm.apiKey,'');
  await vault.encode({llm:{apiKey:'initial'}});
  assert.equal(serial,3);
  await assert.rejects(credentialStore('other',()=>null).decode(encrypted),/其他平台/);
  await assert.rejects(credentialStore('fixture',()=>null).decode(encrypted),/无法读取/);
  await assert.rejects(credentialStore('fixture',()=>null).encode({apiKey:'key'}),/无法保护/);
});

test('stale media batches cannot publish over another game, and pins expire on scene change', async () => {
  const releases=[], requests=[];
  const cache=createStageMediaCache((id,paths)=>{
    const request=Promise.withResolvers();
    requests.push({id,paths,...request});
    return request.promise;
  },{limit:1,bytes:10,urls:{createObjectURL:b=>b.url,revokeObjectURL:id=>releases.push(id)}});
  const game = {id:'book',manifest:{assets:{one:'1',two:'2'}}};
  const visible = new Map([['one','1']]);
  const first=cache.load(game,visible,new Map());
  const second=cache.load(game,visible,new Map());
  assert.equal(requests.length,1);
  const next=cache.load({...game,id:'next'},visible,new Map());
  requests[1].resolve([{url:'next',size:20}]);
  assert(await next);
  requests[0].resolve([{url:'old',size:5}]);
  assert.deepEqual(await Promise.all([first,second]),[false,false]);
  assert.equal(cache.url('one'),'next');
  await cache.load({...game,id:'next'},new Map(),new Map());
  assert.deepEqual(releases,['next']);
  cache.clear();
});

test('stage decisions are opt-in, use visible facts only and never change story flags',async()=>{
  const state=initialState();
  state.plugins=[{id:MEMORY_SERVICES_PLUGIN_ID,enabled:true}];
  const prefs=state.settings.memoryServices=memoryServiceSettings({});
  prefs.decision.model='fixture';
  const calls=[],warnings=[];
  const runtime=createPluginRuntime({getState:()=>state,api:async (name,payload)=>{
    calls.push(payload.state);
    return {answers:{question_1:{type:'noul',noul:0.82}}};
  }});
  const host={activePluginCaps:()=>null,getPluginRuntime:async()=>runtime,toast:text=>warnings.push(text)};
  const build=createLiveDialogue(host);
  assert.deepEqual(await dialogueServices(state,'测试',null,host),{});
  prefs.stageDecision={workflowId:DECISION_WORKFLOW_ID,nodeId:'preview'};
  const before=structuredClone(state.story.flags);
  const messages=await build(state,'今天下雨吗？',null,{});
  assert.equal(calls.length,1);
  assert.deepEqual(Object.keys(calls[0]).sort(),['input','line','scene','speaker']);
  assert.equal(calls[0].input,'今天下雨吗？');
  assert.match(JSON.stringify(messages),/0\.82/);
  assert.deepEqual(state.story.flags,before);
  prefs.stageDecision.nodeId='missing';
  await build(state,'继续',null,{});
  assert.equal(warnings.length,1);
  state.plugins[0].enabled=false;
  await build(state,'继续',null,{});
  assert.equal(calls.length,1);
});
