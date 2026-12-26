import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { localConfig } from '../../../PC端/src/local-config.mjs';
import { captureConfig, connectionStore, restoreConfig } from '../src/local-config.js';

function fixture() {
  return {llm:{baseUrl:'https://example.org',model:'demo',apiKey:''},
    audio:{muted:false,bgmVolume:0.7},mode:'demo',
    memoryServices:{decision:{apiKey:''},vector:{apiKey:''}},
    imageWorkflows:[{id:'role',nodes:[{id:'gen',type:'image-generate',data:{apiKey:'',prompt:'private'}}]}]};
}
async function temporary(t) {
  const root=await mkdtemp(join(tmpdir(),'galgame-config-'));
  t.after(()=>rm(root,{force:true,recursive:true}));
  return root;
}
test('local config restores connections, replaces credentials and clears on save',async t=>{
  const root=await temporary(t);
  for(const [prior,next] of [['','first'],['first','second'],['second','']]) {
    const store=connectionStore(localConfig(root));
    const settings=fixture();
    await store.load(settings);
    for(const service of [settings.llm,settings.memoryServices.vector,settings.memoryServices.decision,settings.imageWorkflows[0].nodes[0].data]){
      assert.equal(service.apiKey,prior);
      service.apiKey=next;
    }
    await store.save(captureConfig(settings));
    const file=await readFile(join(root,'config.json'),'utf8');
    if(prior) assert.ok(!file.includes(prior));
    assert.ok(!file.includes('private'));
  }
});
test('manual edits win over stale writes and are loaded on restart',async t=>{
  const root=await temporary(t);
  const store=connectionStore(localConfig(root));
  const settings=fixture();
  await store.load(settings);
  await writeFile(join(root,'config.json'),JSON.stringify({version:1,llm:{model:'edited'}}));
  settings.llm.model='old-tab';
  await assert.rejects(store.save(captureConfig(settings)),/已更改/);
  await store.load(settings);
  assert.equal(settings.llm.model,'edited');
});

import { initialState } from '../src/engine.js';
import { ensureImageWorkflowsState, syncLegacyImageFromDefaultWorkflow } from '../src/image-workflow.js';
import { ensureTtsWorkflowsState, syncLegacyTtsFromDefaultWorkflow } from '../src/tts-workflow.js';

test('media connections round-trip through primary nodes and respect role overrides',()=>{
  for (const [kind,ensure,sync] of [['image',ensureImageWorkflowsState,syncLegacyImageFromDefaultWorkflow],['tts',ensureTtsWorkflowsState,syncLegacyTtsFromDefaultWorkflow]]) {
    const {settings}=initialState();
    const flows=settings[kind+'Workflows'];
    const role=structuredClone(flows[0]);
    role.id='pack-cafe-01-'+kind;
    role.binding={kind:'character',targetId:'one'};
    Object.assign(role.nodes[0].data,{baseUrl:'',endpointUrl:'',apiKey:'',voice:'specific'});
    flows.push(role);
    const profile={protocol:'custom-http',baseUrl:'https://example.org/'+kind,model:'fixture',apiKey:'initial'};
    restoreConfig(settings,{version:1,[kind]:profile});
    ensure(settings);
    const generation=()=>settings[kind+'Workflows'].map(f=>f.nodes[0].data);
    assert.ok(generation().every(n=>n.endpointUrl===profile.baseUrl && n.apiKey==='initial'));
    if(kind==='tts')assert.equal(generation()[1].voice,'specific');
    generation()[0].apiKey='changed';
    sync(settings);
    assert.equal(generation()[1].apiKey,'changed');
    generation()[1].apiKey='private';
    generation()[0].apiKey='';
    sync(settings);
    const saved=captureConfig(settings);
    assert.equal(saved[kind].apiKey,'');
    assert.equal(generation()[1].apiKey,'private');
    assert.ok(!JSON.stringify(saved).includes('changed'));
    restoreConfig(settings,saved);
    assert.equal(generation()[1].apiKey,'private');
  }
});

test('legacy image workflow credentials migrate without duplicating the default key',async t=>{
  const root=await temporary(t);
  const {settings}=initialState();
  const id=settings.imageWorkflows[0].nodes[0].id;
  const file=join(root,'config.json');
  await writeFile(file,JSON.stringify({version:1,workflows:{['image/default-image-workflow/'+id+'/image-generate']:{apiKey:'unique-secret'}}}));
  await connectionStore(localConfig(root)).load(settings);
  const raw=await readFile(file,'utf8');
  assert.equal(JSON.parse(raw).image.apiKey,'unique-secret');
  assert.equal(raw.split('unique-secret').length,2);
});
