import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { packPluginZip } from '../src/plugins.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const source = path.join(root, 'plugins', 'memory-services');
const manifest = JSON.parse(await readFile(path.join(source, 'manifest.json'), 'utf8'));
const files = Object.fromEntries(await Promise.all(manifest.bundleFiles.map(async name => [
  name, await readFile(path.join(source, name))
])));
const output = path.join(root, 'dist', 'plugins', `${manifest.id}-v${manifest.version}.zip`);
await mkdir(path.dirname(output), { recursive: true });
await writeFile(output, await packPluginZip(manifest, files));
console.log(output);
