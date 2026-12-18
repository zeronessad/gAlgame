import test from 'node:test';
import assert from 'node:assert/strict';
import { parseStageTurn, parseTurn } from '../src/engine.js';
import { generateText, enrollVoice, generateEmbeddings } from '../src/providers.js';
import { createVectorRecall } from '../plugins/memory-services/workflow.js';
import { samplingOptions } from '../src/dialogue-settings.js';

const baseUrl = 'https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1';
test('only live stage replies recover plain speech and surrounding prose', () => {
  assert.throws(() => parseTurn('千绘莉：好呀。'));
  const line = parseStageTurn('千绘莉：好呀。');
  assert.equal(line.speaker, '千绘莉');
  assert.equal(line.text, '好呀。');
  assert.deepEqual(line.delta, {});
  assert.equal(parseStageTurn('明天见。','柚希').speaker, '柚希');
  assert.equal(parseStageTurn('结果 {"text":"走吧"} 完毕').text, '走吧');
  for (const raw of ['{"text":1}', '{"text":"坏', '', '<html>']) assert.throws(() => parseStageTurn(raw));
});
test('stage requests use JSON, blank output limit omitted, regular chat unaffected', async () => {
  for (const stageJson of [true, false]) {
    const opts = samplingOptions({defaultDialoguePreset:{maxTokens:null}});
    await generateText({baseUrl,model:'deepseek-v4.1-flash-1017',protocol:'openai'},[{role:'user',content:'JSON'}],
      {...opts,stageJson},null,async (_,req) => {
        const body = JSON.parse(req.body);
        assert.equal('max_tokens' in body,false);
        assert.equal(body.response_format?.type,stageJson?'json_object':undefined);
        return Response.json({choices:[{message:{content:'ok'}}]});
      });
  }
});
test('local lexical recall ranks Chinese text without external calls', async () => {
  const recall = createVectorRecall(()=>assert.fail('network'));
  const result = await recall.recall({localLexical:true,topK:1},'stage','喜欢音乐。\n周末在桥头散步。','桥头散步');
  assert.match(result,/桥头/);
  assert.doesNotMatch(result,/音乐/);
});
test('missing plan embedding model explains how to configure independent API',async()=>{
  await assert.rejects(generateEmbeddings({baseUrl,model:'test'},['hi'],null,async()=>Response.json({}, {status:404})),/向量 API/);
});
test('voice enrollment sends a data URI and returns only the new voice id',async()=>{
  const payload={model:'qwen-audio-3.0-tts-plus',audio:'data:audio/wav;base64,YQ==',apiKey:'test'};
  const result=await enrollVoice(payload,null,async(url,req)=>{
    assert.equal(new URL(url).hostname,'dashscope.aliyuncs.com');
    assert.equal(JSON.parse(req.body).input.audio,payload.audio);
    return Response.json({output:{voice_id:'new-voice'}});
  });
  assert.deepEqual(result,{voice:'new-voice'});
  await assert.rejects(enrollVoice({...payload,plan:true},null,async()=>Response.json({},{status:404})),/复刻模型/);
});
