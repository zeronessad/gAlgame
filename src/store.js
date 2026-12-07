import { cleanWorkspace, initialState } from './engine.js';
import { scrubImagePresetSecrets, scrubImageWorkflowSecrets } from './image-workflow.js';
import { scrubTtsPresetSecrets, scrubTtsWorkflowSecrets } from './tts-workflow.js';
import { scrubSavedModelKeys } from './story-save.js';

const open = () => new Promise((resolve, reject) => {
  const name = new URLSearchParams(location.search).has('qa') ? 'yume-studio-qa' : 'yume-studio';
  const req = indexedDB.open(name, 4);
  req.onupgradeneeded = event => {
    for (const name of ['data', 'mediaStore', 'fontStore']) if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name);
    if (!event.oldVersion || event.oldVersion >= 3) return;

    // Remove the prior workspace and its blobs atomically, once per origin.
    const data = req.transaction.objectStore('data');
    const media = req.transaction.objectStore('mediaStore');
    const previous = data.get('state');
    previous.onsuccess = () => {
      data.clear();
      media.clear();
      data.put(cleanWorkspace(previous.result), 'state');
    };
  };
  req.onblocked = () => {
    const root = document.querySelector('#app');
    if (root) root.textContent = '请关闭此工作台的其他标签页，等待升级本地存储。';
  };
  req.onsuccess = () => {
    req.result.onversionchange = () => req.result.close();
    resolve(req.result);
  };
  req.onerror = () => reject(req.error);
});
const db = await open();
let revision;
let writeQueue = Promise.resolve();

export async function load() {
  const saved = await new Promise((resolve, reject) => {
    const tx = db.transaction('data');
    const data = tx.objectStore('data');
    const state = data.get('state');
    const storedRevision = data.get('revision');
    tx.oncomplete = () => {
      revision ??= storedRevision.result || '';
      resolve(state.result);
    };
    tx.onabort = () => reject(tx.error || new Error('本地存储读取失败'));
  });
  return saved?.schema === 'yume/1' ? scrubSavedModelKeys(saved) : initialState();
}
export function persist(state, { removeGameMedia = [] } = {}) {
  // API keys and MCP tokens live only in this browser tab's memory and never enter IndexedDB or exports.
  const clean = structuredClone(state);
  for (const service of ['llm', 'image', 'tts', 'memoryLlm']) if (clean.settings?.[service]) clean.settings[service].apiKey = '';
  for (const service of ['vector', 'decision']) {
    const connection = clean.settings?.memoryServices?.[service];
    if (connection && typeof connection === 'object') delete connection.apiKey;
  }
  if (Array.isArray(clean.settings?.imageWorkflows)) {
    clean.settings.imageWorkflows = scrubImageWorkflowSecrets(clean.settings.imageWorkflows);
  }
  if (Array.isArray(clean.settings?.imageWorkflowPresets)) {
    clean.settings.imageWorkflowPresets = scrubImagePresetSecrets(clean.settings.imageWorkflowPresets);
  }
  if (Array.isArray(clean.settings?.ttsWorkflows)) {
    clean.settings.ttsWorkflows = scrubTtsWorkflowSecrets(clean.settings.ttsWorkflows);
  }
  if (Array.isArray(clean.settings?.ttsWorkflowPresets)) {
    clean.settings.ttsWorkflowPresets = scrubTtsPresetSecrets(clean.settings.ttsWorkflowPresets);
  }
  if (clean.settings?.mcp) {
    clean.settings.mcp.token = '';
    for (const srv of clean.settings.mcp.externalServers || []) {
      if (!srv || typeof srv !== 'object') continue;
      srv.apiKey = '';
      if (srv.headers && typeof srv.headers === 'object') {
        for (const k of Object.keys(srv.headers)) {
          if (/authorization|api[-_]?key|token|secret/i.test(k)) srv.headers[k] = '';
        }
      }
      if (srv.env && typeof srv.env === 'object') {
        for (const k of Object.keys(srv.env)) {
          if (/key|token|secret|password|auth/i.test(k)) srv.env[k] = '';
        }
      }
    }
  }
  scrubSavedModelKeys(clean);
  const write = writeQueue.then(() => new Promise((resolve, reject) => {
    const stores = removeGameMedia.length ? ['data', 'mediaStore'] : ['data'];
    const tx = db.transaction(stores, 'readwrite');
    const data = tx.objectStore('data');
    const nextRevision = crypto.randomUUID();
    let conflict;
    // The read and the write run in the same IndexedDB transaction, including across tabs.
    const request = data.get('revision');
    request.onsuccess = () => {
      const storedRevision = request.result || '';
      if (revision != null && revision !== storedRevision) {
        conflict = new Error('其他标签页已更新工作区，本次修改未写入。重新载入此页面可读取最新状态。');
        conflict.code = 'WORKSPACE_CONFLICT';
        tx.abort();
        return;
      }
      data.put(clean, 'state');
      data.put(nextRevision, 'revision');
      for (const id of removeGameMedia) deleteGameMediaRange(tx.objectStore('mediaStore'), id);
    };
    tx.oncomplete = () => { revision = nextRevision; resolve(); };
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(conflict || tx.error || new Error('本地存储写入失败'));
  }));
  writeQueue = write.catch(() => {});
  return write;
}

function deleteGameMediaRange(store, gameId) {
  // Media keys are [gameId, path], with a string path.
  store.delete(IDBKeyRange.bound([gameId], [gameId, []], false, true));
}

function writeMediaBatch(gameId, items) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('mediaStore', 'readwrite');
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error || new Error('媒体存储写入失败'));
    const store = tx.objectStore('mediaStore');
    try {
      for (const [path, blob] of items) store.put(blob, [gameId, path]);
    } catch (error) {
      tx.abort();
      reject(error);
    }
  });
}

export async function putGameMedia(gameId, media) {
  // ZIP slices can retain a link to the Android file picker URI. IndexedDB's
  // separate Blob writer may reject that link even after the page read it.
  let copyBeforeWriting = false;
  const batchBytesLimit = 8 * 1024 * 1024;
  let batch = [];
  let batchBytes = 0;
  const flush = async () => {
    if (!copyBeforeWriting) {
      try {
        await writeMediaBatch(gameId, batch);
        return;
      } catch (error) {
        if (!/\bInvalidBlob\b/i.test(error?.message || '')) throw error;
        copyBeforeWriting = true;
      }
    }
    // Materialize one bounded batch together, so each file read can overlap.
    const detached = await Promise.all(batch.map(async ([path, blob]) =>
      [path, new Blob([await blob.arrayBuffer()], { type: blob.type })]));
    await writeMediaBatch(gameId, detached);
  };
  try {
    for (const entry of media) {
      if (batch.length && (batch.length >= 250 || batchBytes + entry[1].size > batchBytesLimit)) {
        await flush();
        batch = [];
        batchBytes = 0;
      }
      batch.push(entry);
      batchBytes += entry[1].size;
    }
    if (batch.length) await flush();
  } catch (error) {
    if (error?.name === 'QuotaExceededError') throw new Error('本地可用空间不足，无法保存作品素材。', { cause: error });
    throw new Error(`无法保存作品素材：${error?.message || error}`, { cause: error });
  }
}

export function getGameMedia(gameId, path) {
  return new Promise((resolve, reject) => {
    const req = db.transaction('mediaStore').objectStore('mediaStore').get([gameId, path]);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function getGameMediaBatch(gameId, paths) {
  if (!paths.length) return Promise.resolve([]);
  return new Promise((resolve, reject) => {
    const tx = db.transaction('mediaStore');
    const store = tx.objectStore('mediaStore');
    const requests = paths.map(path => store.get([gameId, path]));
    tx.oncomplete = () => resolve(requests.map(request => request.result));
    tx.onabort = () => reject(tx.error || new Error('无法读取舞台素材'));
  });
}

export function deleteGameMedia(gameId, paths = null) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('mediaStore', 'readwrite');
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('媒体存储清理失败'));
    const store = tx.objectStore('mediaStore');
    if (Array.isArray(paths)) {
      for (const p of paths) store.delete([gameId, p]);
      return;
    }
    deleteGameMediaRange(store, gameId);
  });
}

export function getCustomFont() {
  return new Promise((resolve, reject) => {
    const request = db.transaction('fontStore').objectStore('fontStore').get('custom');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export function setCustomFont(record) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('fontStore', 'readwrite');
    const store = tx.objectStore('fontStore');
    if (record) store.put(record, 'custom');
    else store.delete('custom');
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error || new Error('字体保存失败'));
  });
}
