import { createZip, readZip } from './zip.js';
import { isValidStoryFlagKey } from './engine.js';
import { isGameMedia, mediaLabels, mediaType, parseMediaReference, mediaReference } from './game-media.js';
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
// Large archives take seconds to checksum. Keep that work off the thread
// driving the stage. Blob handles can be cloned without copying all the bytes.
async function archiveJob(operation, input, options, bytes, progress) {
  const local = () => operation === 'read' ? readZip(input, { ...options, progress }) : createZip(input, options);
  if (bytes < 16 * 1024 * 1024 || typeof Worker !== 'function') return local();
  let worker, channel;
  try {
    worker = new Worker(new URL('./archive-worker.js', import.meta.url), { type: 'module' });
    return await new Promise((resolve, reject) => {
      const files = new Map();
      let pending = Promise.resolve();
      let stopped = false;
      const addEntries = async ({ entries, progress: percent }) => {
        if (stopped) return;
        let start = performance.now();
        for (const [path, value] of entries) {
          files.set(path, Array.isArray(value) ? input.slice(value[0], value[1], mediaType(path)) : value);
          if (performance.now() - start < 6) continue;
          // Yield without the nested timer delay on older Android WebViews.
          channel ??= new MessageChannel();
          await new Promise(resume => {
            channel.port1.onmessage = resume;
            channel.port2.postMessage(0);
          });
          if (stopped) return;
          start = performance.now();
        }
        progress?.(percent);
        if (percent === 100) resolve(files);
      };
      const fail = error => { stopped = true; reject(error); };
      worker.onmessage = ({ data }) => {
        if (data.error) fail(new Error(data.error));
        else if (data.entries) pending = pending.then(() => addEntries(data)).catch(fail);
        else resolve(data.result);
      };
      // Older WebViews can construct a worker but fail to load ES modules.
      // Only retry infrastructure failures, never an invalid ZIP.
      worker.onerror = event => { event.preventDefault(); stopped = true; worker.terminate(); resolve(local()); };
      worker.onmessageerror = () => fail(new Error('无法读取 ZIP 处理结果'));
      worker.postMessage({ operation, input, options });
    });
  } catch (error) {
    if (!worker || error.name === 'DataCloneError') return local();
    throw error;
  } finally {
    worker?.terminate();
    channel?.port1.close();
    channel?.port2.close();
  }
}

export async function readGameEntries(input, progress) {
  const isFile = input instanceof Blob;
  return archiveJob('read', input, { asMap: true, asBlobs: isFile, maxEntries: gameMaxEntries, maxBytes: GAME_MAX_BYTES },
    isFile ? input.size : 0, progress);
}

export async function selectGameFiles(files, progress) {
  if (files.length === 1 && /\.zip$/i.test(files[0].name)) return readGameEntries(files[0], progress);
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

// Story cards and timeline snapshots may contain live device bindings. Only
// portable graphs can supply bindings, never a local ID or a connection copied
// from a previous installation. Keep arbitrary numeric flags and asset aliases.
const localFields = new Set([
  'modelOverrides', 'gameMediaId', 'imageWorkflowId', 'ttsWorkflowId', 'decisionWorkflowId',
  'apiKey', 'api_key', 'baseUrl', 'endpointUrl', 'authorization', 'Authorization',
  'headers', 'customHeaders', 'requestHeaders', 'requestTemplate', 'responseTemplate', 'directChat'
]);
const artworkFields = new Set(['avatar', 'portrait', 'cover', 'assetCover', 'reference', 'image', 'bg', 'background']);
function portableValue(key, value) {
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (localFields.has(key) && !(typeof value === 'string' && /^media\/(bg|sprites|audio|other)\//.test(value))) return undefined;
  if (artworkFields.has(key)) {
    const ref = parseMediaReference(value);
    if (ref) return key === 'bg' || key === 'background' ? mediaReference('@this', ref.path) : ref.path;
  }
  return value;
}
const portableJson = value => JSON.stringify(value, portableValue);

export async function unpackGameZip(input) {
  return unpackGameZipFromEntries(await readGameEntries(input));
}

export async function unpackGameZipFromEntries(files) {
  const decode = async name => {
    const value = files.get(name);
    if (!value) throw new Error('游戏包缺少必要的文件');
    const text = new TextDecoder('utf-8', { fatal: true }).decode(value instanceof Blob ? await value.arrayBuffer() : value);
    // Keep large original script graphs on JSON.parse's fast path. Graph
    // nodes are script commands and never loaded as connection settings.
    return JSON.parse(text, name === 'script/graph.json' ? undefined : portableValue);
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
    const entry = files.get(path);
    const type = mediaType(path);
    media.set(path, entry instanceof Blob && entry.type === type ? entry : new Blob([entry], { type }));
  }
  const lore = {};
  for (const k of loreParts) if (files.has(`lore/${k}.json`)) lore[k] = await decode(`lore/${k}.json`);
  const timeline = files.has('script/timeline.json') ? await decode('script/timeline.json') : undefined;
  return { manifest, graph, media, lore, timeline };
}

export async function packGameZip({ manifest, graph, media, lore = {}, timeline }, { asBlob = false } = {}) {
  ({ manifest, graph } = validateGame(manifest, graph));
  const files = { 'manifest.json': portableJson(manifest), 'script/graph.json': portableJson(graph) };
  for (const k of loreParts) if (lore[k] != null) files[`lore/${k}.json`] = portableJson(lore[k]);
  if (timeline) files['script/timeline.json'] = portableJson(timeline);
  for (const path of new Set(Object.values(manifest.assets))) {
    const asset = media.get(path);
    if (!asset) throw new Error('游戏包缺少索引中的素材');
    files[path] = asset;
  }
  const encoder = new TextEncoder();
  const entries = Object.values(files);
  const bytes = entries.reduce((total, entry) => total + (typeof entry === 'string' ? encoder.encode(entry).byteLength : entry.size ?? entry.byteLength), 0);
  if (entries.length > gameMaxEntries || bytes > GAME_MAX_BYTES) throw new Error('游戏 ZIP 超过可导入的条目数或体积上限');
  return archiveJob('write', files, { compress: false, asBlob }, asBlob ? bytes : 0);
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

// A step only mutates its own cursor. During reconstruction, append to one path
// instead of cloning every prefix of a long script.
function stepReplay(game, cursor, choice) {
  const node = replayNode(game, cursor);
  const target = choice?.targetNodeId ?? node.nextNodeId;
  if (target == null) return null;
  if (cursor.path.length && choice && node.choices.some(c => c !== choice && c.targetNodeId === target)) {
    (cursor.choiceIndices ||= {})[cursor.path.length - 1] = node.choices.indexOf(choice);
  }
  for (const [k, v] of Object.entries(choice?.effects ?? {})) cursor.flags[k] = (Object.hasOwn(cursor.flags, k) ? cursor.flags[k] : 0) + v;
  return enter(game, cursor, target);
}

export function advanceReplay(game, current, choiceIndex) {
  const options = visibleChoices(replayNode(game, current), current.flags);
  const choice = options[choiceIndex];
  if ((options.length || choiceIndex != null) && !choice) return null;
  const { path, ...rest } = current;
  return stepReplay(game, { ...structuredClone(rest), path: path.slice() }, choice);
}

function sharedPathLength(cursor, source) {
  let shared = 0;
  while (shared < cursor.path.length && cursor.path[shared] === source.path[shared]
    && cursor.choiceIndices?.[shared - 1] === source.choiceIndices?.[shared - 1]) shared++;
  return shared;
}

// A node sequence alone cannot identify the route if several choices lead
// to the same scene but change different flags.
export function isReplayPrefix(previous, current) {
  return Array.isArray(previous?.path) && previous.path.length > 0
    && previous.path.length < current.path.length && previous.nodeId === previous.path.at(-1)
    && sharedPathLength(previous, current) === previous.path.length;
}

function withSharedInterludes(cursor, source) {
  if (!source?.interludes?.length) return cursor;
  const shared = sharedPathLength(cursor, source);
  cursor.interludes = structuredClone(source.interludes.filter(entry =>
    entry.pathIndex < shared && cursor.path[entry.pathIndex] === entry.nodeId));
  return cursor;
}

export function replayReachedNode(game, path, target, source = game.replay) {
  const end = path.lastIndexOf(target);
  if (end < 0) return null;
  const current = startReplay(game, path[0]);
  const matches = offset => {
    if (current.path.length > end + 1) return false;
    for (let i = offset; i < current.path.length; i++) if (current.path[i] !== path[i]) return false;
    return true;
  };
  if (!matches(0)) return null;
  while (current.path.length <= end) {
    const offset = current.path.length;
    const node = replayNode(game, current);
    const choices = visibleChoices(node, current.flags);
    const recorded = source?.choiceIndices?.[offset - 1];
    const choice = choices.find(c => c.targetNodeId === path[offset] && (recorded == null || node.choices[recorded] === c));
    if (choices.length && !choice) return null;
    if (!stepReplay(game, current, choice) || !matches(offset)) return null;
  }
  return withSharedInterludes(current, source);
}

// Search only execution state. Scenery never controls a branch. Each queued
// cursor owns just its new segment and shares the preceding path by reference.
function searchRoute(game, start, target) {
  const limit = Math.min(250000, Math.max(8192, game.graph.nodes.length * 4));
  const queue = [{ cursor: start, before: null }];
  const seen = new Set();
  for (let i = 0; i < queue.length; i++) {
    const { cursor, before } = queue[i];
    queue[i] = null;
    if (cursor.nodeId === target) {
      const segments = [cursor.path];
      const choiceIndices = {};
      for (let link = before; link; link = link.before) {
        segments.push(link.path);
        if (link.choiceIndex != null) choiceIndices[link.offset] = link.choiceIndex;
      }
      const path = segments.reverse().flat();
      const result = { nodeId: target, flags: cursor.flags, stage: cursor.stage, stack: cursor.stack, path };
      if (start.choiceIndices || Object.keys(choiceIndices).length) result.choiceIndices = { ...start.choiceIndices, ...choiceIndices };
      return withSharedInterludes(result, start);
    }
    const key = JSON.stringify([cursor.nodeId, cursor.flags, cursor.stack]);
    if (seen.has(key)) continue;
    seen.add(key);
    const node = replayNode(game, cursor);
    const choices = visibleChoices(node, cursor.flags);
    for (const choice of choices.length ? choices : [undefined]) {
      if (queue.length >= limit || cursor.stack.length > 512) throw new Error('剧本分支或循环过多，请先沿目标路线推进剧情');
      // enter() replaces sprite arrays before changing them.
      const next = stepReplay(game, { nodeId: cursor.nodeId, flags: { ...cursor.flags }, stage: { ...cursor.stage }, stack: cursor.stack.slice(), path: [] }, choice);
      if (next) {
        const offset = (before?.offset ?? -1) + cursor.path.length;
        const choiceIndex = choice && node.choices.some(c => c !== choice && c.targetNodeId === choice.targetNodeId) ? node.choices.indexOf(choice) : undefined;
        queue.push({ cursor: next, before: { path: cursor.path, before, offset, choiceIndex } });
      }
    }
  }
  return null;
}

export function jumpReplay(game, target) {
  if (!nodesFor(game.graph).has(target)) throw new Error('无法定位剧本节点');
  const source = game.replay;
  if (source?.nodeId === target) return structuredClone(source);
  const activePath = source?.path || [];
  const index = activePath.lastIndexOf(target);
  if (index >= 0) {
    const cached = game.replayHistory?.findLast(c => c.nodeId === target && c.path?.length === index + 1
      && isReplayPrefix(c, source));
    if (cached) return withSharedInterludes(structuredClone(cached), source);
    const replay = replayReachedNode(game, activePath, target);
    if (replay) return replay;
  }
  if (source) {
    const next = searchRoute(game, source, target);
    if (next) return next;
  }
  const replay = searchRoute(game, startReplay(game), target);
  if (!replay) throw new Error('目标节点不可达，已保留原剧情和数值');
  return withSharedInterludes(replay, source);
}
