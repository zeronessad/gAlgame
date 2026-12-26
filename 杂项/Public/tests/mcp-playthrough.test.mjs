import test from 'node:test';
import assert from 'node:assert/strict';
import { server, mcpBridge } from '../../../PC端/src/server.mjs';

async function rpc(origin, id, method, params = {}, sessionId = '', notification = false) {
  const response = await fetch(`${origin}/mcp`, {
    method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(sessionId ? { 'Mcp-Session-Id': sessionId } : {}) },
    body: JSON.stringify({ jsonrpc: '2.0', ...(notification ? {} : { id }), method, params })
  });
  const body = await response.text();
  return { status: response.status, sessionId: response.headers.get('mcp-session-id') || sessionId, data: body ? JSON.parse(body) : null };
}

test('MCP external agent conducts original multi-scene story via chat/stream API', async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  try {
    const init = await rpc(origin, 1, 'initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'playthrough-agent', version: '1' } });
    assert.equal(init.status, 200);
    const sid = init.sessionId;
    assert.ok(sid);
    assert.equal((await rpc(origin, 0, 'notifications/initialized', {}, sid, true)).status, 202);
    const listed = await rpc(origin, 2, 'tools/list', {}, sid);
    assert.ok(listed.data.result.tools.some(t => t.name === 'galgame_wait_for_turn'));

    const schema = listed.data.result.tools.find(t => t.name === 'galgame_submit_reply').inputSchema.properties;
    for (const key of ['branchImpact','decisionPoint','present','witnesses','newFlags','newEndings','independentEnding','chapter']) assert.ok(schema[key]);
    const scenes = [
      { endpoint: '/api/chat/stream', user: '暴雨夜，我在灯塔门口拾到一枚刻着月亮的铜钥匙。', reply: { speaker: '澄', text: '钥匙属于灯塔守夜人。请跟我来，雾里的钟声正在倒数。', mood: '警觉', choices: ['登上灯塔',{text:'留在码头'}], chapter:'夜航', present:['澄'], witnesses:['watcher'], decisionPoint:true, branchImpact:'major', newFlags:[{key:'航向',initial:0}], newEndings:[{title:'归航'}] } },
      { endpoint: '/api/chat', user: '我们沿着旋梯登顶，发现钟摆停在午夜。', reply: { speaker: '旁白', text: '铜钥匙嵌入钟盘，雾散开，海面显出一条归航的银色道路。', mood: '释然', endingId: 'moon-road', independentEnding:{title:'归航'}, choices: [] } }
    ];
    const transcript = [];
    const history = [];
    for (let i = 0; i < scenes.length; i++) {
      const scene = scenes[i];
      const reqPromise = fetch(origin + scene.endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ config: { protocol: 'mcp', mcpMode: 'bridge', mcpChannel: 'playtest', mcpTimeout: 30 }, messages: [{ role: 'system', content: '输出原创视觉小说剧情 JSON。' }, ...history.map((content, index) => ({ role: index % 2 ? 'user' : 'assistant', content })), { role: 'user', content: scene.user }] }) });
      const wait = await rpc(origin, 10 + i, 'tools/call', { name: 'galgame_wait_for_turn', arguments: { channel: 'playtest', timeoutSeconds: 10 } }, sid);
      assert.equal(wait.status, 200);
      const turn = JSON.parse(wait.data.result.content[0].text);
      assert.equal(turn.status, 'ready');
      transcript.push({ user: scene.user, agentMessages: turn.messages });
      if (scene.endpoint.endsWith('/stream')) {
        const partial = JSON.stringify(scene.reply);
        await rpc(origin, 20 + i, 'tools/call', { name: 'galgame_stream_chunk', arguments: { requestId: turn.requestId, delta: partial.slice(0, 36) } }, sid);
        await rpc(origin, 30 + i, 'tools/call', { name: 'galgame_stream_chunk', arguments: { requestId: turn.requestId, delta: partial.slice(36) } }, sid);
      }
      await rpc(origin, 40 + i, 'tools/call', { name: 'galgame_submit_reply', arguments: { requestId: turn.requestId, ...scene.reply } }, sid);
      history.push(JSON.stringify(scene.reply));
      const response = await reqPromise;
      assert.equal(response.status, 200);
      if (scene.endpoint.endsWith('/stream')) {
        const text = await response.text();
        const events = text.split('\n\n').filter(s => s.startsWith('data: ')).map(s => JSON.parse(s.slice(6)));
        assert.equal(events.filter(e => e.delta).length, 2);
        const line = JSON.parse(events.find(e => e.done).text);
        assert.equal(line.choices[0].text,'登上灯塔');
        for (const key of ['chapter','branchImpact','decisionPoint','present','witnesses','newFlags','newEndings']) assert.deepEqual(line[key],scene.reply[key]);
      } else {
        const result = await response.json();
        assert.ok(result.text.includes('归航的银色道路'));
        assert.ok(result.text.includes('moon-road'));
        assert.equal(JSON.parse(result.text).independentEnding.title,'归航');
      }
    }
    assert.equal(transcript.length, 2);
    assert.ok(transcript[1].agentMessages.some(m => m.content.includes('灯塔守夜人')));
    const status = await rpc(origin, 50, 'tools/call', { name: 'galgame_status', arguments: {} }, sid);
    assert.equal(JSON.parse(status.data.result.content[0].text).recentCompletedCount, 2);
  } finally {
    mcpBridge.close(); server.closeAllConnections?.(); await new Promise(resolve => server.close(resolve));
  }
});
