import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { packPluginZip } from '../src/plugins.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pluginDir = path.join(ROOT, 'plugins', 'galgame-unpacker');
const tools = 'bin/garbro-mod/';
const manifest = JSON.parse(await readFile(path.join(pluginDir, 'manifest.json'), 'utf8'));

// Ship only reviewed files. A developer's local tools and private files never
// become part of the plugin just because they share a directory with it.
export async function buildUnpackerPlugin() {
  const files = {};
  const sums = await readFile(path.join(pluginDir, tools, 'SHA256SUMS'), 'utf8');
  files[tools + 'SHA256SUMS'] = sums;
  for (const line of sums.trimEnd().split(/\r?\n/)) {
    const match = /^([0-9a-f]{64})  ((?:(?:GameData|x86|x64)\/)?[\w.-]+)$/.exec(line);
    if (!match || files[tools + match[2]]) throw new Error('GARbro 文件清单格式有误或条目重复');
    const [, expected, name] = match;
    const bytes = await readFile(path.join(pluginDir, tools, name));
    if (createHash('sha256').update(bytes).digest('hex') !== expected) {
      throw new Error('GARbro 文件校验失败：' + name);
    }
    files[tools + name] = bytes;
  }
  for (const name of ['GARbro.Console.exe', 'Image.Convert.exe', 'GameData/Formats.dat',
    'LICENSE', 'THIRD-PARTY-NOTICES.txt', 'WiX-3.10.1-DTF-source.zip']) {
    if (!files[tools + name]?.length) throw new Error('GARbro 缺少必要文件：' + name);
  }
  for (const name of ['README.md', ...manifest.bundleFiles]) {
    files[name] = await readFile(path.join(pluginDir, name));
  }
  return packPluginZip(manifest, files);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const zip = await buildUnpackerPlugin();
  const dir = path.join(ROOT, 'dist', 'plugins');
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, `${manifest.id}-v${manifest.version}.zip`);
  await writeFile(file, zip);
  console.log(`Packed unpacker plugin: ${file} (${(zip.length / 1048576).toFixed(1)} MB)`);
}
