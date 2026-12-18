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
export function savedPackageKey(game) {
  const { manifest, graph } = game;
  const cached = packageKeys.get(manifest);
  if (cached?.graph === graph) return cached.key;
  // Visual add-ons under this directory don't affect the source route or saves.
  const presentation = new Set((Array.isArray(manifest.presentationAssets) ? manifest.presentationAssets : [])
    .filter(path => typeof path === 'string' && path.startsWith('media/sprites/工作台主角/')));
  const data = JSON.stringify([manifest.entryNodeId, Object.entries(manifest.initialFlags || {}).sort(),
    Object.entries(manifest.assets || {}).filter(([name, path]) => name !== path || !presentation.has(path)).sort(), graph.nodes]);
  const key = `${data.length}:${crc32(new TextEncoder().encode(data)).toString(16)}`;
  packageKeys.set(manifest, { graph, key });
  return key;
}

export function resolveSavePackage(save, games = {}) {
  const story = save?.story;
  if (!story?.gameId) return null;
  if (Object.hasOwn(games, story.gameId)) {
    const game = games[story.gameId];
    if (!save.package?.key || savedPackageKey(game) === save.package.key) return game;
  }
  const compatible = Object.values(games).filter(game => {
    if (save.package?.key) return savedPackageKey(game) === save.package.key;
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
    for (const key of ['portrait', 'reference', 'avatar', 'background']) {
      if (entry[key]) entry[key] = media(entry[key]);
    }
    for (const variants of [entry.expressions, entry.actions]) {
      if (Array.isArray(variants)) for (const variant of variants) if (variant?.image) variant.image = media(variant.image);
    }
    if (entry.gameMediaId === oldId) entry.gameMediaId = gameId;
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
  if (snapshot.timelineState?.gameId === oldId) snapshot.timelineState.gameId = gameId;
  if (snapshot.presentation?.audio?.bgmId) snapshot.presentation.audio.bgmId = media(snapshot.presentation.audio.bgmId);
  return snapshot;
}
