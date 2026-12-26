import { spawn } from 'node:child_process';

function extractToolText(result) {
  const parts = Array.isArray(result?.content)
    ? result.content.filter(item => item && typeof item.text === 'string').map(item => item.text)
    : [];
  const joined = parts.join('\n').trim();
  if (result?.isError) throw new Error(joined || 'Stdio MCP 工具返回错误');
  if (joined) return parts.join('\n');
  if (typeof result?.text === 'string' && result.text.trim()) return result.text;
  if (result?.structuredContent && typeof result.structuredContent === 'object') {
    return JSON.stringify(result.structuredContent);
  }
  return result ? JSON.stringify(result) : '';
}

async function runStdioRpc(server, requestFactory, signal) {
  const command = String(server?.command || '').trim();
  if (!command) throw new Error('Stdio MCP 缺少 command 启动命令');
  const args = Array.isArray(server?.args) ? server.args.map(a => String(a)) : [];
  const env = server?.env && typeof server.env === 'object' && !Array.isArray(server.env)
    ? Object.fromEntries(Object.entries(server.env).map(([k, v]) => [k, String(v ?? '')]))
    : {};
  const timeoutMs = Math.min(120, Math.max(5, Number(server?.mcpTimeout || server?.timeout) || 20)) * 1000;

  return new Promise((resolve, reject) => {
    let settled = false;
    let stderrText = '';
    let stdoutBuf = '';
    let child = null;
    const pending = new Map();

    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener?.('abort', onAbort);
      try { child?.kill(); } catch {}
      if (err) reject(err);
      else resolve(value);
    };

    const onAbort = () => finish(new Error('Stdio MCP 调用已取消'));
    if (signal?.aborted) return finish(new Error('Stdio MCP 调用已取消'));
    signal?.addEventListener?.('abort', onAbort, { once: true });

    const timer = setTimeout(() => {
      const hint = stderrText.trim() ? ` (${stderrText.trim().slice(0, 240)})` : '';
      finish(new Error(`MCP error -32001: Request timed out after ${Math.round(timeoutMs / 1000)}s${hint}`));
    }, timeoutMs);

    try {
      child = spawn(command, args, {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
        env: { ...process.env, ...env }
      });
    } catch (err) {
      return finish(new Error(`Stdio 启动失败：${err?.message || command}`));
    }

    child.stderr?.on('data', chunk => {
      if (stderrText.length < 4096) stderrText += chunk.toString('utf8');
    });

    const failClosed = reason => {
      const detail = stderrText.trim() ? ` (${stderrText.trim().slice(0, 280)})` : (reason ? ` (${reason})` : '');
      finish(new Error(`MCP error -32000: Connection closed${detail}`));
    };

    child.on('error', err => failClosed(err?.message));
    child.on('exit', (code, sig) => {
      if (!settled) failClosed(sig ? `signal ${sig}` : `exit ${code}`);
    });

    const sendMsg = obj => {
      if (!child.stdin || child.stdin.destroyed) return;
      child.stdin.write(`${JSON.stringify(obj)}\n`);
    };

    const sendRpc = (id, method, params = {}) => new Promise((res, rej) => {
      pending.set(id, { res, rej });
      sendMsg({ jsonrpc: '2.0', id, method, params });
    });

    child.stdout?.on('data', chunk => {
      stdoutBuf += chunk.toString('utf8');
      const lines = stdoutBuf.split(/\r?\n/);
      stdoutBuf = lines.pop() ?? '';
      for (const raw of lines) {
        const line = raw.trim();
        if (!line) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        if (msg && typeof msg === 'object' && msg.id != null && pending.has(msg.id)) {
          const h = pending.get(msg.id);
          pending.delete(msg.id);
          if (msg.error) h.rej(new Error(`MCP error ${msg.error.code ?? -32000}: ${msg.error.message || '调用失败'}`));
          else h.res(msg.result);
        }
      }
    });

    (async () => {
      try {
        await sendRpc(1, 'initialize', {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: { name: 'galgame', version: '1.0.0' }
        });
        sendMsg({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} });
        const result = await requestFactory(sendRpc);
        finish(null, result);
      } catch (err) {
        finish(err);
      }
    })();
  });
}

export async function listStdioMcpTools(server, signal) {
  const result = await runStdioRpc(server, sendRpc => sendRpc(2, 'tools/list', {}), signal);
  const tools = Array.isArray(result?.tools) ? result.tools : [];
  return tools
    .map(t => ({
      name: String(t?.name || '').trim(),
      description: String(t?.description || ''),
      inputSchema: t?.inputSchema && typeof t.inputSchema === 'object' ? t.inputSchema : null
    }))
    .filter(t => t.name);
}

export async function callStdioMcpTool(server, toolName, args = {}, signal) {
  const name = String(toolName || '').trim();
  if (!name) throw new Error('请填写要调用的 MCP 工具名称');
  const result = await runStdioRpc(
    server,
    sendRpc => sendRpc(2, 'tools/call', { name, arguments: args && typeof args === 'object' ? args : {} }),
    signal
  );
  return extractToolText(result);
}
