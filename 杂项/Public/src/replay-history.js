export function sharedPathLength(cursor, source) {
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

// Retain full cursors if an imported game has different paths. Only genuine
// prefixes can be reconstructed from the current replay.
export function packReplayHistory(game) {
  if (!game?.replayHistory?.length || !Array.isArray(game.replay?.path)) return game;
  const replayHistory = game.replayHistory.map(entry => {
    if (!isReplayPrefix(entry, game.replay)) return entry;
    const { path, ...cursor } = entry;
    return { ...cursor, pathLength: path.length };
  });
  return { ...game, replayHistory };
}

export function unpackReplayHistory(history, replay) {
  if (!Array.isArray(history)) return [];
  return history.flatMap(entry => {
    if (Array.isArray(entry?.path)) return [entry]; // Legacy or unrelated route.
    if (!entry || !Array.isArray(replay?.path)) return [];
    const { pathLength, ...cursor } = entry;
    if (!Number.isSafeInteger(pathLength) || pathLength <= 0 || pathLength >= replay.path.length
        || cursor.nodeId !== replay.path[pathLength - 1]) return [];
    return [{ ...cursor, path: replay.path.slice(0, pathLength) }];
  });
}
