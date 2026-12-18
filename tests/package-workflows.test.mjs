import test from 'node:test';
import assert from 'node:assert/strict';
import { installCharacterFlows, endpoints } from '../src/package-workflows.js';
import { resolveImageWorkflowForTask } from '../src/image-workflow.js';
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
