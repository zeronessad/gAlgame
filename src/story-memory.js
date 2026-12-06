const recentLimit = 8;
const excerpt = text => typeof text === 'string' ? text.trim().slice(0, 200) : '';

export function memoryTimelineId(story) {
  return story.memoryTimelineId || story.timelineId || story.id;
}

export function memorySourcePath(story = {}) {
  const path = ['script', 'timeline'].includes(story.mode) ? story.sourceReplay?.path : story.fork?.sourcePath;
  return Array.isArray(path) ? path : [];
}

export function memoryUnlocked(story, unlock, reached = new Set(memorySourcePath(story))) {
  if (!unlock) return true;
  if (typeof unlock.nodeId === 'string' && unlock.nodeId) return reached.has(unlock.nodeId);
  return Boolean(story && unlock.timelineId && unlock.timelineId === memoryTimelineId(story)
    && Number.isInteger(unlock.turn) && unlock.turn >= 0 && story.turn >= unlock.turn);
}

const identity = (story, character) => JSON.stringify([
  character.id, character.gameMediaId === story.gameId ? '' : character.gameMediaId || ''
]);

const narratorKey = 'narrator';

export function stageMemoryRecord(story, character, create = false) {
  const key = character ? identity(story, character) : narratorKey;
  if (!create) return story.roleLongMemories?.[key];
  const records = story.roleLongMemories ||= {};
  return records[key] ||= { name: character?.name || '旁白', memory: '', memoryCursor: 0 };
}

export function readableStageMemory(story, character) {
  const allowed = story.memoryVisibility === 'narrator' ? !character
    : story.memoryVisibility === 'character' ? Boolean(character && story.memoryOwner === identity(story, character)) : true;
  return [allowed && story.memory, stageMemoryRecord(story, character)?.memory].filter(Boolean).join('\n');
}

export function scopeLegacyStageMemory(story, characters = []) {
  if (!story?.memory || story.memoryVisibility) return;
  if (characters.length === 1 && story.mode !== 'hijack' && story.mode !== 'script') {
    story.memoryVisibility = 'character';
    story.memoryOwner = identity(story, characters[0]);
  } else story.memoryVisibility = 'narrator';
}

export function describeStageMemories(story = {}) {
  const memory = typeof story?.memory === 'string' ? story.memory : '';
  const sections = Object.values(story?.roleLongMemories || {}).filter(record => typeof record?.memory === 'string' && record.memory)
    .map(record => `${record.name || '旁白'}\n${record.memory}`);
  return sections.length ? [memory && `舞台记忆\n${memory}`, ...sections].filter(Boolean).join('\n\n') : memory;
}

export function cleanHistoryMessage(message) {
  const { memoryAudience, ...clean } = message;
  if (clean.role === 'assistant' && typeof clean.content === 'string' && clean.content.trimStart().startsWith('{')) {
    try {
      const value = JSON.parse(clean.content);
      if (value && typeof value.text === 'string' && Object.hasOwn(value, 'memory')) {
        delete value.memory;
        clean.content = JSON.stringify(value);
      }
    } catch {}
  }
  return clean;
}

export function historyVisibleTo(story, character, messages = story.history || [], limit = Infinity) {
  const key = character === 'player' ? 'player' : character ? identity(story, character) : narratorKey;
  const visible = [];
  for (let index = messages.length - 1; index >= 0 && visible.length < limit; index--) {
    const message = messages[index];
    if (message && (!Array.isArray(message.memoryAudience) || message.memoryAudience.includes(key))) {
      visible.push(cleanHistoryMessage(message));
    }
  }
  return visible.reverse();
}

export function turnMemoryAudience(story, actor, input) {
  return actor && (story.mode === 'chat' || String(input || '').trimStart().startsWith('@'))
    ? [identity(story, actor), 'player'] : undefined;
}
export function recordTurnMemories(story, characters, result, actor) {
  const text = excerpt(result.text);
  if (!text) return;
  const witnesses = Array.isArray(result.witnesses) ? result.witnesses : [];
  const eligible = actor ? [actor] : characters;
  const speaking = eligible.filter(c => c.name === result.speaker);
  const seen = eligible.filter(c => (speaking.length === 1 && speaking[0] === c)
    || (witnesses.includes(c.id) && eligible.filter(other => other.id === c.id).length === 1));
  if (!seen.length) return;
  const memories = [...(story.characterMemories || [])];
  for (const character of seen) {
    const roleKey = identity(story, character);
    const previous = memories.filter(memory => memory.roleKey === roleKey);
    if (previous.at(-1)?.text === text) continue;
    if (previous.length >= recentLimit) memories.splice(memories.indexOf(previous[0]), 1);
    memories.push({ roleKey, turn: story.turn, chapter: story.chapter, speaker: result.speaker, text });
  }
  story.characterMemories = memories;
}

const graphIndexes = new WeakMap();
export function characterTimelineMemories(state, character) {
  const { story } = state;
  const roleKey = identity(story, character);
  const recent = (story.characterMemories || []).filter(item => item.roleKey === roleKey && item.turn <= story.turn)
    .slice(-recentLimit).map(({ roleKey, ...event }) => event);
  if (character.gameMediaId && character.gameMediaId !== story.gameId) return recent;
  const graph = state.games?.[story.gameId]?.graph;
  if (!graph || recent.length >= recentLimit) return recent;
  if (!graphIndexes.has(graph)) graphIndexes.set(graph, new Map(graph.nodes.map(node => [node.id, node])));
  const nodes = graphIndexes.get(graph);
  const path = memorySourcePath(story);
  const source = [];
  const seen = new Set();
  for (let i = path.length - 1; i >= 0 && recent.length + source.length < recentLimit; i--) {
    const node = nodes.get(path[i]);
    if (!node || node.internal || seen.has(node.id)) continue;
    if (node.speaker !== character.name && !(Array.isArray(node.witnesses) && node.witnesses.includes(character.id))) continue;
    const text = excerpt(node.text);
    if (!text) continue;
    seen.add(node.id);
    source.push({ nodeId: node.id, chapter: node.chapter, speaker: node.speaker, text });
  }
  return [...source.reverse(), ...recent];
}
