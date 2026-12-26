import { activeStageTimeline, scrubSavedModelKeys } from './story-save.js';
import { unpackReplayHistory } from './replay-history.js';
import { validCheckpoint } from './stage-history.js';

// A transaction replaces the most recent frame and appends only new route
// IDs / lines. Completed pages stay immutable until a full workspace save.
const PAGE_SIZE = 128;
const lists = ['path', 'messages', 'explored'];
const emptyTail = () => ({ path: [], messages: [], explored: [] });
const projection = ['nodeId', 'chapter', 'scene', 'flags', 'turn', 'line', 'choices',
  'sourceStage', 'endingId', 'scriptFinished'];
const timelineProjection = [...projection, 'authoredNodeId', 'timelineNodeKind', 'background',
  'checkpoints', 'historyOpening', 'endingTitle', 'endingDescription'];

function playbackSource(state) {
  const story = state?.story;
  const game = state?.games?.[story?.gameId];
  if (!['script', 'timeline'].includes(story?.mode)) return null;
  const project = !game && story.mode === 'timeline' && story.storyProjectId
    && state.stories?.find(item => item.id === story.storyProjectId);
  if (!game && !project) return null;
  const stage = activeStageTimeline(state);
  const target = stage || game || project;
  const script = story.mode === 'script';
  const replay = story.sourceReplay;
  if (!Array.isArray(replay?.path) || !replay.path.length || replay.nodeId !== replay.path.at(-1)) return null;
  const keyParts = [story.gameId, story.id, story.loadedSaveId, stage?.saveId];
  if (!script) keyParts.push(story.timelineId, story.timelineWorkflowId);
  if (project) keyParts.push(story.storyProjectId);
  const data = { path: replay.path, messages: script ? [] : story.history, explored: script ? target.exploredNodeIds || [] : [] };
  if (!lists.every(name => Array.isArray(data[name]))) return null;
  const lengths = Object.fromEntries(lists.map(name => [name, data[name].length]));
  return { script, key: JSON.stringify(keyParts), target, replay, data, lengths };
}

export function playbackBase(state) {
  const source = playbackSource(state);
  return source && { key: source.key, lengths: source.lengths, pages: 0, tail: emptyTail() };
}

// The cursor is replaced on advance. The other two lists only append, so the
// captured lengths isolate this frame even when a second tap beats disk I/O.
export function capturePlayback(state, base) {
  const source = playbackSource(state);
  if (!source || source.key !== base?.key) return null;
  const { script, key, replay, target, data, lengths } = source;
  if (script && replay !== target.replay) return null;
  if (lists.some(name => lengths[name] < base.lengths[name])) return null;
  const { path, ...cursor } = replay;
  const fields = script ? projection : timelineProjection;
  const story = Object.fromEntries(fields.map(name => [name, state.story[name]]));
  story.sourceReplay = cursor;
  const history = script ? (target.replayHistory || []).slice(-30).map(({ path, ...item }) =>
    ({ ...item, pathLength: path.length })) : [];
  const frame = scrubSavedModelKeys(structuredClone({ story, history, unlockedEndings: state.unlockedEndings }));
  return { key, lengths, frame, data };
}

export function appendPlayback(data, base, captured, revision) {
  const { key, lengths, frame } = captured;
  if (base?.key !== key || lists.some(name => lengths[name] < base.lengths[name])) {
    throw new Error('舞台已切换，无法写入旧进度');
  }
  let { pages, tail } = base;
  const next = emptyTail();
  for (const name of lists) {
    const added = captured.data[name].slice(base.lengths[name], lengths[name]);
    next[name] = tail[name].concat(name === 'messages' ? scrubSavedModelKeys(structuredClone(added)) : added);
  }
  if (lists.some(name => next[name].length >= PAGE_SIZE)) {
    data.put(next, ['playback', pages++]);
    tail = emptyTail();
  } else tail = next;
  const head = { key, lengths, pages, tail };
  data.put({ ...frame, ...head, revision }, 'playback');
  return head;
}

export function restorePlayback(state, progress, chunks, revision, onIncomplete) {
  const source = playbackSource(state);
  if (!source || source.key !== progress?.key || progress.revision !== revision) return playbackBase(state);
  const incomplete = () => { onIncomplete?.(); return null; };
  const { target, script, key } = source;
  const cursor = progress.story?.sourceReplay;
  if (!cursor || !Array.isArray(cursor.stack) || !Array.isArray(cursor.stage?.sprites)
      || !cursor.flags || progress.story.nodeId !== cursor.nodeId
      || !Array.isArray(progress.story.choices) || typeof progress.story.line?.text !== 'string') return incomplete();
  const legacy = progress.pages === undefined && script;
  const merged = emptyTail();
  if (legacy) {
    // The previous version stored the entire path in its single frame. The
    // next write must fold that frame into the workspace before starting pages.
    merged.path = cursor?.path;
    merged.explored = progress.exploredNodeIds;
  } else {
    if (!Array.isArray(chunks) || chunks.length !== progress.pages || !progress.tail) return incomplete();
    for (const name of lists) {
      merged[name] = source.data[name].slice();
      for (const chunk of [...chunks, progress.tail]) {
        if (!Array.isArray(chunk?.[name])) return incomplete();
        for (const entry of chunk[name]) merged[name].push(entry);
      }
      if (merged[name].length !== progress.lengths?.[name]) return incomplete();
    }
  }
  if (!Array.isArray(merged.path) || !merged.path.length || merged.path.at(-1) !== cursor?.nodeId
      || !Array.isArray(merged.explored)) return incomplete();
  const replay = { ...cursor, path: merged.path };
  const patch = { ...progress.story, sourceReplay: replay };
  if (script) {
    target.replay = replay;
    target.replayHistory = unpackReplayHistory(progress.history, replay);
    target.exploredNodeIds = merged.explored;
  } else {
    patch.history = merged.messages;
    if (merged.messages.some(message => typeof message?.role !== 'string' || typeof message.content !== 'string')) return incomplete();
    if (!Array.isArray(patch.checkpoints) || !patch.checkpoints.every(point => validCheckpoint(point, patch))) return incomplete();
  }
  Object.assign(state.story, patch);
  if (!script && state.story.storyProjectId && !state.story.retainedWorkflow) target.currentNodeId = patch.authoredNodeId;
  if (Array.isArray(progress.unlockedEndings)) state.unlockedEndings = progress.unlockedEndings;
  return legacy ? null : { key, lengths: progress.lengths, pages: progress.pages, tail: progress.tail };
}
