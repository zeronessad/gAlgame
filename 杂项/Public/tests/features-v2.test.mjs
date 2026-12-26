import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { createZip, readZip } from '../src/zip.js';
import { PLUGIN_SCHEMA, packPluginZip, unpackPluginZip, collectActivePluginCapabilities, validatePluginManifest, pluginInstallNotices } from '../src/plugins.js';
import { importStoryFiles } from '../src/story-import.js';
import { initialState, clone, validateCharacter, validateSubWorld, subWorldMatchesMainWorld, resolveCharacterSprite, collectActiveWorldEntries, buildMessages, extractPartialTurn, estimateAutoReadMs } from '../src/engine.js';
import { characterFixture, secondCharacter } from './workspace-fixtures.mjs';
import { server } from '../../../PC端/src/server.mjs';
import { buildUnpackerPlugin } from '../scripts/pack-unpacker-plugin.mjs';

const TEST_PLUGINS = [
  {
    schema: PLUGIN_SCHEMA,
    id: 'test-hud-plugin',
    name: '测试仪表盘插件',
    version: '1.0.0',
    author: 'Tester',
    description: '测试提示词钩子与组件打包',
    enabled: true,
    promptHooks: [{ id: 'h1', name: '氛围引导', position: 'system', content: '保持细腻的场景与动作刻画。' }],
    widgets: [{ id: 'w1', title: '状态卡', html: '<div>HUD</div>' }],
    stageActions: [{ id: 'a1', label: '观察', prompt: '仔细观察周围环境。' }],
    regexScripts: [],
    themes: [],
    subWorlds: [],
    characters: []
  },
  {
    schema: PLUGIN_SCHEMA,
    id: 'test-theme-plugin',
    name: '测试主题与正则插件',
    version: '1.0.0',
    author: 'Tester',
    description: '测试多主题、正则与行动打包',
    enabled: true,
    promptHooks: [{ id: 'h2', name: '镜头感', position: 'system', content: '增强光影细节。' }],
    widgets: [],
    stageActions: [{ id: 'a2', label: '环顾', prompt: '环顾四周。' }],
    regexScripts: [{ id: 'r1', scriptName: '折叠独白', findRegex: '/<think>([\\s\\S]*?)<\\/think>/gi', replaceString: '<details>$1</details>', placement: [2], disabled: false }],
    themes: [
      { name: '测试夜色', accent: '#60a5fa', ground: '#0b101b', surface: '#131b2c', ink: '#ecf2ff', dialogue: '#131b2c', dialogueInk: '#ecf2ff', opacity: 92, radius: 18, fontSize: 17, fontFamily: 'serif', textSpeed: 22, dark: true },
      { name: '测试晨光', accent: '#3b7a57', ground: '#f6f7f4', surface: '#ffffff', ink: '#1d241f', dialogue: '#fdfef9', dialogueInk: '#1d241f', opacity: 94, radius: 18, fontSize: 17, fontFamily: 'serif', textSpeed: 24, dark: false }
    ],
    subWorlds: [],
    characters: []
  }
];

test('ZIP encoder/decoder roundtrips UTF-8 Chinese filenames with deflate compression and rejects path traversal', async () => {
  const payload = {
    'manifest.json': JSON.stringify({ name: '中文插件测试', version: '1.0.0' }, null, 2),
    'widgets/状态面板.html': '<div>' + '视觉小说前端组件测试内容 '.repeat(20) + '</div>'
  };
  const zipped = await createZip(payload, { compress: true });
  const unzipped = await readZip(zipped);
  const dec = new TextDecoder('utf-8');
  assert.equal(dec.decode(unzipped['manifest.json']), payload['manifest.json']);
  assert.equal(dec.decode(unzipped['widgets/状态面板.html']), payload['widgets/状态面板.html']);

  await assert.rejects(() => createZip({ '../evil.txt': 'nope' }));
});

test('Everything-is-a-Plugin pack/unpack .zip roundtrips hooks, widgets, stageActions, regexScripts and themes', async () => {
  for (const sample of TEST_PLUGINS) {
    const zipBytes = await packPluginZip(sample);
    const unpacked = await unpackPluginZip(zipBytes);
    assert.equal(unpacked.id, sample.id);
    assert.equal(unpacked.name, sample.name);
    assert.equal(unpacked.promptHooks.length, sample.promptHooks.length);
    assert.equal(unpacked.widgets.length, sample.widgets.length);
    assert.equal(unpacked.stageActions.length, sample.stageActions.length);
    assert.equal(unpacked.regexScripts.length, sample.regexScripts.length);
    assert.equal(unpacked.themes.length, sample.themes.length);
  }

  const disabledCopy = TEST_PLUGINS.map(p => ({ ...clone(p), enabled: false }));
  const disabledCaps = collectActivePluginCapabilities(disabledCopy);
  assert.equal(disabledCaps.widgets.length, 0);
  assert.equal(disabledCaps.themes.length, 0);
  assert.equal(disabledCaps.promptHooks.length, 0);

  const enabledCaps = collectActivePluginCapabilities(TEST_PLUGINS);
  assert.equal(enabledCaps.widgets.length, 1);
  assert.equal(enabledCaps.themes.length, 2);
  assert.equal(enabledCaps.stageActions.length, 2);
});

test('Visual Novel partial JSON stream extractor reveals live dialogue without leaking JSON syntax', () => {
  const chunks = [
    '{"speaker":"苍井 ',
    '汐那","mood":"微笑","action":"递出棱镜","text":"门外的雨',
    '渐渐停了。\\n「你愿意',
    '看一看吗？」","choices":[{"text":"接过"}]}'
  ];
  let buf = '';
  buf += chunks[0];
  assert.equal(extractPartialTurn(buf).speaker, '苍井 ');
  assert.equal(extractPartialTurn(buf).text, null);

  buf += chunks[1];
  const p2 = extractPartialTurn(buf);
  assert.equal(p2.speaker, '苍井 汐那');
  assert.equal(p2.mood, '微笑');
  assert.equal(p2.action, '递出棱镜');
  assert.equal(p2.text, '门外的雨');

  buf += chunks[2];
  assert.equal(extractPartialTurn(buf).text, '门外的雨渐渐停了。\n「你愿意');

  buf += chunks[3];
  assert.equal(extractPartialTurn(buf).text, '门外的雨渐渐停了。\n「你愿意看一看吗？」');
});

test('Character expression and action sprite variants resolve by manual override, action tags, expression tags, and default fallback', () => {
  const c = validateCharacter({
    name: '苍井 汐那',
    portrait: 'data:image/png;base64,DEFAULT',
    expressions: [
      { id: 'exp-smile', name: '微笑', tags: ['开心', '温柔'], image: 'data:image/png;base64,SMILE' },
      { id: 'exp-alert', name: '警惕', tags: ['严肃', '防备'], image: 'data:image/png;base64,ALERT' }
    ],
    actions: [
      { id: 'act-prism', name: '举起棱镜', tags: ['递出', '蓝玻璃'], image: 'data:image/png;base64,PRISM' }
    ]
  });

  // 1. Manual override wins
  assert.equal(resolveCharacterSprite(c, { mood: '微笑', manualVariantId: 'exp-alert' }).src, 'data:image/png;base64,ALERT');
  // 2. Action tag beats expression
  assert.equal(resolveCharacterSprite(c, { mood: '微笑', action: '递出' }).src, 'data:image/png;base64,PRISM');
  // 3. Expression custom tag matches mood
  assert.equal(resolveCharacterSprite(c, { mood: '温柔' }).src, 'data:image/png;base64,SMILE');
  // 4. Fallback to default portrait
  assert.equal(resolveCharacterSprite(c, { mood: '困倦' }).src, 'data:image/png;base64,DEFAULT');
});

test('Main world applies globally while sub-worlds load only for bound characters, with recursive entry scanning and plugin hooks', () => {
  const sena = clone(characterFixture);
  const wanning = clone(secondCharacter);
  const state = initialState();
  state.world = {
    schema: 'yume/1',
    type: 'world',
    name: '测试主世界',
    background: '主世界背景',
    entries: [
      { id: 'main-1', name: '主世界法则', keys: ['法则'], content: '主世界包含秘密编号「白鸦」。', alwaysOn: false },
      { id: 'main-2', name: '递归条目白鸦', keys: ['白鸦'], content: '被主世界条目递归触发的深层设定。', alwaysOn: false }
    ],
    initialFlags: { bond: 0 },
    endings: []
  };
  state.subWorlds = [
    validateSubWorld({
      id: 'sub-sena',
      name: '汐那专属子世界书',
      description: '仅汐那登场时生效',
      enabled: true,
      boundCharacterIds: [sena.id],
      entries: [
        { id: 's-1', name: '汐那秘密', keys: ['密码'], content: '汐那随身携带旧隧道密码本。', alwaysOn: true }
      ]
    })
  ];

  // When only wanning is present -> main recursive works, sena sub-world does NOT load
  state.characters = [wanning];
  const entriesWanning = collectActiveWorldEntries(state, '告诉我关于法则的事');
  assert.ok(entriesWanning.some(e => e.id === 'main-1'));
  assert.ok(entriesWanning.some(e => e.id === 'main-2'), 'Expected recursive trigger on main-2');
  assert.ok(!entriesWanning.some(e => e.id === 's-1'), 'Sub-world bound to sena should not load for wanning');

  // When sena is present -> sena sub-world loads + plugin hooks inject into buildMessages
  state.characters = [wanning, sena];
  const entriesBoth = collectActiveWorldEntries(state, '你好');
  assert.ok(entriesBoth.some(e => e.id === 's-1'), 'Sub-world bound to sena must load when sena is active');

  const caps = collectActivePluginCapabilities(TEST_PLUGINS);
  const msgs = buildMessages(state, '你好', caps);
  assert.match(msgs[0].content, /插件扩展指令/);
  assert.match(msgs[0].content, /汐那随身携带旧隧道密码本/);
});

test('Sub-World inherits parent Main World, isolates across other worlds, and overrides same-name parent entries', () => {
  const sena = clone(characterFixture);
  const state = initialState();
  state.characters = [sena];
  state.world = {
    schema: 'yume/1',
    type: 'world',
    id: 'world-rain-city',
    name: '第七夜雨停之时',
    background: '主世界背景',
    entries: [
      { id: 'm-1', name: '雾汐区治安规则', keys: ['治安'], content: '主世界默认治安规则。', alwaysOn: true },
      { id: 'm-2', name: '穹顶档案馆', keys: ['档案'], content: '穹顶档案馆藏有记忆棱镜清单。', alwaysOn: false }
    ],
    initialFlags: { trust: 0 },
    endings: []
  };
  state.subWorlds = [
    validateSubWorld({
      id: 'sw-rain-child',
      name: '雾汐区地下分部',
      parentWorldId: 'world-rain-city',
      parentWorldName: '第七夜雨停之时',
      enabled: true,
      boundCharacterIds: [], // inherits Main World for all characters
      entries: [
        { id: 'c-override', name: '雾汐区治安规则', keys: ['治安'], content: '子世界覆写：雨夜宵禁后由地下分部接管。', alwaysOn: true },
        { id: 'c-extra', name: '地下通道', keys: ['通道'], content: '通往穹顶档案馆的密道需要验证档案编号。', alwaysOn: false }
      ]
    }),
    validateSubWorld({
      id: 'sw-other-world',
      name: '蒸汽歌剧密室',
      parentWorldId: 'world-clockwork-opera',
      parentWorldName: '黄金发条与第零幕咏叹',
      enabled: true,
      boundCharacterIds: [],
      entries: [
        { id: 'other-1', name: '歌剧密室', keys: ['密室'], content: '绝不该在雨城加载的内容。', alwaysOn: true }
      ]
    })
  ];

  assert.equal(subWorldMatchesMainWorld(state.subWorlds[0], state.world), true);
  assert.equal(subWorldMatchesMainWorld(state.subWorlds[1], state.world), false);

  const entries = collectActiveWorldEntries(state, '带我去通道看看');
  // Child overrides same-name parent entry cleanly
  const rules = entries.filter(e => e.name === '雾汐区治安规则');
  assert.equal(rules.length, 1);
  assert.match(rules[0].content, /子世界覆写/);
  // Child entry triggers inherited parent entry recursively via keyword 「档案」
  assert.ok(entries.some(e => e.id === 'c-extra'), 'Child entry should activate under matching parent world');
  assert.ok(entries.some(e => e.id === 'm-2'), 'Inherited parent entry should recursively trigger from child entry');
  // Sub-world belonging to a different Main World must NOT leak in
  assert.ok(!entries.some(e => e.id === 'other-1'), 'Sub-world inheriting a different Main World must not load');
});

test('personal and unit world views override shared entries only for their audience', () => {
  const state = initialState();
  state.characters = [
    { id: 'a', name: 'A', unitIds: ['watch'] },
    { id: 'b', name: 'B', unitIds: ['watch'] },
    { id: 'c', name: 'C', unitIds: ['other'] }
  ];
  state.worldUnits = [{ id: 'watch', name: 'Watch', type: 'organization' }];
  const fact = (name, content) => ({ name, content, keys: [], alwaysOn: true });
  state.world.entries = [fact('Gate', 'Public account')];
  state.subWorlds = [
    validateSubWorld({ name: 'Unit book', boundUnitIds: ['watch', 'reserve'], entries: [fact('Gate', 'Unit account')] }),
    validateSubWorld({ name: 'Personal book', boundCharacterIds: ['a'], entries: [fact('Gate', 'Personal account with secret word')] }),
    validateSubWorld({ name: 'Other book', boundCharacterIds: ['c'], entries: [{ name: 'Private', keys: ['secret word'], content: 'Must not leak' }] })
  ];
  const entries = collectActiveWorldEntries(state, '', [], true);
  assert.deepEqual(entries.map(e => [e.source, e.appliesTo]), [
    ['Personal book', ['A']], ['Unit book', ['B']], ['主世界', ['C']]
  ]);
  assert.match(buildMessages(state, 'Hello')[0].content, /"affiliations":\["Watch"\]/);
  state.characters = [state.characters[1]];
  state.story.mode = 'chat';
  assert.deepEqual(collectActiveWorldEntries(state).map(e => e.content), ['Unit account']);
  assert.match(buildMessages(state, 'Hello')[0].content, /直接回应玩家/);
});

test('Auto-read duration scales smoothly by character count and respects min/max bounds', () => {
  const shortLine = estimateAutoReadMs('你好。');
  const medLine = estimateAutoReadMs('门外雨声太大，她的风衣下摆不断往下滴水。她将一枚裂成三瓣的蓝玻璃棱镜推到你的台灯下。');
  const hugeLine = estimateAutoReadMs('这是一段非常长的叙述文本。'.repeat(40));

  assert.ok(shortLine.ms >= 2500 && shortLine.ms < medLine.ms);
  assert.ok(medLine.charCount >= 35 && medLine.ms > 7000 && medLine.ms < 16000);
  assert.equal(hugeLine.ms, 26000);
});

test('HTTP /api/chat/stream relays OpenAI SSE chunks as incremental visual-novel stream events', async () => {
  const mockUpstream = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
    const pieces = ['{"speaker":"汐那",', '"mood":"微笑",', '"text":"雨停了。"}'];
    for (const p of pieces) {
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: p } }] })}\n\n`);
    }
    res.write('data: [DONE]\n\n');
    res.end();
  });

  await new Promise(r => mockUpstream.listen(0, '127.0.0.1', r));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const upPort = mockUpstream.address().port;
  const appPort = server.address().port;

  try {
    const resp = await fetch(`http://127.0.0.1:${appPort}/api/chat/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        config: { protocol: 'openai', baseUrl: `http://127.0.0.1:${upPort}`, model: 'mock-gpt', apiKey: 'test' },
        messages: [{ role: 'user', content: 'hi' }],
        options: { temperature: 0.5, maxTokens: 512 }
      })
    });
    assert.equal(resp.status, 200);
    const bodyText = await resp.text();
    const events = bodyText.split('\n\n').filter(l => l.startsWith('data: ')).map(l => JSON.parse(l.slice(6)));
    const deltas = events.filter(e => e.delta).map(e => e.delta);
    const done = events.find(e => e.done);
    assert.equal(deltas.length, 3);
    assert.equal(done.text, '{"speaker":"汐那","mood":"微笑","text":"雨停了。"}');
  } finally {
    await new Promise(r => server.close(r));
    await new Promise(r => mockUpstream.close(r));
  }
});

test('galgame-unpacker standalone plugin manifest validates and roundtrips with bundleFiles', async () => {
  const pluginDir = path.resolve('plugins/galgame-unpacker');
  const rawManifest = JSON.parse(await fs.readFile(path.join(pluginDir, 'manifest.json'), 'utf8'));
  const manifest = validatePluginManifest(rawManifest);

  assert.equal(manifest.id, 'gAlgame-unpacker');
  assert.equal(manifest.author, 'gAlgame');
  assert.equal(manifest.description, '整合的开源 Galgame 解包引擎插件，支持多种格式。');
  assert.equal(manifest.builtin, true);
  assert.equal(manifest.entryModule, '/plugins/galgame-unpacker/client.js');
  assert.ok(manifest.bundleFiles.includes('client.js'));
  assert.ok(manifest.bundleFiles.includes('unpacker.js'));
  assert.deepEqual(manifest.tools.map(t => t.id), ['unpack-files', 'local-packages']);
  assert.equal(collectActivePluginCapabilities([{ ...manifest, enabled: true }]).tools.length, 2);
  assert.equal(collectActivePluginCapabilities([{ ...manifest, enabled: false }]).tools.length, 0);

  const extraFiles = {
    'README.md': new Uint8Array(await fs.readFile(path.join(pluginDir, 'README.md')))
  };
  for (const rel of manifest.bundleFiles) {
    extraFiles[rel] = new Uint8Array(await fs.readFile(path.join(pluginDir, rel)));
  }
  const zipBytes = await packPluginZip(manifest, extraFiles);
  const archiveFiles = await readZip(zipBytes);
  assert.ok(archiveFiles['client.js'] instanceof Uint8Array);
  assert.ok(archiveFiles['unpacker.js'] instanceof Uint8Array);
  assert.ok(archiveFiles['README.md'] instanceof Uint8Array);

  const unpacked = await unpackPluginZip(zipBytes);
  assert.equal(unpacked.id, 'gAlgame-unpacker');
  assert.equal(unpacked.author, 'gAlgame');
  assert.equal(unpacked.entryModule, '/plugins/galgame-unpacker/client.js');
  assert.equal(unpacked.tools.length, 2);

  const pluginFile = new File([zipBytes], 'gAlgame-unpacker-v1.0.0.zip', { type: 'application/zip' });
  const imported = await importStoryFiles([pluginFile], { log: () => {} });
  assert.equal(imported.type, 'plugin');
  assert.equal(imported.plugin.id, 'gAlgame-unpacker');
  assert.equal(imported.plugin.tools.length, 2);
});

test('a plugin .zip carries bin/ for manual installs but never extracts it into the workspace', async () => {
  const pluginDir = path.resolve('plugins/galgame-unpacker');
  const manifest = validatePluginManifest(JSON.parse(await fs.readFile(path.join(pluginDir, 'manifest.json'), 'utf8')));
  assert.deepEqual(manifest.binaryDirs, ['bin/garbro-mod']);
  const zipBytes = await packPluginZip(manifest, {
    'client.js': 'export const x = 1;',
    'bin/garbro-mod/GARbro.Console.exe': new Uint8Array([0x4d, 0x5a]),
    'bin/garbro-mod/GameData/Formats.dat': new Uint8Array([1, 2, 3])
  });
  const archiveFiles = await readZip(zipBytes);
  // The .zip is the only distribution channel for the gitignored native tooling.
  assert.ok(archiveFiles['bin/garbro-mod/GARbro.Console.exe'] instanceof Uint8Array);
  assert.ok(archiveFiles['client.js'] instanceof Uint8Array);
  // Installing restores manifest capabilities and states where the executables must live.
  const unpacked = await unpackPluginZip(zipBytes);
  assert.equal(unpacked.id, 'gAlgame-unpacker');
  assert.deepEqual(unpacked.binaryDirs, ['bin/garbro-mod']);
  assert.equal(unpacked.tools.length, 2);
  assert.deepEqual(pluginInstallNotices(unpacked), [
    '本机工具（bin/garbro-mod）不会随插件库安装，需在 plugins/ 目录中保留对应可执行文件'
  ]);
  assert.deepEqual(pluginInstallNotices({ id: 'plain' }), []);
});
test('core importStoryFiles rejects raw commercial archive without unpacker plugin and delegates when supplied', async () => {
  const xp3Bytes = new Uint8Array([0x58, 0x50, 0x33, 0x0d, 0x0a, 0x20, 0x0a, 0x1a, 0x8b, 0x67, 0x01]);
  const rawFile = {
    name: 'data.xp3',
    size: xp3Bytes.byteLength,
    arrayBuffer: async () => xp3Bytes.buffer.slice(xp3Bytes.byteOffset, xp3Bytes.byteOffset + xp3Bytes.byteLength)
  };
  await assert.rejects(
    () => importStoryFiles([rawFile], { log: () => {} }),
    /Galgame 通用解包器/
  );

  let delegated = false;
  const result = await importStoryFiles([rawFile], {
    log: () => {},
    unpacker: {
      async importGame(entries) {
        delegated = entries.size === 1 && entries.has('data.xp3');
        return { manifest: { id: 'mock-game', title: 'Mock' }, graph: { nodes: [] }, media: new Map() };
      }
    }
  });
  assert.equal(delegated, true);
  assert.equal(result.type, 'game');
  assert.equal(result.game.manifest.title, 'Mock');
});

test('GARbro-Mod ships with both desktop tools, notices and corresponding WiX sources', async () => {
  const pluginDir = path.resolve('plugins/galgame-unpacker');
  if (process.platform === 'win32') {
    const { listDesktopTools } = await import('../plugins/galgame-unpacker/desktop-unpack.mjs');
    const tools = await listDesktopTools();
    assert.ok(tools.resources.toLowerCase().endsWith(path.join('plugins', 'galgame-unpacker', 'bin', 'garbro-mod', 'garbro.console.exe')));
    assert.ok(tools.images.toLowerCase().endsWith(path.join('plugins', 'galgame-unpacker', 'bin', 'garbro-mod', 'image.convert.exe')));
  }

  // Test a fresh checkout rather than a stale local artifact in dist/.
  const archive = await buildUnpackerPlugin();
  const dir = 'bin/garbro-mod/';
  const files = await readZip(archive, { filter: name => !name.startsWith(dir + 'GameData/') && !name.endsWith('.dll') });
  for (const name of ['manifest.json', 'client.js', 'desktop-unpack.mjs', dir + 'GARbro.Console.exe', dir + 'Image.Convert.exe']) {
    assert.ok(files[name]?.length, name);
  }
  const decode = bytes => new TextDecoder().decode(bytes);
  assert.match(decode(files[dir + 'LICENSE']), /2014-2020 morkt/);
  assert.match(decode(files[dir + 'THIRD-PARTY-NOTICES.txt']), /Microsoft Reciprocal License/);
  const source = await readZip(files[dir + 'WiX-3.10.1-DTF-source.zip']);
  for (const name of ['LICENSE.TXT', 'src/DTF/Libraries/Compression/ArchiveInfo.cs', 'src/DTF/Libraries/Compression.Cab/CabEngine.cs']) {
    assert.ok(source[name]?.length, name);
  }
  const file = new File([archive], 'gAlgame-unpacker-v1.0.0.zip', { type: 'application/zip' });
  const started = Date.now();
  const imported = await importStoryFiles([file], { log: () => {} });
  assert.equal(imported.type, 'plugin');
  assert.equal(imported.plugin.id, 'gAlgame-unpacker');
  assert.equal(imported.plugin.author, 'gAlgame');
  assert.deepEqual(imported.plugin.binaryDirs, ['bin/garbro-mod']);
  assert.equal(imported.plugin.tools.length, 2);
  assert.ok(Date.now() - started < 5000);
});

test('POST /api/plugins/local discovers plugins from plugins/ directory', async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  try {
    const resp = await fetch(`http://127.0.0.1:${port}/api/plugins/local`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}'
    });
    assert.equal(resp.status, 200);
    const data = await resp.json();
    assert.ok(Array.isArray(data.plugins));
    const unpacker = data.plugins.find(p => p.id === 'gAlgame-unpacker');
    assert.ok(unpacker);
    assert.deepEqual(unpacker.binaryDirs, ['bin/garbro-mod']);
    const mcpPlugin = data.plugins.find(p => p.id === 'galgame-mcp-manager');
    assert.ok(mcpPlugin);
    assert.equal(mcpPlugin.name, 'MCP 服务管理');
    assert.equal(mcpPlugin.entryModule, '/plugins/mcp-manager/client.js');
  } finally {
    server.closeAllConnections?.();
    await new Promise(resolve => server.close(resolve));
  }
});

test('galgame-mcp-manager standalone plugin validates, packs and roundtrips cleanly', async () => {
  const pluginDir = path.resolve('plugins/mcp-manager');
  const manifest = JSON.parse(await fs.readFile(path.join(pluginDir, 'manifest.json'), 'utf8'));
  const entries = await fs.readdir(pluginDir, { withFileTypes: true });
  const extra = await Promise.all(entries.filter(entry => entry.isFile() && entry.name !== 'manifest.json')
    .map(async entry => [entry.name, await fs.readFile(path.join(pluginDir, entry.name))]));
  const diskZip = await packPluginZip(manifest, Object.fromEntries(extra));
  const files = await readZip(diskZip);
  for (const required of ['manifest.json', 'client.js', 'mcp-bridge.mjs', 'mcp-server.mjs', 'server-routes.mjs', 'README.md']) {
    assert.ok(Object.hasOwn(files, required), `Missing ${required} in mcp-manager zip`);
  }
  const file = new File([diskZip], 'galgame-mcp-manager-v1.0.0.zip', { type: 'application/zip' });
  const imported = await importStoryFiles([file], { log: () => {} });
  assert.equal(imported.type, 'plugin');
  assert.equal(imported.plugin.id, 'galgame-mcp-manager');
  assert.equal(imported.plugin.name, 'MCP 服务管理');
  assert.equal(imported.plugin.tools.length, 2);
});
