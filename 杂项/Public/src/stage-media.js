// Shared by native hosts. Budgets are Blob sizes, not decoded texture sizes.
// Visible items always win over speculative reads, even when one scene is oversized.
export function createStageMediaCache(read, {
  mobile = false, bytes = (mobile ? 24 : 80) * 1024 * 1024, limit = mobile ? 40 : 120,
  urls = URL, schedule = globalThis.requestIdleCallback?.bind(globalThis),
  cancel = globalThis.cancelIdleCallback?.bind(globalThis)
} = {}) {
  const entries = new Map(), pending = new Map();
  let owner, assets, pinned = new Set(), size = 0, generation = 0, idle;
  function drop(key) {
    const entry = entries.get(key);
    if (!entry) return;
    urls.revokeObjectURL(entry.url);
    size -= entry.bytes;
    entries.delete(key);
  }
  function trim() {
    for (const key of entries.keys()) {
      if (entries.size <= limit && size <= bytes) break;
      if (!pinned.has(key)) drop(key);
    }
  }
  function stopIdle() {
    if (idle == null) return;
    if (schedule) cancel?.(idle);
    else clearTimeout(idle);
    idle = undefined;
  }
  function clear() {
    generation++;
    stopIdle();
    for (const key of entries.keys()) drop(key);
    pending.clear();
    pinned.clear();
    owner = assets = undefined;
  }
  async function fill(candidates, speculative = false) {
    const missing = [], waits = new Set();
    for (const [key, path] of candidates) {
      const entry = entries.get(key);
      if (entry && entry.path === path) {
        if (!speculative) { entries.delete(key); entries.set(key, entry); }
        continue;
      }
      if (entry) drop(key);
      const inFlight = pending.get(key);
      if (inFlight && inFlight.path === path) waits.add(inFlight.batch);
      else missing.push([key, path]);
    }
    if (missing.length) {
      const batch = read(owner, missing.map(([, path]) => path)).then(blobs => {
        for (const [i, blob] of blobs.entries()) {
          const [key, path] = missing[i];
          if (!blob || pending.get(key)?.batch !== batch) continue;
          if (!pinned.has(key) && blob.size > bytes) continue;
          entries.set(key, { path, url: urls.createObjectURL(blob), bytes: blob.size });
          size += blob.size;
        }
        trim();
      }).finally(() => {
        for (const [key] of missing) if (pending.get(key)?.batch === batch) pending.delete(key);
      });
      for (const [key, path] of missing) pending.set(key, { path, batch });
      waits.add(batch);
    }
    if (waits.size) await Promise.all(waits);
  }
  return {
    clear,
    owns: game => owner === game?.id && assets === game?.manifest.assets,
    url: key => entries.get(key)?.url || '',
    async load(game, visible, upcoming) {
      if (owner !== game?.id || assets !== game?.manifest.assets) clear();
      if (!game) return true;
      owner = game.id;
      assets = game.manifest.assets;
      stopIdle();
      const version = ++generation;
      pinned = new Set(visible.keys());
      await fill(visible);
      if (version !== generation) return false;
      trim();
      if (size < bytes && pinned.size < limit && [...upcoming.keys()].some(key => !entries.has(key))) {
        const prefetch = () => {
          if (version !== generation) return;
          idle = undefined;
          fill(upcoming, true).catch(() => {});
        };
        idle = schedule ? schedule(prefetch, { timeout: 120 }) : setTimeout(prefetch, 32);
      }
      return true;
    }
  };
}
