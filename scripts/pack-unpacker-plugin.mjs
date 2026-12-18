import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { packPluginZip } from '../src/plugins.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pluginDir = path.join(ROOT, 'plugins', 'galgame-unpacker');
const manifest = JSON.parse(await readFile(path.join(pluginDir, 'manifest.json'), 'utf8'));
const IGNORED = new Set(['.DS_Store', 'Thumbs.db', 'manifest.json']);

async function walk(dir, prefix = '') {
  const out = [];
  for (const entry of await readdir(path.join(dir, prefix), { withFileTypes: true })) {
    if (IGNORED.has(entry.name)) continue;
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...await walk(dir, rel));
    else if (entry.isFile()) out.push(rel);
  }
  return out;
}

// bin/ (GARbro-Mod) is bundled on purpose: the .zip is the only distribution channel for it,
// because plugins/galgame-unpacker/bin is gitignored. Installing that .zip restores manifest
// capabilities only; the executables must be placed under plugins/ by hand.
const extraFiles = {};
let totalBytes = 0;
for (const rel of (await walk(pluginDir)).sort()) {
  const bytes = await readFile(path.join(pluginDir, rel));
  extraFiles[rel] = bytes;
  totalBytes += bytes.length;
}

const zipBytes = await packPluginZip(manifest, extraFiles);
const outDir = path.join(ROOT, 'dist', 'plugins');
await mkdir(outDir, { recursive: true });
const outFile = path.join(outDir, `${manifest.id}-v${manifest.version}.zip`);
await writeFile(outFile, zipBytes);
const mb = n => (n / 1048576).toFixed(1);
console.log(`Packed unpacker plugin: ${outFile} (${mb(zipBytes.length)} MB zip, ${mb(totalBytes)} MB raw, ${Object.keys(extraFiles).length + 1} files)`);
