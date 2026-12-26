import test from 'node:test';
import assert from 'node:assert/strict';
import { initialState, commitTurn, parseTurn, rollback, makeSave, restoreSave } from '../src/engine.js';
import { deleteGeneratedNode, resolveTimelineRenderTree, buildStoryTreeLayout } from '../src/story-studio.js';
import { createDefaultImageWorkflow, createWorkflowNode, executeImageWorkflow } from '../src/image-workflow.js';

const workflow = () => ({id:'main', entryNodeId:'a', nodes:[{id:'a',title:'开始',nextNodeId:'b'},{id:'b',title:'继续'}]});
const advance = (state,text) => commitTurn(state,parseTurn(JSON.stringify({speaker:'千绘莉',text})),'继续');
test('AI history grows on commit and follows saves and rollback without modifying authored nodes',()=>{
  const state=initialState(), wf=workflow();
  Object.assign(state.story,{id:'session',active:true,authoredNodeId:'a',timelineWorkflowId:'main'});
  const read=()=>resolveTimelineRenderTree({},wf,{story:state.story}).nodes;
  advance(state,'第一句话');
  const save=makeSave(state,'first');
  advance(state,'第二句话');
  assert.deepEqual(read().slice(2).map(n=>n.text),['第一句话','第二句话']);
  assert.equal(buildStoryTreeLayout(read(),'a').edges.length,3);
  assert.equal(resolveTimelineRenderTree({}, {...wf,id:'other'},{story:state.story}).nodes.length,2);
  assert.equal(wf.nodes[0].extraBranches,undefined);
  rollback(state);
  assert.equal(read().length,3);
  advance(state,'不同的选择');
  restoreSave(state,save);
  assert.deepEqual(read().slice(2).map(n=>n.text),['第一句话']);
});
test('game AI branch expands actual turns only and keeps its rejoin link',()=>{
  const state=initialState(),wf=workflow();
  Object.assign(state.story,{mode:'hijack',timelineId:'test',nodeId:'a',fork:{sourceNodeId:'a'},
    history:[{role:'assistant',content:'原作前文'}]});
  advance(state,'一');advance(state,'二');advance(state,'三');
  Object.assign(state.story.fork,{status:'converged',rejoinedNodeId:'b'});
  const game={graph:{nodes:wf.nodes},timelines:[{id:'test',nodeId:'a',story:state.story}]};
  const tree=resolveTimelineRenderTree(game,wf,{kind:'game'});
  assert.deepEqual(tree.nodes.filter(n=>n.isFork).map(n=>n.text),['一','二','三']);
  const {edges}=buildStoryTreeLayout(tree.nodes,'a');
  assert.ok(edges.some(e=>e.fromId==='fork:test'&&e.toId==='b'&&e.isRejoin));
  assert.equal(edges.filter(e=>e.isFork).length,3);
});
test('connected manual references take precedence and detached inputs cannot silently generate',async()=>{
  const wf=createDefaultImageWorkflow({referenceMode:'required'});
  const data='data:image/png;base64,YQ==';
  wf.nodes.push(createWorkflowNode('reference-image',{id:'ref',data:{imageDataUrl:data}}));
  const run=()=>executeImageWorkflow(wf,{kind:'cg',prompt:'海边',loadReferences:()=>assert.fail('unnecessary lookup'),
    apiCall:async(_,payload)=>{assert.deepEqual(payload.references,[data]);return {images:[data]}}});
  await assert.rejects(run(),/未连接/);
  wf.edges.push({id:'input',source:'ref',target:'gen-1'});
  assert.equal((await run()).image,data);
});

test('deleting projected AI nodes reconnects the branch after reload without changing past saves', () => {
  const state = initialState(), wf = workflow();
  Object.assign(state.story, { mode: 'hijack', timelineId: 'test', nodeId: 'a', fork: {sourceNodeId:'a'} });
  for (const line of ['一','二','三','四']) advance(state, line);
  state.story.endingId = 'end';
  Object.assign(state.story.fork, {status:'ended', endingTitle:'尾声'});
  const game = {graph:{nodes:wf.nodes}, timelines:[{id:'test',nodeId:'a',story:state.story}]};
  const read = (obj = game) => resolveTimelineRenderTree(JSON.parse(JSON.stringify(obj)), wf, {kind:'game'}).nodes;
  const before = structuredClone(game);
  const middle = read().find(n => n.text === '二');
  assert.equal(middle.historyBranchId, 'test');
  assert.ok(deleteGeneratedNode(state.story, middle));
  assert.deepEqual(read().filter(n => n.isHistoryTurn).map(n => n.text), ['一','三']);
  assert.equal(read(before).filter(n => n.isHistoryTurn).length, 3);
  assert.equal(state.story.history.length, 8);
  assert.ok(buildStoryTreeLayout(read(), 'a').edges.some(e => e.fromId === 'history:test:0' && e.toId === 'history:test:2'));
  for (const node of read().filter(n => n.isHistoryTurn || n.isForkEnding)) assert.ok(deleteGeneratedNode(state.story, node));
  assert.equal(state.story.endingId, null);
  assert.ok(!read().some(n => n.isHistoryTurn || n.isForkEnding));
  assert.ok(buildStoryTreeLayout(read(), 'a').edges.some(e => e.fromId === 'a' && e.toId === 'fork:test'));
});
