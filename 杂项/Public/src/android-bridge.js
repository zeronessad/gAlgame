// Standalone Android APK bridge: routes provider requests through the local loopback HTTP relay
// so all OpenAI / Anthropic / Gemini / SDXL / TTS providers and SSE streams run CORS-free on-device.
import { listModels, generateText, streamText, generateImages, processImageExternal, generateSpeech, enrollVoice, processAudioExternal,
  generateEmbeddings, evaluateDecision, listMcpTools, callMcpTool } from './providers.js';
import { signalWithTimeout } from './request-signal.js';

export async function androidProxyFetch(url, options = {}) {
  const method = (options.method || 'GET').toUpperCase();
  const hdrs = {};
  if (options.headers) {
    if (options.headers instanceof Headers) {
      options.headers.forEach((v, k) => { hdrs[k] = v; });
    } else if (Array.isArray(options.headers)) {
      for (const [k, v] of options.headers) hdrs[k] = v;
    } else {
      Object.assign(hdrs, options.headers);
    }
  }

  const rawBody = method === 'GET' || method === 'HEAD' ? undefined : options.body;
  const form = typeof FormData !== 'undefined' && rawBody instanceof FormData;
  const id = crypto.randomUUID();
  const proxyHeaders = {
    'X-Proxy-Id': id,
    'X-Proxy-Url': new URL(String(url)).href,
    'X-Proxy-Method': method
  };
  for (const [key, value] of Object.entries(hdrs)) {
    if (form && key.toLowerCase() === 'content-type') continue;
    proxyHeaders['X-Galgame-Header-' + key] = encodeURIComponent(value);
  }

  const signal = options.signal;
  let active = true;
  const release = () => {
    active = false;
    signal?.removeEventListener('abort', cancel);
  };
  const cancel = () => {
    if (!active) return;
    release();
    globalThis.AndroidBridge?.cancelProxy?.(id);
  };
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    // A fetch resolves at the headers. Keep the native request cancellable
    // until the caller consumes or abandons the response, including stalled SSE.
    const response = await fetch('/api/android-proxy', {
      method: 'POST', headers: proxyHeaders, body: rawBody, signal
    });
    if (!response.body || !globalThis.AndroidBridge?.cancelProxy) {
      release();
      return response;
    }
    const reader = response.body.getReader();
    const body = new ReadableStream({
      async pull(controller) {
        try {
          const { done, value } = await reader.read();
          if (!done) return controller.enqueue(value);
          release();
          controller.close();
        } catch (error) {
          cancel();
          controller.error(error);
        }
      },
      cancel(reason) {
        cancel();
        return reader.cancel(reason);
      }
    });
    return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
  } catch (error) {
    cancel();
    throw error;
  }
}

function httpMcpConfig(server = {}) {
  if (server.type === 'stdio' || server.command && !(server.url || server.baseUrl)) {
    throw new Error('Android 支持通过 HTTP(S) 连接外部 MCP 服务');
  }
  return { ...server, baseUrl: server.url || server.baseUrl };
}

async function collectMcpContext(servers, signal) {
  const work = [];
  for (const server of servers || []) {
    if (!server.enabled || !server.autoContext || server.type === 'stdio') continue;
    for (const tool of server.contextTools || []) {
      if (tool.enabled && tool.toolName && !server.disabledTools?.includes(tool.toolName)) work.push({ server, tool });
      if (work.length >= 6) break;
    }
    if (work.length >= 6) break;
  }
  if (!work.length) return { context: '', items: [] };
  const requestSignal = signalWithTimeout(signal, 5000);
  const results = await Promise.allSettled(work.map(async ({ server, tool }) => {
    const result = await callMcpTool(httpMcpConfig(server), tool.toolName, tool.args, requestSignal, androidProxyFetch);
    return { serverName: server.name, label: tool.label || tool.toolName, text: String(result || '').trim().slice(0, 1200) };
  }));
  signal?.throwIfAborted();
  const items = results.flatMap(result => result.status === 'fulfilled' && result.value.text ? [result.value] : []);
  const context = items.length ? '[实时外部环境参考]\n' + items.map(item =>
    `- ${item.serverName} / ${item.label}: ${item.text}`).join('\n') : '';
  return { context, items };
}

async function androidChatMessages(payload, signal) {
  const { context } = await collectMcpContext(payload.externalMcpServers, signal);
  if (!context) return payload.messages;
  const index = payload.messages.findIndex(message => message.role !== 'system');
  const messages = [...payload.messages];
  messages.splice(index < 0 ? messages.length : index, 0, { role: 'system', content: context });
  return messages;
}

export async function androidApiCall(path, payload, signal) {
  if (path === 'models') return listModels(payload.config, signal, androidProxyFetch);
  if (path === 'mcp/external/list-tools') {
    const config = httpMcpConfig(payload.server);
    const timeoutMs = Math.min(120, Math.max(5, Number(config.mcpTimeout) || 15)) * 1000;
    return { tools: await listMcpTools(config, signalWithTimeout(signal, timeoutMs), androidProxyFetch) };
  }
  if (path === 'mcp/external/call-tool') {
    return { result: await callMcpTool(httpMcpConfig(payload.server), payload.toolName, payload.arguments, signal, androidProxyFetch) };
  }
  if (path === 'mcp/external/context') return collectMcpContext(payload.externalServers, signal);
  if (path === 'memory-services/embeddings') return generateEmbeddings(payload.config, payload.input, signal, androidProxyFetch);
  if (path === 'memory-services/decision') return evaluateDecision(payload.config, payload.state, payload.questions, signal, androidProxyFetch);
  if (path === 'chat' || path === 'prompt') {
    const messages = path === 'chat' ? await androidChatMessages(payload, signal) : payload.messages;
    const text = await generateText(payload.config, messages, payload.options, signal, androidProxyFetch);
    return { text };
  }
  if (path === 'image') {
    const images = await generateImages(payload.config, payload.prompt, payload.references, signal, androidProxyFetch);
    return { image: images[0], images };
  }
  if (path === 'image-process') {
    const image = await processImageExternal(payload.config, payload.image, signal, androidProxyFetch);
    return { image };
  }
  if (path === 'voice-enroll') return enrollVoice(payload, signal, androidProxyFetch);
  if (path === 'tts') {
    const audio = await generateSpeech(payload.config, payload.text, signal, androidProxyFetch);
    return new Blob([audio.bytes], { type: audio.mime });
  }
  if (path === 'tts-process') {
    const audio = await processAudioExternal(payload.config, payload.audio, payload.mime, signal, androidProxyFetch);
    return new Blob([audio.bytes], { type: audio.mime });
  }
  throw new Error(`不支持的本地接口：${path}`);
}

export async function androidStreamChat(payload, signal, onPartial) {
  let accum = '';
  const text = await streamText(
    payload.config,
    await androidChatMessages(payload, signal),
    payload.options,
    signal,
    delta => {
      accum += delta;
      onPartial(accum);
    },
    androidProxyFetch
  );
  return text || accum;
}
