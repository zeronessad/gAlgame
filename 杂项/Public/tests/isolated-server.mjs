import { once } from 'node:events';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// Packaging resolves dist/ relative to module URLs. Run the real server in a
// fresh source-only root so even a failed test cannot touch the user's files.
export async function withFileServer(fn) {
  const workspace = await mkdtemp(path.join(tmpdir(), 'galgame-files-'));
  const root = path.join(workspace, "杂项/Public");
  try {
    for (const entry of ['package.json', 'PC端/src/server.mjs', 'PC端/src/local-config.mjs',
      'PC端/src/service-core.mjs', 'PC端/src/service-paths.mjs', '杂项/Public/src',
      '杂项/Public/plugins/galgame-unpacker', '杂项/Public/plugins/mcp-manager', '杂项/Public/plugins/memory-services']) {
      const source = path.resolve(import.meta.dirname, '../../..', entry);
      await cp(source, path.join(workspace, entry), {
        recursive: true,
        filter: item => item === source || /\.(m?js)$/.test(item) || path.basename(item) === 'manifest.json'
      });
    }
    const { server, mcpBridge } = await import(pathToFileURL(path.join(workspace, 'PC端/src/server.mjs')));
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
    await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
  }
}
