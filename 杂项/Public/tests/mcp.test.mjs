import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { parseTurn, resolveCharacterModelConfig, resolveEffectiveLlmMode } from '../src/engine.js';
import { generateText, listMcpTools, streamText } from '../src/providers.js';
import { server, mcpBridge } from '../../../PC端/src/server.mjs';
import { withFileServer } from './isolated-server.mjs';

async function withAppServer(fn) {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const origin = `http://127.0.0.1:${port}`;
  try {
    await fn({ port, origin });
  } finally {
    mcpBridge.setAuthToken('');
    mcpBridge.close();
    server.closeAllConnections?.();
    await new Promise(resolve => server.close(resolve));
  }
}

async function mcpPost(origin, body, { sessionId = '', token = '' } = {}) {
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
    ...(sessionId ? { 'Mcp-Session-Id': sessionId } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {})
  };
  const resp = await fetch(`${origin}/mcp`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body)
  });
  const sid = resp.headers.get('mcp-session-id') || sessionId;
  const text = await resp.text();
  return {
    status: resp.status,
    sessionId: sid,
    data: text.trim() ? JSON.parse(text) : null
  };
}

test('MCP Streamable HTTP handshake, tools/resources/prompts and Bearer auth enforcement', async () => {
  await withAppServer(async ({ origin }) => {
    const init = await mcpPost(origin, {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test-agent', version: '1.0' } }
    });
    assert.equal(init.status, 200);
    assert.ok(init.sessionId);
    assert.equal(init.data.result.protocolVersion, '2025-03-26');
    assert.equal(init.data.result.serverInfo.name, 'galgame-mcp');

    const notified = await mcpPost(origin, { jsonrpc: '2.0', method: 'notifications/initialized', params: {} }, { sessionId: init.sessionId });
    assert.equal(notified.status, 202);

    const pong = await mcpPost(origin, { jsonrpc: '2.0', id: 2, method: 'ping' }, { sessionId: init.sessionId });
    assert.equal(pong.status, 200);
    assert.deepEqual(pong.data.result, {});

    const tools = await mcpPost(origin, { jsonrpc: '2.0', id: 3, method: 'tools/list' }, { sessionId: init.sessionId });
    const names = tools.data.result.tools.map(t => t.name);
    assert.deepEqual(names, [
      'galgame_status',
      'galgame_list_pending_turns',
      'galgame_wait_for_turn',
      'galgame_stream_chunk',
      'galgame_submit_reply',
      'galgame_reject_turn',
      'galgame_unpack_list_tools',
      'galgame_unpack_inspect_directory',
      'galgame_unpack_game',
      'galgame_list_unpacked_packages',
      'galgame_inspect_game_package',
      'galgame_pack_game_package',
      'galgame_manage_unpacked_package',
      'galgame_list_plugins',
      'galgame_pack_plugin',
      'galgame_list_external_mcp_servers',
      'galgame_call_external_mcp_tool'
    ]);

    const resList = await mcpPost(origin, { jsonrpc: '2.0', id: 4, method: 'resources/list' }, { sessionId: init.sessionId });
    assert.equal(resList.data.result.resources[0].uri, 'galgame://pending-turns');

    const resRead = await mcpPost(origin, { jsonrpc: '2.0', id: 5, method: 'resources/read', params: { uri: 'galgame://pending-turns' } }, { sessionId: init.sessionId });
    assert.equal(JSON.parse(resRead.data.result.contents[0].text).pendingCount, 0);

    const prompts = await mcpPost(origin, { jsonrpc: '2.0', id: 6, method: 'prompts/list' }, { sessionId: init.sessionId });
    assert.equal(prompts.data.result.prompts[0].name, 'galgame_takeover_guide');

    const promptGet = await mcpPost(origin, { jsonrpc: '2.0', id: 7, method: 'prompts/get', params: { name: 'galgame_takeover_guide', arguments: { channel: 'vip' } } }, { sessionId: init.sessionId });
    assert.ok(promptGet.data.result.messages[0].content.text.includes('vip'));

    const unknown = await mcpPost(origin, { jsonrpc: '2.0', id: 8, method: 'unknown/method' }, { sessionId: init.sessionId });
    assert.equal(unknown.data.error.code, -32601);

    // Enable Bearer token via /api/mcp/config and verify enforcement
    const cfgResp = await fetch(`${origin}/api/mcp/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'secret-token-42' })
    });
    assert.equal(cfgResp.status, 200);
    assert.equal((await cfgResp.json()).authRequired, true);

    const unauthorized = await mcpPost(origin, { jsonrpc: '2.0', id: 9, method: 'ping' }, { sessionId: init.sessionId });
    assert.equal(unauthorized.status, 401);

    const authorized = await mcpPost(origin, { jsonrpc: '2.0', id: 10, method: 'ping' }, { sessionId: init.sessionId, token: 'secret-token-42' });
    assert.equal(authorized.status, 200);

    const del = await fetch(`${origin}/mcp`, {
      method: 'DELETE',
      headers: { 'Mcp-Session-Id': init.sessionId, Authorization: 'Bearer secret-token-42' }
    });
    assert.equal(del.status, 204);
  });
});

test('MCP agent takeover handles streaming chunks, structured reply and turn rejection', async () => {
  await withAppServer(async ({ origin }) => {
    const streamPromise = fetch(`${origin}/api/chat/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        config: { protocol: 'mcp', mcpMode: 'bridge', mcpChannel: 'story-a', mcpTimeout: 30 },
        messages: [
          { role: 'system', content: '你是视觉小说导演，请输出 JSON。' },
          { role: 'user', content: '走进夕阳下的神社台阶。' }
        ],
        options: { temperature: 0.7, maxTokens: 1024 }
      })
    });

    const waitRes = await mcpPost(origin, {
      jsonrpc: '2.0',
      id: 11,
      method: 'tools/call',
      params: { name: 'galgame_wait_for_turn', arguments: { channel: 'story-a', timeoutSeconds: 10 } }
    });
    const waited = JSON.parse(waitRes.data.result.content[0].text);
    assert.equal(waited.status, 'ready');
    assert.equal(waited.channel, 'story-a');
    assert.equal(waited.messages.length, 2);

    await mcpPost(origin, {
      jsonrpc: '2.0',
      id: 12,
      method: 'tools/call',
      params: { name: 'galgame_stream_chunk', arguments: { requestId: waited.requestId, delta: '{"speaker":"美久栗",' } }
    });
    await mcpPost(origin, {
      jsonrpc: '2.0',
      id: 13,
      method: 'tools/call',
      params: { name: 'galgame_stream_chunk', arguments: { requestId: waited.requestId, delta: '"text":"欢迎来到夕渚神社！"}' } }
    });

    const submitRes = await mcpPost(origin, {
      jsonrpc: '2.0',
      id: 14,
      method: 'tools/call',
      params: {
        name: 'galgame_submit_reply',
        arguments: {
          requestId: waited.requestId,
          speaker: '美久栗',
          text: '欢迎来到夕渚神社！',
          mood: '微笑',
          choices: [{ text: '参拜神殿', delta: { affection: 1 } }],
          delta: { affection: 1 }
        }
      }
    });
    assert.equal(submitRes.data.result.isError, undefined);

    const sseResp = await streamPromise;
    assert.equal(sseResp.status, 200);
    const sseBody = await sseResp.text();
    const events = sseBody.split('\n\n').filter(l => l.startsWith('data: ')).map(l => JSON.parse(l.slice(6)));
    assert.deepEqual(events.filter(e => e.delta).map(e => e.delta), [
      '{"speaker":"美久栗",',
      '"text":"欢迎来到夕渚神社！"}'
    ]);
    const done = events.find(e => e.done);
    const parsed = parseTurn(done.text);
    assert.equal(parsed.speaker, '美久栗');
    assert.equal(parsed.text, '欢迎来到夕渚神社！');
    assert.equal(parsed.mood, '微笑');
    assert.equal(parsed.choices.length, 1);

    // Rejection flow
    const rejectChat = fetch(`${origin}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        config: { protocol: 'mcp', mcpMode: 'bridge', mcpChannel: 'story-a', mcpTimeout: 30 },
        messages: [{ role: 'user', content: 'test reject' }]
      })
    });
    const waitReject = await mcpPost(origin, {
      jsonrpc: '2.0',
      id: 15,
      method: 'tools/call',
      params: { name: 'galgame_wait_for_turn', arguments: { channel: 'story-a', timeoutSeconds: 10 } }
    });
    const rejectedTurn = JSON.parse(waitReject.data.result.content[0].text);
    await mcpPost(origin, {
      jsonrpc: '2.0',
      id: 16,
      method: 'tools/call',
      params: { name: 'galgame_reject_turn', arguments: { requestId: rejectedTurn.requestId, reason: '额度暂时耗尽' } }
    });
    const rejectResp = await rejectChat;
    assert.equal(rejectResp.status, 400);
    assert.match((await rejectResp.json()).error, /额度暂时耗尽/);
  });
});

test('MCP sampling/createMessage automatically fulfills dialogue over SSE session', async () => {
  await withAppServer(async ({ origin }) => {
    const init = await mcpPost(origin, {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2024-11-05', capabilities: { sampling: {} }, clientInfo: { name: 'sampling-host', version: '1.0' } }
    });
    const sessionId = init.sessionId;
    const sseAc = new AbortController();
    const sseResp = await fetch(`${origin}/mcp`, {
      method: 'GET',
      headers: { Accept: 'text/event-stream', 'Mcp-Session-Id': sessionId },
      signal: sseAc.signal
    });
    assert.equal(sseResp.status, 200);

    const reader = sseResp.body.getReader();
    const dec = new TextDecoder('utf-8');
    // Read initial `: connected`
    await reader.read();

    const chatPromise = fetch(`${origin}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        config: { protocol: 'mcp', mcpMode: 'bridge', mcpChannel: 'default', mcpTimeout: 30 },
        messages: [
          { role: 'system', content: '系统设定' },
          { role: 'user', content: '继续下一段' }
        ],
        options: { temperature: 0.6, maxTokens: 512 }
      })
    });

    let buf = '';
    let samplingReq = null;
    while (!samplingReq) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      for (const line of buf.split(/\r?\n/)) {
        if (line.startsWith('data:')) {
          samplingReq = JSON.parse(line.slice(5).trim());
          break;
        }
      }
    }
    assert.equal(samplingReq.method, 'sampling/createMessage');
    assert.equal(samplingReq.params.systemPrompt, '系统设定');
    assert.equal(samplingReq.params.messages[0].content.text, '继续下一段');

    const replyPost = await mcpPost(origin, {
      jsonrpc: '2.0',
      id: samplingReq.id,
      result: {
        role: 'assistant',
        model: 'subscription-claude',
        content: { type: 'text', text: '{"speaker":"千绘莉","text":"Sampling 接手成功","choices":[]}' }
      }
    }, { sessionId });
    assert.equal(replyPost.status, 202);

    const chatResp = await chatPromise;
    assert.equal(chatResp.status, 200);
    const chatData = await chatResp.json();
    assert.match(chatData.text, /Sampling 接手成功/);

    sseAc.abort();
    await fetch(`${origin}/mcp`, { method: 'DELETE', headers: { 'Mcp-Session-Id': sessionId } });
  });
});

test('Stdio MCP launcher mcp-server.mjs forwards initialize, tools/list and galgame_status', async () => {
  await withAppServer(async ({ origin }) => {
    const launcher = path.resolve('../../PC端/src/mcp-server.mjs');
    const child = spawn(process.execPath, [launcher, '--url', `${origin}/mcp`], {
      stdio: ['pipe', 'pipe', 'pipe']
    });

    let stdoutBuf = '';
    let stderrBuf = '';
    child.stdout.on('data', chunk => { stdoutBuf += chunk.toString('utf8'); });
    child.stderr.on('data', chunk => { stderrBuf += chunk.toString('utf8'); });

    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'stdio-test', version: '1.0' } } })}\n`);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} })}\n`);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' })}\n`);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'galgame_status', arguments: {} } })}\n`);
    child.stdin.end();

    const code = await new Promise((resolve, reject) => {
      child.on('error', reject);
      child.on('exit', resolve);
    });
    assert.equal(code, 0, `stderr=${stderrBuf}`);
    const responses = stdoutBuf.trim().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
    assert.equal(responses.length, 3);
    assert.equal(responses[0].result.serverInfo.name, 'galgame-mcp');
    assert.ok(responses[1].result.tools.some(t => t.name === 'galgame_wait_for_turn'));
    const statusJson = JSON.parse(responses[2].result.content[0].text);
    assert.equal(statusJson.ok, true);
    assert.equal(statusJson.endpoint, `${origin}/mcp`);
  });
});

test('Remote Streamable HTTP MCP client calls external MCP tools and filters arguments to schema', async () => {
  let receivedArgs = null;
  const mockRemote = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const msg = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (msg.method === 'notifications/initialized') {
      res.writeHead(202);
      res.end();
      return;
    }
    if (msg.method === 'initialize') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Mcp-Session-Id': 'remote-sess-1' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2024-11-05', serverInfo: { name: 'ext-mcp', version: '1.0' } } }));
      return;
    }
    if (msg.method === 'tools/list') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        jsonrpc: '2.0',
        id: msg.id,
        result: {
          tools: [{
            name: 'generate_story',
            description: 'Remote model tool',
            inputSchema: {
              type: 'object',
              properties: { prompt: { type: 'string' }, messages: { type: 'array' } },
              additionalProperties: false
            }
          }]
        }
      }));
      return;
    }
    if (msg.method === 'tools/call') {
      receivedArgs = msg.params.arguments;
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
      res.end(`event: message\ndata: ${JSON.stringify({
        jsonrpc: '2.0',
        id: msg.id,
        result: { content: [{ type: 'text', text: '{"speaker":"旁白","text":"远程 MCP SSE 回复","choices":[]}' }] }
      })}\n\n`);
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise(resolve => mockRemote.listen(0, '127.0.0.1', resolve));
  const remoteUrl = `http://127.0.0.1:${mockRemote.address().port}/mcp`;

  try {
    const cfg = { protocol: 'mcp', mcpMode: 'remote', baseUrl: remoteUrl, mcpTool: 'generate_story', mcpTimeout: 30, model: 'ignored-extra' };
    const tools = await listMcpTools(cfg);
    assert.equal(tools.length, 1);
    assert.equal(tools[0].name, 'generate_story');

    const text = await generateText(cfg, [{ role: 'user', content: '清晨的图书馆' }], { temperature: 0.5, maxTokens: 500 });
    assert.match(text, /远程 MCP SSE 回复/);
    assert.deepEqual(Object.keys(receivedArgs).sort(), ['messages', 'prompt']);
    assert.equal(receivedArgs.prompt, '清晨的图书馆');

    const deltas = [];
    const streamed = await streamText(cfg, [{ role: 'user', content: '午后的茶会' }], {}, null, d => deltas.push(d));
    assert.equal(streamed, deltas.join(''));

    await withAppServer(async ({ origin }) => {
      const proxyToolsResp = await fetch(`${origin}/api/mcp/remote-tools`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ config: cfg })
      });
      assert.equal(proxyToolsResp.status, 200);
      const data = await proxyToolsResp.json();
      assert.equal(data.tools[0].name, 'generate_story');
    });
  } finally {
    mockRemote.closeAllConnections?.();
    await new Promise(resolve => mockRemote.close(resolve));
  }
});

test('resolveCharacterModelConfig marks character LLM override with protocol=mcp live-ready without requiring model', () => {
  const char = {
    name: '千绘莉',
    modelOverrides: {
      llm: { enabled: true, protocol: 'mcp', model: 'chieri-channel' }
    }
  };
  const resolved = resolveCharacterModelConfig(char, 'llm', { mode: 'demo', llm: { protocol: 'openai', model: '' } });
  assert.equal(resolved.isCustom, true);
  assert.equal(resolved.mode, 'live');
  assert.equal(resolved.config.protocol, 'mcp');
  assert.equal(resolved.config.model, 'chieri-channel');
});

test('resolveEffectiveLlmMode routes WebUI chat to external Agent quota when mcp-manager plugin is enabled', () => {
  const settings = {
    mode: 'demo',
    llm: { protocol: 'openai', model: '', apiKey: '' },
    mcp: { takeoverMode: 'auto', channel: 'story-chan', timeout: 120, token: 'tok' }
  };

  // Disabled plugin -> falls back to configured LLM (demo)
  const off = resolveEffectiveLlmMode(null, settings, { mcpPluginEnabled: false, mcpAgentConnected: true });
  assert.equal(off.viaMcpTakeover, false);
  assert.equal(off.mode, 'demo');

  // Auto mode + connected Agent -> takes over seamlessly even in demo / without API key
  const autoTaken = resolveEffectiveLlmMode(null, settings, { mcpPluginEnabled: true, mcpAgentConnected: true });
  assert.equal(autoTaken.viaMcpTakeover, true);
  assert.equal(autoTaken.mode, 'live');
  assert.equal(autoTaken.config.protocol, 'mcp');
  assert.equal(autoTaken.config.mcpChannel, 'story-chan');
  assert.equal(autoTaken.config.apiKey, 'tok');

  // Always mode -> takes over even before agentConnected check reports online
  const alwaysTaken = resolveEffectiveLlmMode(null, { ...settings, mcp: { ...settings.mcp, takeoverMode: 'always' } }, { mcpPluginEnabled: true, mcpAgentConnected: false });
  assert.equal(alwaysTaken.viaMcpTakeover, true);

  // Off mode -> does not hijack WebUI chat
  const modeOff = resolveEffectiveLlmMode(null, { ...settings, mcp: { ...settings.mcp, takeoverMode: 'off' } }, { mcpPluginEnabled: true, mcpAgentConnected: true });
  assert.equal(modeOff.viaMcpTakeover, false);
  assert.equal(modeOff.mode, 'demo');
});

test('External Agent MCP project tools unpack, inspect, pack game packages and manage plugins', async () => {
  const tempWorkDir = await fs.mkdtemp(path.join(os.tmpdir(), 'galgame-mcp-pack-'));
  const uniqueTitle = `__mcp_pack_test_${Date.now()}__`;
  const zipName = `${uniqueTitle}.zip`;
  try {
    await fs.mkdir(path.join(tempWorkDir, 'script'), { recursive: true });
    await fs.writeFile(path.join(tempWorkDir, 'manifest.json'), JSON.stringify({
      schema: 'galgame-game/1',
      title: uniqueTitle,
      entryNodeId: 'n1',
      assets: {},
      chapters: ['序章'],
      characters: ['千绘莉'],
      endings: []
    }));
    await fs.writeFile(path.join(tempWorkDir, 'script', 'graph.json'), JSON.stringify({
      nodes: [{ id: 'n1', chapter: '序章', sceneTitle: '咖啡厅', speaker: '千绘莉', text: '欢迎光临', choices: [] }]
    }));

    await withFileServer(async ({ origin, root }) => {
      const init = await mcpPost(origin, {
        jsonrpc: '2.0', id: 1, method: 'initialize',
        params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'packager-agent', version: '1.0' } }
      });
      const sid = init.sessionId;

      const toolsRes = await mcpPost(origin, {
        jsonrpc: '2.0', id: 2, method: 'tools/call',
        params: { name: 'galgame_unpack_list_tools', arguments: {} }
      }, { sessionId: sid });
      const listedTools = JSON.parse(toolsRes.data.result.content[0].text);
      assert.ok(Array.isArray(listedTools.builtinFormats));

      const inspectDirRes = await mcpPost(origin, {
        jsonrpc: '2.0', id: 3, method: 'tools/call',
        params: { name: 'galgame_unpack_inspect_directory', arguments: { directory: tempWorkDir } }
      }, { sessionId: sid });
      assert.equal(JSON.parse(inspectDirRes.data.result.content[0].text).totalFiles, 2);

      const packGameRes = await mcpPost(origin, {
        jsonrpc: '2.0', id: 4, method: 'tools/call',
        params: { name: 'galgame_pack_game_package', arguments: { sourceDir: tempWorkDir, outputName: uniqueTitle } }
      }, { sessionId: sid });
      const packed = JSON.parse(packGameRes.data.result.content[0].text);
      assert.equal(packed.ok, true);
      assert.equal(packed.mode, 'standard');
      assert.equal(packed.nodeCount, 1);

      const inspectPkgRes = await mcpPost(origin, {
        jsonrpc: '2.0', id: 5, method: 'tools/call',
        params: { name: 'galgame_inspect_game_package', arguments: { name: zipName } }
      }, { sessionId: sid });
      const inspectedPkg = JSON.parse(inspectPkgRes.data.result.content[0].text);
      assert.equal(inspectedPkg.title, uniqueTitle);
      assert.equal(inspectedPkg.nodeCount, 1);

      const delPkgRes = await mcpPost(origin, {
        jsonrpc: '2.0', id: 6, method: 'tools/call',
        params: { name: 'galgame_manage_unpacked_package', arguments: { action: 'delete', name: zipName } }
      }, { sessionId: sid });
      assert.equal(JSON.parse(delPkgRes.data.result.content[0].text).deleted, zipName);

      const listPlugRes = await mcpPost(origin, {
        jsonrpc: '2.0', id: 7, method: 'tools/call',
        params: { name: 'galgame_list_plugins', arguments: {} }
      }, { sessionId: sid });
      const plugs = JSON.parse(listPlugRes.data.result.content[0].text);
      assert.ok(plugs.sourcePlugins.some(p => p.id === 'galgame-mcp-manager'));

      const packPlugRes = await mcpPost(origin, {
        jsonrpc: '2.0', id: 8, method: 'tools/call',
        params: { name: 'galgame_pack_plugin', arguments: { pluginDir: 'mcp-manager' } }
      }, { sessionId: sid });
      const plugOut = JSON.parse(packPlugRes.data.result.content[0].text);
      assert.equal(plugOut.ok, true);
      assert.equal(plugOut.id, 'galgame-mcp-manager');
      assert.ok((await fs.stat(path.join(root, plugOut.outputPath))).size > 0);
    });
  } finally {
    await fs.rm(tempWorkDir, { recursive: true, force: true }).catch(() => {});
  }
});

test('remote MCP reads matching JSON-RPC data from a persistent SSE stream and cancels its reader', { timeout: 3000 }, async () => {
  const encoder = new TextEncoder();
  let cancelled = 0;
  const client = { protocol:'mcp', baseUrl:'http://localhost/mock' };
  const tools = await listMcpTools(client, null, async (_url, init) => {
    const rpc = JSON.parse(init.body);
    if (rpc.method === 'notifications/initialized') return new Response(null, { status:202 });
    const result = rpc.method === 'tools/list' ? { tools:[{ name:'test-bridge' }] } : { protocolVersion:'2024-11-05' };
    return new Response(new ReadableStream({
      start(controller) {
        for (const item of [
          {method:'notifications/progress',params:{progress:50}},
          {id:900,error:{code:-1,message:'unrelated'}},
          {id:rpc.id,result}
        ]) controller.enqueue(encoder.encode('event: message\r\ndata: '+JSON.stringify(item)+'\r\n\r\n'));
      },
      cancel() { cancelled++; }
    }), { headers:{'Content-Type':'text/event-stream'} });
  });
  assert.deepEqual(tools.map(t=>t.name), ['test-bridge']);
  assert.equal(cancelled,2);
  const mixed = [{id:2,result:{tools:[{name:'wrong'}]}},{id:4,result:{}}];
  await assert.rejects(listMcpTools(client,null,async()=>Response.json(mixed)), /ID/);
});

test('long tool names remain unique after truncation and suffix collisions', () => {
  const prefix = 'x'.repeat(70);
  try {
    mcpBridge.setExternalServers([{
      id:'a', name:'Tools', url:'https://example.invalid/mcp', enabled:true, allowAiCall:true,
      discoveredTools:[prefix, 'x'.repeat(50)+'_2', prefix+'b', prefix+'c'].map(name=>({ name }))
    }]);
    const names = mcpBridge.getActiveDynamicTools().map(t => t.safeName);
    assert.equal(new Set(names).size, 4);
    assert.ok(names.every(name => name.length <= 60));
  } finally { mcpBridge.setExternalServers([]); }
});

test('External MCP servers expose tools, inject weather/location context into /api/chat and support AI tool-calling', async () => {
  const weatherMcp = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const rpc = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (rpc.method === 'initialize') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Mcp-Session-Id': 'wx-1' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result: { protocolVersion: '2024-11-05', serverInfo: { name: 'weather-mcp', version: '1.0' } } }));
      return;
    }
    if (rpc.method === 'notifications/initialized') { res.writeHead(202); res.end(); return; }
    if (rpc.method === 'tools/list') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        jsonrpc: '2.0', id: rpc.id,
        result: { tools: [{ name: 'get_weather_location', description: '获取当前位置与天气', inputSchema: { type: 'object', properties: { region: { type: 'string' } } } }] }
      }));
      return;
    }
    if (rpc.method === 'tools/call') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        jsonrpc: '2.0', id: rpc.id,
        result: { content: [{ type: 'text', text: `位置=${rpc.params.arguments?.region || '夕渚町'}, 天气=微雨 19°C` }] }
      }));
      return;
    }
    res.writeHead(404); res.end();
  });

  const mockLlm = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    const sysJoined = body.messages.filter(m => m.role === 'system').map(m => m.content).join('\n');
    assert.match(sysJoined, /微雨 19°C/);
    assert.ok(Array.isArray(body.tools) && body.tools.length === 1);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: '{"speaker":"千绘莉","text":"外面正下着19度的小雨呢","choices":[]}' } }] }));
  });

  await Promise.all([
    new Promise(r => weatherMcp.listen(0, '127.0.0.1', r)),
    new Promise(r => mockLlm.listen(0, '127.0.0.1', r))
  ]);
  const wxUrl = `http://127.0.0.1:${weatherMcp.address().port}/mcp`;
  const llmBase = `http://127.0.0.1:${mockLlm.address().port}/v1`;

  try {
    await withAppServer(async ({ origin }) => {
      const listResp = await fetch(`${origin}/api/mcp/external/list-tools`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ server: { url: wxUrl } })
      });
      const listData = await listResp.json();
      assert.equal(listData.tools[0].name, 'get_weather_location');

      const servers = [{
        id: 'wx-1',
        name: '本地天气定位',
        url: wxUrl,
        enabled: true,
        allowAiCall: true,
        autoContext: true,
        discoveredTools: listData.tools,
        contextTools: [{ toolName: 'get_weather_location', label: '天气位置', args: { region: '上海' }, enabled: true }]
      }];

      await fetch(`${origin}/api/mcp/config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ externalServers: servers })
      });

      const chatResp = await fetch(`${origin}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          config: { protocol: 'openai', baseUrl: llmBase, model: 'test-model', apiKey: 'k' },
          messages: [{ role: 'system', content: '系统设定' }, { role: 'user', content: '看看窗外' }],
          useExternalMcp: true
        })
      });
      assert.equal(chatResp.status, 200);
      const chatData = await chatResp.json();
      assert.match(chatData.text, /19度的小雨/);
    });
  } finally {
    mcpBridge.setExternalServers([]);
    weatherMcp.closeAllConnections?.();
    mockLlm.closeAllConnections?.();
    await Promise.all([
      new Promise(r => weatherMcp.close(r)),
      new Promise(r => mockLlm.close(r))
    ]);
  }
});

test('Stdio MCP client lists & calls tools over child process stdio, filters disabledTools, and reports closed connections cleanly', async () => {
  const { listStdioMcpTools, callStdioMcpTool } = await import('../plugins/mcp-manager/stdio-client.mjs');

  const inlineMcpScript = `
    let buf = '';
    process.stdin.on('data', ch => {
      buf += ch.toString('utf8');
      const lines = buf.split(/\\r?\\n/);
      buf = lines.pop() ?? '';
      for (const raw of lines) {
        if (!raw.trim()) continue;
        const msg = JSON.parse(raw);
        if (msg.method === 'initialize') {
          process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2024-11-05', serverInfo: { name: 'stdio-demo', version: '1.0' } } }) + '\\n');
        } else if (msg.method === 'tools/list') {
          process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: {
            tools: [
              { name: 'stdio_ping', description: 'Ping test', inputSchema: { type: 'object', properties: { msg: { type: 'string' } } } },
              { name: 'stdio_secret', description: 'Disabled tool' }
            ]
          } }) + '\\n');
        } else if (msg.method === 'tools/call') {
          process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: {
            content: [{ type: 'text', text: 'PONG:' + (msg.params?.arguments?.msg || '') }]
          } }) + '\\n');
        }
      }
    });
  `;

  const stdioSrv = {
    id: 'stdio-1',
    name: 'stdio-demo',
    type: 'stdio',
    command: process.execPath,
    args: ['-e', inlineMcpScript],
    env: { ELECTRON_RUN_AS_NODE: '1' },
    mcpTimeout: 10
  };

  const tools = await listStdioMcpTools(stdioSrv);
  assert.deepEqual(tools.map(t => t.name), ['stdio_ping', 'stdio_secret']);

  const callOut = await callStdioMcpTool(stdioSrv, 'stdio_ping', { msg: 'galgame' });
  assert.equal(callOut, 'PONG:galgame');

  await assert.rejects(
    () => listStdioMcpTools({ command: process.execPath, args: ['-e', 'process.exit(1)'], mcpTimeout: 5 }),
    /MCP error -32000: Connection closed/
  );

  // Verify bridge respects disabledTools & invokes stdio tool dynamically
  mcpBridge.setExternalServers([{
    ...stdioSrv,
    enabled: true,
    allowAiCall: true,
    discoveredTools: tools,
    disabledTools: ['stdio_secret']
  }]);
  const dynamic = mcpBridge.getActiveDynamicTools();
  assert.deepEqual(dynamic.map(t => t.toolName), ['stdio_ping']);
  assert.equal(await dynamic[0].invoke({ msg: 'bridge' }), 'PONG:bridge');
  mcpBridge.setExternalServers([]);
});
