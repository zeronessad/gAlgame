import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { server } from '../../../PC端/src/server.mjs';
import { withFileServer } from './isolated-server.mjs';
import { listModels, generateText, streamText, generateTextWithMcpTools, generateImage, generateImages, processImageExternal, generateSpeech, enrollVoice, processAudioExternal } from '../src/providers.js';
import { samplingOptions } from '../src/dialogue-settings.js';
const config = { protocol: 'openai', baseUrl: 'https://provider.example/v1', model: 'test-model', apiKey: 'test-only-placeholder' };
const messages = [{ role: 'system', content: 'system' }, { role: 'user', content: 'hello' }];
const json = obj => new Response(JSON.stringify(obj), { headers: { 'content-type': 'application/json' } });
const ref = 'data:image/png;base64,aGVsbG8=';
test('OpenAI chat adapter transmits model, system context, temperature and credentials', async () => {
  const result = await generateText(config, messages, { temperature: 0.9, maxTokens: 2048 }, null, async (url, options) => {
    assert.equal(url, 'https://provider.example/v1/chat/completions'); assert.equal(options.headers.Authorization, 'Bearer test-only-placeholder');
    const body = JSON.parse(options.body); assert.equal(body.model, 'test-model'); assert.equal(body.temperature, 0.9); assert.deepEqual(body.messages, messages); return json({ choices: [{ message: { content: 'response' } }] });
  }); assert.equal(result, 'response');
});
test('retry only safe lookups and respect gateway cooldowns and cancellation', async () => {
  let attempts = 0;
  const get = async (_url, opts) => {
    assert.equal(opts.method, 'GET');
    if (++attempts < 3) return new Response('', { status: 503, headers: { 'Retry-After':'0' } });
    return json({ data: [{ id: 'available' }] });
  };
  assert.deepEqual((await listModels(config, null, get)).models, ['available']);
  assert.equal(attempts, 3);
  for (const status of [400, 404, 429, 503]) {
    let submitted = 0;
    await assert.rejects(generateText(config, messages, {}, null, async () => {
      submitted++;
      return new Response('overloaded', { status });
    }), new RegExp('HTTP ' + status));
    assert.equal(submitted, 1);
  }
  for (const retryAfter of ['60',new Date(Date.now()+60000).toUTCString()]) {
    let count=0;
    await assert.rejects(listModels(config, undefined, async () => {
      count++;
      return new Response('',{status:429,headers:{'Retry-After':retryAfter}});
    }),/429/);
    assert.equal(count,1);
  }
  const controller=new AbortController();
  let queries=0;
  const pending=listModels(config,controller.signal,async () => {
    queries++;
    return new Response('',{status:503});
  });
  setTimeout(()=>controller.abort(),5);
  await assert.rejects(pending,{name:'AbortError'});
  assert.equal(queries,1);
});

test('streaming stops with a clear error once the answer exceeds the 4 MB text ceiling', async () => {
  const payload = 'x'.repeat(4 * 1024 * 1024 + 16);
  const chunk = `data: ${JSON.stringify({ choices: [{ delta: { content: payload } }] })}\n\n`;
  await assert.rejects(() => streamText(config, messages, {}, null, () => {}, async () =>
    new Response(chunk, { headers: { 'content-type': 'text/event-stream; charset=utf-8' } })), /流式响应内容过大/);
});

test('explicit model truncation and filtering never commit partial text across adapters', async () => {
  const cases = [
    ['openai', { choices: [{ message: { content: '半句' }, finish_reason:'length' }] }],
    ['openai', { choices: [{ message: { content: '半句' }, finish_reason:'content_filter' }] }],
    ['openai-responses', { status: 'incomplete', output_text:'半句', incomplete_details: { reason:'max_output_tokens' } }],
    ['gemini', { candidates: [{ content: { parts: [{ text:'半句' }] }, finishReason: 'MAX_TOKENS' }] }],
    ['anthropic', { content: [{ type:'text', text:'半句' }], stop_reason:'max_tokens' }]
  ];
  for (const [protocol, incomplete] of cases) {
    const c = { ...config, protocol }, reply = async () => json(incomplete);
    await assert.rejects(generateText(c, messages, {}, null, reply), /截断|未能完成/);
    await assert.rejects(streamText(c, messages, {}, null, () => assert.fail(), reply), /截断|未能完成/);
    const event = protocol === 'anthropic' ? { type:'message_delta', delta:{stop_reason:'max_tokens'} } : incomplete;
    await assert.rejects(streamText(c, messages, {}, null, () => {}, async () =>
      new Response('data: '+JSON.stringify(event)+'\n\ndata: [DONE]\n\n')), /截断|未能完成/);
  }
});

test('Gemini thought blocks are not displayed as character speech', async () => {
  const c={...config, protocol:'gemini'};
  const data={ candidates:[{content:{parts:[{thought:true,text:'过程'},{text:'台词'}]},finishReason:'STOP'}] };
  assert.equal(await generateText(c,messages,{},null,async()=>json(data)),'台词');
  assert.equal(await streamText(c,messages,{},null,()=>{},async()=>new Response('data: '+JSON.stringify(data))),'台词');
});

test('MCP does not execute malformed or truncated tool calls, even if a response contains text', async () => {
  const tools = [{ toolName:'act', invoke(){ invoked++; } }];
  let invoked=0;
  for (const args of ['{"x":','[]','false','null']) {
    let rounds=0;
    const value=await generateTextWithMcpTools(config,messages,{},tools,null,null,async (_,o)=>{
      if (rounds++===0) return json({choices:[{message:{tool_calls:[{id:'1',function:{name:'act',arguments:args}}]}}]});
      assert.match(JSON.parse(o.body).messages.at(-1).content,/未执行/);
      return json({choices:[{message:{content:'跳过'}}]});
    });
    assert.equal(value,'跳过');
  }
  const partial = {finish_reason:'length',message:{content:'半句',tool_calls:[{id:'1',function:{name:'act',arguments:'{}'}}]}};
  await assert.rejects(generateTextWithMcpTools(config,messages,{},tools,null,null,async()=>json({choices:[partial]})),/截断/);
  assert.equal(invoked,0);
});

test('Anthropic adapter moves system out of messages and uses API version headers', async () => {
  const text = await generateText({ ...config, protocol: 'anthropic' }, messages, {}, null, async (url, o) => { assert.match(url, /\/messages$/); assert.equal(o.headers['anthropic-version'], '2023-06-01'); const p = JSON.parse(o.body); assert.equal(p.system, 'system'); assert.equal(p.messages.length, 1); return json({ content: [{ type: 'text', text: 'claude' }] }); }); assert.equal(text, 'claude');
});
test('Gemini adapter preserves role mappings', async () => {
  const text = await generateText({ ...config, protocol: 'gemini' }, [...messages, { role: 'assistant', content: 'a' }], {}, null, async (url, o) => { assert.match(url, /:generateContent$/); const p = JSON.parse(o.body); assert.equal(p.contents[1].role, 'model'); assert.equal(p.systemInstruction.parts[0].text, 'system'); return json({ candidates: [{ content: { parts: [{ text: 'gemini' }] } }] }); }); assert.equal(text, 'gemini');
});
test('OpenAI Responses adapter handles non-streaming and SSE streaming responses', async () => {
  const text = await generateText({ ...config, protocol: 'openai-responses' }, messages, { temperature: 0.7, maxTokens: 1024 }, null, async (url, o) => {
    assert.equal(url, 'https://provider.example/v1/responses');
    const p = JSON.parse(o.body);
    assert.equal(p.model, 'test-model');
    assert.equal(p.instructions, 'system');
    assert.deepEqual(p.input, [{ role: 'user', content: 'hello' }]);
    assert.equal(p.max_output_tokens, 1024);
    assert.equal(p.stream, false);
    return json({ output_text: 'responses reply' });
  });
  assert.equal(text, 'responses reply');

  const sseChunks = [
    'data: {"type":"response.output_text.delta","delta":"hello "}\n\n',
    'data: {"type":"response.output_text.delta","delta":"world"}\n\n',
    'data: {"type":"response.completed","response":{"output_text":"hello world"}}\n\n'
  ].join('');
  const deltas = [];
  const streamed = await streamText({ ...config, protocol: 'openai-responses' }, messages, {}, null, d => deltas.push(d), async (url, o) => {
    assert.equal(url, 'https://provider.example/v1/responses');
    assert.equal(JSON.parse(o.body).stream, true);
    return new Response(sseChunks, { headers: { 'content-type': 'text/event-stream; charset=utf-8' } });
  });
  assert.equal(streamed, 'hello world');
  assert.deepEqual(deltas, ['hello ', 'world']);
});
test('generateTextWithMcpTools invokes external MCP tool call and falls back cleanly on unsupported 400', async () => {
  let chatTurn = 0;
  const mockFetcher = async (url, o) => {
    if (url.endsWith('/mcp')) {
      const rpc = JSON.parse(o.body);
      if (rpc.method === 'initialize') return json({ jsonrpc: '2.0', id: rpc.id, result: { protocolVersion: '2024-11-05' } });
      if (rpc.method === 'notifications/initialized') return new Response(null, { status: 202 });
      if (rpc.method === 'tools/call') {
        assert.equal(rpc.params.name, 'get_weather');
        assert.deepEqual(rpc.params.arguments, { city: 'Tokyo' });
        return json({ jsonrpc: '2.0', id: rpc.id, result: { content: [{ type: 'text', text: 'Tokyo: 晴, 18°C' }] } });
      }
    }
    chatTurn++;
    const body = JSON.parse(o.body);
    if (chatTurn === 1) {
      assert.equal(body.tools[0].function.name, 'ext_wx_get_weather');
      return json({
        choices: [{
          message: {
            role: 'assistant',
            content: null,
            tool_calls: [{ id: 'tc_1', type: 'function', function: { name: 'ext_wx_get_weather', arguments: '{"city":"Tokyo"}' } }]
          }
        }]
      });
    }
    const toolMsg = body.messages.find(m => m.role === 'tool');
    assert.equal(toolMsg.content, 'Tokyo: 晴, 18°C');
    return json({ choices: [{ message: { content: '东京今天晴天 18°C，适合去咖啡厅。' } }] });
  };

  const finalOut = await generateTextWithMcpTools(config, messages, {}, [{
    safeName: 'ext_wx_get_weather',
    toolName: 'get_weather',
    description: '获取天气',
    parameters: { type: 'object', properties: { city: { type: 'string' } } },
    serverConfig: { baseUrl: 'https://weather.example/mcp' }
  }], null, null, mockFetcher);
  assert.match(finalOut, /18°C/);

  let fallbackCalls = 0;
  const fallbackOut = await generateTextWithMcpTools(config, messages, {}, [{
    safeName: 'ext_wx_get_weather',
    toolName: 'get_weather',
    description: '获取天气',
    parameters: { type: 'object', properties: {} },
    serverConfig: { baseUrl: 'https://weather.example/mcp' }
  }], null, null, async (_, o) => {
    fallbackCalls++;
    const body = JSON.parse(o.body);
    if (body.tools) return new Response('{"error":{"message":"tools not supported"}}', { status: 400, headers: { 'content-type': 'application/json' } });
    return json({ choices: [{ message: { content: 'fallback ok' } }] });
  });
  assert.equal(fallbackCalls, 2);
  assert.equal(fallbackOut, 'fallback ok');
});
test('OpenAI images uses multipart edit endpoint whenever reference images exist', async () => {
  const image = await generateImage({ ...config, referenceMode: 'required' }, 'keep identity', [ref], null, async (url, o) => { assert.match(url, /\/images\/edits$/); assert.ok(o.body instanceof FormData); assert.equal(o.body.getAll('image[]').length, 1); assert.equal(o.body.get('prompt'), 'keep identity'); return json({ data: [{ b64_json: 'aGVsbG8=' }] }); }); assert.equal(image, ref);
});
test('strict image mode blocks missing references without a request', async () => {
  await assert.rejects(() => generateImage({ ...config, referenceMode: 'required' }, 'p', [], null, () => { throw new Error('should not call'); }), /参考图/);
});
test('Gemini images receives inline character references and extracts generated pixels', async () => {
  const result = await generateImage({ ...config, protocol: 'gemini' }, 'p', [ref], null, async (_, o) => { const p = JSON.parse(o.body); assert.equal(p.contents[0].parts[1].inlineData.data, 'aGVsbG8='); return json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: 'aGVsbG8=' } }] } }] }); }); assert.equal(result, ref);
});
test('SDXL ControlNet and img2img carry reference data and expose unsupported multi-character requests', async () => {
  const sd = { ...config, protocol: 'sdwebui', sdMode: 'controlnet', controlnetModel: 'ip-adapter_sdxl', referenceMode: 'required' };
  await generateImage(sd, '1girl, brown hair', [ref], null, async (url, o) => { assert.match(url, /txt2img$/); const p = JSON.parse(o.body); assert.equal(p.alwayson_scripts.ControlNet.args[0].image, 'aGVsbG8='); return json({ images: ['aGVsbG8='] }); });
  await generateImage({ ...sd, sdMode: 'img2img' }, 'p', [ref], null, async (url, o) => { assert.match(url, /img2img$/); assert.equal(JSON.parse(o.body).init_images[0], 'aGVsbG8='); return json({ images: ['aGVsbG8='] }); });
  await assert.rejects(() => generateImage(sd, 'p', [ref, ref]), /多角色/); await assert.rejects(() => generateImage({ ...sd, controlnetModel: '' }, 'p', [ref]), /模型名称/);
});
test('speech adapters return binary audio and construct provider-specific payloads', async () => {
  for (const protocol of ['openai', 'elevenlabs', 'gptsovits']) {
    const r = await generateSpeech({ ...config, protocol, voiceId: 'v', referenceAudio: '/voices/ref.wav' }, '你好', null, async (url, o) => { const p = JSON.parse(o.body); assert.equal(p.text || p.input, '你好'); if (protocol === 'elevenlabs') assert.match(url, /text-to-speech\/v$/); if (protocol === 'gptsovits') assert.equal(p.ref_audio_path, '/voices/ref.wav'); return new Response('audio', { headers: { 'content-type': 'audio/wav' } }); }); assert.equal(r.mime, 'audio/wav'); assert.equal(r.bytes.toString(), 'audio');
  }
});
test('upstream errors remain actionable; unsupported URL schemes and missing model are rejected', async () => {
  await assert.rejects(() => generateText(config, messages, {}, null, async () => new Response('{"error":{"message":"model not found"}}', { status: 404, headers: { 'content-type': 'application/json' } })), /404.*model not found/);
  await assert.rejects(() => generateText({ ...config, baseUrl: 'file:///tmp/secrets' }, messages), /HTTP/);
  await assert.rejects(() => generateText({ ...config, model: '' }, messages), /模型名称/);
});

test('HTTP boundary: static files, same-origin enforcement and complete local provider roundtrip', async t => {
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const root = `http://127.0.0.1:${server.address().port}`;
  const host = `127.0.0.1:${process.env.PORT || 721}`;
  const headers = { Host: host, 'Content-Type': 'application/json' };
  const upstream = http.createServer(async (req, res) => {
    let data = ''; for await (const chunk of req) data += chunk;
    assert.equal(req.url, '/v1/chat/completions'); assert.equal(req.headers.authorization, 'Bearer local-test-key');
    const body = JSON.parse(data); assert.equal(body.messages[0].content, '你好');
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ choices: [{ message: { content: '{"speaker":"遥","text":"测试成功","choices":[]}' } }] }));
  });
  upstream.listen(0, '127.0.0.1'); await once(upstream, 'listening');
  t.after(async () => { await Promise.all([new Promise(r => server.close(r)), new Promise(r => upstream.close(r))]); });
  const page = await fetch(root, { headers: { Host: host } }); assert.equal(page.status, 200); assert.match(await page.text(), /gAlgame/);
  const health = await (await fetch(root + '/api/health')).json();
  assert.match(health.version, /^\d+\.\d+\.\d+$/);
  assert.equal(page.headers.get('x-webui-version'), health.version);
  const etag = page.headers.get('etag');
  assert.ok(etag);
  const cached = await fetch(root, { headers: { 'If-None-Match': etag } });
  assert.equal(cached.status, 304);
  assert.equal(await cached.text(), '');
  const changed = await fetch(root, { method: 'HEAD', headers: { 'If-None-Match': '"old"' } });
  assert.equal(changed.status, 200);
  assert.equal(changed.headers.get('content-length'), page.headers.get('content-length'));
  const presetFont = await fetch(root + '/assets/fonts/loli.ttf', { headers: { Host: host } });
  assert.ok([200, 404].includes(presetFont.status));
  if (presetFont.ok) {
    assert.equal(presetFont.headers.get('content-type'), 'font/ttf');
    assert.equal(new DataView(await presetFont.arrayBuffer()).getUint32(0), 0x00010000);
  }
  for (const route of ['/server.mjs', '/src/providers.js', '/.git/config', '/package.json',
    '/plugins/galgame-unpacker/bin/garbro-mod/GARbro.Console.exe',
    '/plugins/galgame-unpacker/BIN/garbro-mod/GameData/Formats.dat']) {
    assert.equal((await fetch(root + route, { headers: { Host: host } })).status, 404);
  }
  const crossSite = await fetch(root + '/api/chat', { method: 'POST', headers: { ...headers, Origin: 'https://untrusted.example' }, body: '{}' }); assert.equal(crossSite.status, 403);
  assert.equal((await fetch(root + '/api/chat', { method: 'GET', headers })).status, 405);
  const chat = await fetch(root + '/api/chat', { method: 'POST', headers, body: JSON.stringify({ config: { protocol: 'openai', baseUrl: `http://127.0.0.1:${upstream.address().port}/v1`, model: 'local-test-model', apiKey: 'local-test-key' }, messages: [{ role: 'user', content: '你好' }], options: { temperature: 0.5, maxTokens: 256 } }) });
  assert.equal(chat.status, 200); assert.equal(JSON.parse((await chat.json()).text).text, '测试成功');
  const unpackOptions = { method: 'POST', headers, body: '{}' };
  assert.equal((await fetch(root + '/api/unpack/tools', unpackOptions)).status, 403);
  unpackOptions.headers = { ...headers, Origin: root };
  const detected = await fetch(root + '/api/unpack/tools', unpackOptions);
  assert.equal(detected.status, 200);
  assert.ok(Object.hasOwn((await detected.json()).tools, 'archive'));
  const localList = await fetch(root + '/api/unpack/local-list', unpackOptions);
  assert.equal(localList.status, 200);
  assert.ok(Array.isArray((await localList.json()).files));
  const traversalRead = await fetch(root + '/api/unpack/local-read', { ...unpackOptions, body: JSON.stringify({ name: '../package.json' }) });
  assert.equal(traversalRead.status, 400);
  const traversalDelete = await fetch(root + '/api/unpack/local-delete', { ...unpackOptions, body: JSON.stringify({ name: '../package.json' }) });
  assert.equal(traversalDelete.status, 400);
  assert.equal((await fetch(root + '/api/unpack/game', unpackOptions)).status, 400);
  const invalid = await fetch(root + '/api/chat', { method: 'POST', headers, body: '{oops' }); assert.equal(invalid.status, 400);
});

test('local package management writes to a disposable library', () => withFileServer(async ({ root, origin }) => {
  const unpackOptions = { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' } };
  const sampleZip = '__test_pkg_mgr__.zip';
  const renamedZip = '__test_pkg_mgr_renamed__.zip';
  const out = path.join(root, 'dist', 'unpacked');
  await mkdir(out, { recursive: true });
  await writeFile(path.join(out, sampleZip), Buffer.from('PK\x05\x06' + '\x00'.repeat(18), 'latin1'), { flag: 'wx' });
  const renRes = await fetch(origin + '/api/unpack/local-rename', { ...unpackOptions, body: JSON.stringify({ name: sampleZip, nextName: renamedZip }) });
  assert.equal(renRes.status, 200);
  assert.equal((await renRes.json()).name, renamedZip);
  const delRes = await fetch(origin + '/api/unpack/local-delete', { ...unpackOptions, body: JSON.stringify({ name: renamedZip }) });
  assert.equal(delRes.status, 200);
  assert.equal((await delRes.json()).deleted, renamedZip);
}));

test('generateImages supports multi-image count, custom-http JSON templates, and external image post-processing', async () => {
  const multi = await generateImages({ ...config, protocol: 'openai', count: 2, size: '1024x1536' }, 'two poses', [], null, async (url, o) => {
    assert.match(url, /\/images\/generations$/);
    const body = JSON.parse(o.body);
    assert.equal(body.n, 2);
    assert.equal(body.size, '1024x1536');
    return json({ data: [{ b64_json: 'aGVsbG8=' }, { b64_json: 'd29ybGQ=' }] });
  });
  assert.deepEqual(multi, ['data:image/png;base64,aGVsbG8=', 'data:image/png;base64,d29ybGQ=']);

  const customOut = await generateImages({
    protocol: 'custom-http',
    endpointUrl: 'https://custom-art.example/generate',
    method: 'POST',
    apiKey: 'custom-secret',
    model: 'flux-schnell',
    count: 1,
    width: 1024,
    height: 1536,
    headersJson: '{"X-Token":"Bearer {{apiKey}}"}',
    bodyTemplate: '{"model":"{{model}}","prompt":"{{prompt}}","w":{{width}},"h":{{height}}}',
    responsePath: 'output.*.b64_json'
  }, 'a "quoted"\nline prompt', [], null, async (url, o) => {
    assert.equal(url, 'https://custom-art.example/generate');
    assert.equal(o.headers['X-Token'], 'Bearer custom-secret');
    const body = JSON.parse(o.body);
    assert.equal(body.model, 'flux-schnell');
    assert.equal(body.prompt, 'a "quoted"\nline prompt');
    assert.equal(body.w, 1024);
    assert.equal(body.h, 1536);
    return json({ output: [{ b64_json: 'aGVsbG8=' }] });
  });
  assert.deepEqual(customOut, [ref]);

  const upscaled = await processImageExternal({
    mode: 'sdwebui-upscale',
    baseUrl: 'http://127.0.0.1:7860',
    scale: 2,
    upscaler: 'R-ESRGAN 4x+ Anime6B'
  }, ref, null, async (url, o) => {
    assert.equal(url, 'http://127.0.0.1:7860/sdapi/v1/extra-single-image');
    const body = JSON.parse(o.body);
    assert.equal(body.upscaling_resize, 2);
    assert.equal(body.image, 'aGVsbG8=');
    return json({ image: 'd29ybGQ=' });
  });
  assert.equal(upscaled, 'data:image/png;base64,d29ybGQ=');
});

test('generateSpeech supports custom-http JSON/binary endpoints and processAudioExternal handles external audio post-processing', async () => {
  const binTts = await generateSpeech({
    protocol: 'custom-http',
    endpointUrl: 'https://voice.example/tts',
    method: 'POST',
    apiKey: 'v-secret',
    voice: 'chieri',
    speed: 1.1,
    headersJson: '{"X-Key":"{{apiKey}}"}',
    bodyTemplate: '{"speaker":"{{voice}}","text":"{{text}}","speed":{{speed}}}'
  }, '早上好', null, async (url, o) => {
    assert.equal(url, 'https://voice.example/tts');
    assert.equal(o.headers['X-Key'], 'v-secret');
    const body = JSON.parse(o.body);
    assert.equal(body.speaker, 'chieri');
    assert.equal(body.text, '早上好');
    assert.equal(body.speed, 1.1);
    return new Response('RIFFwavbytes', { headers: { 'content-type': 'audio/wav' } });
  });
  assert.equal(binTts.mime, 'audio/wav');
  assert.equal(Buffer.from(binTts.bytes).toString(), 'RIFFwavbytes');

  const jsonTts = await generateSpeech({
    protocol: 'custom-http',
    endpointUrl: 'https://voice.example/json-tts',
    responsePath: 'data.audio'
  }, '晚上好', null, async () => json({ data: { audio: 'aGVsbG8=' } }));
  assert.equal(Buffer.from(jsonTts.bytes).toString(), 'hello');

  const processed = await processAudioExternal({
    mode: 'custom-http',
    endpointUrl: 'https://voice.example/rvc',
    bodyTemplate: '{"audio":"{{audio}}","mime":"{{mime}}"}'
  }, 'aGVsbG8=', 'audio/wav', null, async (url, o) => {
    assert.equal(url, 'https://voice.example/rvc');
    const body = JSON.parse(o.body);
    assert.equal(body.audio, 'aGVsbG8=');
    assert.equal(body.mime, 'audio/wav');
    return new Response('PROCESSED', { headers: { 'content-type': 'audio/mpeg' } });
  });
  assert.equal(processed.mime, 'audio/mpeg');
  assert.equal(Buffer.from(processed.bytes).toString(), 'PROCESSED');
});

test('custom-http smart auto-detection handles SD WebUI (+LoRA), ComfyUI graph + conflict error, and GPT-SoVITS/Fish Audio/CosyVoice without raw JSON templates', async () => {
  // 1. SD WebUI auto-detection inside custom-http with LoRA & model override
  const sdOut = await generateImages({
    protocol: 'custom-http',
    gatewayHint: 'sdwebui',
    endpointUrl: 'http://127.0.0.1:7860',
    model: 'animagine-xl-3.1',
    sampler: 'Euler a',
    steps: 24,
    cfg: 6.5,
    loras: [{ name: 'setaria_style', weight: 0.8, enabled: true }],
    referenceMode: 'optional'
  }, 'cafe evening', [], null, async (url, o) => {
    assert.equal(url, 'http://127.0.0.1:7860/sdapi/v1/txt2img');
    const p = JSON.parse(o.body);
    assert.match(p.prompt, /<lora:setaria_style:0\.8>/);
    assert.equal(p.sampler_name, 'Euler a');
    assert.equal(p.override_settings.sd_model_checkpoint, 'animagine-xl-3.1');
    return json({ images: ['aGVsbG8='] });
  });
  assert.deepEqual(sdOut, [ref]);

  // 2. ComfyUI graph execution (/prompt -> /history -> /view)
  const comfyGraph = JSON.stringify({
    '1': { class_type: 'CLIPTextEncode', _meta: { title: 'Positive Prompt' }, inputs: { text: 'old prompt' } },
    '2': { class_type: 'CLIPTextEncode', _meta: { title: 'Negative Prompt' }, inputs: { text: 'bad' } }
  });
  const comfyOut = await generateImages({
    protocol: 'custom-http',
    executionMode: 'external-workflow',
    endpointUrl: 'http://127.0.0.1:8188/prompt',
    externalWorkflowJson: comfyGraph,
    referenceMode: 'optional'
  }, 'sunlit shrine', [], null, async (url, o) => {
    if (url === 'http://127.0.0.1:8188/prompt') {
      const body = JSON.parse(o.body);
      assert.equal(body.prompt['1'].inputs.text, 'sunlit shrine');
      return json({ prompt_id: 'pid-123' });
    }
    if (url === 'http://127.0.0.1:8188/history/pid-123') {
      return json({ 'pid-123': { outputs: { '9': { images: [{ filename: 'out.png', subfolder: '', type: 'output' }] } } } });
    }
    if (url.startsWith('http://127.0.0.1:8188/view?')) {
      return new Response(Buffer.from('aGVsbG8=', 'base64'), { headers: { 'content-type': 'image/png' } });
    }
    throw new Error(`unexpected url ${url}`);
  });
  assert.deepEqual(comfyOut, [ref]);

  // 3. ComfyUI node_errors yields structured conflict error
  let comfyErr = null;
  try {
    await generateImages({
      protocol: 'custom-http',
      executionMode: 'external-workflow',
      endpointUrl: 'http://127.0.0.1:8188/prompt',
      externalWorkflowJson: comfyGraph,
      referenceMode: 'optional'
    }, 'test', [], null, async () => json({ error: { message: 'Missing node input' }, node_errors: { '1': { errors: [] } } }));
  } catch (err) {
    comfyErr = err;
  }
  assert.equal(comfyErr?.isWorkflowConflict, true);
  assert.equal(comfyErr?.conflictCode, 'EXTERNAL_WORKFLOW_NODE_ERROR');

  // 4. GPT-SoVITS & Fish Audio auto-detection via custom-http with zero bodyTemplate
  const gsv = await generateSpeech({
    protocol: 'custom-http',
    gatewayHint: 'gptsovits',
    endpointUrl: 'http://127.0.0.1:9880',
    referenceAudio: '/voices/ref.wav',
    language: 'ja'
  }, 'おはよう', null, async (url, o) => {
    assert.equal(url, 'http://127.0.0.1:9880/tts');
    const p = JSON.parse(o.body);
    assert.equal(p.ref_audio_path, '/voices/ref.wav');
    assert.equal(p.text_lang, 'ja');
    return new Response('WAVDATA', { headers: { 'content-type': 'audio/wav' } });
  });
  assert.equal(gsv.mime, 'audio/wav');

  const fish = await generateSpeech({
    protocol: 'custom-http',
    endpointUrl: 'https://api.fish.audio/v1/tts',
    voice: 'fish-voice-1'
  }, '你好', null, async (url, o) => {
    const p = JSON.parse(o.body);
    assert.equal(p.reference_id, 'fish-voice-1');
    return new Response('FISH', { headers: { 'content-type': 'audio/wav' } });
  });
  assert.equal(Buffer.from(fish.bytes).toString(), 'FISH');
});

test('stage JSON is scoped to supported hosts and a blank output limit is omitted', async () => {
  const plan = { ...config, baseUrl: 'https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1' };
  for (const [target, stageJson, expected] of [[plan, true, 'json_object'], [plan, false, undefined], [config, true, undefined]]) {
    const opts = samplingOptions({defaultDialoguePreset:{maxTokens:null}});
    await generateText(target,[{role:'user',content:'JSON'}],
      {...opts,stageJson},null,async (_,req) => {
        const body = JSON.parse(req.body);
        assert.equal('max_tokens' in body,false);
        assert.equal(body.response_format?.type, expected);
        return Response.json({choices:[{message:{content:'ok'}}]});
      });
  }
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
