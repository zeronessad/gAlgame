// Protocol adapters work both in server.mjs (Node.js) and in the standalone Android APK WebView via local loopback proxy.
const MAX_RESPONSE = 48 * 1024 * 1024;
const UTF8_DECODER = new TextDecoder('utf-8');

function concatBytes(chunks, totalSize) {
  if (typeof Buffer !== 'undefined') return Buffer.concat(chunks, totalSize);
  const out = new Uint8Array(totalSize);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}
function decodeUtf8(bytes) {
  return UTF8_DECODER.decode(bytes);
}
function fromBase64(b64) {
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(b64, 'base64'));
  const bin = atob(b64.replace(/\s+/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function toBase64(bytes) {
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  let bin = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    bin += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(bin);
}

function base(config) {
  let url;
  try { url = new URL(config.baseUrl); } catch { throw new Error('请填写有效的 API 地址'); }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error('API 地址仅支持无认证信息和查询参数的 HTTP(S) URL');
  return url.href.replace(/\/$/, '');
}
const headers = config => ({ 'Content-Type': 'application/json', ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}) });
export async function readLimited(response) {
  if (Number(response.headers.get('content-length')) > MAX_RESPONSE) throw new Error('服务返回文件过大（上限 48 MB）');
  const reader = response.body.getReader(); const chunks = []; let size = 0;
  try { for (;;) { const { value, done } = await reader.read(); if (done) break; size += value.length; if (size > MAX_RESPONSE) throw new Error('服务返回内容过大（上限 48 MB）'); chunks.push(value); } }
  finally { await reader.cancel().catch(() => {}); }
  return concatBytes(chunks, size);
}
async function request(url, options, signal, fetcher = fetch) {
  const response = await fetcher(url, { ...options, signal: signal ?? AbortSignal.timeout(180000), redirect: 'error' });
  const bytes = await readLimited(response);
  if (!response.ok) {
    let message; try { const data = JSON.parse(decodeUtf8(bytes)); message = data.error?.message || data.detail || data.message; } catch {}
    throw new Error(`上游服务 HTTP ${response.status}${typeof message === 'string' ? `：${message.slice(0, 400)}` : '，请检查协议、地址、模型和密钥'}`);
  }
  if (!response.headers.get('content-type')?.includes('json')) return { bytes, mime: response.headers.get('content-type') || 'application/octet-stream' };
  try { return JSON.parse(decodeUtf8(bytes)); } catch { throw new Error('服务返回了无效 JSON'); }
}

function auxiliaryRequest(config, endpoint, payload, signal, fetcher) {
  if (typeof config?.model !== 'string' || !config.model.trim() || config.model.length > 128) {
    throw new Error('请填写服务提供的模型 ID');
  }
  const timeout = AbortSignal.timeout(Math.min(120, Math.max(5, Number(config.timeoutSeconds) || 15)) * 1000);
  const body = JSON.stringify({ model: config.model.trim(), ...payload });
  if (new TextEncoder().encode(body).length > 128 * 1024) throw new Error('本次 API 请求内容过长');
  return request(endpoint, { method: 'POST', headers: headers(config), body },
    signal ? AbortSignal.any([signal, timeout]) : timeout, fetcher);
}

export async function generateEmbeddings(config, input, signal, fetcher = fetch) {
  if (!Array.isArray(input) || !input.length || input.length > 16
    || input.some(text => typeof text !== 'string' || !text.trim() || text.length > 2000)) {
    throw new Error('向量请求须包含 1–16 条文本，每条最多 2000 字符');
  }
  const root = base(config || {});
  const endpoint = root.endsWith('/embeddings') ? root : root + '/embeddings';
  const data = await auxiliaryRequest(config, endpoint, { input, encoding_format: 'float' }, signal, fetcher);
  if (!Array.isArray(data?.data) || data.data.length !== input.length) throw new Error('向量 API 返回的条数不符');
  const vectors = Array(input.length).fill(null);
  let dimensions;
  for (const item of data.data) {
    const { index, embedding } = item || {};
    if (!Number.isInteger(index) || index < 0 || index >= input.length || vectors[index]
      || !Array.isArray(embedding) || !embedding.length || embedding.length > 8192
      || (dimensions != null && embedding.length !== dimensions)
      || embedding.some(value => !Number.isFinite(value))) throw new Error('向量 API 返回了无效的索引或向量');
    dimensions = embedding.length;
    vectors[index] = embedding;
  }
  return { vectors, model: typeof data.model === 'string' ? data.model : config.model };
}

const decisionObject = value => value && typeof value === 'object' && !Array.isArray(value);
const decisionLabel = value => typeof value === 'string' && Boolean(value.trim()) && value.length <= 1000;

export async function evaluateDecision(config, state, questions, signal, fetcher = fetch) {
  if (!(typeof state === 'string' && state.trim()) && !decisionObject(state) && !Array.isArray(state)) {
    throw new Error('决策内容须为文本或 JSON 对象、数组');
  }
  const items = decisionObject(questions) ? Object.entries(questions) : [];
  if (!items.length || items.length > 32) throw new Error('一次决策须包含 1–32 道题');
  const checked = Object.fromEntries(items.map(([id, item]) => {
    if (!/^[a-zA-Z0-9_.-]{1,100}$/.test(id) || !decisionLabel(item?.instructions)) throw new Error('决策问题缺少有效名称或说明');
    const { type, criteria, instructions } = item;
    if (type === 'choice') {
      const options = decisionObject(criteria) ? Object.entries(criteria) : [];
      if (options.length < 2 || options.length > 255 || options.some(([name, text]) => !name.trim() || name.length > 128 || !decisionLabel(text))) {
        throw new Error('选择题需要 2–255 个有效选项');
      }
    } else if (type === 'score') {
      if (!Array.isArray(criteria) || criteria.length < 2 || criteria.length > 10 || !criteria.every(decisionLabel)) {
        throw new Error('评分题需要 2–10 个有序档位');
      }
    } else if (type !== 'noul') throw new Error('决策 API 仅支持概率、选择和评分题');
    return [id, { type, instructions, ...(type !== 'noul' && { criteria }) }];
  }));
  const result = await auxiliaryRequest(config, base(config || {}), { state, questions: checked }, signal, fetcher);
  if (!decisionObject(result?.answers)) throw new Error('决策 API 返回的答案格式无效');
  const within = (value, max) => Number.isFinite(value) && value >= 0 && value <= max;
  const answers = Object.fromEntries(Object.entries(checked).map(([id, question]) => {
    const answer = Object.hasOwn(result.answers, id) ? result.answers[id] : null;
    if (answer?.type === 'refusal') return [id, { type: 'refusal' }];
    if (answer?.type === question.type) {
      if (question.type === 'noul' && within(answer.noul, 1)) return [id, { type: 'noul', noul: answer.noul }];
      if (question.type === 'choice' && typeof answer.choice === 'string' && Object.hasOwn(question.criteria, answer.choice)) {
        return [id, { type: 'choice', choice: answer.choice }];
      }
      if (question.type === 'score' && within(answer.score, question.criteria.length - 1)) {
        return [id, { type: 'score', score: answer.score }];
      }
    }
    throw new Error(`决策 API 未返回有效答案：${id}`);
  }));
  return { answers, model: typeof result.model === 'string' ? result.model : config.model };
}

async function parseMcpResponse(response, expectedId) {
  const bytes = await readLimited(response);
  const raw = decodeUtf8(bytes);
  const ct = response.headers.get('content-type') || '';
  if (ct.includes('text/event-stream')) {
    const blocks = raw.split(/\r?\n/);
    let candidate = null;
    for (const line of blocks) {
      if (!line.startsWith('data:')) continue;
      const chunk = line.slice(5).trim();
      if (!chunk || chunk === '[DONE]') continue;
      try {
        const msg = JSON.parse(chunk);
        if (expectedId !== undefined && msg.id === expectedId) { candidate = msg; break; }
        if (msg.result !== undefined || msg.error !== undefined) candidate = msg;
      } catch {}
    }
    if (!candidate) throw new Error('MCP SSE 响应中未包含有效的 JSON-RPC 结果');
    if (candidate.error) throw new Error(`MCP 错误 (${candidate.error.code ?? 'unknown'})：${candidate.error.message || '调用失败'}`);
    return candidate;
  }
  let parsed;
  try { parsed = JSON.parse(raw); } catch { throw new Error('MCP 服务返回了无效 JSON'); }
  const msg = Array.isArray(parsed)
    ? (parsed.find(item => expectedId !== undefined && item?.id === expectedId) || parsed[0])
    : parsed;
  if (!msg || typeof msg !== 'object') throw new Error('MCP 响应格式无效');
  if (msg.error) throw new Error(`MCP 错误 (${msg.error.code ?? 'unknown'})：${msg.error.message || '调用失败'}`);
  return msg;
}

async function mcpRpc(root, config, payload, sessionId = '', signal, fetcher = fetch) {
  const extraHdrs = config?.headers && typeof config.headers === 'object' && !Array.isArray(config.headers)
    ? Object.fromEntries(Object.entries(config.headers).filter(([k, v]) => typeof v === 'string' && !/^(content-type|accept|mcp-session-id)$/i.test(k)))
    : {};
  const hdrs = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
    ...extraHdrs,
    ...(config.apiKey && !Object.keys(extraHdrs).some(k => k.toLowerCase() === 'authorization') ? { Authorization: `Bearer ${config.apiKey}` } : {}),
    ...(sessionId ? { 'Mcp-Session-Id': sessionId } : {})
  };
  const response = await fetcher(root, {
    method: 'POST',
    headers: hdrs,
    body: JSON.stringify(payload),
    signal: signal ?? AbortSignal.timeout(180000),
    redirect: 'error'
  });
  const nextSessionId = response.headers.get('mcp-session-id') || sessionId;
  if (!response.ok) {
    const bytes = await readLimited(response);
    let message;
    try {
      const data = JSON.parse(decodeUtf8(bytes));
      message = data.error?.message || (typeof data.error === 'string' ? data.error : data.message);
    } catch {}
    throw new Error(`MCP HTTP ${response.status}${typeof message === 'string' ? `：${message.slice(0, 400)}` : '，请检查 MCP 地址与鉴权设置'}`);
  }
  if (response.status === 202 || response.status === 204 || payload.id === undefined) {
    return { rpc: null, sessionId: nextSessionId };
  }
  return { rpc: await parseMcpResponse(response, payload.id), sessionId: nextSessionId };
}

async function initializeMcpSession(root, config, signal, fetcher = fetch) {
  const initRes = await mcpRpc(root, config, {
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'galgame', version: '1.0.0' }
    }
  }, '', signal, fetcher);
  const sid = initRes.sessionId || '';
  try {
    await mcpRpc(root, config, { jsonrpc: '2.0', method: 'notifications/initialized', params: {} }, sid, signal, fetcher);
  } catch {}
  return sid;
}

function extractMcpToolText(result) {
  const parts = Array.isArray(result?.content)
    ? result.content.filter(item => item && typeof item.text === 'string').map(item => item.text)
    : [];
  const joined = parts.join('\n').trim();
  if (result?.isError) throw new Error(joined || '远程 MCP 工具返回错误');
  if (joined) return parts.join('\n');
  if (typeof result?.text === 'string' && result.text.trim()) return result.text;
  if (result?.structuredContent && typeof result.structuredContent === 'object') {
    return JSON.stringify(result.structuredContent);
  }
  throw new Error('远程 MCP 工具未返回文本内容');
}

function buildMcpToolArgs(toolDef, config, messages, options = {}) {
  const temperature = Math.min(2, Math.max(0, Number(options.temperature) || 0));
  const maxTokens = Math.min(8192, Math.max(256, Number(options.maxTokens) || 1800));
  const topP = Number(options.topP) > 0 && Number(options.topP) <= 1 ? Number(options.topP) : undefined;
  const topK = Number.isInteger(Number(options.topK)) && Number(options.topK) > 0 && Number(options.topK) <= 1000 ? Number(options.topK) : undefined;
  const sampling = { temperature, maxTokens, topP, topK };
  const system = messages.filter(m => m.role === 'system').map(m => m.content).join('\n');
  const lastUser = [...messages].reverse().find(m => m.role === 'user')?.content
    || messages[messages.length - 1]?.content
    || '';
  const model = config.model?.trim() || undefined;
  const candidates = {
    prompt: lastUser,
    message: lastUser,
    input: lastUser,
    query: lastUser,
    messages,
    system,
    model,
    temperature,
    maxTokens,
    topP, topK, top_p: topP, top_k: topK,
    options: sampling
  };
  const props = toolDef?.inputSchema?.properties;
  if (props && typeof props === 'object' && Object.keys(props).length) {
    const out = {};
    for (const key of Object.keys(props)) {
      if (candidates[key] !== undefined) out[key] = candidates[key];
    }
    return out;
  }
  return {
    messages,
    prompt: lastUser,
    ...(model ? { model } : {}),
    options: sampling
  };
}

export async function listMcpTools(config, signal, fetcher = fetch) {
  const root = base(config);
  const sessionId = await initializeMcpSession(root, config, signal, fetcher);
  const res = await mcpRpc(root, config, { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, sessionId, signal, fetcher);
  const tools = Array.isArray(res.rpc?.result?.tools) ? res.rpc.result.tools : [];
  return tools.map(t => ({
    name: String(t?.name || ''),
    description: String(t?.description || ''),
    inputSchema: t?.inputSchema || null
  })).filter(t => t.name);
}

export async function callMcpTool(config, toolName, args = {}, signal, fetcher = fetch) {
  const name = String(toolName || '').trim();
  if (!name) throw new Error('请填写要调用的远程 MCP 工具名称');
  const root = base(config);
  const timeoutMs = Math.min(600, Math.max(5, Number(config?.mcpTimeout) || 30)) * 1000;
  const effectiveSignal = signal ?? AbortSignal.timeout(timeoutMs);
  const sessionId = await initializeMcpSession(root, config, effectiveSignal, fetcher);
  const callRes = await mcpRpc(root, config, {
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: { name, arguments: args && typeof args === 'object' ? args : {} }
  }, sessionId, effectiveSignal, fetcher);
  return extractMcpToolText(callRes.rpc?.result);
}

async function callRemoteMcpTool(config, messages, options = {}, signal, fetcher = fetch) {
  const toolName = config.mcpTool?.trim();
  if (!toolName) throw new Error('请填写要调用的远程 MCP 工具名称');
  const root = base(config);
  const timeoutMs = Math.min(600, Math.max(15, Number(config.mcpTimeout) || 180)) * 1000;
  const effectiveSignal = signal ?? AbortSignal.timeout(timeoutMs);
  const sessionId = await initializeMcpSession(root, config, effectiveSignal, fetcher);
  let toolDef = null;
  try {
    const listRes = await mcpRpc(root, config, { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, sessionId, effectiveSignal, fetcher);
    const tools = Array.isArray(listRes.rpc?.result?.tools) ? listRes.rpc.result.tools : [];
    toolDef = tools.find(t => t?.name === toolName) || null;
  } catch {}
  const args = buildMcpToolArgs(toolDef, config, messages, options);
  const callRes = await mcpRpc(root, config, {
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: { name: toolName, arguments: args }
  }, sessionId, effectiveSignal, fetcher);
  return extractMcpToolText(callRes.rpc?.result);
}

function extractResponsesText(data) {
  if (typeof data?.output_text === 'string' && data.output_text.trim()) {
    return data.output_text;
  }
  const output = Array.isArray(data?.output) ? data.output : [];
  const parts = [];
  for (const item of output) {
    if (!item || typeof item !== 'object') continue;
    if (Array.isArray(item.content)) {
      for (const p of item.content) {
        if ((p?.type === 'output_text' || p?.type === 'text') && typeof p.text === 'string' && p.text) {
          parts.push(p.text);
        }
      }
    } else if (typeof item.text === 'string' && item.text) {
      parts.push(item.text);
    }
  }
  const text = parts.join('\n');
  if (!text.trim()) throw new Error('模型未返回文本，请检查模型是否支持 OpenAI Responses API');
  return text;
}

function splitSystemContext(messages) {
  const first = messages.findIndex(message => message.role !== 'system');
  const boundary = first < 0 ? messages.length : first;
  return {
    system: messages.slice(0, boundary).map(message => message.content).join('\n'),
    conversation: messages.slice(boundary)
  };
}

function dialogueSampling(options, config, temperature) {
  const p = Number(options.topP);
  const k = Math.floor(Number(options.topK));
  const validP = options.topP != null && p > 0 && p <= 1;
  const validK = k > 0 && k <= 1000;
  switch (config.protocol) {
    case 'gemini': return { temperature, ...(validP && { topP: p }), ...(validK && { topK: k }) };
    case 'anthropic': {
      const model = String(config.model || '').toLowerCase();
      if (/^claude-(?:opus-4-(?:[7-9]|\d{2,})|(?:opus|sonnet|haiku)-[5-9]|mythos|fable)(?:[-.]|$)/.test(model)) return {};
      return { ...(validP ? { top_p: p } : { temperature: Math.min(1, temperature) }), ...(validK && { top_k: k }) };
    }
    default: return {
      temperature, ...(validP && { top_p: p }),
      ...(config.protocol === 'openai' && validK && !/^https?:\/\/api\.openai\.com(?=[:/]|$)/i.test(config.baseUrl || '') && { top_k: k })
    };
  }
}

function userOrAssistant(messages) {
  return messages.map(message => message.role === 'system'
    ? { role: 'user', content: '[系统补充指令]\n' + message.content }
    : message);
}

function buildResponsesInput(conversation, system) {
  return conversation.length ? conversation.map(({ role, content }) => ({ role, content })) : [{ role: 'user', content: system }];
}

export async function generateText(config, messages, options = {}, signal, fetcher = fetch) {
  if (config.protocol === 'mcp') {
    if ((config.mcpMode || 'bridge') !== 'remote') {
      throw new Error('本地 MCP Bridge 需通过桌面服务端运行；手机端请切换「连接外部 MCP Server」模式');
    }
    return await callRemoteMcpTool(config, messages, options, signal, fetcher);
  }
  if (!config.model?.trim()) throw new Error('请在连接设置中填写语言模型名称');
  const root = base(config), model = config.model.trim();
  const temperature = Math.min(2, Math.max(0, Number(options.temperature) || 0));
  const maxTokens = Math.min(8192, Math.max(256, Number(options.maxTokens) || 1800));
  const { system, conversation } = splitSystemContext(messages);
  const sampling = dialogueSampling(options, config, temperature);
  let response;
  if (config.protocol === 'anthropic') {
    response = await request(`${root}/messages`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': config.apiKey || '', 'anthropic-version': '2023-06-01' }, body: JSON.stringify({ model, system, messages: userOrAssistant(conversation), ...sampling, max_tokens: maxTokens }) }, signal, fetcher);
    const text = response.content?.filter(p => p.type === 'text').map(p => p.text).join('\n');
    if (!text) throw new Error('Claude 未返回文本'); return text;
  }
  if (config.protocol === 'gemini') {
    response = await request(`${root}/models/${encodeURIComponent(model)}:generateContent`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': config.apiKey || '' }, body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents: userOrAssistant(conversation).map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })), generationConfig: { ...sampling, maxOutputTokens: maxTokens } }) }, signal, fetcher);
    const text = response.candidates?.[0]?.content?.parts?.filter(p => p.text).map(p => p.text).join('\n');
    if (!text) throw new Error('Gemini 未返回文本，请检查安全过滤或模型配置'); return text;
  }
  if (config.protocol === 'openai-responses') {
    const input = buildResponsesInput(conversation, system);
    response = await request(`${root}/responses`, {
      method: 'POST',
      headers: headers(config),
      body: JSON.stringify({ model, ...(system ? { instructions: system } : {}), input, ...sampling, max_output_tokens: maxTokens, stream: false })
    }, signal, fetcher);
    return extractResponsesText(response);
  }
  if (config.protocol !== 'openai') throw new Error('不支持的语言模型协议');
  response = await request(`${root}/chat/completions`, { method: 'POST', headers: headers(config), body: JSON.stringify({ model, messages, ...sampling, max_tokens: maxTokens, stream: false }) }, signal, fetcher);
  const content = response.choices?.[0]?.message?.content;
  const text = Array.isArray(content) ? content.filter(p => p.type === 'text').map(p => p.text).join('\n') : content;
  if (typeof text !== 'string' || !text.trim()) throw new Error('模型未返回文本，请检查模型是否支持 Chat Completions');
  return text;
}
export async function streamText(config, messages, options = {}, signal, onDelta = () => {}, fetcher = fetch) {
  if (config.protocol === 'mcp') {
    if ((config.mcpMode || 'bridge') !== 'remote') {
      throw new Error('本地 MCP Bridge 需通过桌面服务端运行；手机端请切换「连接外部 MCP Server」模式');
    }
    const text = await callRemoteMcpTool(config, messages, options, signal, fetcher);
    onDelta(text);
    return text;
  }
  if (!config.model?.trim()) throw new Error('请在连接设置中填写语言模型名称');
  const root = base(config), model = config.model.trim();
  const temperature = Math.min(2, Math.max(0, Number(options.temperature) || 0));
  const maxTokens = Math.min(8192, Math.max(256, Number(options.maxTokens) || 1800));
  const { system, conversation } = splitSystemContext(messages);
  const sampling = dialogueSampling(options, config, temperature);

  let url, reqOpts;
  if (config.protocol === 'anthropic') {
    url = `${root}/messages`;
    reqOpts = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': config.apiKey || '', 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model, system, messages: userOrAssistant(conversation), ...sampling, max_tokens: maxTokens, stream: true })
    };
  } else if (config.protocol === 'gemini') {
    url = `${root}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`;
    reqOpts = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': config.apiKey || '' },
      body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents: userOrAssistant(conversation).map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })), generationConfig: { ...sampling, maxOutputTokens: maxTokens } })
    };
  } else if (config.protocol === 'openai-responses') {
    url = `${root}/responses`;
    const input = buildResponsesInput(conversation, system);
    reqOpts = {
      method: 'POST',
      headers: headers(config),
      body: JSON.stringify({ model, ...(system ? { instructions: system } : {}), input, ...sampling, max_output_tokens: maxTokens, stream: true })
    };
  } else if (config.protocol === 'openai') {
    url = `${root}/chat/completions`;
    reqOpts = {
      method: 'POST',
      headers: headers(config),
      body: JSON.stringify({ model, messages, ...sampling, max_tokens: maxTokens, stream: true })
    };
  } else {
    throw new Error('不支持的语言模型协议');
  }

  const response = await fetcher(url, { ...reqOpts, signal: signal ?? AbortSignal.timeout(180000), redirect: 'error' });
  if (!response.ok) {
    const bytes = await readLimited(response);
    let message; try { const data = JSON.parse(decodeUtf8(bytes)); message = data.error?.message || data.detail || data.message; } catch {}
    throw new Error(`上游服务 HTTP ${response.status}${typeof message === 'string' ? `：${message.slice(0, 400)}` : '，请检查协议、地址、模型和密钥'}`);
  }

  const ct = response.headers.get('content-type') || '';
  // Graceful fallback when an upstream proxy ignores stream:true and replies with JSON
  if (ct.includes('application/json') && !ct.includes('event-stream')) {
    const data = JSON.parse(decodeUtf8(await readLimited(response)));
    const text = config.protocol === 'anthropic'
      ? data.content?.filter(p => p.type === 'text').map(p => p.text).join('\n')
      : config.protocol === 'gemini'
        ? data.candidates?.[0]?.content?.parts?.filter(p => p.text).map(p => p.text).join('\n')
        : config.protocol === 'openai-responses'
          ? extractResponsesText(data)
          : (Array.isArray(data.choices?.[0]?.message?.content)
              ? data.choices[0].message.content.filter(p => p.type === 'text').map(p => p.text).join('\n')
              : data.choices?.[0]?.message?.content);
    if (typeof text !== 'string' || !text.trim()) throw new Error('模型未返回有效文本');
    onDelta(text);
    return text;
  }

  const reader = response.body.getReader();
  const dec = new TextDecoder('utf-8');
  let buf = '';
  let fullText = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const raw = line.slice(5).trim();
        if (!raw || raw === '[DONE]') continue;
        let parsed;
        try { parsed = JSON.parse(raw); } catch { continue; }
        let piece = '';
        if (config.protocol === 'openai') {
          const delta = parsed.choices?.[0]?.delta?.content;
          if (typeof delta === 'string') piece = delta;
          else if (Array.isArray(delta)) piece = delta.filter(p => p.type === 'text').map(p => p.text).join('');
        } else if (config.protocol === 'openai-responses') {
          if (parsed.type === 'response.output_text.delta' && typeof parsed.delta === 'string') piece = parsed.delta;
          else if (!fullText && parsed.type === 'response.output_text.done' && typeof parsed.text === 'string') piece = parsed.text;
          else if (!fullText && parsed.type === 'response.completed' && parsed.response) {
            try { piece = extractResponsesText(parsed.response); } catch {}
          }
        } else if (config.protocol === 'anthropic') {
          if (parsed.type === 'content_block_delta' && parsed.delta?.type === 'text_delta') piece = parsed.delta.text || '';
        } else if (config.protocol === 'gemini') {
          piece = parsed.candidates?.[0]?.content?.parts?.filter(p => p.text).map(p => p.text).join('') || '';
        }
        if (piece) {
          fullText += piece;
          onDelta(piece);
        }
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  if (!fullText.trim()) throw new Error('流式响应未返回文本内容，请检查模型配置');
  return fullText;
}

function normalizeToolSpecs(externalTools = []) {
  const used = new Set();
  const specs = [];
  for (const item of externalTools) {
    if (!item || !item.toolName || (!item.serverConfig?.baseUrl && typeof item.invoke !== 'function')) continue;
    let safeName = String(item.safeName || item.toolName || 'tool').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60) || 'mcp_tool';
    while (used.has(safeName)) safeName = `${safeName.slice(0, 56)}_${used.size}`;
    used.add(safeName);
    const params = item.parameters && typeof item.parameters === 'object'
      ? item.parameters
      : { type: 'object', properties: {} };
    specs.push({
      safeName,
      toolName: String(item.toolName),
      description: String(item.description || `外部 MCP 工具 ${item.toolName}`).slice(0, 500),
      parameters: params,
      serverConfig: item.serverConfig,
      invoke: typeof item.invoke === 'function' ? item.invoke : null
    });
  }
  return specs;
}

async function execToolSpec(entry, rawArgs, signal, fetcher) {
  let args = {};
  if (typeof rawArgs === 'string' && rawArgs.trim()) {
    try { args = JSON.parse(rawArgs); } catch {}
  } else if (rawArgs && typeof rawArgs === 'object') {
    args = rawArgs;
  }
  try {
    return entry.invoke
      ? await entry.invoke(args, signal)
      : await callMcpTool(entry.serverConfig, entry.toolName, args, signal, fetcher);
  } catch (err) {
    return `工具执行失败：${err?.message || '未知错误'}`;
  }
}

export async function generateTextWithMcpTools(config, messages, options = {}, externalTools = [], signal, onDelta = null, fetcher = fetch) {
  const specs = normalizeToolSpecs(externalTools);
  if (!specs.length || !['openai', 'openai-responses', 'anthropic', 'gemini'].includes(config?.protocol)) {
    return onDelta
      ? await streamText(config, messages, options, signal, onDelta, fetcher)
      : await generateText(config, messages, options, signal, fetcher);
  }
  if (!config.model?.trim()) throw new Error('请在连接设置中填写语言模型名称');
  const root = base(config);
  const model = config.model.trim();
  const temperature = Math.min(2, Math.max(0, Number(options.temperature) || 0));
  const maxTokens = Math.min(8192, Math.max(256, Number(options.maxTokens) || 1800));
  const { system, conversation } = splitSystemContext(messages);
  const sampling = dialogueSampling(options, config, temperature);
  const bySafeName = new Map(specs.map(s => [s.safeName, s]));
  const finish = text => {
    onDelta?.(text);
    return text;
  };

  let currentRound = 0;
  try {
    if (config.protocol === 'openai') {
      const conv = messages.map(m => ({ role: m.role, content: m.content }));
      const tools = specs.map(s => ({ type: 'function', function: { name: s.safeName, description: s.description, parameters: s.parameters } }));
      for (let round = 0; round < 3; round++) {
        currentRound = round;
        const res = await request(`${root}/chat/completions`, {
          method: 'POST',
          headers: headers(config),
          body: JSON.stringify({ model, messages: conv, tools, ...sampling, max_tokens: maxTokens, stream: false })
        }, signal, fetcher);
        const msg = res.choices?.[0]?.message;
        const toolCalls = Array.isArray(msg?.tool_calls) ? msg.tool_calls : [];
        if (toolCalls.length && round < 2) {
          conv.push(msg);
          for (const tc of toolCalls) {
            const spec = bySafeName.get(tc?.function?.name);
            const output = spec ? await execToolSpec(spec, tc.function?.arguments, signal, fetcher) : '未找到对应外部 MCP 工具';
            conv.push({ role: 'tool', tool_call_id: tc.id || `call_${round}`, content: output });
          }
          continue;
        }
        const content = msg?.content;
        const text = Array.isArray(content) ? content.filter(p => p.type === 'text').map(p => p.text).join('\n') : content;
        if (typeof text !== 'string' || !text.trim()) throw new Error('模型未返回文本，请检查模型是否支持 Chat Completions');
        return finish(text);
      }
    }

    if (config.protocol === 'openai-responses') {
      const input = buildResponsesInput(conversation, system);
      const tools = specs.map(s => ({ type: 'function', name: s.safeName, description: s.description, parameters: s.parameters }));
      for (let round = 0; round < 3; round++) {
        currentRound = round;
        const res = await request(`${root}/responses`, {
          method: 'POST',
          headers: headers(config),
          body: JSON.stringify({ model, ...(system ? { instructions: system } : {}), input, tools, ...sampling, max_output_tokens: maxTokens, stream: false })
        }, signal, fetcher);
        const outputItems = Array.isArray(res?.output) ? res.output : [];
        const fnCalls = outputItems.filter(item => item?.type === 'function_call');
        if (fnCalls.length && round < 2) {
          input.push(...outputItems);
          for (const fc of fnCalls) {
            const spec = bySafeName.get(fc.name);
            const output = spec ? await execToolSpec(spec, fc.arguments, signal, fetcher) : '未找到对应外部 MCP 工具';
            input.push({ type: 'function_call_output', call_id: fc.call_id, output });
          }
          continue;
        }
        return finish(extractResponsesText(res));
      }
    }

    if (config.protocol === 'anthropic') {
      const conv = userOrAssistant(conversation).map(m => ({ role: m.role, content: m.content }));
      const tools = specs.map(s => ({ name: s.safeName, description: s.description, input_schema: s.parameters }));
      for (let round = 0; round < 3; round++) {
        currentRound = round;
        const res = await request(`${root}/messages`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-api-key': config.apiKey || '', 'anthropic-version': '2023-06-01' },
          body: JSON.stringify({ model, system, messages: conv, tools, ...sampling, max_tokens: maxTokens })
        }, signal, fetcher);
        const blocks = Array.isArray(res?.content) ? res.content : [];
        const uses = blocks.filter(b => b?.type === 'tool_use');
        if (uses.length && round < 2) {
          conv.push({ role: 'assistant', content: blocks });
          const results = [];
          for (const u of uses) {
            const spec = bySafeName.get(u.name);
            const output = spec ? await execToolSpec(spec, u.input, signal, fetcher) : '未找到对应外部 MCP 工具';
            results.push({ type: 'tool_result', tool_use_id: u.id, content: output });
          }
          conv.push({ role: 'user', content: results });
          continue;
        }
        const text = blocks.filter(p => p.type === 'text').map(p => p.text).join('\n');
        if (!text) throw new Error('Claude 未返回文本');
        return finish(text);
      }
    }

    if (config.protocol === 'gemini') {
      const contents = userOrAssistant(conversation).map(m => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }]
      }));
      const tools = [{ functionDeclarations: specs.map(s => ({ name: s.safeName, description: s.description, parameters: s.parameters })) }];
      for (let round = 0; round < 3; round++) {
        currentRound = round;
        const res = await request(`${root}/models/${encodeURIComponent(model)}:generateContent`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': config.apiKey || '' },
          body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents, tools, generationConfig: { ...sampling, maxOutputTokens: maxTokens } })
        }, signal, fetcher);
        const parts = res.candidates?.[0]?.content?.parts || [];
        const fnCalls = parts.map(p => p.functionCall).filter(Boolean);
        if (fnCalls.length && round < 2) {
          contents.push({ role: 'model', parts });
          const responses = [];
          for (const fc of fnCalls) {
            const spec = bySafeName.get(fc.name);
            const output = spec ? await execToolSpec(spec, fc.args, signal, fetcher) : '未找到对应外部 MCP 工具';
            responses.push({ functionResponse: { name: fc.name, response: { result: output } } });
          }
          contents.push({ role: 'user', parts: responses });
          continue;
        }
        const text = parts.filter(p => p.text).map(p => p.text).join('\n');
        if (!text) throw new Error('Gemini 未返回文本，请检查安全过滤或模型配置');
        return finish(text);
      }
    }
  } catch (err) {
    if (currentRound === 0 && /HTTP 4(?:00|22)\b/.test(err?.message || '')) {
      return onDelta
        ? await streamText(config, messages, options, signal, onDelta, fetcher)
        : await generateText(config, messages, options, signal, fetcher);
    }
    throw err;
  }
  return onDelta
    ? await streamText(config, messages, options, signal, onDelta, fetcher)
    : await generateText(config, messages, options, signal, fetcher);
}
function decodeImage(data) {
  const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\r\n]+)$/.exec(data || '');
  if (!m) throw new Error('参考图需要 PNG、JPEG 或 WebP 图片，请重新上传');
  return { mime: m[1], data: m[2], bytes: fromBase64(m[2]) };
}
function safeHttpEndpoint(raw) {
  let url;
  try { url = new URL(String(raw || '').trim()); } catch { throw new Error('请填写有效的 HTTP(S) 接口地址'); }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.hash) {
    throw new Error('自定义接口地址仅支持无认证信息的 HTTP(S) URL');
  }
  return url.href;
}

export function renderCustomJsonTemplate(templateStr, vars = {}) {
  const src = String(templateStr || '');
  if (!src.trim()) return '';
  let out = '';
  let last = 0;
  let inString = false;
  let escaped = false;
  const regex = /\{\{(\w+)\}\}/g;
  for (const match of src.matchAll(regex)) {
    const idx = match.index;
    for (let i = last; i < idx; i++) {
      const ch = src[i];
      if (escaped) { escaped = false; continue; }
      if (ch === '\\') { escaped = true; continue; }
      if (ch === '"') inString = !inString;
    }
    out += src.slice(last, idx);
    const key = match[1];
    const val = Object.prototype.hasOwnProperty.call(vars, key) ? vars[key] : '';
    if (inString) {
      const jsonStr = JSON.stringify(val == null ? '' : String(val));
      out += jsonStr.slice(1, -1);
    } else if (typeof val === 'number' && Number.isFinite(val)) {
      out += String(val);
    } else if (typeof val === 'boolean') {
      out += String(val);
    } else {
      out += JSON.stringify(val == null ? '' : String(val));
    }
    last = idx + match[0].length;
  }
  out += src.slice(last);
  return out;
}

function scanRecursiveMediaStrings(root, matcher, maxDepth = 5) {
  const found = [];
  const seen = new Set();
  const walk = (node, depth) => {
    if (node == null || depth > maxDepth) return;
    if (typeof node === 'string') {
      const s = node.trim();
      if (s && matcher(s) && !seen.has(s)) {
        seen.add(s);
        found.push(s);
      }
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) walk(item, depth + 1);
      return;
    }
    if (typeof node === 'object') {
      for (const val of Object.values(node)) walk(val, depth + 1);
    }
  };
  walk(root, 0);
  return found;
}

export function extractImagesFromJson(payload, responsePath = '') {
  const pathStr = String(responsePath || '').trim();
  const collectStrings = value => {
    if (typeof value === 'string' && value.trim()) return [value.trim()];
    if (Array.isArray(value)) return value.flatMap(collectStrings);
    if (value && typeof value === 'object') {
      if (typeof value.b64_json === 'string' && value.b64_json.trim()) return [value.b64_json.trim()];
      if (typeof value.url === 'string' && value.url.trim()) return [value.url.trim()];
      if (typeof value.image_url === 'string' && value.image_url.trim()) return [value.image_url.trim()];
      if (typeof value.image === 'string' && value.image.trim()) return [value.image.trim()];
    }
    return [];
  };
  if (pathStr) {
    const parts = pathStr.replace(/\[(\w+|\*)\]/g, '.$1').split('.').filter(Boolean);
    let current = [payload];
    for (const seg of parts) {
      const next = [];
      for (const item of current) {
        if (item == null) continue;
        if (seg === '*' && Array.isArray(item)) next.push(...item);
        else if (typeof item === 'object' && seg in item) next.push(item[seg]);
      }
      current = next;
    }
    return current.flatMap(collectStrings);
  }
  const candidates = [
    payload?.images,
    payload?.data,
    payload?.output?.images,
    payload?.output,
    payload?.image,
    payload?.result?.images,
    payload?.result
  ];
  for (const c of candidates) {
    const found = collectStrings(c);
    if (found.length) return found;
  }
  return scanRecursiveMediaStrings(
    payload,
    s => /^data:image\//i.test(s) || /^https?:\/\/.+\.(?:png|jpe?g|webp)(?:[?#].*)?$/i.test(s) || (s.length > 64 && /^[A-Za-z0-9+/=]+$/.test(s))
  );
}

function guessMimeFromBase64(b64) {
  if (b64.startsWith('/9j/')) return 'image/jpeg';
  if (b64.startsWith('UklGR')) return 'image/webp';
  return 'image/png';
}

async function normalizeReturnedImage(raw, signal, fetcher, { allowLocalHttp = false } = {}) {
  const value = String(raw || '').trim();
  if (!value) throw new Error('绘图服务未返回可用图片');
  if (/^data:image\/(?:png|jpeg|webp);base64,/i.test(value)) return value;
  if (/^https?:\/\//i.test(value)) {
    const remote = new URL(value);
    const isLoopback = ['localhost', '127.0.0.1', '[::1]'].includes(remote.hostname);
    if (remote.protocol !== 'https:' && !(allowLocalHttp && remote.protocol === 'http:' && isLoopback)) {
      throw new Error('图片下载 URL 必须为 HTTPS');
    }
    const download = await request(remote.href, { method: 'GET' }, signal, fetcher);
    if (!download.bytes || !download.mime.startsWith('image/')) throw new Error('绘图服务的 URL 未返回图片');
    return `data:${download.mime.split(';')[0]};base64,${toBase64(download.bytes)}`;
  }
  const stripped = value.replace(/^data:[^,]+,/, '');
  return `data:${guessMimeFromBase64(stripped)};base64,${stripped}`;
}

function parseCustomHeaders(headersJson, apiKey = '') {
  const out = {};
  const raw = String(headersJson || '').trim();
  if (raw) {
    let parsed;
    try { parsed = JSON.parse(raw); } catch { throw new Error('自定义请求头必须为有效 JSON 对象'); }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('自定义请求头必须为 JSON 对象');
    }
    for (const [k, v] of Object.entries(parsed)) {
      if (v == null) continue;
      out[k] = String(v).replace(/\{\{apiKey\}\}/g, apiKey || '');
    }
  }
  const hasAuth = Object.keys(out).some(k => k.toLowerCase() === 'authorization' || k.toLowerCase() === 'x-api-key');
  if (apiKey && !hasAuth) out.Authorization = `Bearer ${apiKey}`;
  return out;
}

function makeWorkflowConflictError(message, conflictCode = 'EXTERNAL_WORKFLOW_CONFLICT', externalDetail = null) {
  const err = new Error(message);
  err.isWorkflowConflict = true;
  err.conflictCode = conflictCode;
  err.externalDetail = externalDetail;
  return err;
}

function formatPromptWithLoras(prompt, loras = []) {
  let out = String(prompt || '').trim();
  if (!Array.isArray(loras) || !loras.length) return out;
  for (const item of loras) {
    if (!item || item.enabled === false) continue;
    const name = String(item.name || '').trim().replace(/[<>:]/g, '');
    if (!name) continue;
    const w = Number.isFinite(Number(item.weight)) ? Number(item.weight) : 0.8;
    const tag = `<lora:${name}:${w}>`;
    if (!out.includes(`<lora:${name}:`)) {
      out = out ? `${out}, ${tag}` : tag;
    }
  }
  return out;
}

export function detectCustomImageGateway(endpoint, config = {}) {
  const url = String(endpoint || '').trim();
  if (config.protocol === 'sdwebui' || config.gatewayHint === 'sdwebui' || /\/sdapi\/v1\b|:7860\b/i.test(url)) {
    return 'sdwebui';
  }
  if (
    config.executionMode === 'external-workflow'
    || String(config.externalWorkflowJson || '').trim()
    || /:8188\b|\/(?:api\/)?prompt(?:[/?#]|$)/i.test(url)
  ) {
    return 'comfyui';
  }
  if (/siliconflow|kolors|flux/i.test(url)) return 'siliconflow';
  if (/\/images\/(?:generations|edits)\b|\/v1\/?$/i.test(url)) return 'openai-compat';
  return 'generic';
}

function buildSdWebuiPayload(config, prompt, refs = [], count = 1) {
  if (refs.length > 1) throw new Error('SD WebUI 当前适配单角色参考。多角色 CG 请使用 OpenAI 或 Gemini。');
  const fullPrompt = formatPromptWithLoras(prompt, config.loras);
  const payload = {
    prompt: fullPrompt,
    negative_prompt: config.negative || '',
    width: Number(config.width) || 1344,
    height: Number(config.height) || 768,
    steps: Number(config.steps) || 28,
    cfg_scale: Number(config.cfg) || 6,
    sampler_name: config.sampler || 'DPM++ 2M',
    batch_size: count
  };
  if (config.scheduler && config.scheduler !== 'Automatic') payload.scheduler = config.scheduler;
  if (Number.isFinite(Number(config.seed)) && Number(config.seed) >= 0) payload.seed = Number(config.seed);
  if (String(config.model || '').trim()) {
    payload.override_settings = { sd_model_checkpoint: String(config.model).trim() };
  }
  let endpointSuffix = '/sdapi/v1/txt2img';
  if (refs.length) {
    if (config.sdMode === 'img2img') {
      endpointSuffix = '/sdapi/v1/img2img';
      payload.init_images = [refs[0].data];
      payload.denoising_strength = Math.min(0.9, Math.max(0.1, 1 - Number(config.referenceStrength || 0.75)));
    } else {
      if (!config.controlnetModel) throw new Error('请填写已安装的 ControlNet / IP-Adapter 模型名称，或改用 img2img 模式');
      payload.alwayson_scripts = {
        ControlNet: {
          args: [{
            enabled: true,
            image: refs[0].data,
            module: config.controlnetModule || 'ip-adapter_clip_sdxl',
            model: config.controlnetModel,
            weight: Number(config.referenceStrength) || 0.75,
            control_mode: 'Balanced',
            resize_mode: 'Crop and Resize'
          }]
        }
      };
    }
  }
  return { payload, endpointSuffix };
}

function resolveSdWebuiEndpoint(rawEndpoint, suffix) {
  const clean = String(rawEndpoint || '').replace(/\/$/, '');
  if (/\/sdapi\/v1\/(?:txt2img|img2img)$/i.test(clean)) {
    return clean.replace(/\/(?:txt2img|img2img)$/i, suffix.replace('/sdapi/v1', ''));
  }
  if (/\/sdapi\/v1$/i.test(clean)) {
    return `${clean}${suffix.replace('/sdapi/v1', '')}`;
  }
  return `${clean}${suffix}`;
}

function injectComfyPromptIntoGraph(rawJson, prompt, negative = '') {
  let parsed;
  try {
    parsed = JSON.parse(String(rawJson || ''));
  } catch (err) {
    throw makeWorkflowConflictError(`外部 ComfyUI 工作流 JSON 解析失败：${err.message}`, 'EXTERNAL_WORKFLOW_SCHEMA_CONFLICT');
  }
  const graph = parsed?.prompt && typeof parsed.prompt === 'object' ? structuredClone(parsed.prompt) : structuredClone(parsed);
  if (!graph || typeof graph !== 'object' || Array.isArray(graph)) {
    throw makeWorkflowConflictError('外部工作流不是有效的 ComfyUI API 节点图', 'EXTERNAL_WORKFLOW_SCHEMA_CONFLICT');
  }
  const entries = Object.entries(graph).filter(([, node]) => node && typeof node === 'object' && node.class_type);
  if (!entries.length) {
    throw makeWorkflowConflictError('外部工作流不包含可执行的 ComfyUI 节点', 'EXTERNAL_WORKFLOW_SCHEMA_CONFLICT');
  }
  const textNodes = entries.filter(([, n]) => n.inputs && typeof n.inputs === 'object' && typeof n.inputs.text === 'string');
  let positiveSet = false;
  let negativeSet = false;
  for (const [, node] of textNodes) {
    const metaTitle = String(node._meta?.title || '').toLowerCase();
    if (!negativeSet && /negative|neg|负面/.test(metaTitle)) {
      if (negative) node.inputs.text = negative;
      negativeSet = true;
    } else if (!positiveSet) {
      node.inputs.text = prompt;
      positiveSet = true;
    } else if (!negativeSet) {
      if (negative) node.inputs.text = negative;
      negativeSet = true;
    }
  }
  if (!positiveSet) {
    const promptInputNode = entries.find(([, n]) => n.inputs && typeof n.inputs === 'object' && typeof n.inputs.prompt === 'string');
    if (promptInputNode) {
      promptInputNode[1].inputs.prompt = prompt;
      positiveSet = true;
    }
  }
  if (!positiveSet) {
    throw makeWorkflowConflictError(
      '外部 ComfyUI 工作流中未找到可接收提示词的文本编码节点（例如 CLIPTextEncode）',
      'EXTERNAL_WORKFLOW_SCHEMA_CONFLICT'
    );
  }
  return graph;
}

const sleepMs = ms => new Promise(resolve => setTimeout(resolve, ms));

async function pollComfyHistory(origin, promptId, count, customHeaders, signal, fetcher) {
  const maxAttempts = 80;
  for (let i = 0; i < maxAttempts; i++) {
    if (signal?.aborted) throw new Error('外部工作流执行已取消');
    const histUrl = `${origin}/history/${encodeURIComponent(promptId)}`;
    const histRes = await request(histUrl, { method: 'GET', headers: customHeaders }, signal, fetcher);
    const entry = histRes?.[promptId] || (histRes?.outputs ? histRes : null);
    if (entry?.status?.status_str === 'error') {
      throw makeWorkflowConflictError(
        'ComfyUI 外部工作流执行出错，已终止流程',
        'EXTERNAL_WORKFLOW_EXECUTION_ERROR',
        entry.status
      );
    }
    const outputs = entry?.outputs && typeof entry.outputs === 'object' ? Object.values(entry.outputs) : [];
    const imageRefs = outputs.flatMap(o => Array.isArray(o?.images) ? o.images : []).filter(img => img?.filename);
    if (imageRefs.length) {
      const results = [];
      for (const item of imageRefs.slice(0, count)) {
        const params = new URLSearchParams({
          filename: String(item.filename),
          subfolder: String(item.subfolder || ''),
          type: String(item.type || 'output')
        });
        const viewUrl = `${origin}/view?${params.toString()}`;
        results.push(await normalizeReturnedImage(viewUrl, signal, fetcher, { allowLocalHttp: true }));
      }
      return results;
    }
    await sleepMs(250);
  }
  throw makeWorkflowConflictError('ComfyUI 外部工作流等待出图超时，请检查 ComfyUI 队列状态', 'EXTERNAL_WORKFLOW_TIMEOUT');
}

async function executeComfyOrExternalImageWorkflow(endpoint, config, prompt, refs, count, customHeaders, signal, fetcher) {
  const urlObj = new URL(endpoint);
  const origin = urlObj.origin;
  const hasGraph = Boolean(String(config.externalWorkflowJson || '').trim());
  const promptEndpoint = hasGraph && !/\/prompt(?:[/?#]|$)/i.test(urlObj.pathname)
    ? `${origin}/prompt`
    : endpoint;

  const payload = hasGraph
    ? {
        prompt: injectComfyPromptIntoGraph(config.externalWorkflowJson, prompt, config.negative || ''),
        client_id: 'galgame-client'
      }
    : {
        prompt,
        ...(config.negative ? { negative_prompt: config.negative } : {}),
        ...(refs[0] ? { reference_base64: refs[0].data, references: refs.map(r => r.data) } : {})
      };

  let response;
  try {
    response = await request(promptEndpoint, {
      method: 'POST',
      headers: customHeaders,
      body: JSON.stringify(payload)
    }, signal, fetcher);
  } catch (err) {
    throw makeWorkflowConflictError(
      `外部工作流执行失败（${err.message}），已停止当前任务`,
      'EXTERNAL_WORKFLOW_HTTP_ERROR',
      { endpoint: promptEndpoint, rawMessage: err.message }
    );
  }

  if (response?.bytes) {
    if (!response.mime?.startsWith('image/')) {
      throw makeWorkflowConflictError('外部工作流接口未返回 JSON 或图片数据', 'EXTERNAL_WORKFLOW_RESPONSE_ERROR');
    }
    return [`data:${response.mime.split(';')[0]};base64,${toBase64(response.bytes)}`];
  }
  if (response?.error || (response?.node_errors && Object.keys(response.node_errors).length)) {
    const nodeKeys = Object.keys(response.node_errors || {});
    const errDetail = typeof response.error === 'string'
      ? response.error
      : (response.error?.message || (nodeKeys.length ? `节点报错 (${nodeKeys.join(', ')})` : '节点校验失败'));
    throw makeWorkflowConflictError(
      `外部工作流 (ComfyUI) 检测到冲突或节点报错：${errDetail}`,
      'EXTERNAL_WORKFLOW_NODE_ERROR',
      { error: response.error || null, node_errors: response.node_errors || null }
    );
  }
  if (response?.prompt_id) {
    return pollComfyHistory(origin, response.prompt_id, count, customHeaders, signal, fetcher);
  }
  const extracted = extractImagesFromJson(response, config.responsePath).slice(0, count);
  if (!extracted.length) {
    throw makeWorkflowConflictError('外部工作流响应中未找到输出图片', 'EXTERNAL_WORKFLOW_RESPONSE_ERROR', response);
  }
  return Promise.all(extracted.map(item => normalizeReturnedImage(item, signal, fetcher, { allowLocalHttp: true })));
}

export async function generateImages(config, prompt, references = [], signal, fetcher = fetch) {
  if (typeof prompt !== 'string' || !prompt.trim()) throw new Error('绘图提示词不能为空');
  if (config.referenceMode === 'required' && !references.length) throw new Error('严格参考模式需要角色参考图，请先上传立绘或参考图');
  if (!Array.isArray(references) || references.length > 4) throw new Error('一次 CG 最多参考 4 位角色，请精简登场角色后生成');
  const refs = references.map(decodeImage);
  const count = Math.min(4, Math.max(1, Math.round(Number(config.count) || 1)));

  if (config.protocol === 'custom-http') {
    const endpoint = safeHttpEndpoint(config.endpointUrl || config.baseUrl);
    const method = ['GET', 'POST', 'PUT', 'PATCH'].includes(String(config.method || 'POST').toUpperCase())
      ? String(config.method || 'POST').toUpperCase()
      : 'POST';
    const customHeaders = parseCustomHeaders(config.headersJson, config.apiKey || '');
    if (!Object.keys(customHeaders).some(k => k.toLowerCase() === 'content-type') && method !== 'GET') {
      customHeaders['Content-Type'] = 'application/json';
    }
    const gateway = detectCustomImageGateway(endpoint, config);

    if (gateway === 'comfyui' && !String(config.bodyTemplate || '').trim()) {
      return executeComfyOrExternalImageWorkflow(endpoint, config, prompt, refs, count, customHeaders, signal, fetcher);
    }

    if (gateway === 'sdwebui' && !String(config.bodyTemplate || '').trim()) {
      const { payload, endpointSuffix } = buildSdWebuiPayload(config, prompt, refs, count);
      const sdEndpoint = resolveSdWebuiEndpoint(endpoint, endpointSuffix);
      const response = await request(sdEndpoint, { method: 'POST', headers: customHeaders, body: JSON.stringify(payload) }, signal, fetcher);
      if (!response.images?.length) throw new Error('SD WebUI 未返回图片；请确认已启用 --api 参数');
      return response.images.slice(0, count).map(img => `data:image/png;base64,${String(img).replace(/^data:[^,]+,/, '')}`);
    }

    const enrichedPrompt = formatPromptWithLoras(prompt, config.loras);
    const width = Number(config.width) || 1024;
    const height = Number(config.height) || 1536;
    const vars = {
      prompt: enrichedPrompt,
      negative: config.negative || '',
      width,
      height,
      count,
      model: config.model || '',
      reference: refs[0]?.data || '',
      referenceDataUrl: references[0] || '',
      seed: Number.isFinite(Number(config.seed)) ? Number(config.seed) : -1,
      apiKey: config.apiKey || ''
    };

    let targetEndpoint = endpoint;
    let bodyObj = null;
    if (method !== 'GET') {
      if (String(config.bodyTemplate || '').trim()) {
        const rendered = renderCustomJsonTemplate(config.bodyTemplate, vars);
        try { JSON.parse(rendered); } catch { throw new Error('自定义请求体 JSON 模板渲染后不是有效 JSON'); }
        bodyObj = rendered;
      } else if (gateway === 'siliconflow') {
        bodyObj = JSON.stringify({
          model: config.model || undefined,
          prompt: enrichedPrompt,
          negative_prompt: config.negative || undefined,
          image_size: `${width}x${height}`,
          batch_size: count,
          ...(Number(config.steps) > 0 ? { num_inference_steps: Number(config.steps) } : {}),
          ...(Number(config.cfg) > 0 ? { guidance_scale: Number(config.cfg) } : {}),
          ...(Number(config.seed) >= 0 ? { seed: Number(config.seed) } : {}),
          ...(references[0] ? { image: references[0] } : {})
        });
      } else {
        if (gateway === 'openai-compat' && /\/v1\/?$/i.test(targetEndpoint)) {
          targetEndpoint = `${targetEndpoint.replace(/\/$/, '')}/images/generations`;
        }
        bodyObj = JSON.stringify({
          model: config.model || undefined,
          prompt: enrichedPrompt,
          negative_prompt: config.negative || undefined,
          width,
          height,
          size: `${width}x${height}`,
          n: count,
          ...(Number(config.steps) > 0 ? { steps: Number(config.steps) } : {}),
          ...(Number(config.cfg) > 0 ? { cfg_scale: Number(config.cfg) } : {}),
          ...(Number(config.seed) >= 0 ? { seed: Number(config.seed) } : {}),
          ...(refs[0] ? { image: refs[0].data } : {})
        });
      }
    }
    const response = await request(targetEndpoint, { method, headers: customHeaders, ...(bodyObj !== undefined && bodyObj !== null ? { body: bodyObj } : {}) }, signal, fetcher);
    if (response?.bytes) {
      if (!response.mime?.startsWith('image/')) throw new Error('自定义图像接口未返回 JSON 或图片数据');
      return [`data:${response.mime.split(';')[0]};base64,${toBase64(response.bytes)}`];
    }
    const extracted = extractImagesFromJson(response, config.responsePath).slice(0, count);
    if (!extracted.length) throw new Error('自定义图像接口响应中未找到图片字段，请检查接口或开启 AI 自动适配');
    return Promise.all(extracted.map(item => normalizeReturnedImage(item, signal, fetcher, { allowLocalHttp: true })));
  }

  const root = base(config);
  if (config.protocol === 'sdwebui') {
    const { payload, endpointSuffix } = buildSdWebuiPayload(config, prompt, refs, count);
    const response = await request(root + endpointSuffix, { method: 'POST', headers: headers(config), body: JSON.stringify(payload) }, signal, fetcher);
    if (!response.images?.length) throw new Error('SD WebUI 未返回图片；请以 --api 启动并检查扩展');
    return response.images.slice(0, count).map(img => `data:image/png;base64,${String(img).replace(/^data:[^,]+,/, '')}`);
  }
  if (!config.model?.trim()) throw new Error('请填写图像模型名称');
  if (config.protocol === 'gemini') {
    if (config.model === 'gemini-2.5-flash-image' && refs.length > 3) throw new Error('Gemini 2.5 Flash Image 最多支持 3 张参考图，请选择更新模型或减少登场角色');
    const parts = [{ text: prompt }, ...refs.map(r => ({ inlineData: { mimeType: r.mime, data: r.data } }))];
    const results = [];
    for (let attempt = 0; attempt < count && results.length < count; attempt++) {
      const response = await request(
        `${root}/models/${encodeURIComponent(config.model)}:generateContent`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': config.apiKey || '' },
          body: JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig: { responseModalities: ['TEXT', 'IMAGE'] } })
        },
        signal,
        fetcher
      );
      const imgParts = (response.candidates?.[0]?.content?.parts || []).filter(p => p.inlineData || p.inline_data);
      for (const part of imgParts) {
        const inline = part.inlineData || part.inline_data;
        if (inline?.data) results.push(`data:${inline.mimeType || inline.mime_type || 'image/png'};base64,${inline.data}`);
      }
      if (!imgParts.length) break;
    }
    if (!results.length) throw new Error('Gemini 没有返回图片，请检查模型是否支持图像生成和参考图');
    return results.slice(0, count);
  }
  if (config.protocol !== 'openai') throw new Error('不支持的绘图协议');
  const size = /^\d+x\d+$/i.test(String(config.size || '').trim())
    ? String(config.size).trim()
    : (Number(config.width) > 0 && Number(config.height) > 0 ? `${Number(config.width)}x${Number(config.height)}` : '1536x1024');
  const effectivePrompt = formatPromptWithLoras(prompt, config.loras);
  let response;
  if (refs.length) {
    const form = new FormData();
    form.append('model', config.model);
    form.append('prompt', effectivePrompt);
    form.append('size', size);
    form.append('n', String(count));
    refs.forEach((r, i) => form.append('image[]', new Blob([r.bytes], { type: r.mime }), `character-${i}.${r.mime.split('/')[1]}`));
    response = await request(`${root}/images/edits`, { method: 'POST', headers: config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}, body: form }, signal, fetcher);
  } else {
    response = await request(`${root}/images/generations`, { method: 'POST', headers: headers(config), body: JSON.stringify({ model: config.model, prompt: effectivePrompt, size, n: count }) }, signal, fetcher);
  }
  const items = (response.data || []).slice(0, count);
  if (!items.length) throw new Error('绘图服务未返回可用图片');
  return Promise.all(items.map(item => normalizeReturnedImage(item?.b64_json || item?.url, signal, fetcher)));
}

export async function generateImage(config, prompt, references = [], signal, fetcher = fetch) {
  const images = await generateImages({ ...config, count: 1 }, prompt, references, signal, fetcher);
  return images[0];
}

export async function processImageExternal(config, imageDataUrl, signal, fetcher = fetch) {
  const decoded = decodeImage(imageDataUrl);
  if (config.mode === 'sdwebui-upscale') {
    const root = base(config);
    const response = await request(
      `${root}/sdapi/v1/extra-single-image`,
      {
        method: 'POST',
        headers: headers(config),
        body: JSON.stringify({
          image: decoded.data,
          upscaling_resize: Math.min(4, Math.max(1, Number(config.scale) || 2)),
          upscaler_1: config.upscaler || 'R-ESRGAN 4x+ Anime6B'
        })
      },
      signal,
      fetcher
    );
    if (!response?.image) throw new Error('SD WebUI 超分接口未返回图片');
    return `data:image/png;base64,${String(response.image).replace(/^data:[^,]+,/, '')}`;
  }
  if (config.mode === 'custom-http') {
    let endpoint = safeHttpEndpoint(config.endpointUrl || config.baseUrl);
    const method = ['POST', 'PUT', 'PATCH'].includes(String(config.method || 'POST').toUpperCase())
      ? String(config.method || 'POST').toUpperCase()
      : 'POST';
    const customHeaders = parseCustomHeaders(config.headersJson, config.apiKey || '');
    if (!Object.keys(customHeaders).some(k => k.toLowerCase() === 'content-type')) {
      customHeaders['Content-Type'] = 'application/json';
    }
    const isSdUpscale = !String(config.bodyTemplate || '').trim() && /\/sdapi\/v1\b|:7860\b|extra-single-image/i.test(endpoint);
    if (isSdUpscale && !/extra-single-image$/i.test(endpoint)) {
      endpoint = `${endpoint.replace(/\/sdapi\/v1\/?$/, '').replace(/\/$/, '')}/sdapi/v1/extra-single-image`;
    }
    const vars = {
      image: decoded.data,
      imageDataUrl,
      width: Number(config.width) || 1024,
      height: Number(config.height) || 1536,
      scale: Number(config.scale) || 2,
      upscaler: config.upscaler || 'R-ESRGAN 4x+ Anime6B',
      apiKey: config.apiKey || ''
    };
    const bodyText = String(config.bodyTemplate || '').trim()
      ? renderCustomJsonTemplate(config.bodyTemplate, vars)
      : isSdUpscale
        ? JSON.stringify({
            image: decoded.data,
            upscaling_resize: Math.min(4, Math.max(1, vars.scale)),
            upscaler_1: vars.upscaler
          })
        : JSON.stringify({
            image: decoded.data,
            scale: vars.scale,
            ...(config.upscaler ? { model: config.upscaler, upscaler: config.upscaler } : {})
          });
    try { JSON.parse(bodyText); } catch { throw new Error('后处理请求体 JSON 模板渲染后不是有效 JSON'); }
    const response = await request(endpoint, { method, headers: customHeaders, body: bodyText }, signal, fetcher);
    if (response?.bytes) {
      if (!response.mime?.startsWith('image/')) throw new Error('后处理接口未返回 JSON 或图片数据');
      return `data:${response.mime.split(';')[0]};base64,${toBase64(response.bytes)}`;
    }
    const extracted = extractImagesFromJson(response, config.responsePath);
    if (!extracted.length) throw new Error('后处理接口响应中未找到图片字段');
    return normalizeReturnedImage(extracted[0], signal, fetcher, { allowLocalHttp: true });
  }
  throw new Error('不支持的外部图像处理模式');
}
function extractAudioFromJson(payload, responsePath = '') {
  const pathStr = String(responsePath || '').trim();
  const collectStrings = value => {
    if (typeof value === 'string' && value.trim()) return [value.trim()];
    if (Array.isArray(value)) return value.flatMap(collectStrings);
    if (value && typeof value === 'object') {
      for (const k of ['audio', 'audio_base64', 'b64_audio', 'url', 'audio_url', 'data']) {
        if (typeof value[k] === 'string' && value[k].trim()) return [value[k].trim()];
      }
    }
    return [];
  };
  if (pathStr) {
    const parts = pathStr.replace(/\[(\w+|\*)\]/g, '.$1').split('.').filter(Boolean);
    let current = [payload];
    for (const seg of parts) {
      const next = [];
      for (const item of current) {
        if (item == null) continue;
        if (seg === '*' && Array.isArray(item)) next.push(...item);
        else if (typeof item === 'object' && seg in item) next.push(item[seg]);
      }
      current = next;
    }
    return current.flatMap(collectStrings)[0] || '';
  }
  for (const c of [payload?.audio, payload?.audio_base64, payload?.b64_audio, payload?.data?.audio, payload?.data, payload?.url, payload?.audio_url, payload?.result]) {
    const found = collectStrings(c)[0];
    if (found) return found;
  }
  return scanRecursiveMediaStrings(
    payload,
    s => /^data:audio\//i.test(s) || /^https?:\/\/.+\.(?:wav|mp3|ogg|opus|flac)(?:[?#].*)?$/i.test(s) || (s.length > 64 && /^[A-Za-z0-9+/=]+$/.test(s))
  )[0] || '';
}

async function normalizeReturnedAudio(raw, defaultMime, signal, fetcher, { allowLocalHttp = false } = {}) {
  const value = String(raw || '').trim();
  if (!value) throw new Error('TTS 服务未返回可用音频');
  const dataMatch = /^data:(audio\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\r\n]+)$/i.exec(value);
  if (dataMatch) return { mime: dataMatch[1], bytes: fromBase64(dataMatch[2]) };
  if (/^https?:\/\//i.test(value)) {
    const remote = new URL(value);
    const isLoopback = ['localhost', '127.0.0.1', '[::1]'].includes(remote.hostname);
    if (remote.protocol !== 'https:' && !(allowLocalHttp && remote.protocol === 'http:' && isLoopback)) {
      throw new Error('音频下载 URL 必须为 HTTPS');
    }
    const download = await request(remote.href, { method: 'GET' }, signal, fetcher);
    if (!download.bytes || !(download.mime.startsWith('audio/') || download.mime.includes('octet-stream'))) {
      throw new Error('TTS 服务的 URL 未返回音频文件');
    }
    return { mime: download.mime.includes('octet-stream') ? defaultMime : download.mime.split(';')[0], bytes: download.bytes };
  }
  const stripped = value.replace(/^data:[^,]+,/, '');
  return { mime: defaultMime || 'audio/wav', bytes: fromBase64(stripped) };
}

export function detectCustomTtsGateway(endpoint, config = {}) {
  const url = String(endpoint || '').trim();
  if (config.executionMode === 'external-workflow' || String(config.externalWorkflowJson || '').trim()) {
    return 'external-workflow';
  }
  if (config.protocol === 'gptsovits' || config.gatewayHint === 'gptsovits' || /:9880\b|gptsovits/i.test(url)) {
    return 'gptsovits';
  }
  if (/fish\.audio|\/v1\/tts(?:[/?#]|$)/i.test(url)) return 'fishaudio';
  if (/cosyvoice|:50000\b/i.test(url)) return 'cosyvoice';
  if (/\/audio\/speech\b|\/v1\/?$/i.test(url)) return 'openai-compat';
  return 'generic';
}

export async function generateSpeech(config, text, signal, fetcher = fetch) {
  if (typeof text !== 'string' || !text.trim()) throw new Error('朗读文本不能为空');
  if (config.protocol === 'custom-http') {
    let endpoint = safeHttpEndpoint(config.endpointUrl || config.baseUrl);
    const method = ['GET', 'POST', 'PUT', 'PATCH'].includes(String(config.method || 'POST').toUpperCase())
      ? String(config.method || 'POST').toUpperCase()
      : 'POST';
    const customHeaders = parseCustomHeaders(config.headersJson, config.apiKey || '');
    if (!Object.keys(customHeaders).some(k => k.toLowerCase() === 'content-type') && method !== 'GET') {
      customHeaders['Content-Type'] = 'application/json';
    }
    const gateway = detectCustomTtsGateway(endpoint, config);
    const vars = {
      text,
      voice: config.voice || 'alloy',
      speed: Number(config.speed) || 1,
      model: config.model || 'tts-1',
      language: config.language || 'zh',
      referenceAudio: config.referenceAudio || '',
      promptText: config.promptText || '',
      apiKey: config.apiKey || ''
    };

    let bodyText;
    if (method !== 'GET') {
      if (String(config.bodyTemplate || '').trim()) {
        bodyText = renderCustomJsonTemplate(config.bodyTemplate, vars);
        try { JSON.parse(bodyText); } catch { throw new Error('自定义语音请求体 JSON 模板渲染后不是有效 JSON'); }
      } else if (gateway === 'external-workflow') {
        bodyText = JSON.stringify({
          text,
          ...(vars.referenceAudio ? { reference_audio: vars.referenceAudio } : {}),
          ...(config.referenceAudioDataUrl ? { reference_audio_base64: config.referenceAudioDataUrl } : {}),
          ...(vars.promptText ? { prompt_text: vars.promptText } : {})
        });
      } else if (gateway === 'gptsovits') {
        if (!/\/tts(?:[/?#]|$)/i.test(endpoint)) endpoint = `${endpoint.replace(/\/$/, '')}/tts`;
        if (!vars.referenceAudio && !config.referenceAudioDataUrl) {
          throw new Error('GPT-SoVITS 兼容网关需要参考音频（上传音频或在节点中填写服务端参考路径）');
        }
        bodyText = JSON.stringify({
          text,
          text_lang: vars.language,
          ...(vars.referenceAudio ? { ref_audio_path: vars.referenceAudio } : {}),
          ...(config.referenceAudioDataUrl ? { ref_audio_base64: config.referenceAudioDataUrl } : {}),
          prompt_text: vars.promptText,
          prompt_lang: config.promptLang || vars.language,
          speed_factor: vars.speed,
          ...(Number(config.topK) > 0 ? { top_k: Number(config.topK) } : {}),
          ...(Number(config.topP) > 0 ? { top_p: Number(config.topP) } : {}),
          ...(Number(config.temperature) > 0 ? { temperature: Number(config.temperature) } : {}),
          media_type: ['wav', 'mp3', 'ogg'].includes(config.format) ? config.format : 'wav',
          streaming_mode: false
        });
      } else if (gateway === 'fishaudio') {
        bodyText = JSON.stringify({
          text,
          reference_id: config.voiceId || vars.voice,
          format: ['wav', 'mp3', 'opus'].includes(config.format) ? config.format : 'wav'
        });
      } else if (gateway === 'cosyvoice') {
        bodyText = JSON.stringify({
          text,
          speaker: vars.voice,
          speed: vars.speed,
          ...(vars.promptText ? { prompt_text: vars.promptText } : {}),
          ...(config.referenceAudioDataUrl ? { prompt_audio: config.referenceAudioDataUrl } : {})
        });
      } else {
        if (gateway === 'openai-compat' && /\/v1\/?$/i.test(endpoint)) {
          endpoint = `${endpoint.replace(/\/$/, '')}/audio/speech`;
        }
        bodyText = JSON.stringify({
          model: config.model || undefined,
          input: text,
          text,
          voice: vars.voice,
          speed: vars.speed,
          ...(config.language ? { language: config.language } : {}),
          ...(config.emotion && config.emotion !== '自然' ? { emotion: config.emotion } : {}),
          ...(config.format ? { response_format: config.format } : {})
        });
      }
    }

    let response;
    try {
      response = await request(endpoint, { method, headers: customHeaders, ...(bodyText !== undefined ? { body: bodyText } : {}) }, signal, fetcher);
    } catch (err) {
      if (gateway === 'external-workflow') {
        throw makeWorkflowConflictError(`外部语音工作流执行失败（${err.message}），已停止合成`, 'EXTERNAL_WORKFLOW_HTTP_ERROR', { endpoint, rawMessage: err.message });
      }
      throw err;
    }
    const fallbackMime = config.outputMime || 'audio/wav';
    if (response?.bytes) {
      if (!(response.mime?.startsWith('audio/') || response.mime?.includes('octet-stream'))) {
        throw new Error('自定义语音接口未返回 JSON 或音频文件');
      }
      return { bytes: response.bytes, mime: response.mime.includes('octet-stream') ? fallbackMime : response.mime.split(';')[0] };
    }
    if (response?.error || (response?.node_errors && Object.keys(response.node_errors).length)) {
      throw makeWorkflowConflictError(
        `外部语音工作流报错：${response.error?.message || response.error || '节点校验失败'}`,
        'EXTERNAL_WORKFLOW_NODE_ERROR',
        response
      );
    }
    const extracted = extractAudioFromJson(response, config.responsePath);
    if (!extracted) throw new Error('自定义语音接口响应中未找到音频字段，请检查接口或开启 AI 自动适配');
    return normalizeReturnedAudio(extracted, fallbackMime, signal, fetcher, { allowLocalHttp: true });
  }

  const root = base(config); let endpoint, body, h = headers(config);
  if (config.protocol === 'openai') {
    endpoint = '/audio/speech';
    body = {
      model: config.model || 'tts-1',
      input: text,
      voice: config.voice || 'alloy',
      speed: Number(config.speed) || 1,
      ...(config.format ? { response_format: config.format } : {})
    };
  } else if (config.protocol === 'elevenlabs') {
    if (!config.voiceId) throw new Error('请填写 ElevenLabs Voice ID');
    endpoint = `/text-to-speech/${encodeURIComponent(config.voiceId)}`;
    h = { 'Content-Type': 'application/json', 'xi-api-key': config.apiKey || '' };
    const stability = Number.isFinite(Number(config.stability)) ? Number(config.stability) : 0.5;
    const similarity = Number.isFinite(Number(config.similarityBoost)) ? Number(config.similarityBoost) : 0.8;
    body = { text, model_id: config.model || 'eleven_multilingual_v2', voice_settings: { stability, similarity_boost: similarity } };
  } else if (config.protocol === 'gptsovits') {
    if (!config.referenceAudio) throw new Error('GPT-SoVITS 需要服务端可访问的参考音频路径');
    endpoint = '/tts';
    body = { text, text_lang: config.language || 'zh', ref_audio_path: config.referenceAudio, prompt_text: config.promptText || '', prompt_lang: config.language || 'zh', speed_factor: Number(config.speed) || 1, media_type: 'wav', streaming_mode: false };
  } else throw new Error('不支持的 TTS 协议');
  const response = await request(root + endpoint, { method: 'POST', headers: h, body: JSON.stringify(body) }, signal, fetcher);
  if (!response.bytes || !(response.mime.startsWith('audio/') || response.mime.includes('octet-stream'))) throw new Error('TTS 服务未返回音频文件');
  return { bytes: response.bytes, mime: response.mime.includes('octet-stream') ? 'audio/wav' : response.mime };
}

export async function processAudioExternal(config, audioBase64, mime = 'audio/wav', signal, fetcher = fetch) {
  if (config.mode !== 'custom-http') throw new Error('不支持的外部音频处理模式');
  const endpoint = safeHttpEndpoint(config.endpointUrl || config.baseUrl);
  const method = ['POST', 'PUT', 'PATCH'].includes(String(config.method || 'POST').toUpperCase())
    ? String(config.method || 'POST').toUpperCase()
    : 'POST';
  const rawBase64 = String(audioBase64 || '').replace(/^data:[^,]+,/, '').trim();
  if (!rawBase64) throw new Error('缺少待处理的音频数据');
  const customHeaders = parseCustomHeaders(config.headersJson, config.apiKey || '');
  if (!Object.keys(customHeaders).some(k => k.toLowerCase() === 'content-type')) {
    customHeaders['Content-Type'] = 'application/json';
  }
  const vars = {
    audio: rawBase64,
    audioDataUrl: `data:${mime || 'audio/wav'};base64,${rawBase64}`,
    mime: mime || 'audio/wav',
    apiKey: config.apiKey || ''
  };
  const bodyText = String(config.bodyTemplate || '').trim()
    ? renderCustomJsonTemplate(config.bodyTemplate, vars)
    : JSON.stringify({
        audio: rawBase64,
        mime: vars.mime,
        ...(config.model ? { model: config.model } : {}),
        ...(Number.isFinite(Number(config.strength)) ? { strength: Number(config.strength) } : {})
      });
  try { JSON.parse(bodyText); } catch { throw new Error('音频后处理请求体 JSON 模板渲染后不是有效 JSON'); }
  const response = await request(endpoint, { method, headers: customHeaders, body: bodyText }, signal, fetcher);
  if (response?.bytes) {
    if (!(response.mime?.startsWith('audio/') || response.mime?.includes('octet-stream'))) {
      throw new Error('音频后处理接口未返回 JSON 或音频数据');
    }
    return { bytes: response.bytes, mime: response.mime.includes('octet-stream') ? (mime || 'audio/wav') : response.mime.split(';')[0] };
  }
  const extracted = extractAudioFromJson(response, config.responsePath);
  if (!extracted) throw new Error('音频后处理接口响应中未找到音频字段');
  return normalizeReturnedAudio(extracted, mime || 'audio/wav', signal, fetcher, { allowLocalHttp: true });
}
