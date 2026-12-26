// Private desktop API. The shell serves application resources directly; HTTP never serves pages.
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { server, mcpBridge } from './service-core.mjs';
const origin = 'https://galgame.invalid';
const secret = randomBytes(32).toString('hex');
const [handle] = server.listeners('request');
server.off('request', handle);
server.on('request', (req, res) => {
  const host = '127.0.0.1:' + server.address().port;
  function deny(code) { res.writeHead(code, { 'Cache-Control': 'no-store' }); res.end(); }
  if (req.headers.host !== host && req.headers.host !== 'localhost:' + server.address().port) return deny(403);
  if (req.url === '/mcp') return handle(req, res);
  if (!/^\/api\/[a-z0-9/-]+$/.test(req.url.split('?')[0])) return deny(404);
  if (req.headers.origin !== origin) return deny(403);
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Expose-Headers', 'X-Import-Log, X-Saved-Zip-Path, Content-Disposition');
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Headers', 'content-type, x-galgame-config, x-galgame-session');
    res.setHeader('Access-Control-Allow-Methods', 'POST, GET');
    res.setHeader('Access-Control-Max-Age', '600');
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
    res.writeHead(204); res.end(); return;
  }
  if (req.headers['x-galgame-session'] !== secret) return deny(403);
  delete req.headers['x-galgame-session'];
  // Translate only authenticated shell requests to the shared same-origin handlers.
  req.headers.origin = 'http://' + req.headers.host;
  req.headers['sec-fetch-site'] = 'same-origin';
  return handle(req, res);
});
process.stdin.resume();
process.stdin.on('end', () => {
  mcpBridge.close();
  server.close();
  server.closeAllConnections();
  process.exit(0);
});
async function bind(port) {
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
}
try { await bind(721); }
catch (error) {
  if (!['EADDRINUSE', 'EACCES'].includes(error.code)) throw error;
  await bind(0);
}
// stdout is an anonymous pipe to the launching process, never a log.
process.stdout.write(server.address().port + ':' + secret + '\n');
