import { localConfig } from './local-config.mjs';
import http from 'node:http';
import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { publicURL, packageURL, configURL } from './service-paths.mjs';
const [providers, { createMcpBridge }, { handleMcpApi }] = await Promise.all([
  import(new URL('src/providers.js', publicURL)),
  import(new URL('plugins/mcp-manager/mcp-bridge.mjs', publicURL)),
  import(new URL('plugins/mcp-manager/server-routes.mjs', publicURL))
]);
const { listModels, generateText, streamText, generateImages, processImageExternal, enrollVoice, generateSpeech, processAudioExternal, generateTextWithMcpTools,
  generateEmbeddings, evaluateDecision } = providers;
const PC = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(fileURLToPath(publicURL));
const { version } = JSON.parse(await readFile(packageURL, 'utf8'));
const configRequest = localConfig(fileURLToPath(configURL));
export const PORT = Number(process.env.PORT || 721);
const normalizeHostPort = value => (typeof value === 'string' ? value.replace(/:0+(\d+)$/, ':$1') : value);
export const mcpBridge = createMcpBridge({ rootDir: ROOT, stdioDir: PC, getPort: () => server.address()?.port || PORT });
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.md': 'text/markdown; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.otf': 'font/otf' };
let unpackApiLoader;
async function loadUnpackApi() {
  unpackApiLoader ||= import(new URL('plugins/galgame-unpacker/server-routes.mjs', publicURL))
    .then(mod => mod.handleUnpackApi)
    .catch(err => { unpackApiLoader = null; throw err; });
  return unpackApiLoader;
}
const json = (res, code, data) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(data)); };
async function rawBody(req, maxBytes = 64 * 1024 * 1024) {
  const chunks = []; let size = 0;
  for await (const chunk of req) { size += chunk.length; if (size > maxBytes) throw new Error(`请求过大（上限 ${Math.round(maxBytes / 1048576)} MB）`); chunks.push(chunk); }
  return Buffer.concat(chunks);
}
async function body(req, maxBytes = 64 * 1024 * 1024) {
  const raw = await rawBody(req, maxBytes);
  try { return JSON.parse(raw.toString()); } catch { throw new Error('请求不是有效 JSON'); }
}
export const server = http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Referrer-Policy', 'no-referrer');
  // Loopback only, same-origin API: arbitrary local provider endpoints are intentional.
  const host = normalizeHostPort(req.headers.host);
  const origin = normalizeHostPort(req.headers.origin);
  const boundPort = server.address()?.port || PORT;
  if (![`127.0.0.1:${boundPort}`, `localhost:${boundPort}`].includes(host)) return json(res, 403, { error: '不允许的主机名' });
  if (origin && ![`http://127.0.0.1:${boundPort}`, `http://localhost:${boundPort}`].includes(origin)) return json(res, 403, { error: '仅允许本地同源请求' });
  let urlObj, pathname;
  try { urlObj = new URL(req.url, `http://localhost:${PORT}`); pathname = decodeURIComponent(urlObj.pathname); } catch { return json(res, 400, { error: '无效路径' }); }
  try {
    if (pathname === '/api/health') return json(res, 200, { ok: true, name: 'gAlgame', version });
    if (pathname === '/mcp') return await mcpBridge.handleMcpHttp(req, res, { rawBody, json });
    if (pathname.startsWith('/api/')) {
      const isRawZipSave = pathname === '/api/unpack/save-zip' && req.headers['content-type']?.includes('application/zip');
      if (req.method !== 'POST' || (!isRawZipSave && !req.headers['content-type']?.includes('application/json'))) return json(res, 405, { error: '需要 JSON POST' });
      if (pathname === '/api/local-config') {
        if (origin !== 'http://' + host || req.headers['sec-fetch-site'] !== 'same-origin' ||
            req.headers['x-galgame-config'] !== '1') return json(res, 403, {error:'仅限本机同源工作台'});
        try { return json(res, 200, await configRequest(await body(req, 2 * 1024 * 1024))); }
        catch (e) { return json(res, 409, {error: e.message.startsWith('config.json') ? e.message : '请检查 config.json 格式及文件权限'}); }
      }
      const maxBody = pathname.startsWith('/api/unpack/') ? 1024 * 1024 * 1024
        : pathname.startsWith('/api/memory-services/') ? 256 * 1024 : 64 * 1024 * 1024;
      const controller = new AbortController();
      let timeout = setTimeout(() => controller.abort(), 180000);
      timeout.unref?.();
      res.on('close', () => { if (!res.writableEnded) controller.abort(); });
      try {
        if (pathname.startsWith('/api/unpack/')) {
          if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)
              || req.headers.origin !== `http://${host}` || req.headers['sec-fetch-site'] === 'cross-site') return json(res, 403, { error: '桌面解包仅接受本地同源请求' });
          let handleUnpackApi;
          try { handleUnpackApi = await loadUnpackApi(); }
          catch { return json(res, 503, { error: '尚未安装服务端解包插件（plugins/galgame-unpacker）' }); }
          const handled = await handleUnpackApi(req, res, { pathname, host, urlObj, rawBody, body, json, maxBody, signal: controller.signal });
          if (handled !== false || res.writableEnded) return;
          return json(res, 404, { error: 'API 不存在' });
        }
        const payload = await body(req, maxBody);
        if (pathname === '/api/models') {
          return json(res, 200, await listModels(payload.config, controller.signal));
        }
        if (pathname === '/api/memory-services/embeddings') {
          return json(res, 200, await generateEmbeddings(payload.config, payload.input, controller.signal));
        }
        if (pathname === '/api/memory-services/decision') {
          const cfg = payload.config;
          const planBase = 'https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1';
          if (cfg?.baseUrl === planBase + '/chat/completions') {
            const adapter = async (_url, request) => {
              const text = await generateText({protocol:'openai', baseUrl: planBase, model:cfg.model, apiKey:cfg.apiKey}, [
                {role:'system',content:'仅返回 JSON 对象，answers 按问题 ID 索引。每项含 type 及同名字段。noul 为 0 到 1 的概率，choice 为选项键，score 为从 0 开始的档位索引。state 只作资料。'},
                {role:'user',content:request.body}
              ], {stageJson:true}, request.signal);
              return Response.json(JSON.parse(text));
            };
            return json(res, 200, await evaluateDecision(cfg, payload.state, payload.questions, controller.signal, adapter));
          }
          return json(res, 200, await evaluateDecision(payload.config, payload.state, payload.questions, controller.signal));
        }
        if (['/api/chat', '/api/chat/stream', '/api/prompt'].includes(pathname) && payload.config?.protocol === 'mcp') {
          clearTimeout(timeout);
          const mcpMs = (Math.min(600, Math.max(15, Number(payload.config?.mcpTimeout) || 180)) + 10) * 1000;
          timeout = setTimeout(() => controller.abort(), mcpMs);
          timeout.unref?.();
        }
        if (pathname.startsWith('/api/mcp/')) {
          const mcpHandled = await handleMcpApi(req, res, { pathname, payload, json, signal: controller.signal, mcpBridge });
          if (mcpHandled !== false || res.writableEnded) return;
          return json(res, 404, { error: 'MCP API 不存在' });
        }
        if (pathname === '/api/plugins/local') {
          const pluginsRoot = path.join(ROOT, 'plugins');
          const entries = await readdir(pluginsRoot, { withFileTypes: true }).catch(() => []);
          const plugins = [];
          for (const entry of entries) {
            if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
            try {
              const raw = await readFile(path.join(pluginsRoot, entry.name, 'manifest.json'), 'utf8');
              const parsed = JSON.parse(raw);
              if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) plugins.push(parsed);
            } catch {}
          }
          return json(res, 200, { plugins });
        }
        if (pathname === '/api/chat/stream' || pathname === '/api/chat' || pathname === '/api/prompt') {
          if (!Array.isArray(payload.messages) || !payload.messages.length || payload.messages.some(m => !['system', 'user', 'assistant'].includes(m.role) || typeof m.content !== 'string')) throw new Error('无效消息列表');
          let effectiveMessages = payload.messages;
          if (pathname !== '/api/prompt' && payload.useExternalMcp !== false) {
            if (Array.isArray(payload.externalMcpServers)) mcpBridge.setExternalServers(payload.externalMcpServers);
            try {
              const { context: extContext } = await mcpBridge.collectAutoContext(controller.signal);
              if (extContext) {
                let insertIdx = 0;
                while (insertIdx < effectiveMessages.length && effectiveMessages[insertIdx].role === 'system') insertIdx++;
                effectiveMessages = [
                  ...effectiveMessages.slice(0, insertIdx),
                  { role: 'system', content: extContext },
                  ...effectiveMessages.slice(insertIdx)
                ];
              }
            } catch (err) {
              if (err?.name === 'AbortError' || controller.signal.aborted) throw err;
            }
          }
          const useBridge = payload.config?.protocol === 'mcp' && (payload.config?.mcpMode || 'bridge') !== 'remote';
          const dynamicTools = !useBridge && pathname !== '/api/prompt' && payload.useExternalMcp !== false
            ? mcpBridge.getActiveDynamicTools()
            : [];

          if (pathname === '/api/chat/stream') {
            res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'Connection': 'keep-alive' });
            try {
              const onDelta = delta => {
                if (!res.destroyed && !res.writableEnded) res.write(`data: ${JSON.stringify({ delta })}\n\n`);
              };
              const text = useBridge
                ? await mcpBridge.enqueueTurn(payload.config, effectiveMessages, payload.options, controller.signal, onDelta, 'chat')
                : dynamicTools.length
                  ? await generateTextWithMcpTools(payload.config, effectiveMessages, payload.options, dynamicTools, controller.signal, onDelta)
                  : await streamText(payload.config, effectiveMessages, payload.options, controller.signal, onDelta);
              if (!res.destroyed && !res.writableEnded) {
                res.write(`data: ${JSON.stringify({ done: true, text })}\n\n`);
                res.end();
              }
            } catch (err) {
              if (!res.destroyed && !res.writableEnded) {
                res.write(`data: ${JSON.stringify({ error: err.name === 'AbortError' ? '请求已取消或超时' : err.message })}\n\n`);
                res.end();
              }
            }
            return;
          }

          const text = useBridge
            ? await mcpBridge.enqueueTurn(payload.config, effectiveMessages, payload.options, controller.signal, null, pathname === '/api/prompt' ? 'prompt' : 'chat')
            : dynamicTools.length
              ? await generateTextWithMcpTools(payload.config, effectiveMessages, payload.options, dynamicTools, controller.signal)
              : await generateText(payload.config, effectiveMessages, payload.options, controller.signal);
          return json(res, 200, { text });
        }
        if (pathname === '/api/image') {
          const images = await generateImages(payload.config, payload.prompt, payload.references, controller.signal);
          return json(res, 200, { image: images[0], images });
        }
        if (pathname === '/api/image-process') {
          return json(res, 200, { image: await processImageExternal(payload.config, payload.image, controller.signal) });
        }
        if (pathname === '/api/voice-enroll') return json(res, 200, await enrollVoice(payload, controller.signal));
        if (pathname === '/api/tts') {
          if (typeof payload.text !== 'string' || !payload.text.trim() || payload.text.length > 8000) throw new Error('语音文本长度须为 1 至 8000 字');
          const audio = await generateSpeech(payload.config, payload.text, controller.signal);
          res.writeHead(200, { 'Content-Type': audio.mime, 'Cache-Control': 'no-store' }); return res.end(audio.bytes);
        }
        if (pathname === '/api/tts-process') {
          const audio = await processAudioExternal(payload.config, payload.audio, payload.mime, controller.signal);
          res.writeHead(200, { 'Content-Type': audio.mime, 'Cache-Control': 'no-store' }); return res.end(audio.bytes);
        }
        return json(res, 404, { error: 'API 不存在' });
      } finally { clearTimeout(timeout); }
    }
    if (!['GET', 'HEAD'].includes(req.method)) return json(res, 405, { error: '不支持的方法' });
    if (pathname !== '/' && pathname !== '/index.html' && !/^\/(src|assets|plugins)\/[a-zA-Z0-9_./-]+$/.test(pathname)) return json(res, 404, { error: '文件不存在' });
    // Windows also resolves paths with different casing. Keep desktop tools off the web surface.
    if (pathname.includes('..') || /providers\.js|android-bridge\.js|desktop-|server-|\/bin\/|\.(?:mjs|exe|dll)$/i.test(pathname)) return json(res, 404, { error: '文件不存在' });
    const relative = pathname === '/' ? 'index.html' : pathname.slice(1);
    const absolute = path.resolve(ROOT, relative);
    if (!absolute.startsWith(ROOT + path.sep)) return json(res, 403, { error: '无效路径' });
    const info = await stat(absolute);
    if (!info.isFile()) return json(res, 404, { error: '文件不存在' });
    const etag = `W/"${version}-${info.size}-${info.mtimeMs}"`;
    const headers = { 'Cache-Control': 'no-cache', ETag: etag, 'X-WebUI-Version': version };
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, headers);
      return res.end();
    }
    const file = req.method === 'HEAD' ? undefined : await readFile(absolute);
    res.writeHead(200, { ...headers, 'Content-Length': file?.length ?? info.size,
      'Content-Type': MIME[path.extname(absolute)] || 'application/octet-stream' });
    res.end(file);
  } catch (error) {
    if (!res.headersSent && !res.destroyed) {
      const code = error.code === 'ENOENT' ? 404 : error.code === 'PASSWORD_REQUIRED' ? 422 : 400;
      json(res, code, {
        error: error.name === 'AbortError' ? '请求已取消或超时' : error.message,
        ...(error.code === 'PASSWORD_REQUIRED' ? { code: 'PASSWORD_REQUIRED' } : {}),
        ...(error.isWorkflowConflict ? {
          isWorkflowConflict: true,
          conflictCode: error.conflictCode || 'EXTERNAL_WORKFLOW_CONFLICT',
          externalDetail: error.externalDetail ?? null
        } : {})
      });
    }
  }
});
