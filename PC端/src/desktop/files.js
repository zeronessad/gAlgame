// The IndexedDB transaction also owns the references to immutable files.
// A failed file write cannot advance the workspace revision or delete live media.
const categories = {
  userCards: ['userCards', 'activeUserCardId'],
  characters: ['characters', 'characterLibrary'],
  worldBooks: ['world', 'subWorlds', 'worldUnits', 'worldLibrary'],
  workflows: [],
  stories: ['stories'],
  saves: ['saves'],
  plugins: ['plugins', 'dismissedBuiltinPlugins', 'regexScripts'],
  appearance: ['theme']
};
const workflowKey = /workflow|timelinePresets|^memoryServices$/i;
let current = {};
const serialized = new Map();
const binary = Symbol('structured-only');

function encode(group) {
  try {
    return JSON.stringify(group, (_, value) => {
      if (value instanceof Blob || value instanceof Map || value instanceof Set ||
          value instanceof ArrayBuffer || ArrayBuffer.isView(value) || typeof value === 'bigint') throw binary;
      return value;
    });
  } catch (error) {
    if (error === binary) return null;
    throw error;
  }
}

async function files(path, payload) {
  const result = await fetch('https://workspace.invalid/' + path, {
    method: payload === undefined ? 'GET' : 'POST',
    credentials: 'omit', redirect: 'error', body: payload, cache: 'no-store'
  });
  if (!result.ok) throw new Error('无法读写 data/' + path.split('/')[0] + '，请检查文件及可用空间。');
  return result.json();
}

export function credential(action, value) {
  return files('credential/' + action, value);
}

async function contentId(json) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(json));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function splitRecords(state) {
  const refs = {}, writes = [];
  const next = { ...state, settings: { ...state.settings }, desktopFiles: refs };
  for (const [category, keys] of Object.entries(categories)) {
    const source = category === 'workflows' ? next.settings : next;
    const fields = category === 'workflows'
      ? Object.keys(source).filter(k => workflowKey.test(k)) : keys;
    const group = {};
    for (const key of fields) {
      if (!Object.hasOwn(source, key)) continue;
      group[key] = source[key];
    }
    // Future plugin payloads may contain binary records. Keep such groups in
    // the same structured-clone transaction as media instead of losing types.
    const encoded = encode(group);
    if (encoded !== null) for (const key of fields) delete source[key];
    const json = encoded ?? '{}';
    const previous = serialized.get(category);
    if (previous && previous.json === json && previous.id === current[category]) {
      refs[category] = previous.id;
    } else writes.push((async () => {
      // Avoid sending multi-megabyte unchanged reference data over the native bridge.
      if (json.length > 65536 && current[category] && await contentId(json) === current[category]) {
        refs[category] = current[category];
        return;
      }
      refs[category] = (await files(category, json)).id;
      if (json.length <= 65536) serialized.set(category, { json, id: refs[category] });
      else serialized.delete(category);
    })());
  }
  const failed = (await Promise.allSettled(writes)).find(w => w.status === 'rejected');
  if (failed) throw failed.reason;
  return next;
}

export async function joinRecords(state, defaults) {
  // Rehydrate readable collections after a profile reset. Media and playback
  // still require the library directory, which is part of a complete backup.
  if (!state) {
    const index = await files('index');
    if (!index) return state;
    state = { ...defaults(), desktopFiles: index };
    window.alert('本机资料库缺失，已恢复分类文件。请从完整 data 备份还原媒体和舞台进度。');
  }
  if (!state.desktopFiles) return state;
  await Promise.all(Object.entries(categories).map(async ([category, keys]) => {
    const id = state.desktopFiles[category];
    if (!/^[a-f0-9]{64}$/.test(id)) throw Error('工作区索引不完整。');
    const group = await files(category + '/' + id);
    for (const [key, value] of Object.entries(group)) {
      if (category === 'workflows' && workflowKey.test(key)) state.settings[key] = value;
      else if (keys.includes(key)) state[key] = value;
    }
  }));
  await commitFiles(state.desktopFiles);
  delete state.desktopFiles;
  return state;
}

export async function commitFiles(refs) {
  if (!refs || Object.keys(categories).every(k => current[k] === refs[k])) return;
  // A failure to collect old versions does not roll back an already committed transaction.
  try { await files('commit', JSON.stringify(refs)); current = refs; }
  catch { console.warn('本次未整理旧版数据，重启后将重试。'); }
}
