const MIME = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif', bmp: 'image/bmp',
  ogg: 'audio/ogg', opus: 'audio/ogg', mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', flac: 'audio/flac', aac: 'audio/aac'
};
const base = path => path.split('/').at(-1);
export const mediaName = path => base(path).replace(/\.[^.]+$/, '');
export function mediaType(path) {
  const ext = path.split('.').at(-1).toLowerCase();
  return Object.hasOwn(MIME, ext) ? MIME[ext] : '';
}
// Detach media from a temporary file/Android picker URI without allocating
// a contiguous ArrayBuffer as large as a long audio track.
export async function copyMediaBlob(blob, type = blob.type) {
  const chunk = 4 * 1024 * 1024;
  if (blob.size <= chunk) return new Blob([await blob.arrayBuffer()], { type });
  const parts = [];
  for (let start = 0; start < blob.size; start += chunk) {
    const end = Math.min(start + chunk, blob.size);
    const bytes = await blob.slice(start, end).arrayBuffer();
    if (bytes.byteLength !== end - start) throw new Error('媒体文件读取不完整');
    parts.push(new Blob([bytes]));
  }
  return new Blob(parts, { type });
}
export const isGameMedia = path => Boolean(mediaType(path));
export const mediaLabels = { bg: '场景背景', portrait: '角色立绘', cg: 'CG', image: '未分类图像', bgm: '背景音乐', sfx: '音效', voice: '语音', audio: '未分类音频' };
export const isImageRole = role => ['bg', 'portrait', 'cg', 'image'].includes(role);
export const isAudioRole = role => ['bgm', 'sfx', 'voice', 'audio'].includes(role);
const dirs = {
  bg: /^(?:bg|bgs|bgimage|backgrounds?|backdrops?|背景|场景)$/,
  portrait: /^(?:spr|sprites?|stand|fgimage|portrait[s]?|chara(?:cters?)?|立绘|角色|差分)$/,
  cg: /^(?:cgs?|eventcg|eventgraphics|相册)$/,
  bgm: /^(?:bgm|music|soundtrack|配乐|音乐)$/,
  sfx: /^(?:sfx|se|soundeffects?|effects|音效)$/,
  voice: /^(?:voices?|vocal|serifu|语音|配音)$/
};
const normalized = s => s.normalize('NFC').toLowerCase();
const stem = s => normalized(mediaName(s)).replace(/[\s_-]+/g, '');
const logical = s => s.replaceAll('\\', '/').replace(/^\.(?:\/)+/, '');

function relativeTo(directory, name) {
  const path = directory.split('/').filter(Boolean);
  for (const part of name.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (!path.length) return '';
      path.pop();
    } else path.push(part);
  }
  return path.join('/');
}

function roleFromPath(path) {
  const mime = mediaType(path);
  if (!mime) return 'other';
  const image = mime.startsWith('image/');
  const segments = path.split('/').slice(0, -1).reverse().map(normalized);
  const roles = image ? ['bg', 'portrait', 'cg'] : ['voice', 'sfx', 'bgm'];
  const found = segments.map(segment => roles.find(role => dirs[role].test(segment))).find(Boolean);
  return found || (image ? 'image' : 'audio');
}

const kindFor = role => role === 'portrait' ? 'sprites' : role === 'bg' ? 'bg' : isAudioRole(role) ? 'audio' : 'other';
export const supportsMediaRole = (path, role) => isImageRole(role) ? mediaType(path).startsWith('image/') : isAudioRole(role) && mediaType(path).startsWith('audio/');

export function buildMediaIndex(files, convertedPaths = new Map(), rawPaths = new Set()) {
  const assets = Object.create(null);
  const media = new Map();
  const catalog = Object.create(null);
  const issues = Object.create(null);
  const refs = new Map();
  const sourcePaths = [...files.keys()].filter(isGameMedia);
  const bySuffix = new Map();
  const byStem = new Map();
  const indexed = new Map();
  const add = (map, key, path) => {
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(path);
  };
  for (const path of sourcePaths) {
    const parts = normalized(path).split('/');
    for (let i = 0; i < parts.length; i++) add(bySuffix, parts.slice(i).join('/'), path);
    add(byStem, stem(path), path);
  }
  for (const [original, output] of convertedPaths) {
    if (!files.has(output)) continue;
    const parts = normalized(original).split('/');
    for (let i = 0; i < parts.length; i++) add(bySuffix, parts.slice(i).join('/'), output);
    add(byStem, stem(original), output);
  }
  const register = (source, role) => {
    let path = indexed.get(source);
    if (!path) {
      path = `media/${kindFor(role)}/${source}`;
      const data = files.get(source);
      media.set(path, data instanceof Blob && data.type === mediaType(source) ? data : new Blob([data], { type: mediaType(source) }));
      indexed.set(source, path);
      assets[path] = path;
      catalog[path] = { source, roles: [] };
    }
    if (!catalog[path].roles.includes(role)) catalog[path].roles.push(role);
    return path;
  };
  const resolve = (reference, role, scriptPath = '') => {
    if (reference == null || reference === '' || typeof reference !== 'string') return reference === '' ? '' : undefined;
    const name = logical(reference);
    const scriptDir = scriptPath.slice(0, scriptPath.lastIndexOf('/') + 1);
    const usesRelativePath = /^\.{1,2}[\\/]/.test(reference);
    const relative = relativeTo(scriptDir, name);
    const exact = convertedPaths.get(name) || name;
    const nearby = convertedPaths.get(relative) || relative;
    if (!usesRelativePath && files.has(exact) && supportsMediaRole(exact, role)) return register(exact, role);
    if ((scriptDir || usesRelativePath) && files.has(nearby) && supportsMediaRole(nearby, role)) return register(nearby, role);
    const allowed = paths => [...new Set(paths || [])].filter(path => supportsMediaRole(path, role));
    const suffixes = allowed(bySuffix.get(normalized(name)));
    const matches = suffixes.length ? suffixes : allowed(byStem.get(stem(name)));
    const explicitExtension = isGameMedia(name);
    const sameExtension = matches.length === 1 && normalized(name.split('.').at(-1)) === normalized(matches[0].split('.').at(-1));
    if (!usesRelativePath && matches.length === 1 && (suffixes.length || (!name.includes('/') && (!explicitExtension || sameExtension)))) return register(matches[0], role);
    const key = JSON.stringify([role, name, scriptDir]);
    if (refs.has(key)) return refs.get(key);
    const id = `media-ref-${refs.size + 1}`;
    refs.set(key, id);
    issues[id] = { reference: name, role, ...(scriptPath && { scriptPath }), candidates: matches };
    return id;
  };
  const finish = () => {
    for (const source of sourcePaths) {
      if (!indexed.has(source)) {
        const role = roleFromPath(source);
        if (isImageRole(role) || isAudioRole(role)) register(source, role);
      }
    }
    for (const issue of Object.values(issues)) issue.candidates = issue.candidates.map(path => indexed.get(path));
    return { assets, media, catalog, issues };
  };
  return { resolve, finish };
}

export function gameMediaRows(game) {
  const { manifest, graph } = game;
  const rows = new Map(Object.values(manifest.assets || {}).map(path => [path, {
    path, source: path, name: base(path), roles: new Set(), bindings: []
  }]));
  for (const [path, info] of Object.entries(manifest.mediaCatalog || {})) {
    const row = rows.get(path);
    if (!row) continue;
    row.source = info.source;
    row.name = typeof info.displayName === 'string' && info.displayName.trim() ? base(info.displayName) : base(info.source);
    for (const role of info.roles) {
      if (isImageRole(role) || isAudioRole(role)) row.roles.add(role);
    }
  }
  const rowFor = key => Object.hasOwn(manifest.assets, key) ? rows.get(manifest.assets[key]) : undefined;
  const cast = new Map();
  const addAlias = (alias, name) => {
    const key = normalized(alias);
    if (!cast.has(key)) cast.set(key, new Set());
    cast.get(key).add(name);
  };
  for (const name of manifest.characters || []) if (typeof name === 'string' && name) addAlias(name, name);
  for (const [alias, name] of Object.entries(manifest.characterAliases || {})) if (typeof name === 'string' && name) addAlias(alias, name);
  const bgiExpressionLabel = source => {
    const m = mediaName(source).match(/^(?:chi|mik|ich|nan)\d{2}([a-z])_(\d)(\d{2})([a-z]?)$/i);
    if (!m) return '';
    const [, outfitCode, moodGroup, subIdx, blush] = m;
    const outfit = outfitCode.toUpperCase() === 'B' ? '便服·' : outfitCode.toUpperCase() === 'C' ? '居家·' : '';
    const moodMap = { '0': '微笑', '1': '开心', '2': '害羞', '3': '困扰', '4': '惊讶', '5': '认真', '6': '疑惑', '7': '撒娇', '8': '闭眼', '9': '叹气' };
    return `${outfit}${moodMap[moodGroup] || '表情'}${blush ? '（脸红）' : ''}${subIdx !== '01' ? `#${Number(subIdx)}` : ''}`;
  };
  const addBinding = (row, characterKey, expression, action) => {
    const canonical = bgiExpressionLabel(row.source);
    if (canonical) {
      if (!row.bindings.some(b => b.characterKey === characterKey)) {
        row.bindings.push({ characterKey, expression: canonical, action: '' });
      }
      return;
    }
    if (!row.bindings.some(b => b.characterKey === characterKey && b.expression === expression && b.action === action)) {
      row.bindings.push({ characterKey, expression, action });
    }
  };
  for (const n of graph.nodes) {
    for (const role of ['bg', 'bgm', 'sfx', 'voice']) rowFor(n[role])?.roles.add(role);
    for (const s of [...(n.sprites || []), ...(n.sprite ? [n.sprite] : [])]) {
      const row = rowFor(s.src);
      if (!row || s.hide) continue;
      row.roles.add('portrait');
      addBinding(row, s.characterKey, s.expression || '', s.action || '');
    }
  }
  for (const [key, row] of rows) {
    if (!row.roles.size) {
      const inferred = roleFromPath(row.path);
      if (isImageRole(inferred) || isAudioRole(inferred)) row.roles.add(inferred);
    }
    if (/(?:^|\/)cgs?\//i.test(row.source)) {
      row.roles.add('cg');
      row.roles.delete('bg');
    }
    if (!row.roles.size || !mediaType(row.path)) {
      rows.delete(key);
      continue;
    }
    if (!row.bindings.length && row.roles.has('portrait')) {
      const directories = row.source.split('/').slice(0, -1);
      const names = [...new Set(directories.flatMap(part => [...(cast.get(normalized(part)) || [])]))];
      const label = mediaName(row.source);
      const prefixes = [...cast].filter(([key]) => ['_', '-', ' '].some(separator => normalized(label).startsWith(key + separator)));
      const byPrefix = [...new Set(prefixes.flatMap(([, names]) => [...names]))];
      const character = names.length === 1 ? names[0] : !names.length && byPrefix.length === 1 ? byPrefix[0] : '';
      const prefix = prefixes.filter(([, names]) => names.size === 1 && names.has(character)).sort(([a], [b]) => b.length - a.length)[0]?.[0];
      const exprLabel = bgiExpressionLabel(row.source) || (prefix ? label.slice(prefix.length + 1) : label);
      if (character) addBinding(row, character, exprLabel, '');
    }
    if (row.roles.size > 1) {
      if ([...row.roles].some(role => role !== 'audio' && isAudioRole(role))) row.roles.delete('audio');
      if ([...row.roles].some(role => role !== 'image' && isImageRole(role))) row.roles.delete('image');
    }
  }
  return [...rows.values()].map(row => ({ ...row, roles: [...row.roles] }));
}

export function resolveMediaIssue(manifest, id, path) {
  const issue = Object.hasOwn(manifest.mediaIssues || {}, id) && manifest.mediaIssues[id];
  if (!issue || !Object.values(manifest.assets).includes(path) || !supportsMediaRole(path, issue.role)) throw new Error('此素材不能用于该剧本引用');
  const mediaIssues = { ...manifest.mediaIssues };
  delete mediaIssues[id];
  const row = manifest.mediaCatalog?.[path] || { source: path, roles: [] };
  const repairedMediaIds = Array.isArray(manifest.repairedMediaIds) ? manifest.repairedMediaIds : [];
  return { ...manifest, assets: { ...manifest.assets, [id]: path }, mediaIssues,
    repairedMediaIds: [...repairedMediaIds, id], mediaCatalog: { ...manifest.mediaCatalog,
    [path]: { ...row, roles: [...new Set([...row.roles, issue.role])] }
  } };
}

export function mediaReference(gameId, path) {
  return `game-media:${encodeURIComponent(gameId)}:${encodeURIComponent(path)}`;
}

export function parseMediaReference(value) {
  if (typeof value !== 'string' || !value.startsWith('game-media:')) return null;
  const parts = value.split(':');
  if (parts.length !== 3) return null;
  try { return { gameId: decodeURIComponent(parts[1]), path: decodeURIComponent(parts[2]) }; }
  catch { return null; }
}

export function classifyMedia(manifest, path, role) {
  if (!Object.values(manifest.assets).includes(path) || !supportsMediaRole(path, role)) throw new Error('素材类型与分类不匹配');
  const row = manifest.mediaCatalog?.[path] || { source: path, roles: [] };
  return { ...manifest, mediaCatalog: { ...manifest.mediaCatalog, [path]: { ...row, roles: [role] } } };
}
