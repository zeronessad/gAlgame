import { createZip, readZip } from './zip.js';
import { isValidStoryFlagKey } from './engine.js';
import { isGameMedia, mediaLabels, mediaType } from './game-media.js';
export { mediaType };

export const GAME_SCHEMA = 'galgame-game/1';
export const ENGINE_LABELS = {
  auto: '自动识别',
  standard: '标准游戏包',
  renpy: '缩进脚本 / RPA',
  kag: '标签脚本 / XP3',
  structured: '结构化文本 / JSON',
  artemis: 'AST 归档',
  bgi: 'ARC 归档',
  catsystem2: 'INT 归档',
  onscripter: '编号文本 / NSA / SAR',
  escude: 'ESC-ARC 归档'
};
export const plain = v => v && typeof v === 'object' && !Array.isArray(v);
export function archivePath(path) {
  if (typeof path !== 'string' || /[:\\\x00-\x1f]/.test(path) || path.split('/').some(s => !s || s === '.' || s === '..')) throw new Error('游戏包含无效文件路径');
  return path;
}

const operators = {
  '==': (a, b) => a === b, '!=': (a, b) => a !== b,
  '>': (a, b) => a > b, '>=': (a, b) => a >= b,
  '<': (a, b) => a < b, '<=': (a, b) => a <= b
};
const flagName = key => isValidStoryFlagKey(key);
function numbers(obj) {
  if (obj == null) return {};
  if (!plain(obj) || Object.entries(obj).some(([k, v]) => !flagName(k) || !Number.isFinite(v))) throw new Error('剧本变量格式错误');
  return obj;
}
function conditions(list = []) {
  if (!Array.isArray(list) || list.some(c => !c || !flagName(c.flag) || !Object.hasOwn(operators, c.op) || !Number.isFinite(c.value))) throw new Error('剧本分支条件格式错误');
  return list;
}
export const visibleChoices = (node, flags = {}) => (node?.choices || []).filter(c => (c.conditions || []).every(({ flag, op, value }) => operators[op](Object.hasOwn(flags, flag) ? flags[flag] : 0, value)));

export function validateGame(manifest, graph) {
  if (manifest?.schema !== GAME_SCHEMA || typeof manifest.title !== 'string' || !manifest.title.trim() || !Array.isArray(graph?.nodes) || !graph.nodes.length) throw new Error('标准游戏包结构不完整');
  for (const key of ['chapters', 'characters', 'endings']) if (manifest[key] != null && !Array.isArray(manifest[key])) throw new Error('游戏清单列表格式错误');
  for (const ending of manifest.endings || []) {
    if (!plain(ending) || typeof ending.nodeId !== 'string' || typeof ending.title !== 'string') throw new Error('游戏结局信息不完整');
    if (ending.conditions != null) conditions(ending.conditions);
  }
  const assets = manifest.assets ?? {};
  if (!plain(assets)) throw new Error('游戏资源索引无效');
  for (const path of Object.values(assets)) {
    if (!/^media\/(bg|sprites|audio|other)\//.test(archivePath(path))) throw new Error('游戏资源必须位于媒体目录');
  }
  const catalog = manifest.mediaCatalog ?? {};
  const issues = manifest.mediaIssues ?? {};
  if (!plain(catalog) || !plain(issues)) throw new Error('游戏素材分类索引无效');
  const paths = new Set(Object.values(assets));
  for (const [path, row] of Object.entries(catalog)) {
    if (!paths.has(path) || !plain(row) || typeof row.source !== 'string' || !Array.isArray(row.roles)
      || row.roles.some(role => !Object.hasOwn(mediaLabels, role))) throw new Error('游戏素材分类有误');
  }
  for (const [key, item] of Object.entries(issues)) {
    if (Object.hasOwn(assets, key) || !plain(item) || typeof item.reference !== 'string' || !Object.hasOwn(mediaLabels, item.role)
      || !Array.isArray(item.candidates) || item.candidates.some(path => !paths.has(path))) throw new Error('游戏素材待绑定项无效');
  }
  const media = value => {
    if (value == null || value === '') return value;
    if (typeof value !== 'string' || (!Object.hasOwn(assets, value) && !Object.hasOwn(issues, value))) throw new Error('剧本引用了未登记的素材');
    return value;
  };
  const ids = new Set();
  const nodes = graph.nodes.map(n => {
    if (!plain(n) || typeof n.id !== 'string' || !n.id || ids.has(n.id)) throw new Error('剧本节点编号缺失或重复');
    ids.add(n.id);
    for (const key of ['chapter', 'sceneTitle', 'speaker', 'text']) if (n[key] != null && typeof n[key] !== 'string') throw new Error('剧本文本字段格式错误');
    const choices = (n.choices ?? []).map(c => {
      if (!plain(c) || typeof c.text !== 'string' || typeof c.targetNodeId !== 'string') throw new Error('剧本选项不完整');
      return { ...c, effects: numbers(c.effects), conditions: conditions(c.conditions) };
    });
    let sprites;
    if (n.sprites != null && !Array.isArray(n.sprites)) throw new Error('剧本立绘列表无效');
    if (n.sprites != null) sprites = n.sprites.map(s => {
      if (!plain(s) || typeof s.characterKey !== 'string') throw new Error('剧本立绘格式错误');
      return { ...s, src: media(s.src) };
    });
    const sprite = n.sprite;
    if (sprite != null && (!plain(sprite) || typeof sprite.characterKey !== 'string')) throw new Error('剧本立绘指令格式错误');
    return {
      ...n, choices, sprites, sprite: sprite && { ...sprite, src: media(sprite.src) },
      bg: media(n.bg), bgm: media(n.bgm), sfx: media(n.sfx), voice: media(n.voice),
      flagsDelta: numbers(n.flagsDelta), flagsSet: numbers(n.flagsSet),
      branches: (n.branches ?? []).map(c => ({ targetNodeId: c.targetNodeId, conditions: conditions(c.conditions) }))
    };
  });
  if ((manifest.endings || []).some(e => !ids.has(e.nodeId))) throw new Error('游戏结局节点不存在');
  if (!ids.has(manifest.entryNodeId)) throw new Error('游戏入口节点不存在');
  for (const n of nodes) {
    for (const target of [n.nextNodeId, n.callNodeId, ...n.choices.map(c => c.targetNodeId), ...n.branches.map(c => c.targetNodeId)]) {
      if (target != null && !ids.has(target)) throw new Error('剧本跳转目标不存在');
    }
  }
  return { manifest: { ...manifest, assets: { ...assets }, ...(manifest.mediaCatalog && { mediaCatalog: { ...catalog } }), ...(manifest.mediaIssues && { mediaIssues: { ...issues } }), initialFlags: numbers(manifest.initialFlags) }, graph: { nodes } };
}

export const GAME_MAX_BYTES = 1024 * 1024 * 1024;
const gameMaxEntries = 30000;
export const readGameEntries = input => readZip(input, { asMap: true, asBlobs: input instanceof Blob, maxEntries: gameMaxEntries, maxBytes: GAME_MAX_BYTES });

export async function selectGameFiles(files) {
  if (files.length === 1 && /\.zip$/i.test(files[0].name)) return readGameEntries(files[0]);
  if (files.length > 1 && files.some(file => /\.zip$/i.test(file.name) && !file.webkitRelativePath)) {
    throw new Error('请单独选择一个 ZIP 包');
  }
  const entries = new Map();
  for (const file of files) {
    const name = archivePath(file.webkitRelativePath || file.name);
    if (entries.has(name)) throw new Error('所选文件包含重复路径');
    entries.set(name, file);
  }
  return entries;
}

const loreParts = ['world', 'subworlds', 'characters', 'protagonist'];
export async function unpackGameZip(input) {
  return unpackGameZipFromEntries(await readGameEntries(input));
}

export async function unpackGameZipFromEntries(files) {
  const decode = async name => {
    const value = files.get(name);
    if (!value) throw new Error('游戏包缺少必要的文件');
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(value instanceof Blob ? await value.arrayBuffer() : value));
  };
  const raw = await decode('manifest.json');
  if (raw.assets != null && !plain(raw.assets)) throw new Error('游戏资源索引无效');
  const assets = { ...raw.assets };
  const registered = new Set(Object.values(assets));
  for (const path of files.keys()) {
    if (!/^media\/(bg|sprites|audio|other)\//.test(path) || !isGameMedia(path) || registered.has(path)) continue;
    if (Object.hasOwn(assets, path)) {
      let suffix = 1;
      while (Object.hasOwn(assets, `extra-${suffix}:${path}`)) suffix++;
      assets[`extra-${suffix}:${path}`] = path;
    } else assets[path] = path;
  }
  const { manifest, graph } = validateGame({ ...raw, assets }, await decode('script/graph.json'));
  const media = new Map();
  for (const path of new Set(Object.values(manifest.assets))) {
    if (!files.has(path)) throw new Error('游戏包缺少索引中的素材');
    media.set(path, new Blob([files.get(path)], { type: mediaType(path) }));
  }
  const lore = {};
  for (const k of loreParts) if (files.has(`lore/${k}.json`)) lore[k] = await decode(`lore/${k}.json`);
  const timeline = files.has('script/timeline.json') ? await decode('script/timeline.json') : undefined;
  return { manifest, graph, media, lore, timeline };
}

export async function packGameZip({ manifest, graph, media, lore = {}, timeline }, { asBlob = false } = {}) {
  ({ manifest, graph } = validateGame(manifest, graph));
  const files = { 'manifest.json': JSON.stringify(manifest), 'script/graph.json': JSON.stringify(graph) };
  for (const k of loreParts) if (lore[k] != null) files[`lore/${k}.json`] = JSON.stringify(lore[k]);
  if (timeline) files['script/timeline.json'] = JSON.stringify(timeline);
  for (const path of new Set(Object.values(manifest.assets))) {
    const asset = media.get(path);
    if (!asset) throw new Error('游戏包缺少索引中的素材');
    files[path] = asset;
  }
  const encoder = new TextEncoder();
  const entries = Object.values(files);
  const bytes = entries.reduce((total, entry) => total + (typeof entry === 'string' ? encoder.encode(entry).byteLength : entry.size ?? entry.byteLength), 0);
  if (entries.length > gameMaxEntries || bytes > GAME_MAX_BYTES) throw new Error('游戏 ZIP 超过可导入的条目数或体积上限');
  return createZip(files, { compress: false, asBlob });
}

const graphs = new WeakMap();
function nodesFor(graph) {
  if (!graphs.has(graph)) graphs.set(graph, new Map(graph.nodes.map(n => [n.id, n])));
  return graphs.get(graph);
}

function enter(game, cursor, target) {
  const map = nodesFor(game.graph);
  for (let steps = 0; target != null && steps < 10000; steps++) {
    const n = map.get(target);
    if (!n) throw new Error('无法定位剧本节点');
    cursor.nodeId = n.id;
    cursor.path.push(n.id);
    Object.assign(cursor.flags, n.flagsSet);
    for (const [k, v] of Object.entries(n.flagsDelta)) cursor.flags[k] = (Object.hasOwn(cursor.flags, k) ? cursor.flags[k] : 0) + v;
    for (const key of ['bg', 'bgm', 'chapter', 'sceneTitle']) if (n[key] != null) cursor.stage[key] = n[key];
    for (const key of ['voice', 'sfx']) cursor.stage[key] = n[key] ?? '';
    if (n.sprites) cursor.stage.sprites = structuredClone(n.sprites);
    if (n.sprite) {
      cursor.stage.sprites = cursor.stage.sprites.filter(s => s.characterKey !== n.sprite.characterKey);
      if (!n.sprite.hide) cursor.stage.sprites.push(n.sprite);
    }
    if (!n.internal) return cursor;
    if (n.callNodeId) {
      cursor.stack.push(n.nextNodeId ?? null);
      target = n.callNodeId;
    } else if (n.return) {
      target = cursor.stack.length ? cursor.stack.pop() : n.nextNodeId;
    } else {
      target = visibleChoices({ choices: n.branches }, cursor.flags)[0]?.targetNodeId ?? n.nextNodeId;
    }
  }
  if (target != null) throw new Error('剧本连续指令过多，可能存在循环');
  return cursor;
}

export function startReplay(game, target = game.manifest.entryNodeId) {
  return enter(game, { nodeId: '', path: [], flags: { ...game.manifest.initialFlags }, stack: [], stage: { sprites: [] } }, target);
}

export function replayNode(game, cursor) {
  return nodesFor(game.graph).get(cursor.nodeId);
}

export function advanceReplay(game, current, choiceIndex) {
  const n = replayNode(game, current);
  const options = visibleChoices(n, current.flags);
  const choice = options[choiceIndex];
  if ((options.length || choiceIndex != null) && !choice) return null;
  const target = choice?.targetNodeId ?? n.nextNodeId;
  if (target == null) return null;
  const cursor = structuredClone(current);
  for (const [k, v] of Object.entries(choice?.effects ?? {})) cursor.flags[k] = (Object.hasOwn(cursor.flags, k) ? cursor.flags[k] : 0) + v;
  Object.assign(cursor.stage, { voice: '', sfx: '' });
  return enter(game, cursor, target);
}

export function replayReachedNode(game, path, target) {
  const end = path.lastIndexOf(target);
  if (end < 0) return null;
  let current = startReplay(game, path[0]);
  const matches = (cursor, offset) => cursor && cursor.path.length <= end + 1
    && cursor.path.slice(offset).every((id, i) => id === path[offset + i]);
  if (!matches(current, 0)) return null;
  while (current.path.length < end + 1) {
    const choices = visibleChoices(replayNode(game, current), current.flags);
    const next = [...(choices.length ? choices.keys() : [undefined])]
      .map(index => advanceReplay(game, current, index)).find(cursor => matches(cursor, current.path.length));
    if (!next) return null;
    current = next;
  }
  return current;
}

export function jumpReplay(game, target) {
  if (game.replay?.nodeId === target) return structuredClone(game.replay);
  const activePath = game.replay?.path || [];
  const active = game.replayHistory?.findLast(c => c.nodeId === target && c.path.every((id, i) => id === activePath[i]));
  if (active) return structuredClone(active);
  if (activePath.includes(target)) {
    const replay = replayReachedNode(game, activePath, target);
    if (replay) return replay;
  }
  const visited = game.replayHistory?.findLast(c => c.nodeId === target);
  if (visited) return structuredClone(visited);
  const initial = startReplay(game);
  const queue = [initial];
  const seen = new Set();
  for (let i = 0; i < queue.length && i < 5000; i++) {
    const cursor = queue[i];
    if (cursor.nodeId === target) return cursor;
    const key = JSON.stringify([cursor.nodeId, cursor.flags, cursor.stack, cursor.stage]);
    if (seen.has(key)) continue;
    seen.add(key);
    const choices = visibleChoices(replayNode(game, cursor), cursor.flags);
    for (const index of choices.length ? choices.keys() : [undefined]) {
      const next = advanceReplay(game, cursor, index);
      if (next) queue.push(next);
    }
  }
  const detached = startReplay(game, target);
  detached.detached = true;
  return detached;
}
