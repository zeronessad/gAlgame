// Run the production Android loopback implementation on a stock JDK with a
// small heap. The provider and all credentials are synthetic and loopback-only.
import { spawn, execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { createServer } from 'node:http';
import { join, resolve, dirname, basename } from 'node:path';
import assert from 'node:assert/strict';
import { androidApiCall, androidProxyFetch, androidStreamChat } from '../../../杂项/Public/src/android-bridge.js';

const root = resolve(import.meta.dirname, '..');
const { version } = JSON.parse(await readFile(resolve(root, '../../package.json')));
const apk = resolve(process.argv[2] || resolve(root, '../dist/gAlgame-' + version + '.apk'));
const ext = process.platform === 'win32' ? '.exe' : '';
const jdk = [process.env.JAVA_HOME, 'D:/MC/java/jdk21'].find(dir => dir && existsSync(join(dir, 'bin/javac' + ext)));
const tool = name => jdk ? join(jdk, 'bin', name + ext) : name;
const temporary = await mkdtemp(join(root, '.bridge-'));
const received = [];
const waiting = Promise.withResolvers();
const released = Promise.withResolvers();
const streaming = Promise.withResolvers();
const cancelled = Promise.withResolvers();
const afterHeaders = Promise.withResolvers();
const cancellations = new Set();
async function within(operation, milliseconds, message) {
  let id;
  try {
    return await Promise.race([operation, new Promise((_, reject) => {
      id = setTimeout(() => reject(Error(message)), milliseconds);
    })]);
  } finally { clearTimeout(id); }
}
const responseData = 'YWJj';
const provider = createServer(async (req, res) => {
  const send = data => {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(data));
  };
  const chunks = [];
  let bytes = 0;
  for await (const data of req) {
    bytes += data.byteLength;
    if (bytes < 1024 * 1024) chunks.push(data);
  }
  const raw = Buffer.concat(chunks).toString();
  const body = req.headers['content-type']?.startsWith('application/json') ? JSON.parse(raw) : {};
  received.push({ url: req.url, headers: req.headers, raw, bytes, method: req.method });
  switch (req.url) {
    case '/v1/models': return send({ data: [{ id: 'fixture' }] });
    case '/v1/chat/completions': {
      if (!body.stream) return send({ choices: [{ message: { content: '早上好。' } }] });
      res.setHeader('Content-Type', 'text/event-stream');
      res.write('data: {"choices":[{"delta":{"content":"晚"}}]}\n\n');
      return setTimeout(() => res.end('data: {"choices":[{"delta":{"content":"安。"}}]}\n\ndata: [DONE]\n\n'), 25);
    }
    case '/v1/images/edits':
    case '/v1/images/generations': return send({ data: [{ b64_json: responseData }] });
    case '/v1/audio/speech':
      res.setHeader('Content-Type', 'audio/wav');
      return res.end('RIFF-test');
    case '/v1/embeddings': return send({ data: [{ index: 0, embedding: [1, 0] }] });
    case '/v1/systemone': return send({ answers: { entry: { type: 'noul', noul: 0.8 } } });
    case '/mcp':
      if (body.method === 'notifications/initialized') { res.writeHead(204); return res.end(); }
      res.setHeader('Mcp-Session-Id', 'qa-session');
      return send({ jsonrpc: '2.0', id: body.id, result: body.method === 'initialize'
        ? { protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'qa', version: '1' } }
        : { tools: [{ name: 'clock', description: '本地时钟', inputSchema: { type: 'object' } }] } });
    case '/stream':
    case '/heartbeat':
    case '/discard': {
      const close = req.url === '/stream' ? streaming : req.url === '/discard' ? cancelled : afterHeaders;
      const heartbeat = req.url === '/heartbeat';
      if (!heartbeat) {
        res.shouldKeepAlive = false;
        res.useChunkedEncodingByDefault = false;
      }
      const timer = heartbeat ? setInterval(() => res.write(': ping\n\n'), 250) : null;
      res.once('close', () => { clearInterval(timer); close.resolve(); });
      res.setHeader('Content-Type', 'text/event-stream');
      res.write('data: {"part":"start"}\n\n');
      return;
    }
    case '/waiting':
      waiting.resolve();
      res.once('close', released.resolve);
      return;
    case '/rate':
      res.writeHead(429, { 'Content-Type': 'application/json', 'Retry-After': '1' });
      return res.end('{"error":"rate"}');
    default: return send({ bytes });
  }
});

const request = globalThis.fetch;
let proc, exited;
try {
  execFileSync(tool('javac'), ['--release', '8', '-Xlint:-options', '-encoding', 'UTF-8', '-d', temporary,
    join(root, 'android/src/com/galgame/app/LocalBridgeServer.java'), join(root, 'scripts/BridgeProbe.java')], { windowsHide: true });
  proc = spawn(tool('java'), ['-Xmx32m', '-cp', temporary, 'com.galgame.app.BridgeProbe', apk],
    { windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] });
  exited = once(proc, 'exit');
  const reader = createInterface({ input: proc.stdout });
  const [port] = await within(Promise.race([once(reader, 'line'), exited.then(() => {
    throw Error('Local server startup failed');
  })]), 10000, 'Local server startup timed out');
  assert.ok(Number(port) > 0);
  const origin = 'http://127.0.0.1:' + port;
  const asset = await request(origin + '/src/android-bridge.js');
  assert.equal(await asset.text(), await readFile(resolve(root, '../../杂项/Public/src/android-bridge.js'), 'utf8'));
  assert.equal((await request(origin + '/src/android-bridge.js', { headers: { 'If-None-Match': asset.headers.get('etag') } })).status, 304);
  assert.equal((await request(origin + '/api/android-download', { method: 'POST', body: Buffer.alloc(1048576, 7),
    headers: { Origin: origin, 'X-Download-Token': 'qa-download' } })).status, 200);
  provider.listen(0, '127.0.0.1');
  await once(provider, 'listening');
  const service = 'http://127.0.0.1:' + provider.address().port;
  globalThis.AndroidBridge = { cancelProxy(id) {
    cancellations.add(id);
    proc.stdin.write(id + '\n');
  } };
  globalThis.fetch = (url, options) => {
    assert.equal(url, '/api/android-proxy');
    assert.ok(options.headers['X-Proxy-Url'].startsWith(service + '/'));
    return request(origin + url, { ...options, duplex: 'half', headers: { ...options.headers, Origin: origin } });
  };
  const config = { model: 'fixture', protocol: 'openai', baseUrl: service + '/v1', apiKey: 'local-qa+only' };
  const messages = [{ role: 'user', content: '早。' }];
  const signal = AbortSignal.timeout(20000);
  const call = (name, payload) => androidApiCall(name, { config, ...payload }, signal);
  assert.deepEqual((await call('models')).models, ['fixture']);
  assert.equal(received.at(-1).method, 'GET');
  assert.equal(received.at(-1).headers.authorization, 'Bearer local-qa+only');
  assert.equal((await call('chat', { messages })).text, '早上好。');
  const parts = [];
  assert.equal(await androidStreamChat({ config, messages }, signal, part => parts.push(part)), '晚安。');
  assert.deepEqual(parts, ['晚', '晚安。']);
  for (const references of [[], ['data:image/png;base64,' + responseData]]) {
    const result = await call('image', { prompt: '白纸', references });
    assert.equal(result.image, 'data:image/png;base64,' + responseData);
    if (references.length) {
      assert.match(received.at(-1).headers['content-type'], /multipart\/form-data; boundary=/);
      assert.match(received.at(-1).raw, /白纸/);
      assert.match(received.at(-1).raw, /abc/);
    }
  }
  assert.equal(await (await call('tts', { text: '你好' })).text(), 'RIFF-test');
  assert.deepEqual((await call('memory-services/embeddings', { input: ['甲'] })).vectors, [[1,0]]);
  assert.equal((await call('memory-services/decision', { config: { ...config, baseUrl: service + '/v1/systemone' }, state: { scene: '门口' },
    questions: { entry: { type: 'noul', instructions: '是否进屋' } } })).answers.entry.noul, 0.8);
  const mcp = await call('mcp/external/list-tools', { server: { type: 'http', url: service + '/mcp' } });
  assert.equal(mcp.tools[0].name, 'clock');
  assert.equal(received.at(-1).headers['mcp-session-id'], 'qa-session');
  const large = 40 * 1024 * 1024;
  const upload = await androidProxyFetch(service + '/上传', { method: 'POST', body: Buffer.alloc(large), signal });
  assert.equal((await upload.json()).bytes, large);
  assert.equal(decodeURI(received.at(-1).url), '/上传');
  async function* partsOfFile() {
    yield new Uint8Array(101).fill(67);
    yield new Uint8Array(1024 * 63).fill(68);
    yield new Uint8Array(13).fill(69);
  }
  const chunked = await androidProxyFetch(service + '/chunked', { method: 'POST', body: partsOfFile(), signal });
  assert.equal((await chunked.json()).bytes, 101 + 1024 * 63 + 13);
  assert.equal(received.at(-1).headers['transfer-encoding'], 'chunked');
  assert.equal(received.at(-1).raw, 'C'.repeat(101) + 'D'.repeat(1024 * 63) + 'E'.repeat(13));
  const rate = await androidProxyFetch(service + '/rate', { signal });
  assert.equal(rate.status, 429);
  assert.equal(rate.headers.get('retry-after'), '1');
  assert.equal((await rate.json()).error, 'rate');
  const previous = cancellations.size;
  const controller = new AbortController();
  const pending = androidProxyFetch(service + '/waiting', { signal: controller.signal });
  await within(Promise.race([waiting.promise, pending.then(() => { throw Error('Did not wait'); })]), 5000, 'Provider request not started');
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  await within(released.promise, 4000, 'Upstream still waiting after abort');
  assert.equal(cancellations.size, previous + 1);
  for (const [route, closed] of [['stream', streaming], ['discard', cancelled], ['heartbeat', afterHeaders]]) {
    const discard = route === 'discard';
    const count = cancellations.size;
    const abort = new AbortController();
    const res = await within(androidProxyFetch(service + '/' + route, {
      signal: abort.signal
    }), 5000, 'Missing stream response');
    const reader = res.body.getReader();
    assert.match(new TextDecoder().decode((await reader.read()).value), /start/);
    if (discard) await reader.cancel();
    else {
      const read = reader.read();
      abort.abort();
      await assert.rejects(within(read, 4000, 'Body still waiting after abort'), { name: 'AbortError' });
    }
    assert.equal(cancellations.size, count + 1, 'Missing AndroidBridge cancellation');
    assert.equal(await within(call('chat', { messages }).then(reply => reply.text), 4000, 'Next chat stalled'), '早上好。');
    await within(closed.promise, 4000, 'Stalled upstream after ' + route);
    reader.releaseLock();
  }
  console.log('Android relay · port conflict, APK assets, download, models, chat/SSE, image/reference, TTS, vector, decision, MCP, 40 MiB upload with 32 MiB heap, chunked uploads, retry, pre-header and mid-stream cancellation OK');
} finally {
  globalThis.fetch = request;
  delete globalThis.AndroidBridge;
  provider.closeAllConnections();
  provider.close();
  proc?.stdin.end();
  const timer = setTimeout(() => proc?.kill(), 5000);
  const status = await exited;
  clearTimeout(timer);
  if (dirname(temporary) === root && basename(temporary).startsWith('.bridge-'))
    await rm(temporary, { recursive: true, force: true, maxRetries: 4 });
  if (status) assert.equal(status[0], 0, 'shutdown and socket reuse');
}
