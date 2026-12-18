import { once } from 'node:events';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// Packaging resolves dist/ relative to module URLs. Run the real server in a
// fresh source-only root so even a failed test cannot touch the user's files.
export async function withFileServer(fn) {
  const root = await mkdtemp(path.join(tmpdir(), 'galgame-files-'));
  try {
    for (const entry of ['package.json', 'server.mjs', 'local-config.mjs', 'src',
      'plugins/galgame-unpacker', 'plugins/mcp-manager', 'plugins/memory-services']) {
      const source = path.resolve(import.meta.dirname, '..', entry);
      await cp(source, path.join(root, entry), {
        recursive: true,
        filter: item => item === source || /\.(m?js)$/.test(item) || path.basename(item) === 'manifest.json'
      });
    }
    const { server, mcpBridge } = await import(pathToFileURL(path.join(root, 'server.mjs')));
    mcpBridge.setAuthToken('');
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      return await fn({ root, origin: 'http://127.0.0.1:' + server.address().port });
    } finally {
      mcpBridge.close();
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  }
}
