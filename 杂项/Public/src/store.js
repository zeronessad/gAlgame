import { credentialStore, protectedConfig } from './credential-store.js';
import { isAndroid, desktopFiles, hasLocalConfig as desktop } from './platform.js';
import { copyMediaBlob } from './game-media.js';
import { refreshProjectProgress } from './game-session.js';
import { restoreTimelineChoices } from './story-timeline-runtime.js';
import { snapshotWorkspace, readGraphs, writeGraphs } from './workspace-graphs.js';
import { captureConfig, restoreConfig, connectionStore, desktopConfig } from './local-config.js';
import { initialState, recoverTimelineEnding, SCHEMA } from './engine.js';
import { scrubImagePresetSecrets, scrubImageWorkflowSecrets } from './image-workflow.js';
import { scrubTtsPresetSecrets, scrubTtsWorkflowSecrets } from './tts-workflow.js';
import { scrubSavedModelKeys } from './story-save.js';
import { appendPlayback, capturePlayback, playbackBase, restorePlayback } from './playback-log.js';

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
let persistedGraphs = new Map();
// Numeric namespace 0 cannot collide with a string game ID. Remove a model
// only after the last library asset, role, project AND save release it.
let persistedModels = new Set();
export function referencedModels(state) {
  const ids = new Set();
  const collect = items => {
    if (!Array.isArray(items)) return;
    for (const item of items) if (typeof item?.live2d?.id === 'string') ids.add(item.live2d.id);
  };
  collect(state.assets);
  collect(state.characters);
  collect(state.characterLibrary);
  collect(state.userCards);
  for (const save of state.saves || []) collect(save?.characters);
  for (const game of Object.values(state.games || {})) collect(game?.lore?.characters);
  for (const book of state.stories || []) collect(book?.characters);
  return ids;
}
const vault = desktopFiles ? credentialStore('windows', desktopFiles.credential)
  : isAndroid ? credentialStore('android', (action, value) => window.AndroidBridge.credential(action, value))
  : null;
const connections = desktop ? connectionStore(protectedConfig(desktopConfig, vault)) : null;
let lockedConfig = false;
let revision;
let savedPlayback;
const playbackPages = () => IDBKeyRange.bound(['playback', 0], ['playback', Number.MAX_SAFE_INTEGER]);
let writeQueue = Promise.resolve();

export async function load() {
  const graphs = new Map();
  let {saved, config, progress, chunks} = await new Promise((resolve, reject) => {
    const tx = db.transaction('data');
    const data = tx.objectStore('data');
    const state = data.get('state');
    let graphError;
    state.onsuccess = () => readGraphs(data, state.result, graphs, error => {
      if (!graphError) { graphError = error; tx.abort(); }
    });
    const playback = data.get('playback');
    const pages = data.getAll(playbackPages());
    const config = !desktop && data.get('config.json');
    const storedRevision = data.get('revision');
    tx.oncomplete = () => {
      revision ??= storedRevision.result || '';
      resolve({saved:state.result,config:config?.result,progress:playback.result,chunks:pages.result});
    };
    tx.onabort = () => reject(graphError || tx.error || new Error('本地存储读取失败'));
  });
  if (saved && saved.schema !== SCHEMA) throw new Error('无法识别旧工作区版本，已保留原始数据。请先备份再迁移。');
  if (desktopFiles) saved = await desktopFiles.joinRecords(saved, initialState);
  // Desktop files hold the story projects. Join them before looking up the
  // active route, otherwise a custom project's pending pages appear unrelated.
  savedPlayback = restorePlayback(saved, progress, chunks, revision, () => {
    window.alert('最近的播放进度不完整，已回到上一次完整保存的位置。手动存档未改动。');
  });
  if (progress) refreshProjectProgress(saved);
  persistedGraphs = graphs;
  const state = saved ? scrubSavedModelKeys(saved) : initialState();
  persistedModels = referencedModels(state);
  restoreTimelineChoices(state);
  recoverTimelineEnding(state);
  if (config) {
    try {
      if (vault) config = (await vault.decode(config)).config;
      restoreConfig(state.settings,config,state);
      lockedConfig = false;
    } catch {
      lockedConfig = true;
      window.alert('当前设备无法读取模型密钥。原配置已保留，故事和存档仍可使用。');
    }
  }
  if (connections) {
    try { await connections.load(state.settings,state); }
    catch (error) {
      window.alert('本地模型配置未加载，本次不会覆盖 config.json。请检查配置并刷新。');
    }
  }
  return state;
}
function queueWrite(commit, { removeGameMedia = [], addMedia, liveIds } = {}, afterCommit, prepare) {
  const write = writeQueue.then(async () => {
    // Prepare native files and encrypted settings before opening IDB. Awaiting
    // either during a transaction would let the browser close it prematurely.
    const prepared = await prepare?.();
    await new Promise((resolve, reject) => {
      const unreferenced = liveIds ? [...persistedModels].filter(id => !liveIds.has(id)) : [];
      const stores = removeGameMedia.length || addMedia || unreferenced.length ? ['data', 'mediaStore'] : ['data'];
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
          for (const id of unreferenced) tx.objectStore('mediaStore').delete([0,id]);
          commit(data, nextRevision, prepared);
          data.put(nextRevision, 'revision');
          for (const id of removeGameMedia) deleteGameMediaRange(tx.objectStore('mediaStore'), id);
        } catch (error) {
          failure = error;
          tx.abort();
        }
      };
      tx.oncomplete = () => { revision = nextRevision; resolve(); };
      tx.onabort = () => reject(failure || tx.error || new Error('本地存储写入失败'));
    });
    return afterCommit(prepared);
  });
  writeQueue = write.catch(() => {});
  return write;
}

// Swap the committed cursor only after its transaction succeeds. A later
// queued tap can then include both deltas if the preceding write was aborted.
export function persistPlayback(state) {
  const captured = capturePlayback(state, savedPlayback);
  if (!captured) return persist(state);
  let next;
  return queueWrite((data, revision) => {
    next = appendPlayback(data, savedPlayback, captured, revision);
  }, {}, () => {
    savedPlayback = next;
    return { workspaceSaved: true, playbackOnly: true, configError: null };
  });
}

export function persist(state, options = {}) {
  const config = captureConfig(state.settings,state);
  const { clean, graphs } = snapshotWorkspace(state);
  const liveIds = referencedModels(clean);
  refreshProjectProgress(clean);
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
  return queueWrite((data, _, {records, local}) => {
    writeGraphs(data, persistedGraphs, graphs);
    if (!desktop && !lockedConfig) data.put(local, 'config.json');
    data.put(records, 'state');
    data.delete('playback');
    data.delete(playbackPages());
  }, {...options,liveIds}, async ({records}) => {
    persistedGraphs = graphs;
    persistedModels = liveIds;
    if (desktopFiles) await desktopFiles.commitFiles(records.desktopFiles);
    savedPlayback = playbackBase(clean);
    // A rejected workspace write means it is safe for the caller to roll back
    // in-memory saves and remove newly imported media. A later configuration
    // conflict is a separate outcome and must never trigger that rollback.
    try {
      if (lockedConfig) throw Error('无法读取本地模型密钥，本次未修改连接配置。');
      await connections?.save(config);
      return { workspaceSaved:true, configError:null };
    } catch (error) {
      return { workspaceSaved:true, configError:Object.assign(new Error(error.message),{code:'CONFIG_WRITE'}) };
    }
  }, async () => ({
    records: desktopFiles ? await desktopFiles.splitRecords(clean) : clean,
    local: !desktop && vault && !lockedConfig ? await vault.encode(config) : config
  }));
}

export async function flushDesktop() {
  let pending;
  do { pending = writeQueue; await pending; } while (pending !== writeQueue);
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
      [path, await copyMediaBlob(blob)]));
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
