import { isAudioRole, isImageRole, mediaReference } from './game-media.js';

export const ASSET_CATEGORIES = [
  { id: 'bg', label: '背景', icon: 'image' },
  { id: 'portrait', label: '立绘', icon: 'users' },
  { id: 'audio', label: '音频', icon: 'music' },
  { id: 'custom', label: '自定义', icon: 'folder' }
];

export function assetCategoryLabel(state, packId, category) {
  return state.libraryFolders?.assetCategoryNames?.[packId]?.[category]
    || ASSET_CATEGORIES.find(item => item.id === category)?.label || '';
}

export function renameAssetCategory(state, { packId, category, name }) {
  const clean = String(name || '').trim().slice(0, 60);
  if (!clean || !ASSET_CATEGORIES.some(item => item.id === category)) throw new Error('请输入有效的分类名称');
  if (ASSET_CATEGORIES.some(item => item.id !== category && assetCategoryLabel(state, packId, item.id) === clean)) {
    throw new Error('同级分类中已有相同名称');
  }
  state.libraryFolders ||= {};
  state.libraryFolders.assetCategoryNames ||= {};
  state.libraryFolders.assetCategoryNames[packId] = { ...state.libraryFolders.assetCategoryNames[packId], [category]: clean };
}

export function assetPackKeyForGame(gameId) {
  return `game:${gameId}`;
}

function customAssetPackKey(id) {
  return id.startsWith('pack:') ? id : `pack:${id}`;
}

export function inferRowCategory(row) {
  const roles = row?.roles || [];
  if (roles.includes('portrait')) return 'portrait';
  if (roles.some(isAudioRole)) return 'audio';
  if (roles.includes('bg') || roles.includes('cg')) return 'bg';
  if (roles.some(isImageRole)) return 'bg';
  return 'custom';
}

export function inferRowDefaultVirtualFolder(row, category) {
  const packId = `game:${row.game.id}`;
  const roles = row.roles || [];
  if (category === 'portrait') {
    const speaker = row.bindings?.find(b => b.characterKey)?.characterKey || '未绑定角色立绘';
    return {
      id: `v:${packId}:portrait:${encodeURIComponent(speaker)}`,
      packId,
      category: 'portrait',
      parentId: null,
      name: speaker,
      virtual: true
    };
  }
  if (category === 'bg') {
    const key = roles.includes('cg') ? 'cg' : 'scene';
    const label = key === 'cg' ? '事件 CG' : '场景背景';
    return {
      id: `v:${packId}:bg:${key}`,
      packId,
      category: 'bg',
      parentId: null,
      name: label,
      virtual: true
    };
  }
  if (category === 'audio') {
    const key = roles.includes('voice') ? 'voice' : roles.includes('sfx') ? 'sfx' : roles.includes('bgm') ? 'bgm' : 'other';
    const label = key === 'voice' ? '角色语音' : key === 'sfx' ? '音效' : key === 'bgm' ? '背景音乐 (BGM)' : '其他音频';
    return {
      id: `v:${packId}:audio:${key}`,
      packId,
      category: 'audio',
      parentId: null,
      name: label,
      virtual: true
    };
  }
  return null;
}

export function collectNormalizedAssets(state, allRows = []) {
  const tree = state.libraryFolders?.assetTree || [];
  const treeById = new Map(tree.map(f => [f.id, f]));
  const locMap = state.libraryLocations?.assets || {};
  const entries = [];
  const legacyPacks = new Map((state.assetPacks || []).map(({ id }) => [id, customAssetPackKey(id)]));
  const localPackId = item => legacyPacks.get(item.packId) || item.packId || 'manual';

  for (const row of allRows) {
    const packId = row.packId || `game:${row.game.id}`;
    const explicit = locMap[row.ref];
    const baseCategory = inferRowCategory(row);
    const categoryOverride = ASSET_CATEGORIES.find(category => explicit === `cat:${category.id}`)?.id;
    const resolvedFolder = explicit && (treeById.has(explicit) || explicit.startsWith(`v:${packId}:`)) ? explicit : null;
    const defaultFolder = inferRowDefaultVirtualFolder(row, baseCategory);
    const vFolder = !categoryOverride && (!resolvedFolder || resolvedFolder === defaultFolder?.id) ? defaultFolder : null;
    entries.push({
      type: 'game',
      key: row.ref,
      packId,
      category: treeById.get(resolvedFolder)?.category || categoryOverride || baseCategory,
      folderId: resolvedFolder || (vFolder ? vFolder.id : null),
      virtualFolder: vFolder,
      name: row.name,
      searchText: `${row.name} ${row.source} ${row.game.manifest.title} ${(row.bindings || []).map(b => b.characterKey).join(' ')}`.toLowerCase(),
      roles: row.roles || [],
      row
    });
  }
  const virtualById = new Map(entries.filter(e => e.virtualFolder).map(e => [e.virtualFolder.id, e.virtualFolder]));
  const cgFolder = packId => ({
    id: `v:${packId}:bg:${packId.startsWith('game:') ? 'generated-cg' : 'cg'}`,
    packId, category: 'bg', parentId: null, name: 'AI 生成 CG', virtual: true
  });
  for (const item of state.gallery || []) {
    const folder = cgFolder(localPackId(item));
    if (!item.category || locMap[`cg:${item.id}`] === folder.id) virtualById.set(folder.id, folder);
  }
  const localFolder = key => treeById.get(locMap[key]) || virtualById.get(locMap[key]);

  for (let i = 0; i < (state.assets || []).length; i++) {
    const item = state.assets[i];
    const key = `asset:${item.id}`;
    const defaultCategory = item.kind === 'portrait' ? 'portrait' : 'bg';
    const packId = localPackId(item);
    const folder = localFolder(key);
    entries.push({
      type: 'custom-asset',
      key,
      packId: folder?.packId || packId,
      category: folder?.category || item.category || defaultCategory,
      folderId: folder ? folder.id : null,
      virtualFolder: folder?.virtual ? folder : null,
      name: item.name,
      searchText: `${item.name} ${item.kind || ''}`.toLowerCase(),
      roles: [item.kind === 'portrait' ? 'portrait' : 'bg'],
      item,
      index: i
    });
  }

  for (let i = 0; i < (state.gallery || []).length; i++) {
    const g = state.gallery[i];
    const key = `cg:${g.id}`;
    const packId = localPackId(g);
    const folder = localFolder(key);
    const category = g.category || 'bg';
    const vFolder = !folder && !g.category ? cgFolder(packId) : null;
    entries.push({
      type: 'custom-cg',
      key,
      packId: folder?.packId || packId,
      category: folder?.category || category,
      folderId: folder?.id || vFolder?.id || null,
      virtualFolder: folder?.virtual ? folder : vFolder,
      name: g.name || g.scene || 'CG',
      searchText: `${g.name || ''} ${g.scene || ''} cg`.toLowerCase(),
      roles: ['cg'],
      item: g,
      index: i
    });
  }

  for (let i = 0; i < (state.audioAssets || []).length; i++) {
    const a = state.audioAssets[i];
    const key = `audio:${a.id}`;
    const packId = localPackId(a);
    const folder = localFolder(key);
    entries.push({
      type: 'custom-audio',
      key,
      packId: folder?.packId || packId,
      category: folder?.category || 'audio',
      folderId: folder ? folder.id : null,
      virtualFolder: folder?.virtual ? folder : null,
      name: a.name,
      searchText: `${a.name} audio bgm`.toLowerCase(),
      roles: ['bgm'],
      item: a,
      index: i
    });
  }

  return entries;
}

export function listAssetPacks(state, entries = []) {
  const packs = [];
  const counts = new Map();
  const previews = new Map();
  for (const e of entries) {
    counts.set(e.packId, (counts.get(e.packId) || 0) + 1);
    if (!previews.has(e.packId)) {
      if (e.type === 'game' && (e.roles.includes('bg') || e.roles.includes('cg'))) previews.set(e.packId, e.row.ref);
      else if (e.item?.data && e.category !== 'audio') previews.set(e.packId, e.item.data);
    }
  }
  for (const g of Object.values(state.games || {})) {
    const packId = `game:${g.id}`;
    if (g.mediaRemoved || (!counts.has(packId) && !g.manifest.assetCover)) continue;
    const firstImgRow = entries.find(e => e.packId === packId && e.category === 'bg')?.row || entries.find(e => e.packId === packId && e.category === 'portrait')?.row;
    const coverCleared = Boolean(g.manifest.assetCoverCleared) && !g.manifest.assetCover;
    packs.push({
      id: packId,
      kind: 'game',
      game: g,
      name: g.manifest.assetName || g.manifest.title,
      cover: coverCleared ? '' : (g.manifest.assetCover || g.manifest.cover || previews.get(packId) || (firstImgRow ? firstImgRow.ref : '')),
      coverCleared,
      count: counts.get(packId) || 0
    });
  }
  for (const customPack of state.assetPacks || []) {
    const packId = customAssetPackKey(customPack.id);
    const coverCleared = Boolean(customPack.coverCleared) && !customPack.cover;
    packs.push({
      id: packId,
      kind: 'custom-pack',
      customPack,
      name: customPack.name,
      cover: coverCleared ? '' : (customPack.cover || previews.get(packId) || ''),
      coverCleared,
      count: counts.get(packId) || 0
    });
  }
  const manualCount = counts.get('manual') || 0;
  const manualFolders = (state.libraryFolders?.assetTree || []).some(f => f.packId === 'manual');
  if (manualCount || manualFolders) {
    const coverCleared = Boolean(state.manualAssetPackCoverCleared) && !state.manualAssetPackCover;
    packs.push({
      id: 'manual',
      kind: 'manual',
      name: state.manualAssetPackName || '默认个人素材库',
      cover: coverCleared ? '' : (state.manualAssetPackCover || previews.get('manual') || ''),
      coverCleared,
      count: manualCount
    });
  }
  return packs;
}

export function getAllFoldersInPack(state, entries, packId, category) {
  const realFolders = (state.libraryFolders?.assetTree || [])
    .filter(f => f.packId === packId && (!category || f.category === category))
    .map(f => ({ ...f, virtual: false }));
  const byId = new Map(realFolders.map(f => [f.id, f]));
  const virtualParents = new Set(realFolders.map(folder => folder.parentId).filter(id => id?.startsWith('v:')));
  for (const e of entries) {
    if (e.packId !== packId) continue;
    const original = virtualParents.size && e.row ? inferRowDefaultVirtualFolder(e.row, inferRowCategory(e.row)) : null;
    const folder = e.virtualFolder || (virtualParents.has(original?.id) ? original : null);
    if (!folder || (category && folder.category !== category) || byId.has(folder.id)) continue;
    const name = state.libraryFolders?.assetFolderNames?.[folder.id] || folder.name;
    byId.set(folder.id, { ...folder, name });
  }
  return [...byId.values()];
}

export function listNodeContents(state, entries, { packId, category, folderId = null, query = '' } = {}) {
  const q = String(query || '').trim().toLowerCase();
  const packEntries = entries.filter(e => e.packId === packId);

  if (!category) {
    const catStats = new Map(ASSET_CATEGORIES.map(c => [c.id, 0]));
    for (const e of packEntries) catStats.set(e.category, (catStats.get(e.category) || 0) + 1);
    return {
      mode: 'categories',
      categories: ASSET_CATEGORIES.map(c => ({ ...c, label: assetCategoryLabel(state, packId, c.id), count: catStats.get(c.id) || 0 })),
      folders: [],
      items: q ? packEntries.filter(e => e.searchText.includes(q)) : []
    };
  }

  const folders = getAllFoldersInPack(state, packEntries, packId, category);
  const folderById = new Map(folders.map(f => [f.id, f]));
  const childCountCache = new Map();
  const directCounts = new Map();
  for (const entry of packEntries) {
    if (entry.category === category && entry.folderId) {
      directCounts.set(entry.folderId, (directCounts.get(entry.folderId) || 0) + 1);
    }
  }
  const childrenMap = new Map();
  for (const f of folders) {
    const pKey = f.parentId || '__root__';
    if (!childrenMap.has(pKey)) childrenMap.set(pKey, []);
    childrenMap.get(pKey).push(f);
  }

  const countSubtree = fId => {
    if (childCountCache.has(fId)) return childCountCache.get(fId);
    let total = directCounts.get(fId) || 0;
    for (const child of childrenMap.get(fId) || []) total += countSubtree(child.id);
    childCountCache.set(fId, total);
    return total;
  };

  const directFolders = (childrenMap.get(folderId || '__root__') || []).map(f => ({
    ...f,
    itemCount: countSubtree(f.id)
  }));

  const directItems = q
    ? packEntries.filter(e => e.category === category && e.searchText.includes(q) && (!folderId || isDescendantOrSelf(folderById, e.folderId, folderId)))
    : packEntries.filter(e => e.category === category && (folderId ? e.folderId === folderId : !e.folderId));

  const breadcrumb = [];
  let cursorId = folderId;
  const guard = new Set();
  while (cursorId && folderById.has(cursorId) && !guard.has(cursorId)) {
    guard.add(cursorId);
    const f = folderById.get(cursorId);
    breadcrumb.unshift(f);
    cursorId = f.parentId || null;
  }

  return { mode: 'folder', folders: directFolders, items: directItems, breadcrumb, allFolders: folders };
}

export function assetSelectionGroups(entries, packId, nodeView) {
  if (nodeView.mode === 'categories') {
    const groups = new Map(nodeView.categories.map(category => [category.id, []]));
    for (const entry of entries) if (entry.packId === packId) groups.get(entry.category)?.push(entry.key);
    return groups;
  }
  const groups = new Map(nodeView.folders.map(folder => [folder.id, []]));
  const folders = new Map(nodeView.allFolders.map(folder => [folder.id, folder]));
  for (const entry of entries) {
    if (entry.packId !== packId || !entry.folderId) continue;
    const seen = new Set();
    for (let id = entry.folderId; id && !seen.has(id); id = folders.get(id)?.parentId) {
      if (groups.has(id)) {
        groups.get(id).push(entry.key);
        break;
      }
      seen.add(id);
    }
  }
  return groups;
}

function isDescendantOrSelf(folderById, candidateId, ancestorId) {
  let cur = candidateId;
  const seen = new Set();
  while (cur && !seen.has(cur)) {
    if (cur === ancestorId) return true;
    seen.add(cur);
    cur = folderById.get(cur)?.parentId || null;
  }
  return false;
}

export function createAssetTreeFolder(state, { packId, category, parentId = null, name, cover = '' }, entries = []) {
  const cleanName = String(name || '').trim().slice(0, 60);
  if (!cleanName) throw new Error('请输入分类名称');
  state.libraryFolders ||= {};
  state.libraryFolders.assetTree ||= [];
  const folders = getAllFoldersInPack(state, entries, packId, category);
  if (parentId && !folders.some(f => f.id === parentId)) throw new Error('找不到上级分类');
  const dup = folders.some(f => (f.parentId || null) === (parentId || null) && f.name === cleanName);
  if (dup) throw new Error('同级分类中已有相同名称');
  const folder = {
    id: `af-${globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : Date.now()}`,
    packId,
    category,
    parentId: parentId || null,
    name: cleanName,
    cover: cover || ''
  };
  state.libraryFolders.assetTree.push(folder);
  return folder;
}

export function renameAssetTreeFolder(state, entries, { id, packId, category, name }) {
  const cleanName = String(name || '').trim().slice(0, 60);
  if (!cleanName) throw new Error('请输入分类名称');
  const folders = getAllFoldersInPack(state, entries, packId, category);
  const folder = folders.find(f => f.id === id);
  if (!folder) throw new Error('找不到该分类');
  if (folders.some(f => f.id !== id && (f.parentId || null) === (folder.parentId || null) && f.name === cleanName)) {
    throw new Error('同级分类中已有相同名称');
  }
  if (folder.virtual) {
    state.libraryFolders ||= {};
    state.libraryFolders.assetFolderNames ||= {};
    state.libraryFolders.assetFolderNames[id] = cleanName;
  } else {
    state.libraryFolders.assetTree.find(f => f.id === id).name = cleanName;
  }
}

// Prepare the library updates without touching story, character or world records.
export function removeAssetPacks(state, entries, packIds) {
  const games = { ...state.games };
  const gameIds = [];
  for (const [id, game] of Object.entries(games)) {
    if (!packIds.has(assetPackKeyForGame(id)) || game.mediaRemoved) continue;
    games[id] = { ...game, mediaRemoved: true };
    gameIds.push(id);
  }
  const removedKeys = new Set(entries.filter(entry => packIds.has(entry.packId)).map(entry => entry.key));
  const assets = { ...state.libraryLocations?.assets };
  for (const key of removedKeys) delete assets[key];
  const assetTree = (state.libraryFolders?.assetTree || []).filter(folder => !packIds.has(folder.packId));
  const assetFolderNames = Object.fromEntries(Object.entries(state.libraryFolders?.assetFolderNames || {})
    .filter(([id]) => ![...packIds].some(packId => id.startsWith(`v:${packId}:`))));
  const assetCategoryNames = Object.fromEntries(Object.entries(state.libraryFolders?.assetCategoryNames || {})
    .filter(([id]) => !packIds.has(id)));
  const patch = {
    games,
    assets: (state.assets || []).filter(item => !removedKeys.has(`asset:${item.id}`)),
    gallery: (state.gallery || []).filter(item => !removedKeys.has(`cg:${item.id}`)),
    audioAssets: (state.audioAssets || []).filter(item => !removedKeys.has(`audio:${item.id}`)),
    assetPacks: (state.assetPacks || []).filter(pack => !packIds.has(customAssetPackKey(pack.id))),
    libraryLocations: { ...state.libraryLocations, assets },
    libraryFolders: { ...state.libraryFolders, assetTree, assetFolderNames, assetCategoryNames }
  };
  if (packIds.has('manual')) {
    patch.manualAssetPackCover = '';
    patch.manualAssetPackCoverCleared = false;
    patch.manualAssetPackName = '';
  }
  return { patch, gameIds, removedKeys };
}

export function deleteAssetTreeFolder(state, folderId) {
  const tree = state.libraryFolders?.assetTree || [];
  const target = tree.find(f => f.id === folderId);
  if (!target) return false;
  const toDelete = new Set([folderId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const f of tree) {
      if (f.parentId && toDelete.has(f.parentId) && !toDelete.has(f.id)) {
        toDelete.add(f.id);
        changed = true;
      }
    }
  }
  state.libraryFolders.assetTree = tree.filter(f => !toDelete.has(f.id));
  const loc = state.libraryLocations?.assets || {};
  for (const [k, v] of Object.entries(loc)) {
    if (toDelete.has(v)) {
      if (target.parentId) loc[k] = target.parentId;
      else delete loc[k];
    }
  }
  return true;
}

/**
 * Collect all selectable cover image candidates across gallery, standalone assets, and imported game media.
 */
export function collectCoverPickerCandidates(state, gameRows = []) {
  const candidates = [];
  for (const g of state?.gallery || []) {
    if (!g?.data) continue;
    const label = g.name || g.scene || '相册 CG';
    candidates.push({
      val: g.data,
      label,
      category: 'cg',
      packId: 'local:gallery',
      packTitle: '相册 CG',
      tooltip: `相册 CG · ${label}`,
      search: `相册 cg ${label}`.toLowerCase()
    });
  }
  for (const a of state?.assets || []) {
    if (!a?.data) continue;
    const label = a.name || '本地素材';
    candidates.push({
      val: a.data,
      label,
      category: 'custom',
      packId: 'local:assets',
      packTitle: '本地素材',
      tooltip: `本地素材 · ${label}`,
      search: `本地素材 ${label}`.toLowerCase()
    });
  }
  for (const r of gameRows || []) {
    const roles = Array.isArray(r?.roles) ? r.roles : [];
    if (!roles.some(isImageRole)) continue;
    const category = roles.includes('cg')
      ? 'cg'
      : roles.includes('portrait')
        ? 'portrait'
        : roles.includes('bg')
          ? 'bg'
          : 'other';
    const packId = assetPackKeyForGame(r.game.id);
    const packTitle = r.game.manifest?.title || '作品素材';
    const label = r.name || r.source || '素材图片';
    const bindings = (r.bindings || []).map(b => b.characterKey).filter(Boolean).join(' ');
    candidates.push({
      val: r.ref,
      label,
      category,
      packId,
      packTitle,
      tooltip: `${packTitle} · ${r.source || label}`,
      search: `${label} ${r.source || ''} ${packTitle} ${bindings}`.toLowerCase()
    });
  }
  return candidates;
}

/**
 * Filter cover picker candidates by category, pack, and keyword query.
 */
export function filterCoverPickerCandidates(candidates = [], { category = 'all', packId = 'all', query = '' } = {}) {
  const q = String(query || '').trim().toLowerCase();
  return (candidates || []).filter(item => {
    if (category !== 'all' && item.category !== category) return false;
    if (packId !== 'all' && item.packId !== packId) return false;
    if (q && !(item.search || item.label?.toLowerCase() || '').includes(q)) return false;
    return true;
  });
}

function resolvePackGameMediaRef(game, rawVal) {
  if (!rawVal || !game) return rawVal || '';
  if (rawVal.startsWith('game-media:') || rawVal.startsWith('data:') || rawVal.startsWith('/')) return rawVal;
  const assets = game.manifest?.assets || {};
  if (Object.hasOwn(assets, rawVal)) return mediaReference(game.id, assets[rawVal]);
  if (Object.values(assets).includes(rawVal)) return mediaReference(game.id, rawVal);
  return rawVal;
}

/**
 * Group library characters into visual pack cards with game-cover fallback and empty-folder support.
 */
export function listCharacterPacks(state, folders = [], getFolderId, gameRows = []) {
  const membersByFolder = new Map();
  for (const card of state?.characterLibrary || []) {
    const fid = getFolderId(card);
    if (!membersByFolder.has(fid)) membersByFolder.set(fid, []);
    membersByFolder.get(fid).push(card);
  }
  const gamesList = Object.values(state?.games || {});
  return (folders || []).map(folder => {
    const members = membersByFolder.get(folder.id) || [];
    const memberWithGame = members.find(m => m.gameMediaId && state?.games?.[m.gameMediaId]);
    const game = (folder.gameId ? state?.games?.[folder.gameId] : null)
      || (memberWithGame ? state.games[memberWithGame.gameMediaId] : null)
      || gamesList.find(g => `group:${g.manifest?.title}` === folder.id)
      || null;
    const coverCleared = Boolean(folder.coverCleared) && !folder.cover;
    const gamePreviewRow = game
      ? (gameRows.find(r => r.game?.id === game.id && r.roles?.includes('bg'))
        || gameRows.find(r => r.game?.id === game.id && r.roles?.includes('cg'))
        || gameRows.find(r => r.game?.id === game.id && r.roles?.some(isImageRole)))
      : null;
    const rawMemberCover = members.map(m => resolvePackGameMediaRef(state?.games?.[m.gameMediaId] || game, m.cover || m.portrait || '')).find(Boolean) || '';
    const rawGameCover = game ? resolvePackGameMediaRef(game, game.manifest?.cover || game.manifest?.assetCover || '') : '';
    const cover = coverCleared
      ? ''
      : (resolvePackGameMediaRef(game, folder.cover) || rawGameCover || gamePreviewRow?.ref || rawMemberCover || '');
    const names = members.map(m => m.name).filter(Boolean);
    const subtitle = names.length
      ? `${names.slice(0, 4).join(' · ')}${names.length > 4 ? ` 等 ${names.length} 位` : ''}`
      : '空角色包 · 打开后可新建角色';
    return {
      id: folder.id,
      name: folder.name,
      cover,
      coverCleared,
      game,
      members,
      count: members.length,
      subtitle
    };
  });
}
