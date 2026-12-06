import { listMcpTools } from '../../src/providers.js';

function externalServerInput(payload = {}) {
  const srv = payload.server || payload.config || payload;
  if (!srv || (!srv.url && !srv.baseUrl && !srv.command)) {
    throw new Error('请填写外部 MCP 服务地址 (url) 或启动命令 (command)');
  }
  return srv;
}

export async function handleMcpApi(req, res, { pathname, payload, json, signal, mcpBridge }) {
  if (pathname === '/api/mcp/status') {
    return json(res, 200, mcpBridge.getStatus());
  }
  if (pathname === '/api/mcp/config') {
    if ('token' in payload) mcpBridge.setAuthToken(payload.token || '');
    if (Array.isArray(payload.externalServers)) mcpBridge.setExternalServers(payload.externalServers);
    return json(res, 200, mcpBridge.getStatus());
  }
  if (pathname === '/api/mcp/cancel') {
    const cancelled = mcpBridge.cancelPendingTurn(payload.requestId, payload.reason || '已取消 MCP 对话任务');
    return json(res, 200, { cancelled, ...mcpBridge.getStatus() });
  }
  if (pathname === '/api/mcp/remote-tools') {
    return json(res, 200, { tools: await listMcpTools(payload.config, signal) });
  }
  if (pathname === '/api/mcp/external/list-tools') {
    const tools = await mcpBridge.listExternalServerTools(externalServerInput(payload), signal);
    return json(res, 200, { tools });
  }
  if (pathname === '/api/mcp/external/call-tool') {
    const result = await mcpBridge.callExternalServerTool(
      externalServerInput(payload),
      payload.toolName,
      payload.arguments || {},
      signal
    );
    return json(res, 200, { result });
  }
  if (pathname === '/api/mcp/external/context') {
    if (Array.isArray(payload.externalServers)) mcpBridge.setExternalServers(payload.externalServers);
    const collected = await mcpBridge.collectAutoContext(signal, Boolean(payload.forceRefresh));
    return json(res, 200, collected);
  }
  return false;
}
