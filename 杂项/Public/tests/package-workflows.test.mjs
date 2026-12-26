import test from 'node:test';
import assert from 'node:assert/strict';
import { installCharacterFlows, endpoints, exportCharacterFlows, setCardWorkflow, clearDeletedWorkflow } from '../src/package-workflows.js';
import { createWorkflowNode, resolveImageWorkflowForTask } from '../src/image-workflow.js';
import { resolveTtsWorkflowForTask } from '../src/tts-workflow.js';
import { initialState } from '../src/engine.js';
import { compileMemoryWorkflow } from '../plugins/memory-services/workflow.js';

test('role workflow installation is additive and ignores package HTTP credentials', () => {
  const card = { id:'a', name:'小雨', gameMediaId:'g' };
  const game = { id:'g', lore:{characters:[card]}, manifest:{characterWorkflows:{
    schema:'galgame.token-plan.v1', roles:[{ id:'a', style:'舞台', voice:'longanlingxin',
      graphs:{ image:{baseUrl:'https://invalid.example', apiKey:'untrusted'} } }]
  }}};
  const state = { settings:{}, characterLibrary:[{...card}], story:{gameId:'g'}, characters:[{...card}] };
  installCharacterFlows(state, game);
  installCharacterFlows(state, game);
  assert.equal(state.settings.imageWorkflows.length,1);
  assert.equal(state.settings.ttsWorkflows.length,1);
  assert.equal(state.characterLibrary[0].ttsWorkflowId,card.ttsWorkflowId);
  assert.equal(state.characters[0].imageWorkflowId,card.imageWorkflowId);
  const cg = resolveImageWorkflowForTask(state.settings,{kind:'cg',character:card});
  assert.equal(cg.workflow.id,card.imageWorkflowId);
  assert.equal(cg.workflow.nodes.find(n=>n.type==='image-generate').data.endpointUrl,endpoints.image);
  assert.doesNotMatch(JSON.stringify(state.settings),/untrusted|invalid\.example/);
  const flows = state.settings.memoryServices.workflows.filter(w=>w.id.startsWith('pack-'));
  assert.equal(flows.length,1);
  assert.equal(compileMemoryWorkflow(flows[0],'preview').length,4);
});

test('恢复全局、重新绑定和删除专属流在舞台、角色库与作品包中一致', () => {
  const card = { id:'a', name:'甲', gameMediaId:'g' };
  const other = { ...card, gameMediaId:'other' };
  const game = { id:'g', lore:{characters:[card]}, manifest:{characterWorkflows:{
    schema:'galgame.token-plan.v1', roles:[{ id:'a', style:'温柔', voice:'longxiaochun' }]
  }}};
  const user = { ...card, id:'u', packageRoleId:'p' };
  game.lore.protagonist = { ...card, id:'p' };
  const state = { settings:{}, games:{g:game}, story:{gameId:'g', player:{...user}},
    userCards:[user], characterLibrary:[{...card},other], characters:[{...card}] };
  installCharacterFlows(state,game);
  for (const [kind,resolve] of [['image',resolveImageWorkflowForTask], ['tts',resolveTtsWorkflowForTask]]) {
    const key = kind + 'WorkflowId';
    const run = character => resolve(state.settings,{kind:'portrait',character});
    const original = run(card).workflow;
    if (kind === 'tts') {
      // Locally created graphs have no generated package ID.
      original.id = 'locally-created-voice';
      setCardWorkflow(state,card,kind,original.id);
    }
    setCardWorkflow(state,user,kind,'personal',true);
    assert.equal(state.story.player[key],'personal');
    assert.equal(game.lore.protagonist[key],'personal');
    assert.equal(card[key],original.id);
    setCardWorkflow(state,state.characterLibrary[0],kind,null);
    for (const c of [card,state.characters[0],state.characterLibrary[0]]) assert.equal(run(c).source,'global');
    assert.equal(other[key],undefined);
    assert.equal(user[key],'personal');
    const portable = exportCharacterFlows(state.settings,game,state);
    assert.ok(portable.roles[0].graphs[kind]);
    assert.ok(portable.roles[0].followGlobal.includes(kind));
    const imported = { id:'new', manifest:{characterWorkflows:portable}, lore:{characters:[{id:'a',name:'甲',gameMediaId:'new'}]} };
    const next = { settings:{} };
    installCharacterFlows(next,imported);
    assert.equal(resolve(next.settings,{kind:'portrait',character:imported.lore.characters[0]}).source,'global');
    assert.ok(next.settings[kind+'Workflows'].some(w=>w.id==='pack-new-a-'+kind));
    setCardWorkflow(state,card,kind,original.id);
    assert.equal(run(state.characters[0]).workflow,original);
    state.settings[kind+'Workflows'] = state.settings[kind+'Workflows'].filter(w=>w.id!==original.id);
    clearDeletedWorkflow(state,kind,original);
    game.manifest.characterWorkflows=portable;
    assert.equal(run(card).source,'global');
    assert.ok(!exportCharacterFlows(state.settings,game,state).roles[0]?.graphs[kind]);
  }
});

test('作品包一次往返保留采样、LoRA、输出格式和语音规则，不携带本机连接', () => {
  const game={id:'g',lore:{characters:[{id:'a',name:'甲',gameMediaId:'g'}]},
    manifest:{characterWorkflows:{schema:'galgame.token-plan.v1',roles:[{id:'a',style:'测试',voice:'longanlingxin'}]}}};
  const s=initialState();
  installCharacterFlows(s,game);
  const image=s.settings.imageWorkflows.find(f=>f.id==='pack-g-a-image');
  const tts=s.settings.ttsWorkflows.find(f=>f.id==='pack-g-a-tts');
  const gen=image.nodes.find(n=>n.type==='image-generate');
  const params=createWorkflowNode('image-params',{id:'params',data:{steps:41,loras:[{id:'style',name:'sample',weight:1.3,enabled:true}]}});
  image.nodes.unshift(params);
  image.edges.push({id:'attach',source:params.id,target:gen.id});
  tts.nodes.find(n=>n.type==='audio-output').data.playback={autoVoice:true,rules:[
    {id:'r1',name:'rule',pattern:'test',role:'all',enabled:true,action:'exclude'}
  ]};
  image.nodes.find(n=>n.type==='image-output').data.downloadFormat='webp';
  Object.assign(gen.data,{apiKey:'dummy-private-key',baseUrl:'https://private.invalid',endpointUrl:'https://private.invalid/image'});
  const pack=exportCharacterFlows(s.settings,game);
  assert.doesNotMatch(JSON.stringify(pack), /dummy-private-key|private\.invalid/);
  pack.roles[0].voice = 'alloy';
  const target=initialState();
  const restored={...game,manifest:{characterWorkflows:pack},lore:{characters:[{id:'a',name:'甲',gameMediaId:'g'}]}};
  installCharacterFlows(target,restored);
  const get=(kind,type)=>target.settings[kind+'Workflows']?.find(f=>f.id==='pack-g-a-'+kind)?.nodes.find(n=>n.type===type)?.data;
  const imageParams = get('image', 'image-params');
  assert.equal(imageParams.steps, 41);
  assert.deepEqual(imageParams.loras.map(x => [x.name,x.weight,x.enabled]), [['sample',1.3,true]]);
  assert.equal(get('image', 'image-output').downloadFormat, 'webp');
  const playback = get('tts', 'audio-output').playback;
  assert.equal(playback.autoVoice, true);
  assert.equal(playback.rules[0].pattern, 'test');
});
