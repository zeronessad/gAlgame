#!/usr/bin/env node
import http from 'node:http';
import https from 'node:https';
import { StringDecoder } from 'node:string_decoder';

const argv = process.argv.slice(2);
function readArg(flag) {
  const eq = argv.find(a => a.startsWith(`${flag}=`));
  if (eq) return eq.slice(flag.length + 1);
  const idx = argv.indexOf(flag);
  return idx >= 0 ? (argv[idx + 1] || '') : '';
}

const targetUrl = (readArg('--url') || process.env.GALGAME_MCP_URL || 'http://127.0.0.1:721/mcp').trim();
const authToken = (readArg('--token') || process.env.GALGAME_MCP_TOKEN || '').trim();
const parsedTarget = new URL(targetUrl);
const transport = parsedTarget.protocol === 'https:' ? https : http;

let sessionId = '';
let sseReq = null;
let stdinEnded = false;
let initPromise = null;
const inFlight = new Set();

function writeLine(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

function cleanupIfDone() {
  if (stdinEnded && inFlight.size === 0 && sseReq) {
    try { sseReq.destroy(); } catch {}
    sseReq = null;
  }
}

function openBackgroundSse() {
  if (sseReq || !sessionId || stdinEnded) return;
  const headers = {
    Accept: 'text/event-stream',
    'Mcp-Session-Id': sessionId
  };
  if (authToken) headers.Authorization = `Bearer ${authToken}`;
  const req = transport.request(parsedTarget, { method: 'GET', headers, agent: false }, res => {
    if (res.statusCode !== 200) {
      res.resume();
      return;
    }
    const dec = new StringDecoder('utf8');
    let buf = '';
    res.on('data', chunk => {
      buf += dec.write(chunk);
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (!data) continue;
        try { writeLine(JSON.parse(data)); } catch {}
      }
    });
    res.on('close', () => {
      if (sseReq === req) sseReq = null;
    });
  });
  req.on('error', () => {
    if (sseReq === req) sseReq = null;
  });
  req.end();
  sseReq = req;
}

function postJsonRpc(bodyText) {
  const headers = {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(bodyText),
    Accept: 'application/json, text/event-stream',
    Connection: 'close'
  };
  if (sessionId) headers['Mcp-Session-Id'] = sessionId;
  if (authToken) headers.Authorization = `Bearer ${authToken}`;

  return new Promise((resolve, reject) => {
    const req = transport.request(parsedTarget, { method: 'POST', headers, agent: false }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => {
        resolve({
          status: res.statusCode || 500,
          headers: res.headers,
          raw: Buffer.concat(chunks).toString('utf8')
        });
      });
    });
    req.on('error', reject);
    req.end(bodyText);
  });
}

async function forwardMessage(msg) {
  if (msg.method !== 'initialize' && initPromise) {
    try { await initPromise; } catch {}
  }
  try {
    const resp = await postJsonRpc(JSON.stringify(msg));
    const nextSid = resp.headers['mcp-session-id'];
    if (typeof nextSid === 'string' && nextSid) sessionId = nextSid;

    if (resp.status === 202 || resp.status === 204) return;
    if (resp.status < 200 || resp.status >= 300) {
      let errMsg = `HTTP ${resp.status}`;
      try {
        const parsed = JSON.parse(resp.raw);
        errMsg = parsed.error?.message || parsed.error || errMsg;
      } catch {}
      if (msg.id !== undefined) {
        writeLine({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: errMsg } });
      }
      return;
    }
    if (resp.raw.trim()) {
      const parsed = JSON.parse(resp.raw);
      writeLine(parsed);
      if (msg.method === 'initialize' && msg.params?.capabilities?.sampling && sessionId) {
        openBackgroundSse();
      }
    }
  } catch {
    if (msg?.id !== undefined) {
      writeLine({
        jsonrpc: '2.0',
        id: msg.id,
        error: {
          code: -32000,
          message: `无法连接到本地 gAlgame 服务（${targetUrl}），请先启动 npm start`
        }
      });
    }
  }
}

function handleLine(line) {
  const trimmed = line.trim();
  if (!trimmed) return;
  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    writeLine({ jsonrpc: '2.0', id: null, error: { code: -32700, message: '无效 JSON' } });
    return;
  }
  const job = forwardMessage(parsed).finally(() => {
    inFlight.delete(job);
    cleanupIfDone();
  });
  if (parsed.method === 'initialize') initPromise = job;
  inFlight.add(job);
}

const decoder = new StringDecoder('utf8');
let lineBuf = '';
process.stdin.on('data', chunk => {
  lineBuf += decoder.write(chunk);
  const lines = lineBuf.split(/\r?\n/);
  lineBuf = lines.pop() ?? '';
  for (const line of lines) handleLine(line);
});
process.stdin.on('end', () => {
  lineBuf += decoder.end();
  if (lineBuf.trim()) handleLine(lineBuf);
  stdinEnded = true;
  cleanupIfDone();
});
