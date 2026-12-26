const escapeRegex = s => String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The same immutable script is shared by the original and save-specific timelines.
// Cache only source speakers so renaming a card or an NPC is immediately visible.
const speakersByNodes = new WeakMap();
function playerSpeakers(nodes) {
  if (!nodes) return [];
  let speakers = speakersByNodes.get(nodes);
  if (!speakers) {
    speakers = new Set();
    for (const node of nodes) {
      if (node?.isPlayer && node.speaker && node.speaker !== '旁白') speakers.add(node.speaker);
    }
    speakersByNodes.set(nodes, speakers);
  }
  return speakers;
}

/**
 * Collect the game's original protagonist name/alias tokens (longest first),
 * excluding generic narration labels and NPC names.
 */
export function collectProtagonistAliases(game) {
  if (!game) return [];
  const npcNames = new Set((game.lore?.characters || []).map(c => c?.name).filter(Boolean));
  const raw = new Set();
  const pro = game.lore?.protagonist;
  if (pro?.name && !npcNames.has(pro.name)) raw.add(pro.name.trim());
  if (pro?.alias && !npcNames.has(pro.alias)) raw.add(pro.alias.trim());
  if (pro?.id === 'protagonist-amairo-yuzuki' || pro?.name === '城川柚希') {
    raw.add('城川柚希');
    raw.add('柚希');
  }
  for (const speaker of playerSpeakers(game.graph?.nodes)) {
    if (!npcNames.has(speaker)) raw.add(speaker.trim());
  }
  return [...raw].filter(Boolean).sort((a, b) => b.length - a.length);
}

/**
 * Check whether a speaker string refers to the game's protagonist.
 */
export function isProtagonistSpeaker(speaker, game) {
  const s = String(speaker || '').trim();
  if (!s || !game) return false;
  return collectProtagonistAliases(game).includes(s);
}

// Match once, longest name first. A new player name may contain an original
// alias, and a different cast member may have that alias in their own name.
function replaceAliases(text, tokens, reserved, render) {
  if (!tokens.some(name => text.includes(name))) return text;
  const names = new Set(tokens);
  for (const name of reserved) if (name && text.includes(name)) names.add(name);
  const pattern = [...names].sort((a,b) => b.length - a.length).map(escapeRegex).join('|');
  return text.replace(new RegExp(pattern, 'g'), name => reserved.has(name) ? name : render(name));
}

/**
 * Resolve display speaker name, mapping the original protagonist alias(es) to the active user card name.
 */
export function resolveProtagonistSpeaker(speaker, { game = null, playerName = '', isPlayer = false } = {}) {
  const raw = String(speaker || '').trim() || '旁白';
  const target = String(playerName || '').trim();
  if (!target || raw === target) return raw;
  const aliases = collectProtagonistAliases(game);
  if (isPlayer && (!aliases.length || aliases.includes(raw))) return target;
  if (!aliases.length) return raw;
  if (aliases.includes(raw)) return target;
  const reserved = new Set((game?.lore?.characters || []).map(c => c?.name).filter(Boolean));
  reserved.add(target);
  // Imports may have listed a joint credit as a single cast member.
  // Preserve the separators and match even a one-character speaker exactly.
  const partial = aliases.filter(name => name.length >= 2);
  return raw.split(/([&＆、/／+＋])/u).map(part => {
    const name = part.trim();
    if (aliases.includes(name)) return part.replace(name, () => target);
    return replaceAliases(part, partial, reserved, () => target);
  }).join('');
}

/**
 * Replace references to the game's original protagonist name inside dialogue/choice text with the active user card name.
 */
export function replaceProtagonistNamesInText(text, { game = null, playerName = '', extraAliases = [] } = {}) {
  const raw = String(text || '');
  const target = String(playerName || '').trim();
  if (!raw || !target) return raw;
  const npcNames = new Set((game?.lore?.characters || []).map(c => c?.name).filter(Boolean));
  const merged = new Set();
  for (const a of collectProtagonistAliases(game)) merged.add(a);
  for (const a of extraAliases) {
    const clean = String(a || '').trim();
    if (clean && clean !== target && clean !== '旅人' && clean !== '旁白' && !npcNames.has(clean)) merged.add(clean);
  }
  const tokens = new Set();
  for (const alias of merged) {
    if (alias === target) continue;
    tokens.add(alias);
    if (alias === '城川柚希') {
      tokens.add('城川先生');
      tokens.add('城川君');
      tokens.add('城川同学');
    }
    if (alias.length >= 2) {
      tokens.add(`${alias}君`);
      tokens.add(`${alias}先生`);
      tokens.add(`${alias}同学`);
    }
  }
  npcNames.add(target);
  return replaceAliases(raw, [...tokens], npcNames, m => {
    if (m.endsWith('先生')) return `${target}先生`;
    if (m.endsWith('同学')) return `${target}同学`;
    if (m.endsWith('君')) return target;
    return target;
  });
}
