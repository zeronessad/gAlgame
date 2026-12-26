import { packReplayHistory, unpackReplayHistory } from './replay-history.js';
import { scrubSavedModelKeys } from './story-save.js';

// Source graphs are immutable, like the graph -> node index in story-graph.js.
// Authored timelines, replay and AI branches stay in the mutable snapshot.
export function snapshotWorkspace(state) {
  const graphs = new Map();
  const games = Object.fromEntries(Object.entries(state.games || {}).map(([id, game]) => {
    if (!game?.graph?.nodes) return [id, game];
    const { graph, ...rest } = game;
    graphs.set(id, graph);
    return [id, { ...packReplayHistory(rest), storedGraph: true }];
  }));
  const stage = state.stageTimeline ? { stageTimeline: packReplayHistory(state.stageTimeline) } : {};
  return { clean: structuredClone({ ...state, ...stage, games }), graphs };
}

export function writeGraphs(data, previous, graphs) {
  for (const [id, graph] of graphs) {
    if (previous.get(id) === graph) continue;
    // Never mutate the imported original while filtering embedded credentials.
    data.put(scrubSavedModelKeys(structuredClone(graph)), ['graph', id]);
  }
  for (const id of previous.keys()) if (!graphs.has(id)) data.delete(['graph', id]);
}

// Schedule all reads inside state.onsuccess, while the IDB transaction is active.
// Legacy inline graphs are migrated atomically with the next full workspace save.
export function readGraphs(data, state, graphs, fail) {
  for (const source of [...Object.values(state?.games || {}), state?.stageTimeline]) {
    if (source?.replayHistory?.length) source.replayHistory = unpackReplayHistory(source.replayHistory, source.replay);
  }
  for (const [id, game] of Object.entries(state?.games || {})) {
    if (game?.storedGraph !== true || game.graph) continue;
    const req = data.get(['graph', id]);
    req.onsuccess = () => {
      if (!Array.isArray(req.result?.nodes)) return fail(new Error('原作剧本缺失，已停止载入。请从完整备份恢复。'));
      game.graph = req.result;
      delete game.storedGraph;
      graphs.set(id, game.graph);
    };
  }
}
