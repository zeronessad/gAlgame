// Card IDs are local to a package. A persona may also share an ID with a character.
export function characterIdentityKey(card) {
  return card.gameMediaId
    ? `game-character:${encodeURIComponent(card.gameMediaId)}:${encodeURIComponent(card.id)}`
    : `character:${card.id}`;
}

// Old imported flows were scoped by their generated ID only.
export function matchesWorkflowTarget(workflow, kind, targetId, gameMediaId = '') {
  const binding = workflow?.binding;
  if (binding?.kind !== kind || binding.targetId !== targetId) return false;
  if (kind !== 'character') return true;
  if (binding.gameMediaId) return binding.gameMediaId === gameMediaId;
  if (workflow.id?.startsWith('pack-')) {
    return !!gameMediaId && ['image', 'tts'].some(type => workflow.id === `pack-${gameMediaId}-${targetId}-${type}`);
  }
  return !gameMediaId;
}

export function connectionCards(state) {
  const entries = [];
  const identityByLegacyKey = new Map();
  const add = (card, prefix) => {
    if (!card?.id) return;
    const key = prefix + characterIdentityKey(card);
    const legacy = 'card/' + card.id;
    if (!identityByLegacyKey.has(legacy)) identityByLegacyKey.set(legacy, key);
    else if (identityByLegacyKey.get(legacy) !== key) identityByLegacyKey.set(legacy, null);
    if (card.modelOverrides?.llm) entries.push({ key, legacy, llm:card.modelOverrides.llm });
  };
  for (const card of state.characters || []) add(card, 'role/');
  for (const card of state.characterLibrary || []) add(card, 'role/');
  for (const card of state.userCards || []) add(card, 'persona/');
  // Never guess which of several packages owned a pre-migration credential.
  for (const entry of entries) if (identityByLegacyKey.get(entry.legacy) !== entry.key) entry.legacy = null;
  return entries;
}
