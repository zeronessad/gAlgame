import { captureConfig, restoreConfig, connectionStore, desktopConfig } from './local-config.js';
import { initialState, SCHEMA } from './engine.js';
import { scrubImagePresetSecrets, scrubImageWorkflowSecrets } from './image-workflow.js';
import { scrubTtsPresetSecrets, scrubTtsWorkflowSecrets } from './tts-workflow.js';
import { activeStageTimeline, scrubSavedModelKeys } from './story-save.js';

const open = () => new Promise((resolve, reject) => {
  const name = new URLSearchParams(location.search).has('qa') ? 'yume-studio-qa' : 'yume-studio';
  const req = indexedDB.open(name, 4);
  req.onupgradeneeded = event => {
    for (const name of ['data', 'mediaStore', 'fontStore']) if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name);
    if (!event.oldVersion || event.oldVersion >= 3) return;

    // Upgrading the database never resets a player's library or media. Older
    // revisions of our schema just need defaults for fields added since then.
    const data = req.transaction.objectStore('data');
    const previous = data.get('state');
    previous.onsuccess = () => {
      const old = previous.result;
      if (!old) return;
      if (old.schema !== SCHEMA) {
        data.put(old, 'legacy-state-v' + event.oldVersion);
        return;
      }
      const defaults = initialState();
      data.put({
        ...defaults, ...old,
        story: { ...defaults.story, ...old.story },
        settings: { ...defaults.settings, ...old.settings },
        theme: { ...defaults.theme, ...old.theme }
      }, 'state');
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
const desktop = !window.AndroidBridge && ['localhost','127.0.0.1'].includes(location.hostname)
  && !new URLSearchParams(location.search).has('qa');
const connections = desktop ? connectionStore(desktopConfig) : null;
let revision;
let savedStageKey = '';
let writeQueue = Promise.resolve();

export async function load() {
  const {saved, config} = await new Promise((resolve, reject) => {
    const tx = db.transaction('data');
    const data = tx.objectStore('data');
    const state = data.get('state');
    const playback = data.get('playback');
    const config = !desktop && data.get('config.json');
    const storedRevision = data.get('revision');
    tx.oncomplete = () => {
      revision ??= storedRevision.result || '';
      if (state.result) restorePlayback(state.result, playback.result);
      savedStageKey = stageKey(state.result);
      resolve({saved:state.result,config:config?.result});
    };
    tx.onabort = () => reject(tx.error || new Error('本地存储读取失败'));
  });
  if (saved && saved.schema !== SCHEMA) throw new Error('无法识别旧工作区版本，已保留原始数据。请先备份再迁移。');
  const state = saved ? scrubSavedModelKeys(saved) : initialState();
  if (config) restoreConfig(state.settings,config,state);
  if (connections) {
    try { await connections.load(state.settings,state); }
    catch (error) {
      window.alert('本地模型配置未加载，本次不会覆盖 config.json。请检查配置并刷新。');
    }
  }
  return state;
}
function stageKey(state) {
  const story = state?.story;
  if (story?.mode !== 'script' || !state.games?.[story.gameId]) return '';
  return JSON.stringify([story.gameId, story.id, story.loadedSaveId, activeStageTimeline(state)?.saveId]);
}

function restorePlayback(state, progress) {
  if (!progress?.key || progress.key !== stageKey(state) || progress.revision !== revision) return;
  const target = activeStageTimeline(state) || state.games[state.story.gameId];
  const replay = progress.story?.sourceReplay;
  if (!Array.isArray(replay?.path) || replay.nodeId !== replay.path.at(-1)) return;
  Object.assign(state.story, progress.story);
  target.replay = replay;
  target.replayHistory = progress.history.map(({ pathLength, ...cursor }) =>
    ({ ...cursor, path: replay.path.slice(0, pathLength) }));
  target.exploredNodeIds = progress.exploredNodeIds;
  state.unlockedEndings = progress.unlockedEndings;
}

function queueWrite(commit, { removeGameMedia = [], addMedia } = {}, afterCommit) {
  const write = writeQueue.then(() => new Promise((resolve, reject) => {
    const stores = removeGameMedia.length || addMedia ? ['data', 'mediaStore'] : ['data'];
    const tx = db.transaction(stores, 'readwrite');
    const data = tx.objectStore('data');
    const nextRevision = crypto.randomUUID();
    let failure;
    const request = data.get('revision');
    request.onsuccess = () => {
      try {
        if (revision != null && revision !== (request.result || '')) {
          throw Object.assign(new Error('其他标签页已更新工作区，本次修改未写入。重新载入此页面可读取最新状态。'), { code: 'WORKSPACE_CONFLICT' });
        }
        // A single replacement must never outlive a failed manifest update.
        if (addMedia) tx.objectStore('mediaStore').add(addMedia.blob, [addMedia.gameId, addMedia.path]);
        commit(data, nextRevision);
        data.put(nextRevision, 'revision');
        for (const id of removeGameMedia) deleteGameMediaRange(tx.objectStore('mediaStore'), id);
      } catch (error) {
        failure = error;
        tx.abort();
      }
    };
    tx.oncomplete = () => { revision = nextRevision; resolve(); };
    tx.onabort = () => reject(failure || tx.error || new Error('本地存储写入失败'));
  })).then(afterCommit);
  writeQueue = write.catch(() => {});
  return write;
}

// An ordinary line changes only the replay cursor and its visible projection.
// Keep one replaceable record, atomically folded into the next full save. The
// previous cursors share path prefixes, so store their lengths, not 30 copies.
export function persistPlayback(state) {
  const key = stageKey(state);
  if (!key || key !== savedStageKey) return persist(state);
  const { story } = state;
  const target = activeStageTimeline(state) || state.games[story.gameId];
  const replay = story.sourceReplay;
  if (!replay || replay !== target.replay) return persist(state);
  const history = (target.replayHistory || []).slice(-30).map(({ path, ...cursor }) => ({ ...cursor, pathLength:path.length }));
  const progress = scrubSavedModelKeys(structuredClone({
    key, history, exploredNodeIds:target.exploredNodeIds, unlockedEndings:state.unlockedEndings,
    story: Object.fromEntries(['nodeId','chapter','scene','flags','turn','line','choices','sourceStage','sourceReplay','endingId','scriptFinished']
      .map(field => [field, story[field]]))
  }));
  return queueWrite((data, nextRevision) => {
    if (savedStageKey !== key) throw new Error('舞台已切换，无法写入旧进度');
    data.put({ ...progress, revision:nextRevision }, 'playback');
  }, {}, () => ({ workspaceSaved:true, playbackOnly:true, configError:null }));
}

export function persist(state, options = {}) {
  const config = captureConfig(state.settings,state);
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
  return queueWrite(data => {
    if (!desktop) data.put(config, 'config.json');
    data.put(clean, 'state');
    data.delete('playback');
  }, options, async () => {
    savedStageKey = stageKey(clean);
    // A rejected workspace write means it is safe for the caller to roll back
    // in-memory saves and remove newly imported media. A later configuration
    // conflict is a separate outcome and must never trigger that rollback.
    try {
      await connections?.save(config);
      return { workspaceSaved:true, configError:null };
    } catch (error) {
      return { workspaceSaved:true, configError:Object.assign(new Error(error.message),{code:'CONFIG_WRITE'}) };
    }
  });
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
