// Isolated renderer smoke test for the files INSIDE the signed APK.
// Requires Node 22+ and Edge/Chromium. No real API calls, profiles or native device.
import { readZip } from '../../../杂项/Public/src/zip.js';
import { spawn } from 'node:child_process';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { once } from 'node:events';
import path from 'node:path';
import assert from 'node:assert/strict';

const base = path.resolve(import.meta.dirname, '../../dist');
const { version } = JSON.parse(await readFile(new URL('../../../package.json', import.meta.url)));
const comparePC = process.argv.includes('--compare-pc');
const input = process.argv.slice(2).find(arg => !arg.startsWith('--'));
const archive = await readZip(await readFile(input || path.join(base, 'gAlgame-' + version + '.apk')),
  { asMap:true, maxEntries:1000, maxBytes:128*1024*1024 });
const entries = [...archive].filter(([name]) => name.startsWith('assets/web/'));
const web = new Map(entries.map(([name, data]) => [name.slice(10), Buffer.from(data)]));
for (const [name, data] of web) {
  assert.match(name, /^\/(?:assets\/|src\/|plugins\/|index\.html$)/);
  assert(!name.includes('..') && !name.includes('\\'));
  assert.deepEqual(data, await readFile(path.resolve(import.meta.dirname, '../../../杂项/Public', '.' + name)), name);
}
if (comparePC) {
  const view = path.resolve(import.meta.dirname, '../../../PC端/dist/.stage/runtime/view');
  let shared = 0;
  for (const [name, data] of web) {
    if (name === '/src/android-bridge.js' || name === '/src/host-paths.js') continue;
    const desktop = await readFile(path.resolve(view, '.' + name));
    assert(data.equals(desktop), 'PC and Android resources differ: ' + name);
    shared++;
  }
  console.log(shared, 'shared files identical in the Windows staging folder and APK');
}
assert(web.has('/assets/bundled-fonts/google-sans-flex.woff2') && web.has('/assets/bundled-fonts/noto-serif-sc.woff2'));
const fonts = ['Noto Serif SC', 'Google Sans Flex'];
if (web.has('/assets/fonts/loli.ttf')) fonts.push('gAlgame Loli');
const tests = await readFile(new URL('./verify-ui.js', import.meta.url), 'utf8');
const gestures = await readFile(new URL('../../../杂项/Public/tests/canvas-gestures.js', import.meta.url), 'utf8');
const playback = await readFile(new URL('../../../杂项/Public/tests/playback-browser.js', import.meta.url), 'utf8');
const controls = (await Promise.all(['portrait-fixture.js','studio-browser.js'].map(name =>
  readFile(new URL('../../../杂项/Public/tests/' + name, import.meta.url),'utf8')))).join('\n');
const types = { '.css':'text/css', '.js':'text/javascript', '.html':'text/html', '.json':'application/json',
  '.svg':'image/svg+xml', '.woff2':'font/woff2', '.ttf':'font/ttf' };
const result = Promise.withResolvers();
let firstBoot = true;
const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (firstBoot && url.pathname === '/src/engine.js') {
    firstBoot = false;
    res.writeHead(503, {'cache-control':'no-store'});
    res.end();
    return;
  }
  const send = (mime, body) => {
    res.writeHead(200, {'content-type':mime+'; charset=utf-8', 'cache-control':'no-store'});
    res.end(body);
  };
  if (url.pathname === '/test') return send('text/html', '<!doctype html><iframe id="mobile" style="border:0" width="800" height="1140"></iframe><script>const bundledFonts=' + JSON.stringify(fonts) + ';' + tests + '</script>');
  if (url.pathname === '/index.html') return send('text/html', web.get('/index.html').toString().replace('<head>', '<head><script>window.AndroidBridge={getRuntimeInfo:()=>"android"};window.storeModule=()=>import("/src/store.js");window.timelineModule=()=>import("/src/story-timeline-canvas.js");window.faults=[];onerror=m=>faults.push(m);onunhandledrejection=e=>faults.push(String(e.reason));window.alert=m=>faults.push(m);' + gestures + playback + controls + '</script>'));
  if (url.pathname === '/result' && req.method==='POST') {
    let message = '';
    req.on('data', chunk => { message += chunk; });
    req.on('end', () => { res.end('ok'); result.resolve(JSON.parse(message)); });
    return;
  }
  if (web.has(url.pathname)) return send(types[path.extname(url.pathname)] || 'application/octet-stream', web.get(url.pathname));
  res.writeHead(404);
  res.end();
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const profile = await mkdtemp(path.join(base, '.renderer-'));
const browser = process.env.GALGAME_TEST_BROWSER || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const proc = spawn(browser, ['--headless=new','--no-first-run','--disable-background-networking','--disable-extensions',
  '--no-default-browser-check', '--disable-renderer-backgrounding', '--disable-background-timer-throttling',
  '--window-size=1500,1450', '--touch-events=enabled','--user-data-dir='+profile,
  'http://127.0.0.1:'+server.address().port+'/test'], { stdio:'ignore', windowsHide:true });
proc.once('error', result.reject);
proc.once('exit', code => result.reject(new Error('Renderer exited ' + code)));
const timer = setTimeout(() => result.reject(Error('Renderer timeout')), 85000);
try {
  const report = await result.promise;
  console.log(report);
  assert(!report.error && report.faults?.length === 0);
  console.log(web.size, 'APK resources, layout and input checks passed');
} finally {
  clearTimeout(timer);
  server.close();
  server.closeAllConnections();
  if (proc.pid && proc.exitCode === null) { const stopped = once(proc, 'exit'); proc.kill(); await stopped; }
  if (path.dirname(profile) === base && path.basename(profile).startsWith('.renderer-')) {
    await rm(profile, {recursive:true, force:true, maxRetries:16, retryDelay:180});
  }
}
