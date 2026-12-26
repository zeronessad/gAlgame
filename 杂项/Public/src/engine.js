import { normalizeLiveBinding, livePromptVariants } from './live-bindings.js';
import { packReplayHistory } from './replay-history.js';
import { historyLength, restoreCheckpoint, stageCheckpoint, storyOpening, validCheckpoint } from './stage-history.js';
export const uid = () => globalThis.crypto.randomUUID();
import { characterTimelineMemories, historyVisibleTo, memorySourcePath, memoryUnlocked, recordTurnMemories, stageMemoryRecord, turnMemoryAudience } from './story-memory.js';
import { activeStageSnapshot, isAutomaticSave, isResumeSlot, savePackageReference, saveKind, scrubSavedModelKeys, stageTimelineSource } from './story-save.js';
import { collectActivePluginCapabilities } from './plugins.js';
import { ensureImageWorkflowsState, scrubImagePresetSecrets, scrubImageWorkflowSecrets } from './image-workflow.js';
import { ensureTtsWorkflowsState, scrubTtsPresetSecrets, scrubTtsWorkflowSecrets } from './tts-workflow.js';
import { activeDialoguePreset, composeDialogueMessages, dialogueTemplateContext, renderAuthoredDialogue, DEFAULT_DIALOGUE_PRESET_ID, STAGE_OUTPUT_RULE_ID, DIALOGUE_OUTPUT_FORMAT, SINGLE_LINE_DIRECTION } from './dialogue-settings.js';
import { createPromptRenderer } from './prompt-template.js';

export const clone = value => structuredClone(value);
export const SCHEMA = 'yume/1';
/**
 * Rollback checkpoints kept for the live stage. Every path that snapshots the stage
 * (AI turns, authored timeline steps, script replay) shares this one budget so the
 * three entry points can no longer drift apart.
 */
export const STAGE_CHECKPOINT_LIMIT = 48;
/**
 * Checkpoints carried inside a save record. A save is a milestone, not a full undo
 * history: keeping the live 48 inside every one of the 30 automatic saves made save
 * storage grow with the square of the session length.
 */
export const SAVED_CHECKPOINT_LIMIT = 12;

/** Snapshot the stage for rollback, trimming the oldest entries past the budget. */
export function pushStageCheckpoint(story) {
  const { checkpoints } = story;
  checkpoints.push(stageCheckpoint(story));
  if (checkpoints.length > STAGE_CHECKPOINT_LIMIT) checkpoints.splice(0, checkpoints.length - STAGE_CHECKPOINT_LIMIT);
  return checkpoints.length;
}

/** Keep only the most recent checkpoints that belong inside a save record. */
export function trimStageCheckpointsForSave(story) {
  const checkpoints = Array.isArray(story?.checkpoints) ? story.checkpoints.slice(-SAVED_CHECKPOINT_LIMIT) : [];
  // Clone the reduced shape, not the whole stage, so dropped checkpoints are never copied.
  const historyOpening = story?.history?.length && storyOpening(story);
  return clone({ ...story, checkpoints, ...(historyOpening && { historyOpening }) });
}
export const defaultCharacter = {
  id: 'character-default', name: '', subtitle: '', age: 22,
  personality: '', appearance: '', tags: '',
  voice: 'alloy', portrait: '', reference: '', color: '#1a73e8', nameColor: '',
  expressions: [], actions: []
};
export const defaultWorld = {
  schema: SCHEMA, type: 'world', name: '', background: '',
  entries: [], initialFlags: {}, endings: []
};
export const defaultTheme = { name: '晴空极简', accent: '#1a73e8', ground: '#f8f9fb', surface: '#ffffff', ink: '#121317', dialogue: '#ffffff', dialogueInk: '#121317', opacity: 92, radius: 20, fontSize: 17, fontFamily: 'serif', fontScope: 'all', textSpeed: 24, dark: false };
export function emptyStory(player = { name: '旅人', identity: '', avatar: '' }) {
  return {
    id: '', active: false, title: '', player: clone(player), scene: '', background: '', chapter: '',
    turn: 0, flags: {}, endingId: null, line: { speaker: '', text: '', mood: '', action: '' },
    choices: [], history: [], checkpoints: [], memory: '', backgroundId: null
  };
}

export function clearStoryStage(state, player) {
  const { story } = state;
  state.saves = state.saves.filter(save => {
    const saved = save.story;
    const current = story.id && saved?.id === story.id && (saved.timelineId || '') === (story.timelineId || '');
    return !(current && isAutomaticSave(save)) && !isResumeSlot(save, story);
  });
  const project = story.storyProjectId && state.stories?.find(item => item.id === story.storyProjectId);
  if (project && !story.loadedSaveId && project.snapshot?.story?.id === story.id) {
    delete project.snapshot;
    project.currentNodeId = project.entryNodeId;
  }
  state.story = emptyStory(player);
  delete state.stageTimeline;
  delete state.stageSnapshot;
  state.world = clone(defaultWorld);
  state.characters = [];
  state.characterLibrary = [];
  state.worldLibrary = [];
  state.subWorlds = [];
  state.worldUnits = [];
  if (state.libraryLocations) state.libraryLocations.characters = {};
  if (state.settings.audio) state.settings.audio.bgmId = '';
}

export function removeStageCharacters(state, index) {
  const chatActor = state.story.mode === 'chat' && turnCharacter(state);
  if (index === undefined) state.characters = [];
  else if (Number.isInteger(index) && index >= 0 && index < state.characters.length) state.characters.splice(index, 1);
  if (state.story.mode === 'chat' && !state.characters.includes(chatActor)) {
    delete state.story.mode;
    delete state.story.chatCharacterId;
  }
}
export const LLM_PROTOCOLS = ['openai', 'openai-responses', 'anthropic', 'gemini'];
export const DEFAULT_MCP_SETTINGS = {
  takeoverMode: 'auto',
  channel: 'default',
  timeout: 180,
  token: '',
  externalServers: []
};

export function initialState() {
  const settings = {
    temperature: 0.85, memoryLength: 24, maxTokens: 1800,
    autoDelay: 7, streaming: true, allowAiDynamicRules: true, mode: 'demo',
    render: { enabled: true, allowScripts: true, builtinHud: false },
    audio: { bgmId: '', bgmVolume: 0.45, muted: false },
    mcp: clone(DEFAULT_MCP_SETTINGS),
    llm: { protocol: 'openai', baseUrl: 'https://api.openai.com/v1', model: '', apiKey: '' },
    image: { protocol: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-image-2.5-sunburst', apiKey: '', width: 1344, height: 768, steps: 28, cfg: 6, negative: 'low quality, bad anatomy, extra fingers, text, watermark, different character', referenceMode: 'required', sdMode: 'controlnet', controlnetModule: 'ip-adapter_clip_sdxl', controlnetModel: '', referenceStrength: 0.75 },
    tts: { protocol: 'custom-http', baseUrl: '', endpointUrl: '', localFallback: true, model: 'tts-1', apiKey: '', voice: 'alloy', speed: 1, voiceId: '', referenceAudio: '', promptText: '', language: 'zh' },
    imageWorkflowPresets: [],
    ttsWorkflowPresets: [],
    timelinePresets: []
  };
  ensureImageWorkflowsState(settings);
  ensureTtsWorkflowsState(settings);
  return {
    schema: SCHEMA, stories: [], characters: [], world: clone(defaultWorld), subWorlds: [],
    characterLibrary: [], worldLibrary: [], worldUnits: [], userCards: [], activeUserCardId: '', games: {},
    assetPacks: [],
    libraryFolders: { assets: [], characters: [], assetTree: [] },
    libraryLocations: { assets: {}, characters: {} },
    story: emptyStory(),
    regexScripts: [],
    plugins: [],
    audioAssets: [],
    settings,
    theme: clone(defaultTheme), assets: [], gallery: [], cgHistory: [], saves: [], unlockedEndings: []
  };
}
export function cleanWorkspace(previous) {
  const state = initialState();
  for (const kind of ['llm', 'image', 'tts']) {
    const saved = previous?.settings?.[kind];
    if (!saved) continue;
    for (const key of ['protocol', 'baseUrl', 'model', 'mcpMode', 'mcpChannel', 'mcpTool', 'mcpTimeout']) {
      if (typeof saved[key] === 'string' || typeof saved[key] === 'number') state.settings[kind][key] = saved[key];
    }
  }
  if (Array.isArray(previous?.settings?.imageWorkflows)) {
    state.settings.imageWorkflows = scrubImageWorkflowSecrets(previous.settings.imageWorkflows);
  }
  if (Array.isArray(previous?.settings?.imageWorkflowPresets)) {
    state.settings.imageWorkflowPresets = scrubImagePresetSecrets(previous.settings.imageWorkflowPresets);
  }
  if (typeof previous?.settings?.activeImageWorkflowId === 'string') {
    state.settings.activeImageWorkflowId = previous.settings.activeImageWorkflowId;
  }
  if (isObj(previous?.settings?.assetWorkflowBindings)) {
    state.settings.assetWorkflowBindings = clone(previous.settings.assetWorkflowBindings);
  }
  ensureImageWorkflowsState(state.settings);
  if (Array.isArray(previous?.settings?.ttsWorkflows)) {
    state.settings.ttsWorkflows = scrubTtsWorkflowSecrets(previous.settings.ttsWorkflows);
  }
  if (Array.isArray(previous?.settings?.ttsWorkflowPresets)) {
    state.settings.ttsWorkflowPresets = scrubTtsPresetSecrets(previous.settings.ttsWorkflowPresets);
  }
  if (typeof previous?.settings?.activeTtsWorkflowId === 'string') {
    state.settings.activeTtsWorkflowId = previous.settings.activeTtsWorkflowId;
  }
  if (Array.isArray(previous?.settings?.timelinePresets)) {
    state.settings.timelinePresets = clone(previous.settings.timelinePresets);
  }
  if (typeof previous?.settings?.allowAiDynamicRules === 'boolean') {
    state.settings.allowAiDynamicRules = previous.settings.allowAiDynamicRules;
  }
  ensureTtsWorkflowsState(state.settings);
  const prevMcp = previous?.settings?.mcp;
  if (isObj(prevMcp)) {
    state.settings.mcp = {
      ...clone(DEFAULT_MCP_SETTINGS),
      takeoverMode: ['auto', 'always', 'off'].includes(prevMcp.takeoverMode) ? prevMcp.takeoverMode : 'auto',
      channel: typeof prevMcp.channel === 'string' && prevMcp.channel.trim() ? prevMcp.channel.trim() : 'default',
      timeout: Number.isFinite(Number(prevMcp.timeout)) ? Math.min(600, Math.max(15, Number(prevMcp.timeout))) : 180,
      token: '',
      externalServers: Array.isArray(prevMcp.externalServers)
        ? prevMcp.externalServers.filter(isObj).map(srv => ({ ...clone(srv), apiKey: '' }))
        : []
    };
  }
  if (state.settings.llm.protocol === 'mcp') {
    if (typeof state.settings.llm.mcpChannel === 'string' && state.settings.llm.mcpChannel.trim()) {
      state.settings.mcp.channel = state.settings.llm.mcpChannel.trim();
    }
    if (Number.isFinite(Number(state.settings.llm.mcpTimeout))) {
      state.settings.mcp.timeout = Math.min(600, Math.max(15, Number(state.settings.llm.mcpTimeout)));
    }
    state.settings.llm.protocol = 'openai';
    state.settings.llm.baseUrl = 'https://api.openai.com/v1';
  }
  return state;
}

const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const fail = text => { throw new Error(text); };
export const uniqueLabels = list => Array.isArray(list)
  ? [...new Set(list.filter(value => typeof value === 'string').map(value => value.trim()).filter(Boolean))]
  : [];

export function normalizeSpriteVariants(list) {
  if (!Array.isArray(list)) return [];
  return list
    .filter(item => isObj(item) && typeof item.name === 'string' && item.name.trim())
    .map(item => ({
      id: typeof item.id === 'string' && item.id ? item.id : uid(),
      name: item.name.trim().slice(0, 40),
      tags: Array.isArray(item.tags)
        ? [...new Set(item.tags.map(t => String(t || '').trim()).filter(Boolean))]
        : typeof item.tags === 'string'
          ? [...new Set(item.tags.split(/[,，、\s]+/).map(s => s.trim()).filter(Boolean))]
          : [],
      image: typeof item.image === 'string' ? item.image : typeof item.src === 'string' ? item.src : ''
    }));
}

const MOOD_SYNONYMS = {
  '微笑': ['微笑', '温和', '温柔', '平和', '平静', '浅笑', '淡笑', '柔和', '友善', '从容', '安心', '礼貌', '轻松'],
  '开心': ['开心', '高兴', '愉快', '喜悦', '兴奋', '欢喜', '元气', '雀跃', '灿烂', '得意', '欣喜', '期待', '热情', '满足'],
  '害羞': ['害羞', '羞怯', '脸红', '羞涩', '腼腆', '不好意思', '羞赧', '扭捏', '心动', '悸动', '窘迫', '红着脸', '泛红'],
  '惊讶': ['惊讶', '吃惊', '震惊', '惊愕', '错愕', '吓了一跳', '慌张', '手足无措', '惊慌', '呆住', '愣住', '愕然', '意外', '惊呼', '炸毛'],
  '困扰': ['困扰', '为难', '烦恼', '担心', '担忧', '不安', '焦急', '紧张', '难过', '委屈', '失落', '沮丧', '害怕', '慌乱', '尴尬', '苦恼', '抱歉', '愧疚', '犹豫'],
  '认真': ['认真', '严肃', '坚定', '专注', '正经', '冷静', '沉着', '警惕', '郑重', '深思', '决意', '生气', '不满'],
  '疑惑': ['疑惑', '困惑', '不解', '好奇', '迷茫', '歪头', '纳闷', '怀疑', '奇怪', '疑问', '思索'],
  '撒娇': ['撒娇', '粘人', '亲昵', '依恋', '调皮', '嬉笑', '俏皮', '淘气', '卖萌', '蹭', '甜腻'],
  '叹气': ['叹气', '无奈', '疲惫', '累', '苦笑', '哀叹', '松口气', '疲倦', '无语'],
  '闭眼': ['闭眼', '闭目', '沉睡', '打盹', '犯困', '祈祷', '安详', '冥想', '睡着']
};

function detectOutfitTier(value = '') {
  const s = String(value || '');
  if (/居家|睡衣|服装丙|[a-z]+\d+c_/i.test(s)) return 'home';
  if (/便服|服装乙|[a-z]+\d+b_/i.test(s)) return 'casual';
  return 'work';
}

function desiredOutfitTier({ outfit = '', scene = '', text = '', currentSrc = '' } = {}) {
  if (['work', 'casual', 'home'].includes(outfit)) return outfit;
  const ctx = `${scene} ${text}`.trim();
  if (ctx) {
    if (/便服|休闲装|常服/.test(ctx)) return 'casual';
    if (/睡衣|居家服/.test(ctx)) return 'home';
    if (/女仆装|制服|巫女服/.test(ctx)) return 'work';
    if (/睡觉|卧室|起床|被窝|床上|宿舍房间|我的房间/.test(ctx)) return 'home';
    if (/外出|逛街|约会|休假|休业|广场|海边|海滨|海岸|街道|商店街|Sweet\s*Tail|出门|散步/i.test(ctx)) return 'casual';
    if (/Setaria|咖啡厅|吧台|客座|打工|营业|传单|店里/i.test(ctx)) return 'work';
  }
  return currentSrc ? detectOutfitTier(currentSrc) : 'work';
}

function coreMoodLabel(name = '') {
  return String(name || '')
    .trim()
    .replace(/^(?:便服|居家|睡衣|工作|常服)[·・\s_-]*/i, '')
    .replace(/(?:（脸红）|\(脸红\)|#\d+|\s+)+$/g, '')
    .trim()
    .toLowerCase();
}

function matchingMoodGroups(signal = '') {
  const s = String(signal || '').toLowerCase();
  const hits = new Set();
  if (!s) return hits;
  for (const [canon, words] of Object.entries(MOOD_SYNONYMS)) {
    if (words.some(w => s.includes(w.toLowerCase()))) hits.add(canon);
  }
  return hits;
}

/**
 * Resolve the best sprite for a character based on manual override, action/expression tags,
 * mood synonyms, blush cues, outfit continuity/context, or default portrait.
 */
export function resolveCharacterSprite(character, { mood = '', action = '', text = '', manualVariantId = '', currentSrc = '', scene = '', outfit = '' } = {}) {
  if (!character) return { src: '', label: '', kind: 'default' };
  const actions = Array.isArray(character.actions) ? character.actions : [];
  const expressions = Array.isArray(character.expressions) ? character.expressions : [];

  if (manualVariantId) {
    const a = actions.find(v => v.id === manualVariantId && v.image);
    if (a) return { src: a.image, label: a.name, kind: 'action' };
    const e = expressions.find(v => v.id === manualVariantId && v.image);
    if (e) return { src: e.image, label: e.name, kind: 'expression' };
  }

  const matchActionList = (list, primarySignal, secondarySignal) => {
    const p = String(primarySignal || '').toLowerCase().trim();
    const s = String(secondarySignal || '').toLowerCase();
    if (p) {
      for (const item of list) {
        if (!item.image) continue;
        const keys = [item.name, ...(item.tags || [])].map(k => k.toLowerCase()).filter(Boolean);
        if (keys.some(k => p === k || p.includes(k) || k.includes(p))) return item;
      }
    }
    if (s) {
      for (const item of list) {
        if (!item.image) continue;
        const keys = [item.name, ...(item.tags || [])].map(k => k.toLowerCase()).filter(k => k.length >= 2);
        if (keys.some(k => s.includes(k))) return item;
      }
    }
    return null;
  };

  const actHit = matchActionList(actions, action || mood, text);
  if (actHit) return { src: actHit.image, label: actHit.name, kind: 'action' };

  const wantOutfit = desiredOutfitTier({ outfit, scene, text, currentSrc: currentSrc || character.portrait });
  const wantBlush = /脸红|红着脸|泛红|满脸通红|脸颊发烫|心跳|告白|亲吻|轻吻|暧昧|心动/.test(`${mood} ${text}`);
  const primarySignal = String(mood || '').trim().toLowerCase();
  const secondarySignal = String(text || '').toLowerCase();
  const primaryGroups = matchingMoodGroups(primarySignal);
  const secondaryGroups = primarySignal ? new Set() : matchingMoodGroups(secondarySignal);

  let bestExpr = null;
  let bestScore = 0;
  for (const item of expressions) {
    if (!item.image) continue;
    const keys = [item.name, ...(item.tags || [])].map(k => k.toLowerCase()).filter(Boolean);
    const core = coreMoodLabel(item.name);
    let emotionScore = 0;
    if (primarySignal) {
      if (keys.some(k => k === primarySignal)) emotionScore = 100;
      else if (core && core === primarySignal) emotionScore = 90;
      else if (keys.some(k => primarySignal.includes(k) || k.includes(primarySignal)) || (core && (primarySignal.includes(core) || core.includes(primarySignal)))) emotionScore = 70;
      else if (core && primaryGroups.has(core)) emotionScore = 55;
      else {
        const itemGroups = matchingMoodGroups(keys.join(' '));
        if ([...itemGroups].some(g => primaryGroups.has(g))) emotionScore = 50;
      }
    }
    if (!emotionScore && secondarySignal) {
      if (keys.some(k => k.length >= 2 && secondarySignal.includes(k))) emotionScore = 35;
      else if (core && core.length >= 2 && secondarySignal.includes(core)) emotionScore = 32;
      else if (core && secondaryGroups.has(core)) emotionScore = 25;
    }
    if (!emotionScore) continue;

    const itemOutfit = detectOutfitTier(`${item.name} ${item.image}`);
    const outfitBonus = itemOutfit === wantOutfit ? 20 : -15;
    const hasBlush = /脸红/.test(item.name);
    const blushBonus = wantBlush ? (hasBlush ? 8 : 0) : (hasBlush ? -8 : 4);
    const totalScore = emotionScore + outfitBonus + blushBonus;
    if (totalScore > bestScore) {
      bestScore = totalScore;
      bestExpr = item;
    }
  }
  if (bestExpr) return { src: bestExpr.image, label: bestExpr.name, kind: 'expression' };

  if (scene || outfit || currentSrc) {
    const defaultTier = detectOutfitTier(character.portrait);
    if (wantOutfit !== defaultTier) {
      const outfitFallback = expressions.find(v => v.image && detectOutfitTier(`${v.name} ${v.image}`) === wantOutfit && !/脸红/.test(v.name) && /^(?:便服|居家)?[·・]?(?:微笑|开心|默认|温和)/.test(v.name))
        || expressions.find(v => v.image && detectOutfitTier(`${v.name} ${v.image}`) === wantOutfit && !/脸红/.test(v.name))
        || expressions.find(v => v.image && detectOutfitTier(`${v.name} ${v.image}`) === wantOutfit);
      if (outfitFallback) return { src: outfitFallback.image, label: outfitFallback.name, kind: 'expression' };
    }
  }

  return { src: character.portrait || '', label: '', kind: 'default' };
}

/**
 * Normalize a character/user card custom display hex color (#rrggbb or #rgb -> #rrggbb).
 * Returns '' when unset or invalid so UI falls back to current theme --accent.
 */
export function sanitizeNameColor(value) {
  const s = String(value || '').trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(s)) return s;
  if (/^#[0-9a-f]{3}$/.test(s)) return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`;
  return '';
}

export function validateCharacter(c) {
  if (!isObj(c) || typeof c.name !== 'string' || !c.name.trim()) fail('人物卡必须包含 name 名称');
  for (const key of ['personality', 'appearance', 'tags', 'voice', 'portrait', 'reference', 'subtitle', 'description', 'scenario', 'first_mes', 'mes_example', 'creator_notes', 'system_prompt', 'post_history_instructions', 'creator', 'character_version', 'nameColor']) {
    if (c[key] != null && typeof c[key] !== 'string') fail(`人物卡 ${key} 必须为字符串`);
  }
  if (c.age != null && (!Number.isFinite(c.age) || c.age < 0)) fail('角色年龄须为非负数字');
  return {
    ...clone(defaultCharacter),
    portrait: '',
    reference: '',
    ...c,
    ...(c.live2d !== undefined ? {live2d:normalizeLiveBinding(c.live2d)} : {}),
    nameColor: sanitizeNameColor(c.nameColor),
    unitIds: uniqueLabels(c.unitIds),
    expressions: normalizeSpriteVariants(c.expressions),
    actions: normalizeSpriteVariants(c.actions),
    age: c.age ?? 21,
    id: typeof c.id === 'string' ? c.id : uid()
  };
}

export { characterIdentityKey } from './card-identity.js';

export function validateSubWorld(sw) {
  if (!isObj(sw) || typeof sw.name !== 'string' || !sw.name.trim()) fail('子世界书必须包含名称');
  const entries = Array.isArray(sw.entries)
    ? sw.entries.filter(e => isObj(e) && typeof e.name === 'string' && typeof e.content === 'string' && Array.isArray(e.keys))
    : [];
  return {
    id: typeof sw.id === 'string' && sw.id ? sw.id : uid(),
    name: sw.name.trim(),
    description: typeof sw.description === 'string' ? sw.description.trim() : '',
    parentWorldId: typeof sw.parentWorldId === 'string' ? sw.parentWorldId.trim() : '',
    parentWorldName: typeof sw.parentWorldName === 'string' ? sw.parentWorldName.trim() : '',
    enabled: sw.enabled !== false,
    boundCharacterIds: uniqueLabels(sw.boundCharacterIds),
    boundUnitIds: uniqueLabels(sw.boundUnitIds),
    entries: clone(entries)
  };
}

export function subWorldMatchesMainWorld(sw, world) {
  if (!sw) return false;
  const pid = typeof sw.parentWorldId === 'string' ? sw.parentWorldId.trim() : '';
  const pname = typeof sw.parentWorldName === 'string' ? sw.parentWorldName.trim() : '';
  if (!pid && !pname) return true;
  if (!world) return false;
  if (pid && world.id) return pid === world.id;
  if (pname && world.name && pname === world.name) return true;
  return false;
}
const RESERVED_FLAG_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Check whether a story numeric value name is valid (supports Chinese/Unicode letters or ASCII letters).
 */
export function isValidStoryFlagKey(key) {
  return typeof key === 'string'
    && key.length >= 1
    && key.length <= 64
    && /^[\p{L}][\p{L}\p{N}_\-·]{0,63}$/u.test(key)
    && !RESERVED_FLAG_KEYS.has(key);
}

const EXACT_FLAG_LABELS = {
  chieri_bond: '千绘莉羁绊',
  mikuri_bond: '美久栗羁绊',
  ichika_trust: '莓华信任度',
  nana_trust: '娜娜信任度',
  setaria_warmth: '咖啡厅温馨度',
  trust: '信任度',
  bond: '羁绊值',
  affection: '好感度',
  favor: '好感度',
  favour: '好感度',
  love: '好感度',
  likability: '好感度',
  intimacy: '好感度',
  heart: '好感度',
  affinity: '亲密度',
  warmth: '温馨度',
  friendship: '友好度',
  loyalty: '忠诚度',
  truth: '真相线索',
  clue: '线索数',
  clues: '线索数',
  sync: '同步率',
  erasure: '抹除度',
  courage: '勇气值',
  brave: '勇气值',
  sanity: '理智值',
  san: '理智值',
  mood: '心情值',
  stress: '压力值',
  charm: '魅力值',
  money: '金钱',
  gold: '金钱',
  coin: '金钱',
  coins: '金钱',
  score: '积分',
  point: '积分',
  points: '积分',
  day: '天数',
  days: '天数',
  chapter: '章节进度',
  route: '路线进度',
  flag: '剧情标记',
  ending: '结局进度',
  hp: '体力值',
  health: '体力值',
  mp: '精力值',
  energy: '精力值',
  karma: '善恶值',
  suspicion: '怀疑度',
  doubt: '怀疑度',
  fear: '恐惧值',
  anger: '怒气值',
  hope: '希望值',
  reputation: '声望值',
  fame: '声望值',
  legacy: '传承值'
};

const FLAG_PREFIX_TOKENS = {
  chieri: '千绘莉',
  mikuri: '美久栗',
  ichika: '莓华',
  nana: '娜娜',
  setaria: '咖啡厅',
  hero: '主角',
  player: '主角',
  cafe: '咖啡厅',
  school: '校园',
  town: '小镇',
  secret: '隐藏',
  true: '真',
  bad: '坏',
  good: '好'
};

const FLAG_METRIC_TOKENS = {
  bond: '羁绊',
  trust: '信任度',
  affection: '好感度',
  love: '好感度',
  favor: '好感度',
  favour: '好感度',
  heart: '好感度',
  warmth: '温馨度',
  intimacy: '亲密度',
  affinity: '亲密度',
  route: '路线',
  ending: '结局',
  end: '结局',
  flag: '标记',
  clue: '线索',
  clues: '线索',
  point: '点数',
  points: '点数',
  score: '点数',
  level: '等级',
  lv: '等级',
  count: '次数',
  num: '次数',
  progress: '进度',
  hp: '体力',
  mp: '精力',
  mood: '心情',
  courage: '勇气',
  sanity: '理智',
  gold: '金钱',
  money: '金钱',
  charm: '魅力'
};

/**
 * Convert an internal or imported story variable key to a natural Chinese display label.
 */
export function storyFlagLabel(key) {
  if (typeof key !== 'string' || !key) return '';
  if (/[\u4e00-\u9fff]/.test(key)) return key;
  const lower = key.toLowerCase();
  if (Object.hasOwn(EXACT_FLAG_LABELS, lower)) return EXACT_FLAG_LABELS[lower];
  const tokens = key
    .replace(/([a-z\d])([A-Z])/g, '$1_$2')
    .split(/[_\-]+/)
    .filter(Boolean);
  if (tokens.length > 1) {
    let matched = false;
    const parts = tokens.map(token => {
      const t = token.toLowerCase();
      if (Object.hasOwn(FLAG_PREFIX_TOKENS, t)) { matched = true; return FLAG_PREFIX_TOKENS[t]; }
      if (Object.hasOwn(FLAG_METRIC_TOKENS, t)) { matched = true; return FLAG_METRIC_TOKENS[t]; }
      if (Object.hasOwn(EXACT_FLAG_LABELS, t)) { matched = true; return EXACT_FLAG_LABELS[t]; }
      return token;
    });
    if (matched) return parts.join('');
  }
  return key;
}

/**
 * Resolve a raw flag identifier or Chinese display label against an existing flag map.
 */
export function resolveStoryFlagKey(flagMap, rawName) {
  if (!isObj(flagMap) || typeof rawName !== 'string') return '';
  const trimmed = rawName.trim();
  if (!trimmed || RESERVED_FLAG_KEYS.has(trimmed)) return '';
  if (Object.hasOwn(flagMap, trimmed)) return trimmed;
  const lower = trimmed.toLowerCase();
  for (const key of Object.keys(flagMap)) {
    if (key.toLowerCase() === lower) return key;
    const label = storyFlagLabel(key);
    if (label && (label === trimmed || label.toLowerCase() === lower)) return key;
  }
  return '';
}

export function validateWorld(w) {
  if (!isObj(w) || typeof w.name !== 'string' || typeof w.background !== 'string') fail('世界书必须包含 name 和 background 字符串');
  if (!Array.isArray(w.entries) || !Array.isArray(w.endings) || !isObj(w.initialFlags)) fail('世界书需要 entries、endings 数组和 initialFlags 对象');
  const ids = new Set();
  for (const [key, value] of Object.entries(w.initialFlags)) if (!isValidStoryFlagKey(key) || !Number.isFinite(value)) fail('故事数值名称需以中文或字母开头，数值需为有效数字');
  for (const e of w.entries) if (!isObj(e) || typeof e.name !== 'string' || typeof e.content !== 'string' || !Array.isArray(e.keys) || e.keys.some(k => typeof k !== 'string')) fail('世界条目需要 name、content 和 keys 字符串数组');
  for (const e of w.endings) {
    if (!isObj(e) || typeof e.id !== 'string' || !e.id || ids.has(e.id) || typeof e.title !== 'string' || !['all', 'any'].includes(e.mode) || !Array.isArray(e.conditions) || !e.conditions.length) fail('结局需要唯一 id、title、all/any mode 和非空 conditions');
    ids.add(e.id);
    for (const c of e.conditions) if (!isObj(c) || !Object.hasOwn(w.initialFlags, c.flag) || !VALID_ENDING_OPS.has(c.op) || !Number.isFinite(c.value)) fail('结局条件需引用已有的故事数值，并使用有效的比较方式');
  }
  const next = clone(w);
  if (next.aiFlags != null && !isObj(next.aiFlags)) delete next.aiFlags;
  return next;
}
export function applyDelta(flags, delta = {}) {
  const next = { ...flags };
  if (!isObj(delta)) return next;
  for (const [k, v] of Object.entries(delta)) if (Object.hasOwn(next, k) && Number.isFinite(v)) next[k] += Math.max(-5, Math.min(5, v));
  return next;
}
// Imported ending rules name a destination. Older generated worlds used
// the destination itself as the rule ID without retaining a nodeId field.
function endingTarget(rule, manifest) {
  return rule.nodeId || (manifest?.endings?.some(row => row.nodeId === rule.id) ? rule.id : '');
}

function matchesEnding(rule, flags) {
  if (!rule.conditions?.length) return false;
  const matches = ({ flag, op, value }) => {
    if (!Object.hasOwn(flags, flag)) return false;
    const v = flags[flag];
    switch (op) {
      case '>=': return v >= value;
      case '<=': return v <= value;
      case '>': return v > value;
      case '<': return v < value;
      case '==': return v === value;
      case '!=': return v !== value;
      default: return false;
    }
  };
  return rule.mode === 'any' ? rule.conditions.some(matches) : rule.conditions.every(matches);
}

// A normal turn can trigger global rules only. On a timeline a pre-existing
// value must not finish every opening, jump, or inserted conversation.
export function checkEnding(world, flags, { manifest, previousFlags } = {}) {
  return world.endings.find(rule => !endingTarget(rule, manifest)
    && matchesEnding(rule, flags) && !(previousFlags && matchesEnding(rule, previousFlags))) ?? null;
}

// Multiple mutually exclusive outcomes can share the same final script
// line. Reserve every actual destination ID before assigning extra rule IDs.
export function indexedEndings(manifest) {
  const rows = manifest?.endings || [];
  const reserved = new Set(rows.map(row => row.nodeId));
  const counts = new Map();
  return rows.map(row => {
    let id = row.nodeId;
    let count = counts.get(id) || 0;
    if (count) {
      do { id = row.nodeId + '#' + ++count; } while (reserved.has(id));
      reserved.add(id);
    }
    counts.set(row.nodeId, count || 1);
    return { ...row, id };
  });
}

// Earlier packages used the destination as the ID for every conditional
// ending. An ordinary first row may now own that ID. Match only an unambiguous
// sibling and preserve the player's title, thresholds and the original slot.
export function bindLegacyEndingRules(world, manifest) {
  if (!manifest?.endings?.length || !world?.endings?.some(rule => !rule.nodeId)) return world;
  const targets = indexedEndings(manifest);
  const reserved = new Set(world.endings.map(rule => rule.id));
  let changed = false;
  const endings = world.endings.map(rule => {
    if (rule.nodeId || rule.source === 'ai') return rule;
    const rows = targets.filter(row => row.nodeId === rule.id);
    if (rows.length < 2 || rows[0].conditions?.length) return rule;
    const conditional = rows.filter(row => row.conditions?.length && row.conditions.every(c =>
      Object.hasOwn(world.initialFlags || {}, c.flag) && VALID_ENDING_OPS.has(c.op) && Number.isFinite(c.value)));
    if (conditional.length !== 1 || reserved.has(conditional[0].id)) return rule;
    changed = true;
    return { ...rule, id: conditional[0].id, nodeId: rule.id };
  });
  return changed ? { ...world, endings } : world;
}

// Called only on a terminal frame. The saved world's edited conditions take
// precedence over the package defaults. A display title cannot bypass them.
export function resolveNodeEnding(world, flags, manifest, node) {
  const rules = (world?.endings || []).filter(rule => endingTarget(rule, manifest) === node.id);
  const targets = indexedEndings(manifest).filter(row => row.nodeId === node.id);
  const rule = rules.find(e => matchesEnding(e, flags));
  // Only conditional rows become world rules. A sibling with no conditions
  // remains the ordinary outcome unless the editor gave it its own gate.
  const ordinary = targets.find(e => !e.conditions?.length && !rules.some(r => r.id === e.id));
  let source;
  if (rule) source = targets.find(e => e.id === rule.id) || targets[0];
  else if (!rules.length) source = targets.find(e => matchesEnding(e, flags)) || ordinary;
  else if (targets.length > 1) source = ordinary;
  if (!rule && !source && (rules.length || targets.length || !node.endingTitle)) return null;
  return {
    id: rules.length > 1 || targets.length > 1 ? rule?.id || source.id : node.id,
    title: rule?.title || source?.title || node.endingTitle || '原作结局',
    description: rule?.description || source?.description || ''
  };
}

// Old builds wrote an ending overlay even when the replay cursor was still
// on a normal line. Repair the live copy, never rewrite the user's save slot.
export function recoverTimelineEnding(state) {
  const { story } = state;
  const manifest = state.games?.[story?.gameId]?.manifest;
  if (manifest) state.world = bindLegacyEndingRules(state.world, manifest);
  if (story?.mode !== 'timeline' || !story.endingId) return;
  const { world } = state;
  const rule = world?.endings?.find(e => e.id === story.endingId);
  // An unconditional sibling (e.g. node#2) has no editable world rule.
  // Use the manifest index instead of splitting IDs, which can contain '#'.
  const target = rule ? endingTarget(rule, manifest)
    : indexedEndings(manifest).find(row => row.id === story.endingId)?.nodeId;
  const nodeId = story.sourceReplay?.nodeId || story.nodeId;
  // A legacy opening could also be blocked by a global rule already true
  // in the initial flags. A real crossing has a played turn or history.
  const falseOpening = !target && rule && story.sourceReplay && story.turn === 0
    && !story.history?.length && story.scriptFinished === false;
  if (!falseOpening && (!target || !nodeId)) return;
  if (target && nodeId === target) {
    if (story.scriptFinished == null || (story.scriptFinished && !story.flags)) return;
    const actual = story.scriptFinished && resolveNodeEnding(world, story.flags, manifest, { id: nodeId });
    if (actual) {
      // A matching sibling cannot validate a different outcome cached here.
      if (actual.id !== story.endingId || actual.title !== story.endingTitle) {
        story.endingId = actual.id;
        story.endingTitle = actual.title;
        story.endingDescription = actual.description || story.line?.text || '';
      }
      return;
    }
  }
  story.endingId = null;
  delete story.endingTitle;
  delete story.endingDescription;
}

/**
 * Collect triggered entries from Main World (applies to all active characters)
 * plus Character-Bound Sub-Worlds (only loaded when bound character is present),
 * with up to 3-depth recursive keyword scanning.
 */
export function collectActiveWorldEntries(state, input = '', extraSubWorlds = [], includeScope = false) {
  const { story, settings, world, characters = [] } = state;
  const subWorlds = activeStageSnapshot(state)?.subWorlds ?? state.subWorlds ?? [];
  const recent = (story?.history || []).slice(-(settings?.memoryLength || 24) * 2);
  const initialCorpus = recent.map(m => m.content).join('\n') + '\n' + (input || '');
  const cast = characters.length ? characters.map((_, i) => i) : [-1];
  const corpus = new Map(cast.map(index => [index, initialCorpus]));

  const pool = [];
  const reached = new Set(memorySourcePath(story));
  for (const e of world?.entries || []) {
    if (!e.disabled && memoryUnlocked(story, e.unlock, reached)) pool.push({ ...e, _priority: 0, _audience: null });
  }
  const personalBooks = characters.filter(c => c.character_book).map(c => ({
    ...c.character_book, boundCharacterIds: [c.id || c.name]
  }));
  for (const sw of [...(subWorlds || []), ...(extraSubWorlds || []), ...personalBooks]) {
    if (!sw || sw.enabled === false) continue;
    if (!subWorldMatchesMainWorld(sw, world)) continue;
    const hasParent = Boolean((sw.parentWorldId || '').trim() || (sw.parentWorldName || '').trim());
    const characterIds = uniqueLabels(sw.boundCharacterIds);
    const unitIds = uniqueLabels(sw.boundUnitIds);
    const matched = new Map();
    if (characterIds.length || unitIds.length) {
      characters.forEach((character, index) => {
        const direct = characterIds.includes(character.id) || characterIds.includes(character.name);
        if (direct || (character.unitIds || []).some(id => unitIds.includes(id))) {
          const priority = direct ? 3 : 2;
          if (!matched.has(priority)) matched.set(priority, []);
          matched.get(priority).push(index);
        }
      });
    } else if (hasParent) {
      matched.set(1, null);
    }
    for (const [priority, audience] of matched) {
      for (const e of sw.entries || []) {
        if (!e.disabled && memoryUnlocked(story, e.unlock, reached)) pool.push({ ...e, _priority: priority, _audience: audience, _book: sw.name });
      }
    }
  }

  const triggered = pool.map(() => new Set());
  const keywordMatch = (key, viewer, scan) => {
    const value = key && renderAuthoredDialogue(key, state, characters[viewer], input);
    return value && scan.includes(value);
  };
  for (let depth = 0; depth < 3; depth++) {
    let addedInPass = false;
    pool.forEach((e, idx) => {
      for (const viewer of e._audience || cast) {
        if (triggered[idx].has(viewer)) continue;
        const scan = corpus.get(viewer);
        const match = e.alwaysOn || (e.keys?.some(key => keywordMatch(key, viewer, scan)) &&
          (!e.secondaryKeys?.length || e.secondaryKeys.some(key => keywordMatch(key, viewer, scan))));
        if (!match) continue;
        triggered[idx].add(viewer);
        corpus.set(viewer, scan + '\n' + renderAuthoredDialogue(e.content, state, characters[viewer], input));
        addedInPass = true;
      }
    });
    if (!addedInPass) break;
  }

  const covered = new Map();
  return pool.flatMap((entry, index) => triggered[index].size
    ? [{ ...entry, _audience: triggered[index].size === cast.length && !entry._audience ? null : [...triggered[index]] }] : [])
    .sort((a, b) => b._priority - a._priority || Number(a.order ?? 100) - Number(b.order ?? 100))
    .flatMap(({ _priority, _audience, _book, unlock, ...entry }) => {
      const subject = (entry.name || '').trim();
      const higher = covered.get(subject) || new Map();
      const audience = (_audience || cast).filter(i => (higher.get(i) ?? -1) <= _priority);
      if (!audience.length) return [];
      if (subject) {
        audience.forEach(i => higher.set(i, _priority));
        covered.set(subject, higher);
      }
      if (!includeScope) return [entry];
      return [{ ...entry, source: _book || '主世界', ...((_audience || audience.length !== cast.length) && {
        appliesTo: audience.map(i => characters[i]?.name).filter(Boolean)
      }) }];
    });
}

export function turnCharacter(state, input = '') {
  const { story, characters } = state;
  if (story.mode === 'chat') return story.chatCharacterId ? characters.find(c => c.id === story.chatCharacterId) : characters[0];
  if (characters.length === 1) return characters[0];
  const mention = String(input ?? '').trimStart();
  if (!mention.startsWith('@')) return undefined;
  const matches = characters.filter(({ name }) => name && mention.startsWith('@' + name)
    && /^(?:$|[\s:：,，。！？?！])/.test(mention.slice(name.length + 1)));
  return matches.length === 1 ? matches[0] : undefined;
}

export function resolveCharacterModelConfig(character, kind, settings = {}) {
  const globalCfg = settings?.[kind] || {};
  const raw = character?.modelOverrides?.[kind];
  if (!raw || !raw.enabled) {
    return { config: { ...globalCfg }, mode: settings?.mode || 'demo', isCustom: false };
  }
  const merged = { ...globalCfg };
  // A model-only override may share a connection. Changing its destination
  // must never carry a different provider's credential to the new URL.
  const destinationChanged = ['protocol', 'baseUrl', 'endpointUrl'].some(key =>
    typeof raw[key] === 'string' && raw[key].trim() && raw[key].trim() !== globalCfg[key]?.trim());
  if (destinationChanged) {
    merged.apiKey = '';
    delete merged.headers;
    if (!raw.endpointUrl?.trim()) delete merged.endpointUrl;
  }
  for (const [k, v] of Object.entries(raw)) {
    if (['enabled', 'mode'].includes(k)) continue;
    if (typeof v === 'string') {
      if (v.trim()) merged[k] = v.trim();
    } else if (typeof v === 'number' && Number.isFinite(v)) {
      merged[k] = v;
    }
  }
  const isMcpReady = kind === 'llm' && merged.protocol === 'mcp' && ((merged.mcpMode || 'bridge') !== 'remote' || Boolean(merged.baseUrl?.trim()));
  const hasLiveEndpoint = Boolean(isMcpReady || (merged.model?.trim() && (merged.apiKey?.trim() || /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])\b/i.test(merged.baseUrl || '') || settings?.mode === 'live')));
  const mode = kind === 'llm' && (raw.mode === 'demo' || raw.mode === 'live') ? raw.mode : (hasLiveEndpoint ? 'live' : (settings?.mode || 'demo'));
  return { config: merged, mode, isCustom: true };
}

export function resolveEffectiveLlmMode(character, settings = {}, { mcpPluginEnabled = false, mcpAgentConnected = false } = {}) {
  const resolved = resolveCharacterModelConfig(character, 'llm', settings);
  const mcpCfg = { ...DEFAULT_MCP_SETTINGS, ...(settings?.mcp || {}) };
  const charExplicitDemo = Boolean(character?.modelOverrides?.llm?.enabled && character.modelOverrides.llm.mode === 'demo');
  const shouldTakeover = Boolean(
    mcpPluginEnabled
    && (mcpCfg.takeoverMode === 'always' || (mcpCfg.takeoverMode !== 'off' && mcpAgentConnected && !charExplicitDemo))
  );
  if (shouldTakeover) {
    return {
      config: {
        protocol: 'mcp',
        mcpMode: 'bridge',
        mcpChannel: String(mcpCfg.channel || 'default').trim() || 'default',
        mcpTimeout: Math.min(600, Math.max(15, Number(mcpCfg.timeout) || 180)),
        apiKey: String(mcpCfg.token || '').trim()
      },
      mode: 'live',
      isCustom: false,
      viaMcpTakeover: true
    };
  }
  return { ...resolved, viaMcpTakeover: false };
}

export function buildMessages(state, input, pluginCaps = null, stageContext = null, variables = null, recalledMemory, advice) {
  const { story, settings, world, characters } = state;
  const pluginSubWorlds = activeStageSnapshot(state)?.pluginSubWorlds ?? pluginCaps?.subWorlds ?? [];
  const actor = turnCharacter(state, input);
  const recent = historyVisibleTo(story, actor, story.history, (settings.memoryLength || 24) * 2);
  const cast = actor ? [actor] : characters;
  const fork = story.mode === 'hijack' && story.fork;
  const isChat = story.mode === 'chat' && Boolean(actor);
  const speaker = actor && (isChat || input?.trimStart().startsWith('@')) ? actor.name : cast.length ? '' : '旁白';
  const allowDynamic = settings?.allowAiDynamicRules !== false && !isChat;
  const backgrounds = stageContext?.backgrounds?.length
    ? stageContext.backgrounds
    : (state.assets || []).filter(a => a.kind === 'bg' && a.name).map(a => ({ key: a.name, label: a.name }));
  const dynamicRuleHint = allowDynamic
    ? '可在 "delta" 调整已有数值（单次变化不超过 -2 至 +2）。当玩家对话或剧情发展确实开启了现有数值与结局尚未覆盖的重要关系、约定、线索或路线转折时，可选择性补充 "newFlags"（每回合最多2项，格式 {"key":"简体中文数值名","initial":0,"delta":1,"reason":"简短原因"}，名称2~10字且不与现有数值重复，initial 取 -10~10、delta 取 -2~2）与 "newEndings"（每回合最多1项，格式 {"title":"结局标题","description":"结局描述","mode":"all"或"any","conditions":[{"flag":"数值名","op":">=","value":4}]}，条件须设置尚需后续推进的目标阈值，切勿在日常闲聊中滥造）；无需新增时留空 []；不能凭空声称普通结局，系统按数值规则判定。'
    : '只能增减已定义数值，每次delta不超过2；不能凭空声称结局，系统按数值判定。';
  const dynamicJsonFields = allowDynamic ? ',"newFlags":[],"newEndings":[]' : '';
  const forkJsonFields = fork ? ',"decisionPoint":false,"branchImpact":"minor或major","rejoinCanonNodeId":"","independentEnding":null' : '';
  const context = {
    ...dialogueTemplateContext({ ...state, characters: cast }, actor, input || '', recalledMemory),
    hasStageMedia: Boolean(stageContext || !isChat && backgrounds.length),
    stageStateRules: dynamicRuleHint,
    stageExtraFields: dynamicJsonFields + forkJsonFields
  };
  const renderer = createPromptRenderer(context, { chat: story.promptVariables, global: settings.promptVariables });
  const entries = collectActiveWorldEntries({ ...state, story: { ...story, history: recent }, characters: cast }, input, pluginSubWorlds, true)
    .map(e => ({ ...e, content: renderer.render(e.content) }));
  const preset = activeDialoguePreset(settings);
  const hasMarker = id => preset?.prompts.some(rule => rule.identifier === id && rule.marker);
  const afterCharacter = entry => ['after_char', 1, '1'].includes(entry.position);
  const textOfEntries = items => items.length ? JSON.stringify(items) : '';
  const markers = {
    worldInfoBefore: textOfEntries(entries.filter(e => !afterCharacter(e))),
    worldInfoAfter: textOfEntries(entries.filter(afterCharacter)),
    personaDescription: context.persona,
    charDescription: cast.map(c => c.description && `${c.name} · ${c.description}`).filter(Boolean).join('\n'),
    charPersonality: context.personality,
    scenario: context.scenario,
    dialogueExamples: context.mesExamplesRaw
  };
  const memories = (actor && settings.dialogueMemory?.enabled !== false ? [actor] : []).flatMap(character => {
    const events = characterTimelineMemories(state, character);
    return events.length ? [{ characterId: character.id, role: character.name, events }] : [];
  });

  const pluginSystemHooks = (pluginCaps?.promptHooks || []).filter(h => h.position !== 'after_history').map(h => h.content).join('\n');
  const pluginPostHooks = (pluginCaps?.promptHooks || []).filter(h => h.position === 'after_history').map(h => h.content).join('\n');
  const cleanChars = cast.map(({ portrait, reference, cover, live2d, modelOverrides, directChat, character_book, regex_scripts, extensions, expressions, actions, unitIds, system_prompt, post_history_instructions, mes_example, description, personality,
    gameMediaId, packageRoleId, imageWorkflowId, ttsWorkflowId, decisionWorkflowId, voice, ...c }) => {
    const availableExpressions = livePromptVariants(live2d, 'expression', expressions);
    const availableActions = livePromptVariants(live2d, 'action', actions);
    const characterRenderer = cast.length === 1 ? renderer :
      createPromptRenderer(dialogueTemplateContext({ ...state, characters: cast }, c, input || ''), renderer);
    return {
      ...Object.fromEntries(Object.entries(c).map(([key, value]) =>
        [key, ['appearance', 'scenario', 'first_mes', 'subtitle'].includes(key) ? characterRenderer.render(value) : value])),
      ...(!hasMarker('charDescription') && description ? { description: characterRenderer.render(description) } : {}),
      ...((!hasMarker('charPersonality') || cast.length > 1) && personality ? { personality: characterRenderer.render(personality) } : {}),
      ...((preset.id === DEFAULT_DIALOGUE_PRESET_ID || cast.length > 1) && (system_prompt || post_history_instructions)
        ? { roleInstructions: { system: characterRenderer.render(system_prompt), afterHistory: characterRenderer.render(post_history_instructions) } } : {}),
      ...(unitIds?.length ? { affiliations: (state.worldUnits || []).filter(unit => unitIds.includes(unit.id)).map(unit => unit.name) } : {}),
      ...(availableExpressions ? { availableExpressions } : {}),
      ...(availableActions ? { availableActions } : {})
    };
  });
  const stageDirectionHint = stageContext || backgrounds.length
    ? `\n当前画面背景：${stageContext?.currentBgLabel || story.scene || '未设置'}${stageContext?.currentBg ? ` [${stageContext.currentBg}]` : ''}${stageContext?.onStage?.length ? `\n当前在场立绘：${stageContext.onStage.join('、')}` : ''}${backgrounds.length ? `\n可用场景背景：${backgrounds.slice(0, 40).map(b => `[${b.key}]${b.label}`).join('；')}` : ''}`
    : '';
  const upcomingLines = fork && Array.isArray(fork.upcomingCanon) && fork.upcomingCanon.length
    ? `\n后续可衔接原作节点 ID：${fork.upcomingCanon.map(n => `[${n.id}]${n.chapter || n.scene ? `(${[n.chapter, n.scene].filter(Boolean).join(' · ')})` : ''}`).join(' -> ')}`
    : '';
  const canonMemory = fork && !actor && settings.dialogueMemory?.enabled !== false
    ? `\n原作截至分叉节点的前情：${fork.summary}\n分叉前最近对话：${fork.recent}` : '';
  const takeover = fork
    ? `${canonMemory}\n玩家扮演主角「${story.player?.name || '旅人'}」在此时主动插话/行动：${fork.instruction}${upcomingLines}
当前分支第${story.turn + 1}轮。默认按 minor 回应插话，用一两句自然接回紧邻的原文，不复述下一句。普通问答、过场、回归均令 choices=[]。只有必须由玩家决定且会改变路线或关系的关键抉择才填 decisionPoint=true 和两个不同选项。仅不可逆的因果改变用 major。新路线先通过 newEndings 建立尚未满足的条件。数值达标仅代表具备资格，必须等独立路线的核心冲突解决、结局描述中的事件确实发生，才用 independentEnding.title 原样填写已登记且满足条件的结局名，否则填 null。`
    : '';
  const flagEntries = Object.entries(story.flags || {});
  const flagSummary = flagEntries.length
    ? flagEntries.map(([k, v]) => {
      const label = storyFlagLabel(k);
      return label && label !== k ? `${label}(${k}):${v}` : `${k}:${v}`;
    }).join('，')
    : '暂无';
  const endingSummary = (world?.endings || []).length
    ? world.endings.map(e => `${e.title}${fork && e.description ? '（' + e.description + '）' : ''}[${e.mode === 'any' ? '任一' : '全部'}:${(e.conditions || []).map(c => `${storyFlagLabel(c.flag)}${c.op}${c.value}`).join('、')}]`).join('；')
    : '暂无';
  const { position: _pPos, depth: _pDepth, avatar: _pAv, portrait: _pPort, live2d: _pLive, reference: _pRef, cover: _pCov, expressions: _pExp, actions: _pAct, modelOverrides: _pMo,
    gameMediaId: _pGame, packageRoleId: _pRole, imageWorkflowId: _pImage, ttsWorkflowId: _pVoice, decisionWorkflowId: _pDecision, voice: _voice, ...cleanPlayer } = story.player || {};
  const playerInject = resolveAutoInjectionProfile(story.player, { usageRole: 'user', mode: story.mode || 'story', historyLength: recent.length });
  const castInject = resolveAutoInjectionProfile(actor || cast[0], { usageRole: 'character', mode: story.mode || 'story', historyLength: recent.length });
  const hasStageOutput = preset.id === DEFAULT_DIALOGUE_PRESET_ID
    || preset.prompts.some(rule => rule.identifier === STAGE_OUTPUT_RULE_ID && !rule.marker);
  const legacyFormat = hasStageOutput ? '' : [
    '只使用本轮发言者适用的角色私有设定、世界条目和已解锁记忆。present 最多填写三位在场角色，witnesses 填实际见证者 ID。',
    ...(fork ? ['日常变动写入 branchImpact 为 minor，收束时可填写已列出的原作节点。重大改写使用 major，并在分支收束时填写独立结局。'] : []),
    dynamicRuleHint, '严格输出 JSON：' + DIALOGUE_OUTPUT_FORMAT.slice(0, -1) + context.stageExtraFields + '}'
  ].join('\n');
  const system = `根据当前互动剧情生成下一轮舞台数据。${pluginSystemHooks ? `\n插件扩展指令：${pluginSystemHooks}` : ''}\n世界背景：${renderer.render(world.background)}\n角色：${JSON.stringify(cleanChars)}\n玩家当前扮演主角：${JSON.stringify(cleanPlayer)}\n自动人设锚定：主角=${playerInject.label}(深度${playerInject.depth})，角色=${castInject.label}(深度${castInject.depth})${takeover}\n当前时间线的角色记忆：${JSON.stringify(memories)}\n世界条目：${JSON.stringify(entries.filter(e => !hasMarker(afterCharacter(e) ? "worldInfoAfter" : "worldInfoBefore")))}\n当前场景：${story.scene}；章节：${story.chapter}；回合：${story.turn}；变量：${JSON.stringify(story.flags)}（可读名称：${flagSummary}）\n当前已有结局条件：${endingSummary}${stageDirectionHint}\n${speaker ? `本回合的 speaker 固定为 ${JSON.stringify(speaker)}。` : ''}${legacyFormat ? `\n${legacyFormat}` : ''}${pluginPostHooks ? `\n插件补充约束：${pluginPostHooks}` : ''}`;
  const recommendation = advice?.length
    ? '\n以下决策结果仅供叙事参考，不改变已发生的事实、选项规则和结局条件。\n' + JSON.stringify(advice).slice(0, 4000) : '';
  return composeDialogueMessages({
    state, context, renderer, system: `${system}${recommendation}\n${SINGLE_LINE_DIRECTION}`, history: recent, user: input || '请自然继续推进剧情，保留玩家的行动空间。',
    markers, variables, trigger: input ? 'normal' : 'continue'
  });
}

const dialogueSentences = new Intl.Segmenter('zh', { granularity: 'sentence' });

export function firstDialogueSentence(text) {
  const firstLine = text.trim().split(/\r?\n/, 1)[0];
  return dialogueSentences.segment(firstLine)[Symbol.iterator]().next().value?.segment.trim() ?? '';
}

/**
 * Extract partial string field values from an in-flight streaming JSON buffer
 * so Visual Novel dialogue streams cleanly word-by-word without flashing raw JSON.
 */
export function extractPartialTurn(rawBuffer) {
  const fields = { speaker:null, mood:null, action:null, text:null };
  // Only paint strings on the top-level turn. Nested choices and memories can
  // also contain "text", and a chunk may stop inside an escape or a surrogate.
  const s = String(rawBuffer || '').slice(0, 65536).replace(/^\s*<think>[\s\S]*?<\/think>/i, '');
  if (/^\s*<think>/i.test(s)) return fields;
  const start = s.indexOf('{');
  if (start < 0) return fields;
  let depth = 1;
  let key = '';
  let readingKey = true;
  for (let i = start + 1; i < s.length && depth; i++) {
    const ch = s[i];
    if (ch === '{' || ch === '[') { depth++; continue; }
    if (ch === '}' || ch === ']') { depth--; continue; }
    if (ch === ',' && depth === 1) { readingKey = true; key = ''; continue; }
    if (ch !== '"') continue;
    const from = ++i;
    while (i < s.length && s[i] !== '"') {
      if (s[i] === '\\') {
        const end = i + (s[i + 1] === 'u' ? 6 : 2);
        if (end > s.length) break;
        i = end;
      } else i++;
    }
    if (depth !== 1) continue;
    if (readingKey) {
      key = s.slice(from, i);
      readingKey = false;
    } else if (Object.hasOwn(fields, key)) {
      try {
        const value = JSON.parse('"' + s.slice(from,i) + '"');
        fields[key] = value.replace(/[\uD800-\uDBFF]$/, '');
      } catch { /* Wait for a complete, valid string. */ }
      key = '';
    }
  }
  return fields;
}

export const VALID_ENDING_OPS = new Set(['>=', '<=', '==', '!=', '>', '<']);
const MAX_DYNAMIC_FLAGS_PER_TURN = 2;
const MAX_TOTAL_STORY_FLAGS = 24;
const MAX_DYNAMIC_ENDINGS_PER_TURN = 1;
const MAX_TOTAL_STORY_ENDINGS = 16;

function parseFiniteInt(val) {
  if (val === undefined || val === null || val === '' || typeof val === 'boolean') return null;
  const num = Number(val);
  return Number.isFinite(num) ? Math.round(num) : null;
}

function parseNewFlags(rawList) {
  if (!Array.isArray(rawList)) return [];
  const out = [];
  for (const item of rawList.slice(0, 6)) {
    if (!isObj(item)) continue;
    const rawKey = typeof item.key === 'string' ? item.key
      : typeof item.name === 'string' ? item.name
        : typeof item.flag === 'string' ? item.flag : '';
    const key = rawKey.trim().slice(0, 24);
    if (!isValidStoryFlagKey(key)) continue;
    const parsedInitial = parseFiniteInt(item.initial);
    const initial = parsedInitial !== null ? Math.max(-10, Math.min(10, parsedInitial)) : 0;
    const parsedDelta = parseFiniteInt(item.delta);
    const delta = parsedDelta !== null ? Math.max(-2, Math.min(2, parsedDelta)) : null;
    const reason = typeof item.reason === 'string' ? item.reason.trim().slice(0, 120) : '';
    out.push({ key, initial, ...(delta !== null ? { delta } : {}), ...(reason ? { reason } : {}) });
  }
  return out;
}

function parseNewEndings(rawList) {
  if (!Array.isArray(rawList)) return [];
  const out = [];
  for (const item of rawList.slice(0, 4)) {
    if (!isObj(item) || typeof item.title !== 'string') continue;
    const title = item.title.trim().slice(0, 80);
    if (!title) continue;
    const description = typeof item.description === 'string' ? item.description.trim().slice(0, 400) : '';
    const mode = item.mode === 'any' ? 'any' : 'all';
    const conditions = Array.isArray(item.conditions)
      ? item.conditions.slice(0, 4).map(c => {
          if (!isObj(c) || typeof c.flag !== 'string' || !VALID_ENDING_OPS.has(c.op)) return null;
          const flag = c.flag.trim().slice(0, 64);
          const value = parseFiniteInt(c.value);
          if (!flag || value === null) return null;
          return { flag, op: c.op, value: Math.max(-100, Math.min(100, value)) };
        }).filter(Boolean)
      : [];
    if (!conditions.length) continue;
    out.push({
      id: typeof item.id === 'string' && item.id.trim() ? item.id.trim().slice(0, 80) : '',
      title,
      description,
      mode,
      conditions
    });
  }
  return out;
}

// Keep imported data strict. Only recover live model replies.
export function parseStageTurn(raw, speaker = '旁白') {
  const text = String(raw ?? '').trim().replace(/^<think>[\s\S]*?<\/think>\s*/i, '');
  if (/^<think>/i.test(text)) fail('AI 仅返回了推理过程，没有可显示的台词。');
  try { return parseTurn(text); } catch (error) {
    const start = text.indexOf('{');
    if (start >= 0) {
      const end = text.lastIndexOf('}');
      if (end > start) return parseTurn(text.slice(start, end + 1));
      throw error;
    }
    if (!text || /^(?:\[|<|~~~|null$|true$|false$|\x60\x60\x60)/i.test(text)) throw error;
    const line = text.match(/^([^：:\n]{1,24})[：:]\s*([\s\S]+)$/);
    return parseTurn(JSON.stringify({ speaker: line?.[1].trim() || speaker, text: line?.[2] || text }));
  }
}

export function parseTurn(raw) {
  let data;
  try { data = JSON.parse(raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim()); } catch { fail('AI 返回的剧情不是有效 JSON，请重试或更换支持 JSON 的模型。'); }
  if (!isObj(data) || typeof data.text !== 'string' || !data.text.trim() || data.text.length > 10000) fail('AI 剧情缺少有效 text');
  const choices = Array.isArray(data.choices) ? data.choices.slice(0, 4).filter(c => isObj(c) && typeof c.text === 'string' && c.text.trim()).map(c => ({ text: c.text.slice(0, 150), delta: isObj(c.delta) ? c.delta : {} })) : [];
  const indEnd = isObj(data.independentEnding) && typeof data.independentEnding.title === 'string' && data.independentEnding.title.trim()
    ? {
        title: data.independentEnding.title.trim().slice(0, 120),
        description: typeof data.independentEnding.description === 'string' ? data.independentEnding.description.trim().slice(0, 600) : ''
      }
    : (typeof data.independentEnding === 'string' && data.independentEnding.trim()
      ? { title: data.independentEnding.trim().slice(0, 120), description: '' }
      : null);
  return {
    speaker: typeof data.speaker === 'string' ? data.speaker.slice(0, 80) : '旁白',
    text: data.text,
    mood: typeof data.mood === 'string' ? data.mood : '',
    action: typeof data.action === 'string' ? data.action.slice(0, 40) : '',
    scene: typeof data.scene === 'string' ? data.scene : null,
    chapter: typeof data.chapter === 'string' ? data.chapter : null,
    bg: typeof data.bg === 'string' ? data.bg.trim().slice(0, 200) : '',
    present: Array.isArray(data.present) ? uniqueLabels(data.present).slice(0, 3) : null,
    choices,
    witnesses: Array.isArray(data.witnesses) ? uniqueLabels(data.witnesses).slice(0, 12) : [],
    delta: isObj(data.delta) ? data.delta : {},
    newFlags: parseNewFlags(data.newFlags),
    newEndings: parseNewEndings(data.newEndings),
    memory: typeof data.memory === 'string' ? data.memory.slice(0, 2000) : null,
    branchImpact: ['minor', 'major'].includes(data.branchImpact) ? data.branchImpact : '',
    rejoinCanonNodeId: typeof data.rejoinCanonNodeId === 'string' ? data.rejoinCanonNodeId.trim().slice(0, 120) : '',
    decisionPoint: data.decisionPoint === true,
    independentEnding: indEnd
  };
}
function inferDemoContext(state, input, defaultMood = '专注') {
  const fork = state.story.mode === 'hijack' ? state.story.fork : null;
  const trimmedInput = String(input || '').trim();
  const activeText = trimmedInput || (fork && state.story.turn === 0 ? String(fork.instruction || '').trim() : '');
  const chars = state.characters || [];
  const inputActor = chars.find(c => trimmedInput && trimmedInput.includes(c.name));
  const forkActor = !trimmedInput && state.story.turn === 0
    ? chars.find(c => fork?.instruction && fork.instruction.includes(c.name))
    : null;
  const actor = state.story.mode === 'chat'
    ? turnCharacter(state)
    : (inputActor || forkActor || chars.find(c => c.name === state.story.line?.speaker) || chars[0]);

  let mood = defaultMood;
  for (const [canon, words] of Object.entries(MOOD_SYNONYMS)) {
    if (words.some(w => activeText.includes(w))) {
      mood = canon;
      break;
    }
  }
  const timeSuffix = /黄昏|傍晚|夕阳|晚霞/.test(activeText)
    ? '（黄昏）'
    : /深夜|夜晚|夜空|星空|月夜|夜色|晚上/.test(activeText)
      ? '（夜晚）'
      : /灯光|打烊|夜间/.test(activeText)
        ? '（灯光）'
        : /白天|上午|午后|清晨|早上|阳光/.test(activeText)
          ? '（白天）'
          : '';
  let scene = state.story.scene || '';
  let hasExplicitScene = false;
  const setScene = label => {
    scene = `${label}${timeSuffix}`;
    hasExplicitScene = true;
  };
  if (/海边|海岸|海滨|晚霞|大海/.test(activeText)) setScene('夕渚镇海滨步道');
  else if (/天台|屋顶/.test(activeText)) setScene('宿舍天台与海景阳台');
  else if (/吧台|柜台/.test(activeText)) setScene('咖啡厅 Setaria 吧台');
  else if (/厨房|烘焙|烤炉|做蛋糕|做点心/.test(activeText)) setScene('Sweet Tail 烘焙厨房');
  else if (/Sweet\s*Tail|甜点店|蛋糕店/i.test(activeText)) setScene('Sweet Tail 甜点店');
  else if (/Setaria|咖啡厅|店里/i.test(activeText)) setScene('咖啡厅 Setaria');
  else if (/广场|圣诞/.test(activeText)) setScene('夕渚镇广场');
  else if (/宿舍|休息室/.test(activeText)) setScene('Setaria 员工宿舍休息室');
  else if (/房间|卧室|床上/.test(activeText)) setScene('宿舍房间');
  else if (/街道|商店街|石板路/.test(activeText)) setScene('夕渚镇欧风石板街道');
  else if (timeSuffix && scene) scene = scene.replace(/（(?:白天|黄昏|灯光|夜晚|雪景)）$/, '') + timeSuffix;

  const mentioned = chars.filter(c => activeText.includes(c.name)).map(c => c.name);
  const prevCast = state.story.mode === 'hijack' && !/告别|道别|分开|独自|一个人离开|转身离去/.test(activeText)
    ? (state.story.sourceStage?.sprites || []).map(s => s.characterKey).filter(n => n && n !== actor?.name)
    : [];
  const present = uniqueLabels([...(actor?.name ? [actor.name] : []), ...mentioned, ...prevCast]).slice(0, 3);
  return { actor, mood, scene, present, hasExplicitScene };
}
export function demoTurn(state, input) {
  const actor = state.story.mode === 'chat' ? turnCharacter(state) : state.characters[0];
  const name = state.story.player?.name || '旅人';
  if (state.story.mode === 'chat' && actor) {
    return {
      speaker: actor.name,
      text: state.story.turn === 0 ? `你好，${name}。今天想聊些什么？` : '嗯，我在听。可以再多说一点吗？',
      choices: [], delta: {}, scene: state.story.scene, mood: '', memory: null
    };
  }
  const flagKeys = Object.keys(state.world?.initialFlags || {});
  const primaryDelta = flagKeys[0] ? { [flagKeys[0]]: 1 } : {};
  const altDelta = flagKeys[flagKeys.length - 1] ? { [flagKeys[flagKeys.length - 1]]: 1 } : {};
  if (state.story.mode === 'hijack' && state.story.fork) {
    const fork = state.story.fork;
    const isMajor = fork.impactLevel === 'major'
      || /告白|拒绝|离开|逃跑|改变|阻止|揭穿|战斗|重大|彻底|分道扬镳|背叛|死亡|私奔|表白|决裂|重大影响/.test(`${fork.instruction || ''} ${input || ''}`);
    if (isMajor) {
      const ctx = inferDemoContext(state, input, '坚定');
      const sp = ctx.actor?.name || '旁白';
      const wantsEnding = state.story.turn >= 1 && /结局|尾声|终章|永远在一起|完结|一起走下去/.test(input || '');
      const allowDynamic = state.settings?.allowAiDynamicRules !== false;
      const actorSlug = (ctx.actor?.name || '').replace(/[^\p{L}\p{N}]/gu, '').slice(0, 6);
      const rawDynKey = actorSlug ? `${actorSlug}誓约` : '分支决心';
      const canCreateDynamic = allowDynamic
        && state.story.turn === 0
        && !wantsEnding
        && isValidStoryFlagKey(rawDynKey)
        && !resolveStoryFlagKey(state.world?.initialFlags || {}, rawDynKey);
      const routeTitle = `分支结局 · ${fork.name || '改写命运'}`;
      const route = state.world.endings.find(e => e.source === 'ai' && e.title === routeTitle);
      const routeFlag = route?.conditions[0]?.flag;
      const choiceOneDelta = canCreateDynamic ? { [rawDynKey]: 1 } : {};
      return {
        speaker: sp,
        text: wantsEnding
          ? `${ctx.actor ? `${ctx.actor.name}握紧了${name}的手，笑着望向前方的夕阳：` : ''}「和${name}一起做出的决定，让我们迎来了只属于彼此的终点。」`
          : `这一决定掀起了无法忽视的波澜，原作的轨迹已被改写。${ctx.actor ? `${ctx.actor.name}神情认真地看向${name}，` : ''}对话彻底沿着新的命运展开：「${input || fork.instruction}」。`,
        decisionPoint: state.story.turn === 0,
        choices: wantsEnding ? [] : [
          { text: '坚持自己的选择，继续走这条新路线。', delta: choiceOneDelta },
          { text: '进一步追问眼前的真相。', delta: altDelta }
        ],
        delta: routeFlag && wantsEnding ? { [routeFlag]: 1 } : {},
        ...(canCreateDynamic ? {
          newFlags: [{
            key: rawDynKey,
            initial: 0,
            delta: 1,
            reason: '主角在分叉节点做出重大选择，开启独立路线进度'
          }],
          newEndings: [{
            title: `分支结局 · ${fork.name || '改写命运'}`,
            description: `在「${fork.name || '独立分支'}」中坚定贯彻自己的选择，携手步入全新的终点。`,
            mode: 'all',
            conditions: [{ flag: rawDynKey, op: '>=', value: 3 }]
          }]
        } : {}),
        chapter: state.story.chapter || '独立分支',
        mood: ctx.mood,
        scene: ctx.scene || state.story.scene,
        present: ctx.present,
        memory: null,
        branchImpact: 'major',
        rejoinCanonNodeId: '',
        ...(wantsEnding ? {
          independentEnding: {
            title: routeTitle,
            description: `在「${fork.name || '独立分支'}」中，${name}亲手改写了故事的终点。`
          }
        } : {})
      };
    }
    const nextCanon = fork.upcomingCanon?.[0];
    if (state.story.turn >= 1 && fork.resumeNodeId) {
      const ctx = inferDemoContext(state, input, '平和');
      return {
        speaker: ctx.actor?.name || '旁白',
        text: `这段插曲渐渐平息，气氛自然地回到了原本的节奏。${nextCanon?.scene || nextCanon?.chapter ? `接下来的剧情顺势接回「${nextCanon.scene || nextCanon.chapter}」的原本发展。` : '大家收拾心情，顺势继续原本的旅程。'}`,
        choices: [
          { text: '顺势继续原本的故事发展。', delta: primaryDelta }
        ],
        delta: {},
        chapter: state.story.chapter || '序章',
        mood: ctx.mood,
        scene: (ctx.hasExplicitScene ? ctx.scene : (nextCanon?.scene || ctx.scene)) || state.story.scene,
        present: ctx.present,
        memory: null,
        branchImpact: 'minor',
        rejoinCanonNodeId: fork.resumeNodeId
      };
    }
    const ctx = inferDemoContext(state, input, '微笑');
    return {
      speaker: ctx.actor?.name || '旁白',
      text: `短暂的插曲在轻松的对话中流淌，并未打乱整体步调。${ctx.actor ? `${ctx.actor.name}望向${name}温柔地回应了一句，` : ''}话题正自然地往回靠拢。`,
      choices: [
        { text: '聊完这一句，顺势回到正题。', delta: primaryDelta },
        { text: '再多寒暄几句。', delta: altDelta }
      ],
      delta: {},
      chapter: state.story.chapter || '序章',
      mood: ctx.mood,
      scene: ctx.scene || state.story.scene,
      present: ctx.present,
      memory: null,
      branchImpact: 'minor',
      rejoinCanonNodeId: ''
    };
  }
  const ctx = inferDemoContext(state, input, '专注');
  return {
    speaker: ctx.actor?.name || '旁白',
    text: `光影在眼前缓缓流动。${ctx.actor ? `${ctx.actor.name}望向你，认真听完了你的回应。` : ''}\n「${input || '接下来，我们一起往前走吧。'}」\n前方${ctx.scene || state.story.scene || '未知的舞台'}仍有新的故事正等待着${name}。`,
    choices: [
      { text: '顺着眼前的线索继续深入。', delta: primaryDelta },
      { text: '停下脚步，观察四周的细微变化。', delta: altDelta }
    ],
    delta: {},
    chapter: state.story.chapter || '序章',
    mood: ctx.mood,
    scene: ctx.scene || state.story.scene,
    present: ctx.present,
    memory: null
  };
}
function normalizeDeltaAgainstFlags(rawDelta, worldFlags) {
  const out = {};
  if (!isObj(rawDelta) || !isObj(worldFlags)) return out;
  for (const [rawKey, rawVal] of Object.entries(rawDelta)) {
    if (typeof rawVal !== 'number' || !Number.isFinite(rawVal)) continue;
    const resolved = resolveStoryFlagKey(worldFlags, rawKey);
    if (!resolved) continue;
    out[resolved] = (out[resolved] || 0) + rawVal;
  }
  return out;
}

function endingRuleSignature(mode, conditions) {
  return `${mode}::${conditions.map(c => `${c.flag}${c.op}${c.value}`).sort().join('|')}`;
}

/**
 * Validate and register AI-proposed new story numeric flags and ending conditions
 * on the active state without polluting prototype chains or creating trivial instant endings.
 */
export function applyDynamicStoryRules(state, result, choiceDelta = {}) {
  state.world ||= clone(defaultWorld);
  state.world.initialFlags ||= {};
  state.world.endings ||= [];
  state.story ||= emptyStory();
  state.story.flags ||= {};

  const allowDynamic = state.settings?.allowAiDynamicRules !== false && state.story.mode !== 'chat';
  const nowIso = new Date().toISOString();
  const addedFlags = [];
  const addedEndings = [];
  const pendingFlagDeltas = {};

  if (allowDynamic && Array.isArray(result?.newFlags)) {
    for (const nf of result.newFlags) {
      if (addedFlags.length >= MAX_DYNAMIC_FLAGS_PER_TURN) break;
      if (Object.keys(state.world.initialFlags).length >= MAX_TOTAL_STORY_FLAGS) break;
      if (!isObj(nf)) continue;
      const key = String(nf.key || '').trim().slice(0, 24);
      if (!isValidStoryFlagKey(key) || RESERVED_FLAG_KEYS.has(key)) continue;
      const label = storyFlagLabel(key);
      if (resolveStoryFlagKey(state.world.initialFlags, key) || resolveStoryFlagKey(state.world.initialFlags, label)) continue;
      const initial = Number.isFinite(Number(nf.initial))
        ? Math.max(-10, Math.min(10, Math.round(Number(nf.initial))))
        : 0;
      const reason = typeof nf.reason === 'string' && nf.reason.trim()
        ? nf.reason.trim().slice(0, 120)
        : 'AI 根据对话与剧情动态新增';
      state.world.initialFlags[key] = initial;
      state.story.flags[key] = initial;
      state.world.aiFlags = {
        ...(isObj(state.world.aiFlags) ? state.world.aiFlags : {}),
        [key]: { reason, at: nowIso }
      };
      if (typeof nf.delta === 'number' && Number.isFinite(nf.delta) && nf.delta !== 0) {
        pendingFlagDeltas[key] = Math.max(-2, Math.min(2, Math.round(nf.delta)));
      }
      addedFlags.push({
        key,
        label,
        initial,
        delta: pendingFlagDeltas[key] || 0,
        reason,
        at: nowIso
      });
    }
  }

  for (const [fk, fv] of Object.entries(state.world.initialFlags)) {
    if (!Object.hasOwn(state.story.flags, fk) && Number.isFinite(fv)) {
      state.story.flags[fk] = fv;
    }
  }

  const normalizedChoiceDelta = normalizeDeltaAgainstFlags(choiceDelta, state.world.initialFlags);
  const normalizedResultDelta = normalizeDeltaAgainstFlags(result?.delta, state.world.initialFlags);
  for (const [fk, fv] of Object.entries(pendingFlagDeltas)) {
    if (!Object.hasOwn(normalizedChoiceDelta, fk) && !Object.hasOwn(normalizedResultDelta, fk)) {
      normalizedResultDelta[fk] = fv;
    }
  }
  for (const item of addedFlags) {
    if (Object.hasOwn(normalizedResultDelta, item.key)) {
      item.delta = Math.max(-5, Math.min(5, normalizedResultDelta[item.key]));
    }
  }

  const projectedFlags = applyDelta(applyDelta(state.story.flags, normalizedChoiceDelta), normalizedResultDelta);

  if (allowDynamic && Array.isArray(result?.newEndings)) {
    const existingIds = new Set(state.world.endings.map(e => e.id));
    const existingTitles = new Set(state.world.endings.map(e => String(e.title || '').trim().toLowerCase()).filter(Boolean));
    const existingSigs = new Set(state.world.endings.map(e => endingRuleSignature(e.mode || 'all', e.conditions || [])));

    for (const ne of result.newEndings) {
      if (addedEndings.length >= MAX_DYNAMIC_ENDINGS_PER_TURN) break;
      if (state.world.endings.length >= MAX_TOTAL_STORY_ENDINGS) break;
      if (!isObj(ne) || typeof ne.title !== 'string') continue;
      const title = ne.title.trim().slice(0, 80);
      if (!title || existingTitles.has(title.toLowerCase())) continue;
      const mode = ne.mode === 'any' ? 'any' : 'all';
      const rawConds = Array.isArray(ne.conditions) ? ne.conditions : [];
      if (!rawConds.length) continue;

      const resolvedConds = [];
      const seenCondKeys = new Set();
      let allCondsValid = true;
      for (const c of rawConds.slice(0, 4)) {
        if (!isObj(c) || typeof c.flag !== 'string' || !VALID_ENDING_OPS.has(c.op) || typeof c.value !== 'number' || !Number.isFinite(c.value)) {
          allCondsValid = false;
          break;
        }
        const resolvedFlag = resolveStoryFlagKey(state.world.initialFlags, c.flag);
        if (!resolvedFlag) {
          allCondsValid = false;
          break;
        }
        const value = Math.max(-100, Math.min(100, Math.round(c.value)));
        const condSig = `${resolvedFlag}|${c.op}|${value}`;
        if (!seenCondKeys.has(condSig)) {
          seenCondKeys.add(condSig);
          resolvedConds.push({ flag: resolvedFlag, op: c.op, value });
        }
      }
      if (!allCondsValid || !resolvedConds.length) continue;

      const sig = endingRuleSignature(mode, resolvedConds);
      if (existingSigs.has(sig)) continue;

      let candidateId = typeof ne.id === 'string' && ne.id.trim() ? ne.id.trim().slice(0, 80) : `ai-end-${uid().slice(0, 8)}`;
      while (existingIds.has(candidateId)) candidateId = `ai-end-${uid().slice(0, 8)}`;

      const candidate = {
        id: candidateId,
        title,
        description: typeof ne.description === 'string' ? ne.description.trim().slice(0, 400) : '',
        mode,
        conditions: resolvedConds,
        source: 'ai',
        createdAt: nowIso
      };
      if (checkEnding({ endings: [candidate] }, projectedFlags)) continue;

      state.world.endings.push(candidate);
      existingIds.add(candidateId);
      existingTitles.add(title.toLowerCase());
      existingSigs.add(sig);
      addedEndings.push(clone(candidate));
    }
  }

  return { addedFlags, addedEndings, normalizedChoiceDelta, normalizedResultDelta };
}

// A memory summary can take a second network round trip. Keep the playable
// turn provisional until it finishes, so cancelling never commits half a turn.
export async function commitTurnWithMemory(state, result, input, choiceDelta, summarize, signal) {
  const current = state.story;
  signal.throwIfAborted();
  const draft = {
    ...state,
    story: {
      ...current, flags: { ...current.flags }, history: [...current.history], checkpoints: [...current.checkpoints],
      ...(current.fork && { fork: { ...current.fork } }), roleLongMemories: clone(current.roleLongMemories || {})
    },
    world: { ...state.world, initialFlags: { ...state.world.initialFlags }, endings: [...state.world.endings] },
    unlockedEndings: [...state.unlockedEndings]
  };
  const actor = turnCharacter(state, input);
  const ending = commitTurn(draft, result, input, choiceDelta);
  await summarize(stageMemoryRecord(draft.story, actor, true), draft, actor);
  signal.throwIfAborted();
  if (state.story !== current) return null;
  Object.assign(current, draft.story);
  state.world.initialFlags = draft.world.initialFlags;
  state.world.endings = draft.world.endings;
  state.unlockedEndings = draft.unlockedEndings;
  return ending;
}

export function commitTurn(state, result, input, choiceDelta = {}) {
  const story = state.story;
  const actor = turnCharacter(state, input);
  pushStageCheckpoint(story);
  const fork = story.mode === 'hijack' && story.fork;
  const wasMajor = fork && fork.impactLevel === 'major';
  let endingCandidate;
  if (fork) {
    const explicitReturn = result.branchImpact === 'minor' && fork.resumeNodeId
      && [fork.resumeNodeId, 'resume'].includes(result.rejoinCanonNodeId);
    const major = result.branchImpact === 'major' || (wasMajor && !explicitReturn);
    const title = result.independentEnding?.title;
    if (major && wasMajor && !result.decisionPoint && title) {
      endingCandidate = state.world.endings.find(e => e.title === title);
    }
    const options = [...new Map((result.choices || []).map(c => [c.text.trim(), c])).values()];
    const decision = major && result.decisionPoint === true && options.length >= 2 && story.lastDecisionTurn !== story.turn;
    if (decision) story.lastDecisionTurn = story.turn + 1;
    const resume = !major && fork.resumeNodeId && (story.turn >= 1 || result.rejoinCanonNodeId);
    fork.pendingRejoinNodeId = resume ? fork.resumeNodeId : '';
    result = { ...result, branchImpact: major ? 'major' : 'minor',
      decisionPoint: decision, choices: decision ? options.slice(0, 2) : [],
      rejoinCanonNodeId: fork.pendingRejoinNodeId, independentEnding: null,
      newEndings: major ? result.newEndings : [] };
  }
  const previousFlags = story.mode === 'timeline' ? { ...story.flags } : undefined;
  const dyn = applyDynamicStoryRules(state, result, choiceDelta);
  story.lastDynamicChanges = { addedFlags: dyn.addedFlags, addedEndings: dyn.addedEndings };
  story.flags = applyDelta(applyDelta(story.flags, dyn.normalizedChoiceDelta), dyn.normalizedResultDelta);
  const at = new Date().toISOString();
  const { memory, ...turn } = result;
  const memoryAudience = turnMemoryAudience(story, actor, input);
  const scope = memoryAudience ? { memoryAudience } : {};
  story.history.push({ role: 'user', content: input || '继续剧情', at, ...(!input ? { autoContinue: true } : {}), ...scope },
    { role: 'assistant', content: JSON.stringify(turn), at, ...scope, timelineAnchor: story.authoredNodeId || story.nodeId || '' });
  story.turn += 1;
  story.line = { speaker: result.speaker, text: result.text, mood: result.mood, action: result.action || '' };
  story.scene = result.scene || story.scene;
  story.chapter = result.chapter || story.chapter;
  story.choices = result.choices;
  if (story.mode === 'hijack' && story.fork) {
    if (result.branchImpact === 'major') {
      story.fork.impactLevel = 'major';
      story.fork.status = 'diverged';
      story.fork.pendingRejoinNodeId = '';
    } else if (result.branchImpact === 'minor') {
      story.fork.impactLevel = 'minor';
      story.fork.status = story.fork.resumeNodeId ? 'converging' : 'active';
    }
  }
  recordTurnMemories(story, state.characters, result, actor);
  if (memory && state.settings.dialogueMemory?.enabled !== false && (!state.settings.dialogueMemory?.strategy || state.settings.dialogueMemory.strategy === 'inline')) {
    stageMemoryRecord(story, actor, true).memory = memory;
  }
  const manifest = state.games?.[story.gameId]?.manifest;
  const ending = story.mode === 'chat' ? null
    : story.mode === 'hijack' ? checkEnding({ endings: endingCandidate ? [endingCandidate] : [] }, story.flags, { manifest })
    : checkEnding(state.world, story.flags, { manifest, previousFlags });
  if (ending) {
    story.endingId = ending.id;
    story.endingTitle = ending.title;
    story.endingDescription = ending.description || '';
    story.choices = [];
    if (story.mode === 'hijack' && story.fork) {
      story.fork.status = 'ended';
      story.fork.endingTitle = ending.title;
      story.fork.endingDescription = ending.description || '';
      story.fork.pendingRejoinNodeId = '';
    }
    if (!state.unlockedEndings.some(e => e.world === state.world.name && e.id === ending.id)) {
      state.unlockedEndings.push({ world: state.world.name, id: ending.id, title: ending.title, at: new Date().toISOString() });
    }
  }
  return ending;
}
export function rollback(state, index = state.story.checkpoints.length - 1) {
  if (!Number.isInteger(index) || index < 0 || index >= state.story.checkpoints.length) return false;
  const restored = restoreCheckpoint(state.story, index);
  if (!restored) return false;
  state.story = restored;
  recoverTimelineEnding(state);
  return true;
}

function parseHistoryAssistantLine(content) {
  if (typeof content === 'string') {
    try {
      const parsed = JSON.parse(content);
      if (isObj(parsed) && typeof parsed.text === 'string') {
        return {
          speaker: parsed.speaker || '旁白',
          text: parsed.text,
          chapter: parsed.chapter || '',
          scene: parsed.scene || ''
        };
      }
    } catch {}
    const match = content.match(/^([^\n:：]{1,32})[：:]\s*([\s\S]+)$/);
    if (match && match[1].trim()) {
      return { speaker: match[1].trim(), text: match[2], chapter: '', scene: '' };
    }
  }
  return { speaker: '旁白', text: String(content ?? ''), chapter: '', scene: '' };
}

/**
 * Build chronological history entries with exact 1-to-1 checkpoint indices for selective rollback.
 */
export function indexStoryHistory(story) {
  const empty = { length: 0, rollbackCount: 0, slice: () => [] };
  if (!story) return empty;
  const history = Array.isArray(story.history) ? story.history : [];
  const checkpoints = Array.isArray(story.checkpoints) ? story.checkpoints : [];
  const cpByHistoryLen = new Map();
  let firstCpHistoryLen = -1;
  checkpoints.forEach((cp, idx) => {
    const len = historyLength(cp);
    if (len < 0) return;
    cpByHistoryLen.set(len, idx);
    if (firstCpHistoryLen < 0 || len < firstCpHistoryLen) firstCpHistoryLen = len;
  });

  if (story.mode === 'hijack' && Number.isSafeInteger(story.fork?.historyLength)) {
    firstCpHistoryLen = story.fork.historyLength;
  }

  if (!history.length) {
    if (story.active && story.line?.text) {
      const only = [{
        kind: 'assistant',
        speaker: story.line.speaker || '旁白',
        text: story.line.text,
        chapter: story.chapter || '',
        scene: story.scene || '',
        turn: Number.isFinite(story.turn) ? story.turn : 0,
        checkpointIndex: -1,
        isCurrent: true,
        badge: ''
      }];
      return { length: 1, rollbackCount: 0, slice: (start, end) => only.slice(start, end) };
    }
    return empty;
  }

  const entries = [];
  const cp0 = storyOpening(story);
  if (cp0) {
    const cp0Idx = cpByHistoryLen.get(0) ?? -1;
    entries.push({
      kind: 'assistant',
      speaker: cp0.line?.speaker || '旁白',
      text: cp0.line?.text || '',
      chapter: cp0.chapter || '',
      scene: cp0.scene || '',
      turn: Number.isFinite(cp0.turn) ? cp0.turn : 0,
      checkpointIndex: cp0Idx,
      isCurrent: false,
      badge: '开篇'
    });
  }

  let rollbackCount = cpByHistoryLen.has(0) && cp0 ? 1 : 0;
  for (let i = 0; i < history.length; i++) {
    const item = history[i];
    if (item.role === 'user' && item.autoContinue) continue;
    if (item.role !== 'user' && i !== history.length - 1 && cpByHistoryLen.has(i + 1)) rollbackCount++;
    entries.push(i);
  }
  function materialize(i) {
    if (typeof i !== 'number') return i;
    const m = history[i];
    if (m.role === 'user') {
      return {
        kind: 'user',
        speaker: story.player?.name || '旅人',
        text: String(m.content || ''),
        chapter: '',
        scene: '',
        turn: null,
        checkpointIndex: -1,
        isCurrent: false,
        badge: ''
      };
    }
    const line = parseHistoryAssistantLine(m.content);
    const isCurrent = i === history.length - 1;
    const checkpointIndex = !isCurrent && cpByHistoryLen.has(i + 1) ? cpByHistoryLen.get(i + 1) : -1;
    const cp = checkpointIndex >= 0 ? checkpoints[checkpointIndex] : null;
    const turn = isCurrent
      ? (Number.isFinite(story.turn) ? story.turn : null)
      : (cp && Number.isFinite(cp.turn) ? cp.turn : null);
    let badge = '';
    if (story.mode === 'hijack' && firstCpHistoryLen > 0) {
      if (i < firstCpHistoryLen - 1) badge = '原作前情';
      else if (i === firstCpHistoryLen - 1) badge = '分叉起点';
    }
    return {
      kind: 'assistant',
      speaker: line.speaker,
      text: line.text,
      chapter: line.chapter || (isCurrent ? story.chapter || '' : cp?.chapter || ''),
      scene: line.scene || (isCurrent ? story.scene || '' : cp?.scene || ''),
      turn,
      checkpointIndex,
      isCurrent,
      badge
    };
  }
  return { length: entries.length, rollbackCount, slice: (start, end) => entries.slice(start, end).map(materialize) };
}
export function buildStoryHistoryEntries(story) {
  return indexStoryHistory(story).slice();
}
export function makeSave(state, label, meta = {}) {
  const stage = activeStageSnapshot(state);
  const pluginCaps = collectActivePluginCapabilities(state.plugins);
  const subWorlds = (stage?.subWorlds ?? state.subWorlds ?? []).filter(book => subWorldMatchesMainWorld(book, state.world));
  const pluginSubWorlds = (stage?.pluginSubWorlds ?? pluginCaps.subWorlds).filter(book => subWorldMatchesMainWorld(book, state.world));
  const game = stageTimelineSource(state, state.games?.[state.story?.gameId], 'game');
  const proj = stageTimelineSource(state, (state.stories || []).find(p => p.id === state.story?.storyProjectId), 'story');
  const story = trimStageCheckpointsForSave(state.story);
  let timelineState;
  if (game) {
    // Build each bounded branch once. IndexedDB preserves the shared active
    // story reference, and restoring a save clones the live stage separately.
    const activeId = story.mode === 'hijack' && story.timelineId;
    const timelines = (game.timelines || []).map(({story: archived, ...meta}) => ({
      ...clone(meta),
      ...(meta.id === activeId ? {story} : archived && {story:trimStageCheckpointsForSave(archived)})
    }));
    if (activeId && !timelines.some(t => t.id === activeId)) {
      timelines.push({
        id: activeId,
        name: story.fork?.name || label || 'AI 对话分支',
        nodeId: story.fork?.sourceNodeId || story.nodeId || '',
        story
      });
    }
    timelineState = {
      kind: 'game',
      gameId: game.id,
      timelines,
      replay: clone(game.replay || null),
      replayHistory: clone(packReplayHistory(game).replayHistory || []),
      exploredNodeIds: clone(game.exploredNodeIds || []),
      timelineWorkflows: clone(game.timelineWorkflows || []),
      activeTimelineWorkflowId: game.activeTimelineWorkflowId || '',
      timelineLayout: game.timelineLayout ? clone(game.timelineLayout) : null
    };
  } else if (proj) {
    timelineState = {
      kind: 'story',
      storyProjectId: proj.id,
      timelineWorkflows: clone(proj.timelineWorkflows || []),
      activeTimelineWorkflowId: proj.activeTimelineWorkflowId || '',
      timelineLayout: proj.timelineLayout ? clone(proj.timelineLayout) : null,
      nodes: clone(proj.nodes || []),
      entryNodeId: proj.entryNodeId || '',
      currentNodeId: state.story.authoredNodeId || proj.currentNodeId || ''
    };
  }
  const retained = story.retainedWorkflow;
  delete story.retainedWorkflow;
  if (timelineState && story.mode === 'timeline' && retained && retained.id === story.timelineWorkflowId) {
    const flows = timelineState.timelineWorkflows;
    const index = flows.findIndex(entry => entry.id === retained.id);
    if (index < 0) flows.push(retained);
    else flows[index] = retained;
    timelineState.activeTimelineWorkflowId = retained.id;
    if (timelineState.kind === 'story') {
      timelineState.nodes = retained.nodes;
      timelineState.entryNodeId = retained.entryNodeId;
    }
  }
  const kind = meta.kind || saveKind({ label });
  return scrubSavedModelKeys({ schema: SCHEMA, type: 'save', id: uid(), label, kind, at: new Date().toISOString(),
    ...(meta.turningKey ? { turningKey: meta.turningKey } : {}),
    ...(game?.manifest && game.graph && { package: savePackageReference(game) }),
    ...(timelineState && { timelineState }),
    story, world: clone(state.world), worldUnits: clone(state.world.factions || state.worldUnits || []),
    characters: clone(state.characters), subWorlds: clone(subWorlds), pluginSubWorlds: clone(pluginSubWorlds),
    presentation: {
      theme: clone(state.theme), audio: clone(state.settings.audio), render: clone(state.settings.render),
      allowWidgetScripts: stage?.allowWidgetScripts !== false,
      renderer: clone(stage?.renderer ?? {
        regexScripts: state.regexScripts || [], pluginRegexScripts: pluginCaps.regexScripts, widgets: pluginCaps.widgets
      })
    },
    mode: state.settings.mode,
    memorySettings: {
      options: clone(state.settings.dialogueMemory || {}), length: state.settings.memoryLength
    }
  });
}
function validateSavedStory(story, parent = null) {
  if (!isObj(story) || !isObj(story.line) || typeof story.line.text !== 'string' || !Array.isArray(story.history)
    || !Array.isArray(story.choices) || (!parent && !Array.isArray(story.checkpoints)) || !isObj(story.flags)
    || !isObj(story.player) || !Number.isFinite(story.turn)) fail('存档剧情结构不完整');
  if (story.memory != null && typeof story.memory !== 'string') fail('存档的舞台记忆格式无效');
  if (story.roleLongMemories != null && (!isObj(story.roleLongMemories) || Object.values(story.roleLongMemories)
    .some(record => !isObj(record) || typeof record.memory !== 'string' || (record.name != null && typeof record.name !== 'string')))) {
    fail('存档的角色记忆格式无效');
  }
  if (story.history.some(message => !isObj(message) || typeof message.role !== 'string' || typeof message.content !== 'string')) {
    fail('存档的对话记录格式无效');
  }
  if (story.choices.some(choice => !isObj(choice) || typeof choice.text !== 'string')) fail('存档的剧情选项格式无效');
  if (story.mode === 'timeline') {
    const cursor = story.sourceReplay;
    if (typeof story.timelineWorkflowId !== 'string' || !story.timelineWorkflowId || !isObj(cursor)
      || typeof cursor.nodeId !== 'string' || !Array.isArray(cursor.path) || cursor.path.at(-1) !== cursor.nodeId
      || !Array.isArray(cursor.stack) || !isObj(cursor.flags) || !isObj(cursor.stage)) fail('存档的时间轴进度无效');
  }
  if (!validCheckpoint(story, parent)) fail('存档的回溯点与对话或路径不匹配');
  if (!parent) for (const item of story.checkpoints) validateSavedStory(item, story);
}

export function validateSaveSnapshot(save) {
  if (save?.schema !== SCHEMA || save.type !== 'save' || !Array.isArray(save.characters)) fail('不支持的存档格式');
  validateSavedStory(save.story);
  validateWorld(save.world);
  save.characters.forEach(validateCharacter);
  for (const key of ['subWorlds', 'pluginSubWorlds']) {
    if (save[key] == null) continue;
    if (!Array.isArray(save[key])) fail('存档的子世界书格式无效');
    save[key].forEach(validateSubWorld);
  }
  const timeline = save.timelineState;
  if (timeline != null) {
    if (!isObj(timeline) || !['story', 'game'].includes(timeline.kind)) fail('存档的时间轴格式无效');
    for (const key of ['timelineWorkflows', 'timelines', 'nodes', 'replayHistory', 'exploredNodeIds']) {
      if (timeline[key] != null && !Array.isArray(timeline[key])) fail('存档的时间轴数据格式无效');
    }
    if (timeline.timelineWorkflows?.some(workflow => !isObj(workflow) || typeof workflow.id !== 'string'
      || !Array.isArray(workflow.nodes) || workflow.nodes.some(node => !isObj(node) || typeof node.id !== 'string'))) {
      fail('存档的时间轴工作流格式无效');
    }
    if (Array.isArray(timeline.timelineWorkflows) && save.story.mode === 'timeline'
      && !timeline.timelineWorkflows.some(flow => flow.id === save.story.timelineWorkflowId)) fail('存档缺少当前剧情所用的时间轴工作流');
    if (timeline.nodes?.some(node => !isObj(node) || typeof node.id !== 'string')) fail('存档的时间轴节点格式无效');
    for (const branch of timeline.timelines || []) {
      if (!isObj(branch) || typeof branch.id !== 'string') fail('存档的分支格式无效');
      validateSavedStory(branch.story);
    }
  }
  const renderer = save.presentation?.renderer;
  if (renderer != null && (!isObj(renderer) || ['regexScripts', 'pluginRegexScripts', 'widgets'].some(key =>
    !Array.isArray(renderer[key]) || renderer[key].some(item => !isObj(item)))
    || renderer.widgets.some(widget => typeof widget.html !== 'string'))) fail('存档的舞台渲染设置格式无效');
  return save;
}

export function restoreSave(state, save) {
  validateSaveSnapshot(save);
  const characters = scrubSavedModelKeys(clone(save.characters)).map(validateCharacter);
  const s = save.story;
  const books = Array.isArray(save.subWorlds) ? save.subWorlds.map(validateSubWorld) : [];
  state.story = clone(s);
  state.stageSnapshot = {
    sessionId: s.loadedSaveId || s.id,
    subWorlds: books,
    pluginSubWorlds: Array.isArray(save.pluginSubWorlds) ? save.pluginSubWorlds.map(validateSubWorld) : [],
    allowWidgetScripts: save.kind !== 'import' && save.presentation?.allowWidgetScripts !== false,
    ...(save.presentation?.renderer && { renderer: clone(save.presentation.renderer) })
  };
  if (typeof state.story.memory !== 'string') state.story.memory = '';
  state.world = clone(save.world);
  recoverTimelineEnding(state);
  state.worldUnits = clone(Array.isArray(save.worldUnits) ? save.worldUnits : (state.world.factions || []));
  state.characters = characters;
}
/**
 * Estimate natural Visual Novel auto-advance duration (ms) from readable text length.
 */
export function estimateAutoReadMs(text, { textSpeed = 0 } = {}) {
  const clean = String(text ?? '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[*_`>#~]+/g, '')
    .trim();
  if (!clean) return { ms: 2500, charCount: 0 };
  const cjkCount = (clean.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g) || []).length;
  const latinWords = (clean.match(/[A-Za-z0-9]+/g) || []).length;
  const latinChars = (clean.match(/[A-Za-z0-9]/g) || []).length;
  const pauses = (clean.match(/[。！？!?…\n]/g) || []).length;
  const charCount = cjkCount + latinChars || clean.replace(/\s+/g, '').length;
  const readMs = 1500 + cjkCount * 190 + latinWords * 280 + pauses * 180;
  const typeMs = textSpeed > 0 ? Math.ceil(clean.length / 2) * textSpeed + 1400 : 0;
  const ms = Math.max(2500, Math.min(26000, Math.round(Math.max(readMs, typeMs))));
  return { ms, charCount };
}

export function cgPrompt(state, format = 'natural') {
  const chars = state.characters;
  const scene = [state.story.scene, state.story.line.text, ...state.story.history.slice(-4).map(m => m.content)].join('\n');
  if (format === 'tags') return `${chars.map(c => c.tags).join(', ')}, visual novel cg, cinematic composition, detailed background, consistent character design, ${state.story.scene}, ${state.story.line.mood || 'gentle expression'}`;
  return `Create a high quality visual novel CG for this exact scene. Preserve the identity, face, hair color, eye color, outfit and proportions of each attached character reference. Do not redesign the characters. Characters: ${chars.map(c => `${c.name}: ${c.appearance}`).join('; ')}. Current narrative and scene: ${scene}. Depict the current action and emotion, not a generic portrait. Anime illustration, cinematic composition, no text or watermark.`;
}

/**
 * Collect deduplicated character targets across active stage characters and library cards,
 * preserving each entry's original array index for binding updates.
 */
export function collectSelectableCharacters(storyChars = [], libraryChars = []) {
  const seenExact = new Set();
  const seenIdName = new Set();
  const seenLegacyIdName = new Set();
  const result = [];
  const pushList = (list, scope) => {
    for (let index = 0; index < (list?.length || 0); index++) {
      const c = list[index];
      const name = String(c?.name || '').trim();
      if (!c || !name) continue;
      const scopeKey = c.gameMediaId ? `game:${c.gameMediaId}` : 'standalone';
      const exactKeys = [`${scopeKey}:name:${name}`];
      if (c.id) exactKeys.push(`${scopeKey}:id:${c.id}`);
      const idNameKey = c.id ? `${c.id}:${name}` : '';
      const isDuplicate = exactKeys.some(k => seenExact.has(k))
        || (!c.gameMediaId && idNameKey && seenIdName.has(idNameKey))
        || (c.gameMediaId && idNameKey && seenLegacyIdName.has(idNameKey));
      if (isDuplicate) continue;
      for (const k of exactKeys) seenExact.add(k);
      if (idNameKey) {
        seenIdName.add(idNameKey);
        if (!c.gameMediaId) seenLegacyIdName.add(idNameKey);
      }
      result.push({
        scope,
        index,
        character: c,
        value: `${scope}:${index}`,
        label: scope === 'library' ? `${c.name} · 角色库` : c.name
      });
    }
  };
  pushList(storyChars, 'story');
  pushList(libraryChars, 'library');
  return result;
}

/**
 * Resolve the effective character card cover (custom cover overrides portrait; falls back to portrait).
 */
export function resolveCharacterCoverState({ cover = '', portrait = '' } = {}) {
  const cleanCover = String(cover || '');
  const cleanPortrait = String(portrait || '');
  return {
    cover: cleanCover,
    portrait: cleanPortrait,
    effectiveCover: cleanCover || cleanPortrait,
    isCustomCover: Boolean(cleanCover)
  };
}

/**
 * Unify Character Card and User Card schemas so both support identical configuration
 * fields and preserve legacy aliases without manual position/depth knobs.
 */
export function normalizeUnifiedCard(raw = {}) {
  const src = isObj(raw) ? raw : {};
  const subtitle = String(src.subtitle ?? src.bio ?? '').trim();
  const description = String(src.description ?? src.identity ?? '').trim();
  const portrait = String(src.portrait ?? src.avatar ?? '').trim();
  const name = String(src.name || '').trim();
  const ageNum = Number(src.age);
  const age = Number.isFinite(ageNum) && ageNum >= 0 ? ageNum : 22;
  const { position: _pos, depth: _dep, ...rest } = src;
  const basePayload = {
    ...clone(defaultCharacter),
    ...rest,
    id: typeof src.id === 'string' && src.id ? src.id : uid(),
    name: name || '未命名',
    subtitle,
    description,
    portrait,
    cover: typeof src.cover === 'string' ? src.cover : '',
    reference: typeof src.reference === 'string' ? src.reference : '',
    nameColor: sanitizeNameColor(src.nameColor),
    age,
    personality: typeof src.personality === 'string' ? src.personality : '',
    appearance: typeof src.appearance === 'string' ? src.appearance : '',
    tags: typeof src.tags === 'string' ? src.tags : '',
    voice: typeof src.voice === 'string' && src.voice ? src.voice : 'alloy',
    expressions: normalizeSpriteVariants(src.expressions),
    actions: normalizeSpriteVariants(src.actions),
    tavernTags: uniqueLabels(src.tavernTags),
    unitIds: uniqueLabels(src.unitIds)
  };
  const card = name ? validateCharacter(basePayload) : { ...basePayload, name: '' };
  card.bio = card.subtitle;
  card.identity = card.description;
  card.avatar = card.portrait;
  return card;
}

/**
 * Resolve custom dialogue speaker name color (#rrggbb) or '' for theme --accent fallback.
 */
export function resolveSpeakerNameColor(state, speaker = '', { isPlayer = false, game = null } = {}) {
  const sp = String(speaker || '').trim();
  const st = state?.story || {};
  const activeCard = state?.userCards?.find(u => u.id === state?.activeUserCardId) || null;
  const playerName = String(st.player?.name || activeCard?.name || '').trim();
  const treatAsPlayer = Boolean(isPlayer || (sp && playerName && sp === playerName));
  if (treatAsPlayer) {
    const activeColor = sanitizeNameColor(activeCard?.nameColor);
    const storyPlayerColor = sanitizeNameColor(st.player?.nameColor);
    if (st.loadedSaveId) return storyPlayerColor;
    if (activeColor) return activeColor;
    if (storyPlayerColor) return storyPlayerColor;
  }
  const lists = [
    state?.characters || [],
    state?.characterLibrary || [],
    game?.lore?.characters || [],
    state?.userCards || []
  ];
  for (const list of lists) {
    const found = sp ? list.find(c => c && String(c.name || '').trim() === sp && sanitizeNameColor(c.nameColor)) : null;
    if (found) return sanitizeNameColor(found.nameColor);
  }
  return '';
}

/**
 * Automatically determine prompt injection placement & depth based on card role & scene.
 */
export function resolveAutoInjectionProfile(card, { usageRole = 'character', mode = 'story', historyLength = 0 } = {}) {
  const len = Number.isFinite(Number(historyLength)) ? Number(historyLength) : 0;
  const isChat = mode === 'chat';
  if (usageRole === 'user') {
    if (isChat) return { placement: 'post_history_anchor', depth: 1, role: 'user', label: '单人对话主角锚定' };
    if (len >= 6) return { placement: 'mid_context', depth: 2, role: 'user', label: '长剧情主角人设保鲜' };
    return { placement: 'system_story', depth: 0, role: 'user', label: '系统主角设定' };
  }
  if (isChat) return { placement: 'post_history_anchor', depth: 1, role: 'character', label: '单人对话角色强锚定' };
  if (len >= 8) return { placement: 'mid_context', depth: 3, role: 'character', label: '群像剧情角色锚定' };
  return { placement: 'system_cast', depth: 0, role: 'character', label: '系统舞台角色设定' };
}

/**
 * Build LLM messages to draft a first-person protagonist reply using story context and active user card.
 */
export function buildAiAssistReplyMessages(state, { userCard = null, recentScriptLines = [] } = {}) {
  const st = state?.story || {};
  const card = normalizeUnifiedCard(userCard || st.player || {});
  const playerProfile = {
    name: card.name || st.player?.name || '旅人',
    age: card.age,
    subtitle: card.subtitle || '',
    description: card.description || '',
    personality: card.personality || '',
    appearance: card.appearance || '',
    mes_example: card.mes_example || '',
    system_prompt: card.system_prompt || ''
  };
  const recentLines = Array.isArray(recentScriptLines) && recentScriptLines.length
    ? recentScriptLines.map(item => `${item.speaker || '旁白'}：${item.text || ''}`).join('\n')
    : historyVisibleTo(st, 'player', st.history, 10).map(item => String(item.content || '')).filter(Boolean).join('\n');
  const currentLine = st.line?.text ? `${st.line.speaker || '旁白'}：${st.line.text}` : '';
  const choicesHint = (st.choices || []).length
    ? `当前可选路线参考：${st.choices.map(c => c.text).filter(Boolean).join(' / ')}`
    : '';
  const castNames = (state?.characters || []).map(c => c.name).filter(Boolean).join('、') || '暂无';
  const system = `你是视觉小说玩家“AI 帮回”台词助手。请站在主角「${playerProfile.name}」的第一人称视角，结合用户卡设定与当前上下文剧情，代写一句自然、贴合人设且能推动互动的回复或行动。\n输出要求：只输出一句 25~90 字的简体中文对话或行动描写，不要输出 JSON、引号包裹或多余解释。`;
  const user = [
    `作品：${st.title || '当前故事'} · 章节：${st.chapter || '序章'} · 场景：${st.scene || '未指定'}`,
    state?.world?.background ? `世界观：${state.world.background.slice(0, 260)}` : '',
    `在场/相关角色：${castNames}`,
    `当前扮演主角用户卡：${JSON.stringify(playerProfile)}`,
    st.memory && (!st.memoryVisibility || st.memoryVisibility === 'shared') && state.settings?.dialogueMemory?.enabled !== false ? `前情记忆：${st.memory}` : '',
    recentLines ? `最近对话记录：\n${recentLines}` : '',
    currentLine ? `刚刚发生的一句：\n${currentLine}` : '',
    choicesHint,
    '请直接给出主角接下来要说的话或采取的行动：'
  ].filter(Boolean).join('\n');
  return [{ role: 'system', content: system }, { role: 'user', content: user }];
}

/**
 * Offline / Demo fallback reply builder for "AI 帮回" when no live LLM is configured.
 */
export function buildLocalAssistReply(state, { userCard = null, recentScriptLines = [] } = {}) {
  const st = state?.story || {};
  const card = normalizeUnifiedCard(userCard || st.player || {});
  const speaker = String(st.line?.speaker || '').trim();
  const lastText = String(st.line?.text || recentScriptLines.at?.(-1)?.text || '').trim();
  const traits = [card.personality, card.subtitle, card.description].filter(Boolean).join(' ');
  const choiceHint = st.choices?.[0]?.text ? `关于「${st.choices[0].text}」，` : '';
  const targetRef = speaker && speaker !== '旁白' && speaker !== card.name ? `${speaker}，` : '';
  if (/冷静|侦探|谨慎|理性|观察/.test(traits)) {
    return `${targetRef}${choiceHint}先别急着下结论。把眼下这段情况和刚才的线索再核对一遍，我们再决定下一步怎么走。`;
  }
  if (/温柔|治愈|体贴|善良|温暖/.test(traits)) {
    return `${targetRef}${choiceHint}没关系的，不用一个人扛着。我陪着你一起把这件事弄清楚，好吗？`;
  }
  if (/开朗|元气|热情|直率|活泼/.test(traits)) {
    return `${targetRef}${choiceHint}既然话都说到这儿了，不如就按我们的想法直接试一次吧，我也会帮你的！`;
  }
  if (lastText) {
    const snippet = lastText.replace(/[「」"“”\s]/g, '').slice(0, 14);
    return `${targetRef}${choiceHint}我听见你提到「${snippet}」了——依我现在的处境来看，我想先听听你真正的想法。`;
  }
  return `${targetRef}我有话想先跟你确认一下——方便的话，能把具体情况多告诉我一点吗？`;
}
