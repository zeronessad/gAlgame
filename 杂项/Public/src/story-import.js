import { SCHEMA, validateSaveSnapshot, validateSubWorld } from './engine.js';
import { parseCharacterImport, parsePersonaImport, parseTavernCharacterPng, parseWorldImport } from './tavern.js';
import { PLUGIN_SCHEMA, unpackPluginZip } from './plugins.js';
import { readZip } from './zip.js';
import { GAME_SCHEMA, archivePath, mediaType, selectGameFiles, unpackGameZipFromEntries, validateGame } from './story-graph.js';
import { buildMediaIndex } from './game-media.js';

const decoder = encoding => new TextDecoder(encoding || 'utf-8', { fatal: true });
const base = path => path.split('/').at(-1);
const bytesOf = async value => value instanceof Blob ? new Uint8Array(await value.arrayBuffer()) : value;
const prefixOf = async value => value instanceof Blob ? new Uint8Array(await value.slice(0, 40).arrayBuffer()) : value.subarray(0, 40);
const isRecord = value => value && typeof value === 'object' && !Array.isArray(value);
const named = value => typeof value === 'string' && value.trim() ? value : undefined;
const nameOf = value => named(value) || named(value?.name) || named(value?.displayName);
const RAW_ENGINE_EXT_RE = /\.(?:xp3|rpa|rpyc?|nsa|sar|ns2|pfs|ipd|arc|int|ypf|pac|npa|cpz|lpk|paz|vfs|gxp|ast|asb|dat|pak|bin|001|db|ks|tjs)$/i;

function hasRawArchiveMagic(head) {
  if (!head || head.length < 4) return false;
  const ascii12 = new TextDecoder('ascii').decode(head.subarray(0, Math.min(head.length, 12)));
  if (/^RPA-[23]\.0 /.test(ascii12) || ascii12 === 'PackFile    ' || ascii12 === 'BURIKO ARC20') return true;
  if (head.length >= 11 && [88, 80, 51, 13, 10, 32, 10, 26, 139, 103, 1].every((v, i) => head[i] === v)) return true;
  if (head.length >= 7 && head[0] === 0x70 && head[1] === 0x66 && [0, 2, 4, 5, 6, 8, 9].includes(head[2] - 48)) return true;
  if (head.length >= 7 && [69, 83, 67, 45, 65, 82, 67].every((v, i) => head[i] === v)) return true;
  if (head.length >= 8 && (
    [64, 99, 111, 100, 101, 58, 95, 95].every((v, i) => head[i] === v)
    || [64, 109, 101, 115, 115, 58, 95, 95].every((v, i) => head[i] === v)
  )) return true;
  return [0x6d, 0x64, 0x62, 0x00].every((v, i) => head[i] === v);
}

async function detectRawUnpackNeeded(files) {
  for (const [path, value] of files) {
    const name = base(path).toLowerCase();
    if (name === '0.txt' || RAW_ENGINE_EXT_RE.test(name)) return true;
    if (!mediaType(path) && hasRawArchiveMagic(await prefixOf(value))) return true;
  }
  return false;
}

function buildStructuredNodes(scripts, asset) {
  const nodes = [];
  let entryNodeId;
  const initialFlags = {};
  for (const { data, path } of scripts) {
    const list = Array.isArray(data) ? data : (data.nodes || data.lines || data.dialogue);
    if (!Array.isArray(list)) continue;
    Object.assign(initialFlags, data.initialFlags);
    const section = list.map((raw, i) => {
      const n = typeof raw === 'string' ? { text: raw } : raw;
      const directives = Array.isArray(n.instructions)
        ? Object.fromEntries(n.instructions.filter(d => d && typeof d.type === 'string').map(d => [d.type, d.path ?? d.value]))
        : {};
      return {
        ...n,
        id: n.id || `line-${nodes.length + i + 1}`,
        speaker: n.speaker || n.name || n.character || '',
        text: n.text ?? n.message ?? n.dialogue ?? '',
        bg: asset(n.bg ?? n.background ?? directives.bg, 'bg', path),
        bgm: asset(n.bgm ?? directives.bgm, 'bgm', path),
        sfx: asset(n.sfx ?? directives.sfx, 'sfx', path),
        voice: asset(n.voice ?? directives.voice, 'voice', path),
        sprites: n.sprites?.map(s => ({ ...s, characterKey: s.characterKey || s.name, src: asset(s.src || s.path || [s.characterKey || s.name, s.expression].filter(Boolean).join(' '), 'portrait', path) })),
        sprite: n.sprite && { ...n.sprite, src: asset(n.sprite.src || n.sprite.path || n.sprite.characterKey, 'portrait', path) }
      };
    });
    for (let i = 0; i < section.length; i++) {
      if (section[i].nextNodeId === undefined) section[i].nextNodeId = section[i + 1]?.id ?? null;
    }
    entryNodeId ??= data.entryNodeId || section[0]?.id;
    nodes.push(...section);
  }
  return nodes.length ? { nodes, entryNodeId, initialFlags } : null;
}

async function importStructuredOrMedia(inputMap, options = {}) {
  let files = new Map(inputMap);
  if (options.root) {
    const prefix = archivePath(options.root.replace(/\/$/, '')) + '/';
    files = new Map([...files].filter(([p]) => p.startsWith(prefix)).map(([p, v]) => [p.slice(prefix.length), v]));
    if (!files.size) throw new Error('所选路径下没有文件');
  }
  const title = options.title || '导入的游戏';
  const encoding = options.encoding || 'utf-8';
  const log = options.log || (() => {});
  const mediaIndex = buildMediaIndex(files);
  const scripts = [];
  for (const [path, value] of [...files].sort(([a], [b]) => a.localeCompare(b))) {
    if (!/\.json$/i.test(path) || base(path).toLowerCase() === 'manifest.json') continue;
    try {
      const text = decoder(encoding).decode(await bytesOf(value));
      scripts.push({ path, data: JSON.parse(text) });
    } catch {
      log(`忽略无效的 JSON 文件 ${base(path)}`);
    }
  }
  const compiled = buildStructuredNodes(scripts, mediaIndex.resolve);
  const { assets, media, catalog, issues } = mediaIndex.finish();
  if (!compiled) {
    if (!media.size) throw new Error('找不到可用的标准剧本或媒体文件；如需解包原始游戏归档，请启用「Galgame 通用解包器」插件');
    log(`未找到可回放剧本，已识别 ${media.size} 个素材`);
    const manifest = { schema: GAME_SCHEMA, title, engine: 'structured', assetOnly: true, entryNodeId: 'media-index', assets, mediaCatalog: catalog, mediaIssues: issues };
    return { ...validateGame(manifest, { nodes: [{ id: 'media-index', text: '' }] }), media, lore: {} };
  }
  const { nodes, entryNodeId, initialFlags } = compiled;
  const chapters = [...new Set(nodes.map(n => n.chapter).filter(Boolean))];
  const characters = [...new Set(nodes.flatMap(n => [n.speaker, n.sprite?.characterKey, ...(n.sprites || []).map(s => s.characterKey)]).filter(Boolean))];
  const endings = nodes.filter(n => !n.internal && !(n.nextNodeId || n.choices?.length)).map(n => ({ nodeId: n.id, title: n.endingTitle || n.sceneTitle || n.chapter || '原作结局' }));
  return { ...validateGame({ schema: GAME_SCHEMA, title, engine: 'structured', entryNodeId, chapters, characters, endings, assets, initialFlags, mediaCatalog: catalog, mediaIssues: issues }, { nodes }), media, lore: {} };
}
const isMessage = value => isRecord(value) && (
  typeof value.mes === 'string' ||
  (['user', 'assistant', 'system'].includes(value.role) && typeof value.content === 'string')
);

function transcriptGame(records, fallbackTitle) {
  const metadata = records.find(row => isRecord(row) && !isMessage(row)) || {};
  const title = named(metadata.title) || named(metadata.chat_name) || named(metadata.name) || fallbackTitle;
  const cast = new Set();
  const nodes = [];
  for (const row of records) {
    if (!isMessage(row) || row.role === 'system' || row.is_system === true || row.hidden === true) continue;
    const text = row.mes ?? row.content;
    if (!text.trim()) continue;
    const isUser = row.is_user === true || row.role === 'user';
    const participants = isUser
      ? [row.persona, row.personaName, row.persona_name, metadata.user_name]
      : [row.character, row.characterName, row.character_name, metadata.character_name];
    const speaker = [row.name, row.speaker, row.sender, ...participants].map(nameOf).find(Boolean) || (isUser ? '玩家' : '角色');
    if (!isUser) cast.add(speaker);
    const id = `message-${nodes.length + 1}`;
    if (nodes.length) nodes.at(-1).nextNodeId = id;
    nodes.push({ id, chapter: '对话记录', speaker, text, nextNodeId: null, isPlayer: isUser });
  }
  if (!nodes.length) throw new Error('对话文件中没有可回放的消息');
  const game = validateGame({
    schema: GAME_SCHEMA, engine: 'transcript', title,
    entryNodeId: nodes[0].id, characters: [...cast], assets: {}
  }, { nodes });
  return { ...game, lore: {}, media: new Map() };
}

function classifyJson(data) {
  if (data?.schema === SCHEMA && data.type === 'save') return { type: 'save', data };
  if (data?.schema === SCHEMA && data.type === 'subworld') return { type: 'subworld', data };
  const records = Array.isArray(data) ? data : data?.messages;
  if (Array.isArray(records) && records.some(isMessage)) return { type: 'transcript', records: Array.isArray(data) ? records : [data, ...records] };
  if (['nodes', 'lines', 'dialogue'].some(key => Array.isArray(data?.[key]))) return null;
  if (data?.type === 'persona' || isRecord(data?.personas)) return { type: 'persona', data };
  if (data?.type === 'world' || ((isRecord(data?.entries) || Array.isArray(data?.entries)) &&
    Object.values(data.entries).some(entry => typeof entry?.content === 'string'))) return { type: 'world', data };
  if (/^chara_card_v[23]$/.test(data?.spec) || (data?.schema === SCHEMA && data.type === 'character') || (
    isRecord(data) && named(data.name) && !['world', 'persona', 'save'].includes(data.type) &&
    ['first_mes', 'scenario', 'mes_example', 'personality', 'description'].some(key => typeof data[key] === 'string')
  )) return { type: 'card', data };
  return null;
}

async function identify(path, value, options) {
  const file = base(path);
  const extension = file.split('.').at(-1).toLowerCase();
  if (extension === 'png') {
    if ((value.size ?? value.length) > 12 * 1024 * 1024) return null;
    const bytes = await bytesOf(value);
    let result;
    try { result = parseTavernCharacterPng(bytes); }
    catch (error) {
      if (/未包含角色卡元数据|不是有效的 PNG|无效的 PNG/.test(error.message)) return null;
      throw error;
    }
    return { type: 'png-card', result, value, path };
  }
  if (!['json', 'jsonl'].includes(extension)) return null;
  let data;
  try {
    const text = decoder(options.encoding).decode(await bytesOf(value));
    data = extension === 'jsonl'
      ? text.split(/\r?\n/).flatMap((line, i) => {
          if (!line.trim()) return [];
          try { return [JSON.parse(line)]; }
          catch { throw new Error(`对话文件第 ${i + 1} 行不是有效的 JSON`); }
        })
      : JSON.parse(text);
  } catch (error) {
    if (extension === 'jsonl') throw error;
    return null;
  }
  const found = classifyJson(data);
  if (extension === 'jsonl' && !found) throw new Error('无法识别对话记录中的消息格式');
  return found && { ...found, path };
}

export async function importStoryFiles(files, options = {}) {
  const isZip = files.length === 1 && /\.zip$/i.test(files[0].name);
  if (isZip && !options.root) {
    // Peek manifest.json only, so large binary-bundled plugin packages are never fully inflated.
    let peeked = null, model = false, moc = 0, texture = false, script = false;
    try {
      peeked = await readZip(files[0], {
        maxEntries: 5000,
        maxBytes: 16 * 1024 * 1024,
        filter: name => {
          if (/\.model3\.json$/i.test(name)) model = true;
          if (/\.moc3$/i.test(name)) moc++;
          if (/\.(?:png|webp|jpe?g)$/i.test(name)) texture = true;
          if (/\.(?:ks|rpy|jsonl|tjs)$/i.test(name) ||
            (/\.json$/i.test(name) && !/\.(?:model3|exp3|motion3|cdi3|pose3|physics3|vtube|userdata3|can3|displayinfo3)\.json$/i.test(name))) script = true;
          return name === 'manifest.json' || /^[^/]+\/manifest\.json$/.test(name);
        }
      });
    } catch { /* Not a readable ZIP here; the regular path reports the error. */ }
    const peekedManifest = peeked && (peeked['manifest.json'] || Object.entries(peeked).find(([p]) => /^[^/]+\/manifest\.json$/.test(p))?.[1]);
    if (options.detectPortrait && peeked && !peekedManifest && moc && (model || (moc === 1 && texture && !script))) return { type: 'portrait' };
    if (peekedManifest) {
      let peekSchema;
      try { peekSchema = JSON.parse(decoder().decode(peekedManifest))?.schema; } catch { /* handled below */ }
      if (peekSchema === PLUGIN_SCHEMA) {
        if (files[0].size > 256 * 1024 * 1024) throw new Error('插件包超过 256 MiB 上限');
        return { type: 'plugin', plugin: await unpackPluginZip(files[0]) };
      }
    }
  }
  const entries = await selectGameFiles(files, options.progress);
  if (isZip && !options.root) {
    const manifest = entries.get('manifest.json') || [...entries].find(([path]) => /^[^/]+\/manifest\.json$/.test(path))?.[1];
    if (manifest) {
      let schema;
      try { schema = JSON.parse(decoder().decode(await bytesOf(manifest)))?.schema; } catch { /* Importer reports invalid game packages. */ }
      if (schema === PLUGIN_SCHEMA) {
        if (files[0].size > 32 * 1024 * 1024) throw new Error('插件包超过 32 MiB 上限');
        return { type: 'plugin', plugin: await unpackPluginZip(files[0]) };
      }
      if (schema === GAME_SCHEMA && (!options.engine || ['auto', 'standard'].includes(options.engine)) && entries.has('manifest.json')) {
        options.log?.('标准游戏包 · 直接读取剧本与素材索引');
        return { type: 'game', game: await unpackGameZipFromEntries(entries), preview: false };
      }
    }
  }
  const importViaGamePath = async (preview = true) => {
    const needsRawUnpack = (options.engine && !['auto', 'standard'].includes(options.engine)) || await detectRawUnpackNeeded(entries);
    if (needsRawUnpack) {
      if (typeof options.unpacker?.importGame === 'function') {
        return { type: 'game', game: await options.unpacker.importGame(entries, options), preview };
      }
      throw new Error('检测到原始游戏归档或非标准脚本，请前往「插件库」启用或导入「Galgame 通用解包器」插件进行解包');
    }
    return { type: 'game', game: await importStructuredOrMedia(entries, options), preview };
  };
  if (options.engine && options.engine !== 'auto') return importViaGamePath(!isZip);
  const root = options.root ? archivePath(options.root.replace(/\/$/, '')) + '/' : '';
  const scoped = new Map([...entries].filter(([path]) => path.startsWith(root)));
  if (await detectRawUnpackNeeded(scoped)) return importViaGamePath(!isZip);
  const candidates = [...scoped].filter(([path]) => /\.(?:jsonl?|png)$/i.test(path) && base(path) !== 'manifest.json');
  const special = [];
  const hasJson = candidates.some(([name]) => /\.jsonl?$/i.test(name));
  for (const [path, value] of candidates) {
    // A loose PNG is a card candidate. PNG assets alongside script files stay on the game path.
    if (/\.png$/i.test(path) && (hasJson || (scoped.size > 1 && !isZip))) continue;
    const recognized = await identify(path, value, options);
    if (recognized) special.push(recognized);
  }
  if (special.length > 1) throw new Error('包内有多个可独立导入的故事或角色卡，请分别选择对应文件');
  const found = special[0];
  if (!found) {
    return importViaGamePath(!isZip);
  }
  if (found.type === 'save') return { type: 'save', save: validateSaveSnapshot(found.data) };
  if (found.type === 'subworld') return { type: 'subworld', subworld: validateSubWorld(found.data) };
  if (found.type === 'persona') return { type: 'persona', ...parsePersonaImport(found.data) };
  if (found.type === 'world') return { type: 'world', ...parseWorldImport(found.data, base(found.path).replace(/\.json$/i, '')) };
  if (found.type === 'transcript') {
    const title = base(found.path).replace(/\.[^.]+$/, '') || '导入的对话';
    return { type: 'game', game: transcriptGame(found.records, title), preview: false };
  }
  if (found.type === 'png-card') {
    const bytes = await bytesOf(found.value);
    let content = '';
    for (let i = 0; i < bytes.length; i += 8192) content += String.fromCharCode(...bytes.subarray(i, i + 8192));
    const portrait = `data:image/png;base64,${btoa(content)}`;
    return { type: 'card', ...found.result, character: { ...found.result.character, portrait, reference: portrait } };
  }
  return { type: 'card', ...parseCharacterImport(found.data) };
}
