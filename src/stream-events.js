// This reader is shared by the upstream adapters and the WebUI relay. Older
// WebViews have getReader() but no ReadableStream async iterator.
export const STREAM_LIMIT = 4 * 1024 * 1024;
export function checkStreamSize(bytes, limit = STREAM_LIMIT) {
  if (bytes > limit) throw new Error('流式响应内容过大（文本上限 4 MiB）');
}

async function* lines(reader, maxLine) {
  const decoder = new TextDecoder();
  let pending = '', bytes = 0, previousCR = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    let start = 0;
    for (let i = 0; i < value.length; i++) {
      const byte = value[i];
      if (previousCR && byte === 10) { previousCR = false; start = i + 1; continue; }
      previousCR = byte === 13;
      if (byte !== 10 && byte !== 13) continue;
      checkStreamSize(bytes + i - start, maxLine);
      yield pending + decoder.decode(value.subarray(start, i));
      pending = '';
      bytes = 0;
      start = i + 1;
    }
    if (start < value.length) {
      bytes += value.length - start;
      checkStreamSize(bytes, maxLine);
      pending += decoder.decode(value.subarray(start), {stream:true});
    }
  }
  pending += decoder.decode();
  if (pending) yield pending;
}

export async function* readJsonEvents(response, maxLine = STREAM_LIMIT, { rpc = false } = {}) {
  if (!response.body) throw new Error('服务未返回响应内容');
  const reader = response.body.getReader();
  const encoder = new TextEncoder();
  let event = '', partial = '', size = 0;
  try {
    for await (const line of lines(reader, maxLine)) {
      if (!line) {
        if (partial) throw new Error('流式响应数据不完整');
        event = '';
        continue;
      }
      if (line.startsWith('event:')) { event = line.slice(6).trim(); continue; }
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (!data) continue;
      if (data === '[DONE]' && !partial) return;
      // Some gateways omit blank separators. Dispatch each complete JSON value
      // immediately, retaining incomplete multi-line values only within the event.
      size += encoder.encode(data).byteLength;
      checkStreamSize(size, maxLine);
      partial += (partial ? '\n' : '') + data;
      let item;
      try { item = JSON.parse(partial); } catch { continue; }
      size = 0;
      partial = '';
      if (!item || typeof item !== 'object') throw new Error('流式响应格式无效');
      // RPC streams may interleave notifications and replies for other IDs.
      if (rpc) { yield item; continue; }
      const error = item.error || item.response?.error;
      if (event === 'error' || error || ['error','response.failed','response.incomplete'].includes(item.type)) {
        const message = error?.message || (typeof error === 'string' ? error : item.message);
        throw new Error(typeof message === 'string' && message.trim() ? message.slice(0,400) : '模型未完成本次生成');
      }
      yield item;
    }
    if (partial) throw new Error('流式响应数据不完整');
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
