import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { server, PORT } from './service-core.mjs';
export { server, mcpBridge } from './service-core.mjs';

const displayPort = PORT === 721 ? '0721' : String(PORT);
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--web-dev')) {
    server.listen(PORT, '127.0.0.1', () => console.log(`gAlgame development server http://127.0.0.1:${displayPort}`));
  } else {
    await import('./desktop/start-installed.mjs');
  }
}
