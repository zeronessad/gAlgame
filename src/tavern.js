import { SCHEMA, uid, clone, validateCharacter, validateWorld, normalizeSpriteVariants } from './engine.js';

const PNG_SIG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

// Standard IEEE 802.3 CRC32 lookup table for PNG chunks
const CRC_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    tbl[n] = c >>> 0;
  }
  return tbl;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function utf8ToBase64(str) {
  const bytes = new TextEncoder().encode(String(str));
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

export function base64ToUtf8(b64) {
  const clean = String(b64 || '').replace(/\s+/g, '');
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder('utf-8').decode(bytes);
}

export function isPngBytes(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 8) return false;
  for (let i = 0; i < 8; i++) if (bytes[i] !== PNG_SIG[i]) return false;
  return true;
}

/**
 * Extract tEXt / uncompressed iTXt chunks from a PNG binary buffer.
 */
export function extractPngTextChunks(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (!isPngBytes(u8)) throw new Error('文件不是有效的 PNG 图像');
  const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const decoderLatin = new TextDecoder('latin1');
  const decoderUtf8 = new TextDecoder('utf-8');
  const result = {};
  let offset = 8;

  while (offset + 12 <= u8.length) {
    const length = view.getUint32(offset);
    const type = decoderLatin.decode(u8.subarray(offset + 4, offset + 8));
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > u8.length) break;

    if (type === 'tEXt') {
      const chunkData = u8.subarray(dataStart, dataEnd);
      const sep = chunkData.indexOf(0);
      if (sep > 0) {
        const key = decoderLatin.decode(chunkData.subarray(0, sep));
        const val = decoderLatin.decode(chunkData.subarray(sep + 1));
        result[key] = val;
      }
    } else if (type === 'iTXt') {
      const chunkData = u8.subarray(dataStart, dataEnd);
      const sep1 = chunkData.indexOf(0);
      if (sep1 > 0 && sep1 + 3 <= chunkData.length) {
        const key = decoderLatin.decode(chunkData.subarray(0, sep1));
        const compFlag = chunkData[sep1 + 1];
        if (compFlag === 0) {
          const sep2 = chunkData.indexOf(0, sep1 + 3);
          const sep3 = sep2 >= 0 ? chunkData.indexOf(0, sep2 + 1) : -1;
          if (sep3 >= 0) {
            result[key] = decoderUtf8.decode(chunkData.subarray(sep3 + 1));
          }
        }
      }
    }
    offset = dataEnd + 4;
    if (type === 'IEND') break;
  }
  return result;
}

function makeTextChunk(keyword, text) {
  const enc = new TextEncoder();
  const keyBytes = enc.encode(keyword);
  const valBytes = enc.encode(text);
  const data = new Uint8Array(keyBytes.length + 1 + valBytes.length);
  data.set(keyBytes, 0);
  data[keyBytes.length] = 0;
  data.set(valBytes, keyBytes.length + 1);

  const typeBytes = enc.encode('tEXt');
  const crcInput = new Uint8Array(4 + data.length);
  crcInput.set(typeBytes, 0);
  crcInput.set(data, 4);
  const crc = crc32(crcInput);

  const chunk = new Uint8Array(12 + data.length);
  const dv = new DataView(chunk.buffer);
  dv.setUint32(0, data.length);
  chunk.set(typeBytes, 4);
  chunk.set(data, 8);
  dv.setUint32(8 + data.length, crc);
  return chunk;
}

/**
 * Embed (or replace) tEXt chunks right before the PNG IEND chunk.
 */
export function embedPngTextChunks(bytes, chunkMap) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (!isPngBytes(u8)) throw new Error('底图不是有效的 PNG 图像');
  const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const decoderLatin = new TextDecoder('latin1');
  const replaceKeys = new Set(Object.keys(chunkMap || {}));
  const parts = [PNG_SIG];
  let offset = 8;
  let inserted = false;

  while (offset + 12 <= u8.length) {
    const length = view.getUint32(offset);
    const type = decoderLatin.decode(u8.subarray(offset + 4, offset + 8));
    const totalLen = 12 + length;
    if (offset + totalLen > u8.length) break;

    if (type === 'IEND' && !inserted) {
      for (const [k, v] of Object.entries(chunkMap || {})) {
        if (v != null) parts.push(makeTextChunk(k, String(v)));
      }
      inserted = true;
    }

    let skip = false;
    if (type === 'tEXt' || type === 'iTXt') {
      const chunkData = u8.subarray(offset + 8, offset + 8 + length);
      const sep = chunkData.indexOf(0);
      if (sep > 0) {
        const key = decoderLatin.decode(chunkData.subarray(0, sep));
        if (replaceKeys.has(key)) skip = true;
      }
    }

    if (!skip) parts.push(u8.subarray(offset, offset + totalLen));
    offset += totalLen;
    if (type === 'IEND') break;
  }

  const totalBytes = parts.reduce((acc, p) => acc + p.length, 0);
  const out = new Uint8Array(totalBytes);
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}

/**
 * Normalize SillyTavern Regex script objects (data.extensions.regex_scripts).
 */
export function normalizeRegexScript(raw, scope = 'global') {
  if (!raw || typeof raw !== 'object') return null;
  const findRegex = typeof raw.findRegex === 'string' ? raw.findRegex.trim() : '';
  if (!findRegex) return null;
  const placement = Array.isArray(raw.placement) && raw.placement.length
    ? raw.placement.map(Number).filter(n => n === 1 || n === 2)
    : [2];
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : uid(),
    scriptName: typeof raw.scriptName === 'string' && raw.scriptName.trim() ? raw.scriptName.trim() : '未命名正则脚本',
    findRegex,
    replaceString: typeof raw.replaceString === 'string' ? raw.replaceString : '',
    trimStrings: Array.isArray(raw.trimStrings) ? raw.trimStrings.filter(s => typeof s === 'string') : [],
    placement: placement.length ? placement : [2],
    disabled: Boolean(raw.disabled),
    markdownOnly: raw.markdownOnly !== undefined ? Boolean(raw.markdownOnly) : true,
    promptOnly: Boolean(raw.promptOnly),
    runOnEdit: raw.runOnEdit !== undefined ? Boolean(raw.runOnEdit) : true,
    scope: raw.scope || scope
  };
}

/**
 * Parse gAlgame world JSON, SillyTavern World Info / Lorebook JSON, or Character Card character_book.
 */
export function parseWorldImport(raw, fallbackName = '导入的世界书') {
  if (!raw || typeof raw !== 'object') throw new Error('世界书数据无效');

  // Native yume/1 format
  if (raw.schema === SCHEMA && Array.isArray(raw.entries) && Array.isArray(raw.endings) && raw.initialFlags) {
    return { world: validateWorld(raw), format: 'galgame' };
  }

  // SillyTavern World Info (entries as object map or array) or Character Card V2/V3 character_book
  const rawEntries = Array.isArray(raw.entries)
    ? raw.entries
    : (raw.entries && typeof raw.entries === 'object')
      ? Object.values(raw.entries)
      : null;

  if (!rawEntries) throw new Error('未识别的世界书或 Lorebook 格式');

  const entries = rawEntries
    .filter(e => e && typeof e === 'object' && typeof e.content === 'string')
    .sort((a, b) => (Number(a.insertion_order ?? a.order ?? 100) - Number(b.insertion_order ?? b.order ?? 100)))
    .map((e, idx) => {
      const primary = Array.isArray(e.keys) ? e.keys : Array.isArray(e.key) ? e.key : [];
      const secondary = Array.isArray(e.secondary_keys) ? e.secondary_keys : Array.isArray(e.keysecondary) ? e.keysecondary : [];
      const keys = primary.map(k => String(k || '').trim()).filter(Boolean);
      const secKeys = secondary.map(k => String(k || '').trim()).filter(Boolean);
      const name = String(e.name || e.comment || keys[0] || `条目 #${idx + 1}`).trim();
      const alwaysOn = Boolean(e.constant || e.alwaysOn || !keys.length);
      const disabled = Boolean(e.disable === true || e.enabled === false);
      return {
        id: String(e.id ?? e.uid ?? uid()),
        name,
        keys,
        secondaryKeys: secKeys,
        content: e.content.trim(),
        alwaysOn,
        disabled,
        order: Number.isFinite(Number(e.insertion_order ?? e.order)) ? Number(e.insertion_order ?? e.order) : 100,
        position: typeof e.position === 'string' || Number.isFinite(Number(e.position)) ? e.position : 0
      };
    })
    .filter(e => !e.disabled || e.content);

  const world = validateWorld({
    schema: SCHEMA,
    type: 'world',
    name: String(raw.name || fallbackName).trim() || fallbackName,
    background: String(raw.description || raw.background || `从世界书文件导入，包含 ${entries.length} 条设定。`).trim(),
    entries,
    initialFlags: (raw.initialFlags && typeof raw.initialFlags === 'object') ? raw.initialFlags : { bond: 0 },
    endings: Array.isArray(raw.endings) ? raw.endings : []
  });

  return { world, format: 'tavern-lorebook' };
}

/**
 * Export gAlgame world to standard SillyTavern World Info (Lorebook) JSON.
 */
export function exportTavernWorldInfo(world) {
  const entriesObj = {};
  (world.entries || []).forEach((e, idx) => {
    entriesObj[String(idx)] = {
      uid: idx,
      key: Array.isArray(e.keys) ? e.keys : [],
      keysecondary: Array.isArray(e.secondaryKeys) ? e.secondaryKeys : [],
      comment: e.name || `条目 ${idx + 1}`,
      content: e.content || '',
      constant: Boolean(e.alwaysOn),
      selective: Boolean(e.secondaryKeys?.length),
      selectiveLogic: 0,
      addMemo: true,
      order: Number.isFinite(Number(e.order)) ? Number(e.order) : 100 + idx,
      position: Number.isFinite(Number(e.position)) ? Number(e.position) : 0,
      disable: Boolean(e.disabled),
      excludeRecursion: false,
      preventRecursion: false,
      probability: 100,
      useProbability: true,
      depth: 4,
      group: '',
      caseSensitive: false,
      matchWholeWords: false,
      role: 0,
      sticky: 0,
      cooldown: 0,
      delay: 0
    };
  });
  return {
    name: world.name || 'gAlgame 世界书',
    description: world.background || '',
    scanDepth: 6,
    tokenBudget: 1024,
    recursiveScanning: false,
    entries: entriesObj,
    extensions: {
      galgame: {
        schema: SCHEMA,
        initialFlags: clone(world.initialFlags || {}),
        endings: clone(world.endings || [])
      }
    }
  };
}

function toCharacterBookV2(world) {
  if (!world || !Array.isArray(world.entries) || !world.entries.length) return undefined;
  return {
    name: world.name || '角色世界书',
    description: world.background || '',
    scan_depth: 6,
    token_budget: 1024,
    recursive_scanning: false,
    extensions: {},
    entries: world.entries.map((e, idx) => ({
      id: idx,
      keys: Array.isArray(e.keys) ? e.keys : [],
      secondary_keys: Array.isArray(e.secondaryKeys) ? e.secondaryKeys : [],
      comment: e.name || '',
      name: e.name || '',
      content: e.content || '',
      constant: Boolean(e.alwaysOn),
      selective: Boolean(e.secondaryKeys?.length),
      insertion_order: Number.isFinite(Number(e.order)) ? Number(e.order) : 100 + idx,
      enabled: !e.disabled,
      position: e.position === 'after_char' ? 'after_char' : 'before_char',
      use_regex: false,
      extensions: {}
    }))
  };
}

/**
 * Parse Character Card JSON in SillyTavern V3, V2, V1, or gAlgame native format.
 */
export function parseCharacterImport(raw, fallbackPortrait = '') {
  if (!raw || typeof raw !== 'object') throw new Error('角色卡数据无效');

  const isV3 = raw.spec === 'chara_card_v3' && raw.data && typeof raw.data === 'object';
  const isV2 = raw.spec === 'chara_card_v2' && raw.data && typeof raw.data === 'object';
  const isV1 = !isV3 && !isV2 && raw.schema !== SCHEMA && (
    typeof raw.first_mes === 'string' || typeof raw.scenario === 'string' || typeof raw.mes_example === 'string' || typeof raw.description === 'string'
  );

  if (isV3 || isV2 || isV1) {
    const d = (isV3 || isV2) ? raw.data : raw;
    if (typeof d.name !== 'string' || !d.name.trim()) throw new Error('角色卡缺少有效 name 字段');

    const galExt = d.extensions?.galgame && typeof d.extensions.galgame === 'object' ? d.extensions.galgame : {};
    const tavernTags = Array.isArray(d.tags) ? d.tags.map(t => String(t).trim()).filter(Boolean) : [];
    const subtitle = galExt.subtitle
      || (typeof d.creator_notes === 'string' ? d.creator_notes.split(/\r?\n/).find(l => l.trim())?.slice(0, 48) : '')
      || tavernTags.slice(0, 3).join(' · ')
      || (isV3 ? 'V3 角色卡' : isV2 ? 'V2 角色卡' : '通用角色卡');

    const rawRegex = Array.isArray(d.extensions?.regex_scripts) ? d.extensions.regex_scripts : [];
    const regexScripts = rawRegex.map(r => normalizeRegexScript(r, 'character')).filter(Boolean);

    let worldBook = null;
    if (d.character_book && typeof d.character_book === 'object') {
      try {
        worldBook = parseWorldImport(d.character_book, `${d.name.trim()} · 角色世界书`).world;
      } catch {
        worldBook = null;
      }
    }

    const description = typeof d.description === 'string' ? d.description.trim() : '';
    const personality = typeof d.personality === 'string' ? d.personality.trim() : '';

    const portrait = fallbackPortrait || (typeof galExt.portrait === 'string' ? galExt.portrait : '');
    const reference = fallbackPortrait || (typeof galExt.reference === 'string' ? galExt.reference : portrait);

    const base = validateCharacter({
      id: typeof galExt.id === 'string' ? galExt.id : uid(),
      name: d.name.trim(),
      subtitle: String(subtitle || '').trim(),
      age: Number.isFinite(Number(galExt.age)) ? Number(galExt.age) : 22,
      personality,
      appearance: typeof galExt.appearance === 'string' ? galExt.appearance : '',
      tags: typeof galExt.tags === 'string' ? galExt.tags : '',
      unitIds: galExt.unitIds,
      voice: typeof galExt.voice === 'string' ? galExt.voice : 'alloy',
      portrait,
      reference,
      color: typeof galExt.color === 'string' ? galExt.color : '#1a73e8'
    });

    // Preserve full Tavern V2/V3 metadata losslessly
    const character = {
      ...base,
      tavernSpec: isV3 ? 'chara_card_v3' : isV2 ? 'chara_card_v2' : 'chara_card_v1',
      description,
      scenario: typeof d.scenario === 'string' ? d.scenario : '',
      first_mes: typeof d.first_mes === 'string' ? d.first_mes : '',
      mes_example: typeof d.mes_example === 'string' ? d.mes_example : '',
      creator_notes: typeof d.creator_notes === 'string' ? d.creator_notes : '',
      system_prompt: typeof d.system_prompt === 'string' ? d.system_prompt : '',
      post_history_instructions: typeof d.post_history_instructions === 'string' ? d.post_history_instructions : '',
      alternate_greetings: Array.isArray(d.alternate_greetings) ? d.alternate_greetings.filter(g => typeof g === 'string' && g.trim()) : [],
      tavernTags,
      creator: typeof d.creator === 'string' ? d.creator : '',
      character_version: typeof d.character_version === 'string' ? d.character_version : '',
      character_book: worldBook,
      regex_scripts: regexScripts,
      extensions: d.extensions && typeof d.extensions === 'object' ? clone(d.extensions) : {}
    };

    return {
      character,
      worldBook,
      regexScripts,
      format: isV3 ? 'tavern-v3' : isV2 ? 'tavern-v2' : 'tavern-v1'
    };
  }

  // Native gAlgame character card
  const character = validateCharacter(raw);
  if (fallbackPortrait && !character.portrait) {
    character.portrait = fallbackPortrait;
    if (!character.reference) character.reference = fallbackPortrait;
  }
  return {
    character,
    worldBook: raw.character_book ? parseWorldImport(raw.character_book).world : null,
    regexScripts: Array.isArray(raw.regex_scripts) ? raw.regex_scripts.map(r => normalizeRegexScript(r, 'character')).filter(Boolean) : [],
    format: 'galgame'
  };
}

/**
 * Parse a SillyTavern PNG character card (reading ccv3 or chara tEXt chunk).
 */
export function parseTavernCharacterPng(bytes, portraitDataUrl = '') {
  const chunks = extractPngTextChunks(bytes);
  const encoded = chunks.ccv3 || chunks.chara;
  if (!encoded) throw new Error('该 PNG 未包含角色卡元数据（chara / ccv3），如需上传普通立绘请在「编辑角色」中使用立绘裁剪上传');
  let parsed;
  try {
    parsed = JSON.parse(base64ToUtf8(encoded));
  } catch {
    throw new Error('PNG 内嵌的角色卡数据损坏或编码无效');
  }
  return parseCharacterImport(parsed, portraitDataUrl);
}

function buildTavernDataBlock(char, world = null, regexScripts = []) {
  const tavernTags = Array.isArray(char.tavernTags)
    ? char.tavernTags
    : (typeof char.tags === 'string' ? char.tags.split(/[,，]/).map(s => s.trim()).filter(Boolean) : []);
  const scripts = (regexScripts?.length ? regexScripts : (char.regex_scripts || []))
    .map(r => normalizeRegexScript(r, 'character'))
    .filter(Boolean);
  const book = toCharacterBookV2(world || char.character_book);

  const extensions = {
    ...(char.extensions && typeof char.extensions === 'object' ? clone(char.extensions) : {}),
    galgame: {
      ...char.extensions?.galgame,
      schema: SCHEMA,
      id: char.id,
      subtitle: char.subtitle || '',
      age: char.age ?? 22,
      appearance: char.appearance || '',
      tags: char.tags || '',
      unitIds: char.unitIds || [],
      voice: char.voice || 'alloy',
      color: char.color || '#1a73e8'
    }
  };
  if (scripts.length) extensions.regex_scripts = scripts;

  const data = {
    name: char.name || '',
    description: char.description || char.appearance || '',
    personality: char.personality || '',
    scenario: char.scenario || world?.background || '',
    first_mes: char.first_mes || '',
    mes_example: char.mes_example || '',
    creator_notes: char.creator_notes || char.subtitle || '',
    system_prompt: char.system_prompt || '',
    post_history_instructions: char.post_history_instructions || '',
    alternate_greetings: Array.isArray(char.alternate_greetings) ? char.alternate_greetings : [],
    tags: tavernTags,
    creator: char.creator || 'gAlgame',
    character_version: char.character_version || '1.0',
    extensions
  };
  if (book) data.character_book = book;
  return data;
}

export function exportTavernCharacterV2(char, world = null, regexScripts = []) {
  const data = buildTavernDataBlock(char, world, regexScripts);
  return {
    name: data.name,
    description: data.description,
    personality: data.personality,
    scenario: data.scenario,
    first_mes: data.first_mes,
    mes_example: data.mes_example,
    creatorcomment: data.creator_notes,
    tags: data.tags,
    spec: 'chara_card_v2',
    spec_version: '2.0',
    data
  };
}

export function exportTavernCharacterV3(char, world = null, regexScripts = []) {
  const now = Math.floor(Date.now() / 1000);
  const data = {
    ...buildTavernDataBlock(char, world, regexScripts),
    group_only_greetings: [],
    nickname: char.name || '',
    creation_date: now,
    modification_date: now,
    assets: [
      { type: 'icon', uri: 'ccdefault:', name: 'main', ext: 'png' }
    ]
  };
  return {
    spec: 'chara_card_v3',
    spec_version: '3.0',
    data
  };
}

/**
 * Embed both V2 (chara) and V3 (ccv3) metadata chunks into a PNG character card,
 * matching SillyTavern's dual-chunk export standard.
 */
export function embedTavernCharacterIntoPng(pngBytes, char, world = null, regexScripts = []) {
  const v2 = exportTavernCharacterV2(char, world, regexScripts);
  const v3 = exportTavernCharacterV3(char, world, regexScripts);
  return embedPngTextChunks(pngBytes, {
    chara: utf8ToBase64(JSON.stringify(v2)),
    ccv3: utf8ToBase64(JSON.stringify(v3))
  });
}

/**
 * Parse SillyTavern Persona backup JSON or single persona / user card JSON.
 */
export function parsePersonaImport(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('用户卡 / Persona 文件无效');

  // Format A: SillyTavern Persona Management backup
  // { personas: { "avatar.png": "Display Name", ... }, persona_descriptions: { "avatar.png": { description, position, depth, role, title } }, default_persona: "avatar.png" }
  if (raw.personas && typeof raw.personas === 'object' && !Array.isArray(raw.personas)) {
    const descs = (raw.persona_descriptions && typeof raw.persona_descriptions === 'object') ? raw.persona_descriptions : {};
    const list = [];
    for (const [key, val] of Object.entries(raw.personas)) {
      if (typeof val === 'string') {
        const meta = descs[key] && typeof descs[key] === 'object' ? descs[key] : {};
        list.push({
          id: uid(),
          name: val.trim() || key.replace(/\.[^.]+$/, ''),
          bio: typeof meta.title === 'string' && meta.title.trim() ? meta.title.trim() : 'Persona 备份导入',
          identity: typeof meta.description === 'string' ? meta.description.trim() : '',
          avatar: typeof meta.avatar === 'string' && meta.avatar.startsWith('data:image/') ? meta.avatar : '',
          position: Number.isFinite(Number(meta.position)) ? Number(meta.position) : 0,
          depth: Number.isFinite(Number(meta.depth)) ? Number(meta.depth) : 2,
          tavernKey: key
        });
      } else if (val && typeof val === 'object') {
        list.push({
          id: uid(),
          name: String(val.name || key).trim(),
          bio: String(val.title || val.bio || 'Persona 备份导入').trim(),
          identity: String(val.description || val.identity || '').trim(),
          avatar: typeof val.avatar === 'string' && val.avatar.startsWith('data:image/') ? val.avatar : '',
          position: Number.isFinite(Number(val.position)) ? Number(val.position) : 0,
          depth: Number.isFinite(Number(val.depth)) ? Number(val.depth) : 2,
          tavernKey: key
        });
      }
    }
    if (!list.length) throw new Error('Persona 备份中未找到有效用户卡条目');
    return {
      personas: list,
      defaultKey: typeof raw.default_persona === 'string' ? raw.default_persona : '',
      format: 'tavern-personas-backup'
    };
  }

  // Format B: Single Persona / User Card JSON (both gAlgame and Tavern-style fields)
  if (typeof raw.name === 'string' && raw.name.trim()) {
    return {
      personas: [{
        id: uid(),
        name: raw.name.trim(),
        bio: String(raw.bio || raw.subtitle || raw.title || '').trim(),
        subtitle: String(raw.subtitle || raw.bio || raw.title || '').trim(),
        identity: String(raw.identity ?? raw.description ?? '').trim(),
        description: String(raw.description ?? raw.identity ?? '').trim(),
        avatar: typeof (raw.avatar || raw.portrait) === 'string' ? (raw.avatar || raw.portrait) : '',
        portrait: typeof (raw.portrait || raw.avatar) === 'string' ? (raw.portrait || raw.avatar) : '',
        nameColor: typeof raw.nameColor === 'string' ? raw.nameColor : '',
        position: Number.isFinite(Number(raw.position)) ? Number(raw.position) : 0,
        depth: Number.isFinite(Number(raw.depth)) ? Number(raw.depth) : 2,
        expressions: normalizeSpriteVariants(raw.expressions),
        actions: normalizeSpriteVariants(raw.actions)
      }],
      defaultKey: '',
      format: raw.schema === SCHEMA ? 'galgame-persona' : 'tavern-persona'
    };
  }

  throw new Error('无法识别的用户卡或 Persona JSON 格式');
}

/**
 * Export all User Cards as a standard SillyTavern Persona Management backup JSON.
 */
export function exportTavernPersonasBackup(userCards, activeId = '') {
  const personas = {};
  const persona_descriptions = {};
  let default_persona = '';

  (userCards || []).forEach((u, idx) => {
    const safeKey = u.tavernKey || `galgame_user_${idx + 1}_${(u.id || String(idx)).slice(0, 8)}.png`;
    personas[safeKey] = u.name || `用户 ${idx + 1}`;
    persona_descriptions[safeKey] = {
      description: u.identity || '',
      position: Number.isFinite(Number(u.position)) ? Number(u.position) : 0,
      depth: Number.isFinite(Number(u.depth)) ? Number(u.depth) : 2,
      role: 0,
      title: u.bio || ''
    };
    if (u.id === activeId) default_persona = safeKey;
  });

  if (!default_persona && Object.keys(personas).length) {
    default_persona = Object.keys(personas)[0];
  }

  return {
    personas,
    persona_descriptions,
    default_persona
  };
}

export function exportSinglePersona(u) {
  return {
    schema: SCHEMA,
    type: 'persona',
    id: u.id,
    name: u.name || '',
    title: u.subtitle || u.bio || '',
    bio: u.subtitle || u.bio || '',
    subtitle: u.subtitle || u.bio || '',
    description: u.description || u.identity || '',
    identity: u.description || u.identity || '',
    nameColor: u.nameColor || '',
    position: Number.isFinite(Number(u.position)) ? Number(u.position) : 0,
    depth: Number.isFinite(Number(u.depth)) ? Number(u.depth) : 2,
    avatar: u.portrait || u.avatar || '',
    portrait: u.portrait || u.avatar || '',
    expressions: normalizeSpriteVariants(u.expressions),
    actions: normalizeSpriteVariants(u.actions)
  };
}
