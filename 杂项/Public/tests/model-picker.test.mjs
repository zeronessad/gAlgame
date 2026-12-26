import test from 'node:test';
import assert from 'node:assert/strict';
import {listModels} from '../src/providers.js';
import {groupModels} from '../src/model-picker.js';

test('full generation URLs resolve to model lists on the same service', async()=>{
  const plan='https://token-plan.cn-beijing.maas.aliyuncs.com';
  for(const [url,path] of [
    [plan+'/api/v1/services/audio/tts/SpeechSynthesizer','/compatible-mode/v1/models'],
    [plan+'/api/v1/services/aigc/multimodal-generation/generation','/compatible-mode/v1/models'],
    ['https://gateway.test/openai/v1/images/generations','/openai/v1/models'],
    ['https://gateway.test/v1/chat/completions','/v1/models'],
    ['https://gateway.test/v1/audio/speech','/v1/models'],
    ['https://gateway.test/v1/models','/v1/models'],
    ['http://localhost:7860/sdapi/v1/txt2img','/sdapi/v1/sd-models']
  ]) {
    const result=await listModels({baseUrl:url,apiKey:'example'},null,async(target,options)=>{
      assert.equal(target,new URL(url).origin+path);
      assert.equal(options.redirect,'error');
      assert.equal(options.headers.Authorization,'Bearer example');
      return Response.json({data:[{id:'first'},{id:'first'},{model_id:'second'},{}]});
    });
    assert.deepEqual(result.models,['first','second']);
  }
});
test('model lists support pagination, provider headers and grouping without hiding unknown ids',async()=>{
  const {models}=await listModels({baseUrl:'https://gateway.test/v1beta',protocol:'gemini',apiKey:'sample'},null,async(url,options)=>{
    assert.equal(options.headers['x-goog-api-key'],'sample');
    return Response.json(url.includes('pageToken=next')?{models:[{name:'models/custom'}]}:{models:[{name:'models/wan2.7-image'}],nextPageToken:'next'});
  });
  assert.deepEqual(groupModels(models,'image'),[['wan2.7-image'],['custom']]);
  assert.deepEqual(groupModels(['chat','qwen-audio-3.0-tts-plus'],'tts'),[['qwen-audio-3.0-tts-plus'],['chat']]);
  await assert.rejects(listModels({baseUrl:'file:///secrets'}));
});
