// Assemble only the reviewed, redistributable file set. Never traverse a user's config or dist.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
const pc = path.resolve(import.meta.dirname, '..');
const root = path.dirname(pc);
const pub = path.join(root, '杂项/Public');
const dest = path.join(pc, 'dist/.stage');
const source = path.join(pc, 'src');
const output = target => path.join(dest, target);
function copy(src, target) {
  fs.mkdirSync(path.dirname(output(target)), {recursive:true});
  fs.copyFileSync(src, output(target));
}
const shared = (name) => copy(path.join(pub, name), 'runtime/view/' + name);
for (const name of ['LICENSE']) copy(path.join(root, name), 'runtime/licenses/'+name);
const {version} = JSON.parse(fs.readFileSync(path.join(root,'package.json')));
fs.writeFileSync(output('runtime/package.json'), JSON.stringify({type:'module',version,private:true}));
for (const name of ['local-config.mjs','mcp-server.mjs','service-core.mjs','desktop/service-paths.mjs','desktop/bootstrap.js','desktop/desktop.mjs'])
  copy(path.join(source,name), 'runtime/service/'+path.basename(name));
shared('index.html');
for (const f of fs.readdirSync(path.join(pub,'src'))) if (/^[a-z0-9-]+\.(?:js|mjs|css)$/.test(f) && !['android-bridge.js', 'host-paths.js'].includes(f)) shared('src/'+f);
shared('assets/third-party-notices.txt');
for (const font of ['google-sans-flex','noto-serif-sc']) {
  shared('assets/bundled-fonts/'+font+'.woff2');
  shared('assets/bundled-fonts/'+font+'-OFL.txt');
}
if (process.argv.includes('--local-font')) shared('assets/fonts/loli.ttf');
for (const plugin of ['galgame-unpacker','memory-services','mcp-manager']) {
  const dir = 'plugins/'+plugin+'/';
  for (const f of fs.readdirSync(path.join(pub,dir)))
    if (/^(?:manifest\.json|README\.md|[a-z0-9-]+\.m?js)$/.test(f)) shared(dir+f);
}
const gar = path.join(pub, 'plugins/galgame-unpacker/bin/garbro-mod');
copy(path.join(gar,'SHA256SUMS'),'GARbro-Mod/SHA256SUMS');
for (const row of fs.readFileSync(path.join(gar,'SHA256SUMS'),'utf8').trimEnd().split(/\r?\n/)) {
  const parts = /^([a-f0-9]{64})  ((?:(?:GameData|x86|x64)\/)?[\w.-]+)$/.exec(row);
  if (!parts || parts[2].includes('..')) throw Error('Invalid GARbro manifest');
  const file = path.join(gar,parts[2]);
  if (createHash('sha256').update(fs.readFileSync(file)).digest('hex') !== parts[1]) throw Error('GARbro mismatch: '+file);
  copy(file,'GARbro-Mod/'+parts[2]);
}
copy(path.join(source,'desktop/host-paths.js'), 'runtime/view/src/host-paths.js');
copy(path.join(source,'desktop/files.js'), 'runtime/view/src/desktop-files.js');
