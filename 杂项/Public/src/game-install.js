// Prepare only the writable parts of an import. Large script graphs and
// unrelated libraries remain shared. Nothing here publishes a partial state.
export function stageGameInstall(state, game) {
  const games = { ...state.games, [game.id]: game };
  const previous = games[state.story.gameId];
  const copyBranches = source => ({
    ...source, timelines: (source.timelines || []).map(branch => ({ ...branch }))
  });
  if (previous && previous !== game && state.story.mode === 'hijack') {
    games[previous.id] = copyBranches(previous);
  }
  const copyCards = list => (list || []).map(card =>
    card.gameMediaId === game.id || (state.story.gameId === game.id && !card.gameMediaId) ? { ...card } : card);
  return {
    ...state, games, story: { ...state.story }, settings: structuredClone(state.settings),
    ...(state.stageTimeline && { stageTimeline: copyBranches(state.stageTimeline) }),
    characters: copyCards(state.characters), characterLibrary: copyCards(state.characterLibrary),
    userCards: copyCards(state.userCards), worldLibrary: [...(state.worldLibrary || [])],
    subWorlds: [...(state.subWorlds || [])], unlockedEndings: [...(state.unlockedEndings || [])]
  };
}

// A work's IDs are local to its author. Keep its user card, world and child
// books independent even if an unrelated project used the same starter IDs.
export function reserveLibraryIds(state, game) {
  const { world, subworlds = [], protagonist } = game.lore;
  const allocate = (records, preferred) => {
    if (typeof preferred === 'string' && preferred && !records.some(r => r.id === preferred)) return preferred;
    return crypto.randomUUID();
  };
  if (world) {
    world.id = allocate([...(state.worldLibrary || []), ...(state.world ? [state.world] : [])], world.id || 'world-' + game.id);
    const books = [...(state.subWorlds || [])];
    for (const sw of subworlds) {
      sw.id = allocate(books, sw.id);
      sw.parentWorldId = world.id;
      sw.parentWorldName = world.name;
      books.push(sw);
    }
  }
  if (protagonist) {
    protagonist.id ||= 'protagonist-' + game.id;
    protagonist.gameMediaId = game.id;
    return allocate(state.userCards || [], protagonist.id);
  }
}
