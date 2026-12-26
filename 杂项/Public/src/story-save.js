import { crc32 } from './zip.js';
import { mediaReference, parseMediaReference } from './game-media.js';

export function scrubSavedModelKeys(value) {
  if (!value || typeof value !== 'object') return value;
  const pending = [value];
  const visited = new WeakSet();
  while (pending.length) {
    const item = pending.pop();
    if (visited.has(item)) continue;
    visited.add(item);
    for (const override of Object.values(item.modelOverrides || {})) {
      if (override && typeof override === 'object' && Object.hasOwn(override, 'apiKey')) override.apiKey = '';
    }
    for (const child of Object.values(item)) if (child && typeof child === 'object') pending.push(child);
  }
  return value;
}

const timelineFields = new Set([
  'nodes', 'entryNodeId', 'currentNodeId', 'timelines', 'timelineWorkflows',
  'activeTimelineWorkflowId', 'timelineLayout', 'replay', 'replayHistory', 'exploredNodeIds'
]);

export function activeStageTimeline(state) {
  const timeline = state.stageTimeline;
  const story = state.story;
  if (!timeline || !story?.loadedSaveId || story.loadedSaveId !== timeline.saveId) return null;
  const sameSource = timeline.kind === 'game' ? Boolean(story.gameId && timeline.gameId === story.gameId)
    : timeline.kind === 'story' && Boolean(story.storyProjectId && timeline.storyProjectId === story.storyProjectId);
  return sameSource ? timeline : null;
}

export function activeStageSnapshot(state) {
  const snapshot = state.stageSnapshot;
  const story = state.story;
  if (!snapshot || !story) return null;
  return snapshot.sessionId === (story.loadedSaveId || story.id) ? snapshot : null;
}

export function stageTimelineSource(state, source, kind) {
  const timeline = activeStageTimeline(state);
  if (!source || timeline?.kind !== kind || source.id !== (kind === 'game' ? timeline.gameId : timeline.storyProjectId)) return source;
  return new Proxy(source, {
    get(target, key) {
      return timelineFields.has(key) ? timeline[key] : target[key];
    },
    set(target, key, value) {
      if (timelineFields.has(key)) timeline[key] = value;
      else target[key] = value;
      return true;
    },
    deleteProperty(target, key) {
      return timelineFields.has(key) ? delete timeline[key] : delete target[key];
    }
  });
}

export function saveKind(save) {
  if (['manual', 'auto', 'switch', 'import'].includes(save.kind)) return save.kind;
  if (save.label === '自动存档' || String(save.label || '').startsWith('自动快照')) return 'auto';
  if (save.label === '故事切换前') return 'switch';
  return save.label === '导入存档' ? 'import' : 'manual';
}

export const isAutomaticSave = save => ['auto', 'switch'].includes(saveKind(save));
// Quota is per work, while replacement is scoped to a particular route.
function workKey(story = {}) {
  if (story.gameId) return 'game:' + story.gameId;
  if (story.storyProjectId) return 'project:' + story.storyProjectId;
  return 'story:' + (story.id || story.timelineId || '');
}
const routeKey = story => story?.timelineId || story?.timelineWorkflowId || story?.id || '';

// One replaceable resume slot per work. Explicit manual saves and legacy
// switch snapshots never participate in that replacement.
export function isResumeSlot(slot, target) {
  return slot?.kind === 'switch' && slot.turningKey === 'resume'
    && (target?.gameId ? slot.story?.gameId === target.gameId
      : Boolean(target?.storyProjectId && slot.story?.storyProjectId === target.storyProjectId));
}

/** Automatic saves kept per story (previously a single global budget across all stories). */
export const AUTO_SAVE_LIMIT = 30;

export function addSave(records, snapshot) {
  if (!isAutomaticSave(snapshot)) return [snapshot, ...records];
  const work = workKey(snapshot.story);
  const route = routeKey(snapshot.story);
  const turningKey = typeof snapshot.turningKey === 'string' ? snapshot.turningKey : '';
  const replace = saveKind(snapshot) === 'auto';
  let used = 1;
  return [snapshot, ...records.filter(save => {
    if (!isAutomaticSave(save) || workKey(save.story) !== work) return true;
    if (replace && saveKind(save) === 'auto' && routeKey(save.story) === route &&
        (typeof save.turningKey === 'string' ? save.turningKey : '') === turningKey) return false;
    return ++used <= AUTO_SAVE_LIMIT;
  })];
}

/**
 * Determine whether the just-completed plot step represents a genuine canon or AI
 * timeline turning point (where a new milestone/branch/chapter/ending node is reached or created).
 */
export function detectPlotTurningPoint({
  mode = 'demo',
  choiceIndex = null,
  prevChoicesCount = 0,
  nextChoicesCount = 0,
  prevChapter = '',
  nextChapter = '',
  prevTurn = 0,
  prevImpact = '',
  nextImpact = '',
  prevRejoinNodeId = '',
  nextRejoinNodeId = '',
  endingId = null,
  endingTitle = '',
  authoredNodeChanged = false,
  nextAuthoredNodeId = '',
  nodeId = '',
  timelineId = '',
  addedFlagsCount = 0,
  addedEndingsCount = 0
} = {}) {
  const cleanPrevCh = String(prevChapter || '').trim();
  const cleanNextCh = String(nextChapter || '').trim();
  const chapterChanged = Boolean(cleanNextCh && cleanPrevCh && cleanPrevCh !== cleanNextCh);

  if (mode === 'script') {
    if (endingId) {
      return { reason: endingTitle ? `原作结局「${endingTitle}」` : '原作结局', turningKey: `script-end:${endingId}` };
    }
    if (choiceIndex != null || prevChoicesCount > 0) {
      return { reason: '原作分支抉择', turningKey: `script-choice:${nodeId}` };
    }
    if (chapterChanged) {
      return { reason: `章节「${cleanNextCh}」`, turningKey: `script-ch:${cleanNextCh}:${nodeId}` };
    }
    if (nextChoicesCount > 0) {
      return { reason: '原作分歧点', turningKey: `script-hub:${nodeId}` };
    }
    return null;
  }

  if (mode === 'chat') return null;

  if (endingId) {
    return { reason: endingTitle ? `达成结局「${endingTitle}」` : '达成结局', turningKey: `ai-end:${endingId}` };
  }
  if (mode === 'hijack' && prevTurn === 0) {
    return { reason: '新建 AI 对话分支', turningKey: `fork-start:${timelineId || nodeId}` };
  }
  if (mode === 'hijack' && prevImpact !== nextImpact && (nextImpact === 'major' || nextImpact === 'converging')) {
    return {
      reason: nextImpact === 'major' ? '展开独立分支线' : '收束回归原作',
      turningKey: `fork-impact:${timelineId}:${nextImpact}`
    };
  }
  if (nextRejoinNodeId && nextRejoinNodeId !== prevRejoinNodeId) {
    return { reason: '转回原作线', turningKey: `fork-rejoin:${timelineId}:${nextRejoinNodeId}` };
  }
  if (authoredNodeChanged && nextAuthoredNodeId) {
    return { reason: '进入新剧情节点', turningKey: `authored:${nextAuthoredNodeId}` };
  }
  if (addedFlagsCount > 0 || addedEndingsCount > 0) {
    return { reason: '诞生新剧情数值或结局条件', turningKey: `ai-rules:${prevTurn + 1}` };
  }
  if (chapterChanged) {
    return { reason: `进入「${cleanNextCh}」`, turningKey: `ai-ch:${cleanNextCh}` };
  }
  return null;
}

const packageKeys = new WeakMap();

// Older saves have only the exact key, even if made between two repairs.
// Repairs append an optional uploaded file followed by its alias. The key's
// length identifies at most one earlier prefix. Verify its full key lazily.
function previousRepairMatcher(source, repairs, sourceKey, fingerprint) {
  if (repairs.length < 2) return;
  const versions = new Map();
  let length = Number.parseInt(sourceKey, 10);
  for (let i = 0; i < repairs.length - 1; i++) {
    const entry = repairs[i];
    length += JSON.stringify(entry).length + (source.length || i ? 1 : 0);
    if (entry[0] !== entry[1]) versions.set(length, { count: i + 1 });
  }
  if (!versions.size) return;
  return key => {
    const version = versions.get(Number.parseInt(key, 10));
    if (!version) return false;
    version.key ??= fingerprint(source.concat(repairs.slice(0, version.count)));
    return key === version.key;
  };
}

function packageIdentity(game) {
  const { manifest, graph } = game;
  const cached = packageKeys.get(manifest);
  if (cached?.graph === graph && cached.nodes === graph.nodes) return cached;
  // Visual add-ons under this directory don't affect the source route or saves.
  const presentation = new Set((Array.isArray(manifest.presentationAssets) ? manifest.presentationAssets : [])
    .filter(path => typeof path === 'string' && path.startsWith('media/sprites/工作台主角/')));
  const assets = Object.entries(manifest.assets || {}).filter(([name, path]) => name !== path || !presentation.has(path));
  const flags = Object.entries(manifest.initialFlags || {}).sort();
  const fingerprint = entries => {
    const data = JSON.stringify([manifest.entryNodeId, flags, entries.sort(), graph.nodes]);
    return `${data.length}:${crc32(new TextEncoder().encode(data)).toString(16)}`;
  };
  // Keep the exact v0.0.3 key for installs. Only the aliases created by the
  // missing-media repair tool and its uploads are optional for save loading.
  const repaired = new Set(Array.isArray(manifest.repairedMediaIds) ? manifest.repairedMediaIds : []);
  const source = [], repairs = [];
  for (const entry of assets) {
    const [name, path] = entry;
    const repair = name === path ? path.startsWith('media/other/补传/')
      : /^media-ref-\d+$/.test(name) || repaired.has(name);
    (repair ? repairs : source).push(entry);
  }
  const key = fingerprint(assets);
  const sourceKey = repairs.length ? fingerprint(source) : key;
  const identity = { graph, nodes: graph.nodes, key, sourceKey,
    matchesPrevious: previousRepairMatcher(source, repairs, sourceKey, fingerprint) };
  packageKeys.set(manifest, identity);
  return identity;
}

export function savedPackageKey(game) {
  return packageIdentity(game).key;
}

export function savePackageReference(game) {
  const { key, sourceKey } = packageIdentity(game);
  return { title: game.manifest.title, key, ...(sourceKey !== key && { sourceKey }) };
}

export function resolveSavePackage(save, games = {}) {
  const story = save?.story;
  if (!story?.gameId) return null;
  const local = Object.hasOwn(games, story.gameId) && games[story.gameId];
  const key = save.package?.key;
  if (local && (!key || savedPackageKey(local) === key)) return local;
  if (key) {
    const compatibleSource = game => {
      const candidate = packageIdentity(game);
      return candidate.sourceKey === (save.package.sourceKey || key)
        || (!save.package.sourceKey && typeof key === 'string' && candidate.matchesPrevious?.(key));
    };
    if (local && compatibleSource(local)) return local;
    const installed = Object.values(games);
    const exact = installed.findLast(game => savedPackageKey(game) === key);
    if (exact) return exact;
    const repaired = installed.filter(compatibleSource);
    // Two differently repaired copies are not interchangeable without an ID.
    return repaired.length === 1 ? repaired[0] : null;
  }
  const compatible = Object.values(games).filter(game => {
    if (game.manifest.title !== (save.package?.title || story.title)) return false;
    const node = game.graph.nodes.find(node => node.id === (story.fork?.sourceNodeId || story.nodeId));
    if (!node || (story.mode === 'script' && (node.text || '') !== story.line?.text)) return false;
    const stage = story.sourceReplay?.stage || story.sourceStage;
    return [stage?.bg, stage?.bgm, ...(Array.isArray(stage?.sprites) ? stage.sprites : []).map(sprite => sprite.src)]
      .every(asset => !asset || Object.hasOwn(game.manifest.assets, asset) || Object.hasOwn(game.manifest.mediaIssues || {}, asset));
  });
  if (!compatible.length) return null;
  const selected = compatible.at(-1);
  return compatible.every(game => savedPackageKey(game) === savedPackageKey(selected)) ? selected : null;
}


// An explicitly marked scene-only revision reuses the installed media and route.
// Existing timeline edits, story branches and save IDs belong to the player.
export function applySceneBackgroundUpdate(state, incoming) {
  const { id, sceneUpdateBase } = incoming.manifest;
  if (!id || !sceneUpdateBase) return null;
  const matches = Object.values(state.games || {}).filter(g => g.manifest.id === id && !g.mediaRemoved);
  const installed = matches.find(g => g.id === state.story?.gameId) || matches.at(-1);
  if (!installed) return null;
  const currentKey = savedPackageKey(installed);
  const nextKey = savedPackageKey(incoming);
  if (currentKey === nextKey) return { game: installed, count: 0 };
  if (sceneUpdateBase !== currentKey || incoming.graph.nodes.length !== installed.graph.nodes.length) {
    throw new Error('本机作品版本不同，已保留当前剧本和存档。请核对场景更新包。');
  }
  const edits = new Map();
  const nodes = installed.graph.nodes.map((node, index) => {
    const next = incoming.graph.nodes[index];
    if (node.id !== next.id) throw new Error('场景更新包的剧情节点顺序不匹配。');
    if (node.bg === next.bg) return node;
    if (!next.bg || !Object.hasOwn(installed.manifest.assets, next.bg)) throw new Error('场景更新引用了作品库中缺少的背景。');
    edits.set(node.id, { before: node.bg || '', after: next.bg });
    return { ...node, bg: next.bg };
  });
  const game = { ...installed, graph: { ...installed.graph, nodes } };
  if (savedPackageKey(game) !== nextKey) throw new Error('作品包存在其他改动，无法只更新场景背景。');
  function updateStage(id, stage) {
    const edit = edits.get(id);
    if (stage && edit && (!stage.bg || stage.bg === edit.before)) stage.bg = edit.after;
  }
  function updateStory(story) {
    if (!story || story.gameId !== game.id) return;
    updateStage(story.nodeId, story.sourceStage);
    updateStage(story.sourceReplay?.nodeId, story.sourceReplay?.stage);
    const ref = parseMediaReference(story.background);
    const edit = edits.get(story.nodeId);
    if (edit && ref?.gameId === game.id && ref.path === edit.before) story.background = '';
    for (const point of story.checkpoints || []) {
      updateStage(point.nodeId, point.sourceStage);
      updateStage(point.sourceReplay?.nodeId, point.sourceReplay?.stage);
    }
  }
  function updateTimeline(data) {
    updateStage(data?.replay?.nodeId, data?.replay?.stage);
    for (const cursor of data?.replayHistory || []) updateStage(cursor.nodeId, cursor.stage);
    for (const fork of data?.timelines || []) updateStory(fork.story);
    for (const flow of data?.timelineWorkflows || []) {
      for (const node of flow.nodes || []) {
        if (node.canonNodeId !== node.id) continue;
        const edit = edits.get(node.id);
        if (!edit) continue;
        const ref = parseMediaReference(node.bg);
        if (!node.bg || node.bg === edit.before) node.bg = edit.after;
        else if (ref?.gameId === game.id && ref.path === edit.before) node.bg = mediaReference(game.id, edit.after);
      }
    }
  }
  updateTimeline(game);
  updateStory(state.story);
  if (state.stageTimeline?.gameId === game.id) updateTimeline(state.stageTimeline);
  for (const save of state.saves || []) {
    if (save.story?.gameId !== game.id || (save.package?.key && save.package.key !== currentKey)) continue;
    updateStory(save.story);
    updateTimeline(save.timelineState);
    save.package = savePackageReference(game);
  }
  state.games[game.id] = game;
  return { game, count: edits.size };
}

export function rebindSavePackage(save, gameId) {
  const oldId = save.story.gameId;
  if (!oldId || oldId === gameId) return save;
  const snapshot = structuredClone(save);
  const media = value => {
    const ref = parseMediaReference(value);
    return ref?.gameId === oldId ? mediaReference(gameId, ref.path) : value;
  };
  const rebindMedia = entry => {
    if (!entry) return;
    for (const key of ['portrait', 'reference', 'avatar', 'cover', 'background']) {
      if (entry[key]) entry[key] = media(entry[key]);
    }
    for (const variants of [entry.expressions, entry.actions]) {
      if (Array.isArray(variants)) for (const variant of variants) if (variant?.image) variant.image = media(variant.image);
    }
    if (entry.gameMediaId === oldId) entry.gameMediaId = gameId;
    for (const kind of ['image', 'tts', 'decision']) {
      const key = kind + 'WorkflowId';
      const id = entry[key];
      const prefix = 'pack-' + oldId + '-';
      if (typeof id === 'string' && id.startsWith(prefix) && id.endsWith('-' + kind)) {
        entry[key] = 'pack-' + gameId + '-' + id.slice(prefix.length);
      }
    }
  };
  const checkpoints = Array.isArray(snapshot.story.checkpoints) ? snapshot.story.checkpoints : [];
  const tlStories = Array.isArray(snapshot.timelineState?.timelines)
    ? snapshot.timelineState.timelines.flatMap(tl => tl?.story ? [tl.story, ...(Array.isArray(tl.story.checkpoints) ? tl.story.checkpoints : [])] : [])
    : [];
  if (Array.isArray(snapshot.timelineState?.timelineWorkflows)) {
    for (const workflow of snapshot.timelineState.timelineWorkflows) {
      if (Array.isArray(workflow?.nodes)) for (const node of workflow.nodes) if (node?.bg) node.bg = media(node.bg);
    }
  }
  for (const story of [snapshot.story, ...checkpoints, ...tlStories].filter(Boolean)) {
    story.gameId = gameId;
    if (story.id === oldId) story.id = gameId;
    rebindMedia(story);
    rebindMedia(story.player);
  }
  if (Array.isArray(snapshot.characters)) snapshot.characters.forEach(rebindMedia);
  if (snapshot.world?.cover) snapshot.world.cover = media(snapshot.world.cover);
  if (snapshot.timelineState?.gameId === oldId) snapshot.timelineState.gameId = gameId;
  if (snapshot.presentation?.audio?.bgmId) snapshot.presentation.audio.bgmId = media(snapshot.presentation.audio.bgmId);
  return snapshot;
}
