// Dialogue and the route are append-only between rollbacks. A checkpoint owns
// the changing scene, flags, call stack and memory, and points into those two
// lists. A saved story always contains the complete lists for its own route.
export function historyLength(point) {
  return point?.checkpointPrefix?.messages ?? point?.history?.length ?? -1;
}

export function storyOpening(story) {
  if (story.history?.length && story.historyOpening) return story.historyOpening;
  const first = !story.history?.length ? story : story.checkpoints?.find(cp => historyLength(cp) === 0);
  if (!first?.line?.text) return null;
  const { speaker, text } = first.line;
  return { line: { speaker, text }, scene: first.scene, chapter: first.chapter, turn: first.turn };
}

export function stageCheckpoint(story) {
  if (!story.historyOpening || !story.history?.length) {
    const opening = storyOpening(story);
    if (opening) story.historyOpening = opening;
  }
  const { checkpoints, history, historyOpening, retainedWorkflow, ...point } = story;
  const prefix = { messages: history?.length || 0 };
  if (story.mode === 'timeline' && point.sourceReplay?.path?.length) {
    prefix.path = point.sourceReplay.path.length;
    point.sourceReplay = { ...point.sourceReplay, path: [point.sourceReplay.nodeId] };
  }
  if (story.mode === 'hijack' && story.fork?.sourceCursor && Array.isArray(story.fork.sourcePath)) {
    // The original fork anchor is immutable, even if its impact later changes.
    const { sourceCursor, sourcePath, ...fork } = story.fork;
    point.fork = fork;
    prefix.anchor = true;
  }
  return structuredClone({ ...point, history: [], checkpointPrefix: prefix });
}

export function validCheckpoint(point, parent) {
  if (!point || !Array.isArray(point.history) || !point.line || typeof point.line.text !== 'string') return false;
  const prefix = point.checkpointPrefix;
  if (prefix === undefined) return true; // Older checkpoints carry full arrays.
  if (!parent || !Number.isSafeInteger(prefix?.messages) || prefix.messages < 0
      || prefix.messages > parent.history.length || point.history.length) return false;
  if (prefix.path !== undefined && (point.mode !== 'timeline' || !Number.isSafeInteger(prefix.path)
      || prefix.path <= 0 || !Array.isArray(parent.sourceReplay?.path)
      || prefix.path > parent.sourceReplay.path.length
      || parent.sourceReplay.path[prefix.path - 1] !== point.sourceReplay?.nodeId)) return false;
  if (prefix.anchor && (point.mode !== 'hijack' || !parent.fork?.sourceCursor
      || !Array.isArray(parent.fork.sourcePath) || !point.fork
      || parent.fork.sourceNodeId !== point.fork.sourceNodeId)) return false;
  return true;
}

export function restoreCheckpoint(story, index) {
  const point = story.checkpoints[index];
  if (!point || !validCheckpoint(point, story)) return null;
  const { checkpointPrefix: prefix, ...snapshot } = point;
  if (prefix) {
    snapshot.history = story.history.slice(0, prefix.messages);
    if (prefix.path) snapshot.sourceReplay = { ...point.sourceReplay, path: story.sourceReplay.path.slice(0, prefix.path) };
    if (prefix.anchor) snapshot.fork = {
      ...point.fork, sourcePath: story.fork.sourcePath, sourceCursor: story.fork.sourceCursor
    };
  }
  const opening = storyOpening(story);
  if (opening && snapshot.history?.length) snapshot.historyOpening = opening;
  const { loadedSaveId, loadedSaveLabel, retainedWorkflow } = story;
  if (retainedWorkflow && snapshot.timelineWorkflowId === retainedWorkflow.id) snapshot.retainedWorkflow = retainedWorkflow;
  return { ...structuredClone(snapshot), checkpoints: story.checkpoints.slice(0, index), loadedSaveId, loadedSaveLabel };
}
