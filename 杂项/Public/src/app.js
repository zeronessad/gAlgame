import { showHistory } from './history-view.js';
import { E, button, iconButton, field, select, filePicker, updateFilePickerStatus, empty, pageTitle } from './ui-elements.js';
import { presetButtons, themeView, previewThemeTyping } from './theme-view.js';
import { createLiveDialogue, MEMORY_SERVICES_PLUGIN_ID } from './live-dialogue.js';
import { createStageMediaCache } from './stage-media.js';
import { isDesktop } from './platform.js';
import { flushDesktop } from './store.js';
import { readJsonEvents, STREAM_LIMIT, checkStreamSize } from './stream-events.js';
import { registerModelPicker } from './model-picker.js';
import { registerSelectMenu, closeSelectMenu } from './select-menu.js';
import { icon as I } from './icons.js';
import { installCharacterFlows, prepareCharacterFlows, exportCharacterFlows, setCardWorkflow, clearDeletedWorkflow } from './package-workflows.js';
import { CUSTOM_FONT_FAMILY, PRESET_FONT_FAMILY, FONT_ACCEPT, loadCustomFace, normalizeFontChoice } from './fonts.js';
import { animateElement, imageReady, motionEnabled, revealContent, revealPage, toggleRail, syncStageBackgroundAspect, updateStageBackground, updateStageCast } from './motion.js';
import {
  emptyStory, clearStoryStage, removeStageCharacters, defaultTheme, defaultCharacter, defaultWorld, clone, uid,
  LLM_PROTOCOLS, DEFAULT_MCP_SETTINGS, isValidStoryFlagKey, storyFlagLabel,
  validateCharacter, validateWorld, validateSubWorld, subWorldMatchesMainWorld, resolveCharacterSprite, resolveCharacterModelConfig, resolveEffectiveLlmMode, extractPartialTurn, firstDialogueSentence, uniqueLabels,
  characterIdentityKey as characterItemKey, normalizeUnifiedCard, sanitizeNameColor, resolveSpeakerNameColor,
  buildAiAssistReplyMessages, buildLocalAssistReply,
  estimateAutoReadMs, collectSelectableCharacters, resolveCharacterCoverState, turnCharacter, parseStageTurn, demoTurn, commitTurn, commitTurnWithMemory, rollback, makeSave, restoreSave, cgPrompt, checkEnding, resolveNodeEnding, applyDelta, SCHEMA,
  pushStageCheckpoint
} from './engine.js';
import {
  STORY_NODE_KINDS, TIMELINE_OPERATORS, conditionTargets,
  createStoryProject, addStoryChildNode, deleteStoryNode, deleteGeneratedNode, connectStoryNodes, disconnectStoryNodes,
  renameStoryEdge,
  createCustomTimelinePreset, applyCustomTimelinePresetToWorkflow, normalizeTimelinePreset,
  buildStoryTreeLayout, resolveProjectCharacters, resolveStoryWorkspaceConfig,
  DEFAULT_TIMELINE_WORKFLOW_ID, ensureStoryTimelineWorkflows, getActiveTimelineWorkflow, syncActiveTimelineToStoryProject,
  createTimelineWorkflow, deleteTimelineWorkflow, resetTimelineWorkflowToDefault, resolveTimelineRenderTree,
  sanitizeTimelineBadgeColor
} from './story-studio.js';
import { beginTimelineRun, compileTimeline, currentTimelineWorkflow, retainPlayingWorkflow, refreshTimelineChoices, stepTimelineRun } from './story-timeline-runtime.js';
import {
  ASSET_CATEGORIES, collectNormalizedAssets, collectCoverPickerCandidates, filterCoverPickerCandidates,
  listAssetPacks, listCharacterPacks, getAllFoldersInPack, listNodeContents, createAssetTreeFolder,
  renameAssetTreeFolder, deleteAssetTreeFolder, assetPackKeyForGame, removeAssetPacks,
  assetCategoryLabel, renameAssetCategory, assetSelectionGroups
} from './asset-tree.js';
import { stageGameInstall, reserveLibraryIds } from './game-install.js';
import { matchesWorkflowTarget } from './card-identity.js';
import { load, persist as persistWorkspace, persistPlayback, getGameMedia, getGameMediaBatch, putGameMedia, deleteGameMedia, getCustomFont, setCustomFont } from './store.js';
import { classifyMedia, copyMediaBlob, gameMediaRows, isAudioRole, isImageRole, mediaLabels, mediaReference, mediaType, parseMediaReference, resolveMediaIssue, supportsMediaRole } from './game-media.js';
import { liveCardPanel, initLiveCard, readLiveCard, liveAssetTargets } from './live-card.js';
import { resolveLiveCues, scriptCast } from './live-bindings.js';
import { createLivePlayers, setLiveBackground } from './live-stage.js';
import { importStoryFiles } from './story-import.js';
import { ENGINE_LABELS, jumpReplay, packGameZip, replayNode, startReplay } from './story-graph.js';
import {
  applyHijackStageDirection, archiveTimeline, savesOnStorySwitch, attachGameVariants, buildHijackStageContext, indexScriptHistory,
  canRollbackScript, convergeBranchToCanon, deriveGameLore, forkGameTimeline, resolveForkCursor,
  isProtagonistSpeaker, openGameTimeline, replaceProtagonistNamesInText, replayStep, resolveProtagonistSpeaker,
  restoreWorkspaceSnapshot, rollbackScriptTo, showReplay, validateGameLore
} from './game-session.js';
import { mountStoryTimelineCanvas } from './story-timeline-canvas.js';
import { canvasGestureActive } from './workflow-canvas.js';
import {
  parseCharacterImport, parseTavernCharacterPng, exportTavernCharacterV2, exportTavernCharacterV3,
  embedTavernCharacterIntoPng, parseWorldImport, exportTavernWorldInfo,
  parsePersonaImport, exportSinglePersona, exportTavernPersonasBackup, normalizeRegexScript
} from './tavern.js';
import {
  DEFAULT_RENDER_SETTINGS, processTurnForDisplay,
  buildSandboxSrcdoc, buildBuiltinHudWidget
} from './renderer.js';
import {
  packPluginZip,
  collectActivePluginCapabilities, summarizePluginCapabilities, validatePluginManifest, pluginInstallNotices
} from './plugins.js';
import { BGM_OFF, DEFAULT_AUDIO_SETTINGS, createAudioEngine } from './audio.js';
import { describeStageMemories, historyVisibleTo, memoryTimelineId, scopeLegacyStageMemory } from './story-memory.js';
import { applySceneBackgroundUpdate } from './story-save.js';
import { activeStageSnapshot, activeStageTimeline, addSave, detectPlotTurningPoint, isAutomaticSave, isResumeSlot, rebindSavePackage, resolveSavePackage, saveKind, savedPackageKey, scrubSavedModelKeys, stageTimelineSource } from './story-save.js';
import {
  DEFAULT_IMAGE_WORKFLOW_ID,
  applyCustomImagePreset,
  createCustomImagePreset,
  createDedicatedImageWorkflow,
  createDefaultImageWorkflow,
  ensureImageWorkflowsState,
  executeImageWorkflow,
  findBoundImageWorkflow,
  isWorkflowReferenceImage,
  resolveImageWorkflowForTask,
  summarizeWorkflow,
  syncLegacyImageFromDefaultWorkflow
} from './image-workflow.js';
import { mountImageWorkflowStudio, readReferenceFile } from './image-workflow-canvas.js';
import {
  activeDialoguePreset, createDefaultDialoguePreset, DEFAULT_DIALOGUE_PRESET_ID, STAGE_OUTPUT_RULE_ID,
  defaultMemory, dialogueSamplingValues, dialogueSceneRules, memoryPositions, parseDialoguePreset,
  renderAuthoredDialogue, ruleOrder, samplingOptions, updateDialogueMemory
} from './dialogue-settings.js';
import { filterSpokenText } from './voice-rules.js';
import {
  DEFAULT_TTS_WORKFLOW_ID,
  applyCustomTtsPreset,
  createCustomTtsPreset,
  createDedicatedTtsWorkflow,
  createDefaultTtsWorkflow,
  ensureTtsWorkflowsState,
  executeTtsWorkflow,
  findBoundTtsWorkflow,
  resolveTtsWorkflowForTask,
  summarizeTtsWorkflow,
  syncLegacyTtsFromDefaultWorkflow,
  ttsPlaybackForWorkflow,
  ttsPlaybackOutput
} from './tts-workflow.js';
import { mountTtsWorkflowStudio } from './tts-workflow-canvas.js';
import {
  buildWorkflowErrorLogZip,
  renderBadgeColorPickerHtml,
  renderWorkflowEdgeNameForm,
  sanitizeHexColor,
  saveBlobWithLocationPicker
} from './workflow-diagnostics.js';

registerModelPicker(api);
registerSelectMenu();
const pendingInsertions = new WeakMap();
let configWarning = '';
let S = await load();
let customFont = await getCustomFont().catch(() => null);
let customFace;
let presetFontAvailable;
async function hasPresetFont() {
  presetFontAvailable ??= document.fonts.load(`16px "${PRESET_FONT_FAMILY}"`, '字')
    .then(faces => faces.length > 0, () => false);
  return presetFontAvailable;
}
S.theme.fontFamily = normalizeFontChoice(S.theme.fontFamily, Boolean(customFont));
if (S.theme.fontFamily === 'loli' && !await hasPresetFont()) S.theme.fontFamily = 'serif';
S.theme.fontScope = S.theme.fontScope === 'dialogue' ? 'dialogue' : 'all';
if (S.theme.fontFamily === 'custom') {
  try {
    customFace = await loadCustomFace(customFont.blob);
    document.fonts.add(customFace);
  } catch {
    S.theme.fontFamily = 'serif';
  }
}
if (!Array.isArray(S.regexScripts)) S.regexScripts = [];
if (!Array.isArray(S.subWorlds)) S.subWorlds = [];
if (!Array.isArray(S.plugins)) S.plugins = [];
if (!Array.isArray(S.dismissedBuiltinPlugins)) S.dismissedBuiltinPlugins = [];
if (!Array.isArray(S.audioAssets)) S.audioAssets = [];
if (typeof S.settings.streaming !== 'boolean') S.settings.streaming = true;
S.settings.render = { ...DEFAULT_RENDER_SETTINGS, ...(S.settings.render || {}) };
S.settings.audio = { ...DEFAULT_AUDIO_SETTINGS, ...(S.settings.audio || {}) };
S.settings.mcp = {
  ...clone(DEFAULT_MCP_SETTINGS),
  ...(S.settings.mcp || {}),
  externalServers: Array.isArray(S.settings.mcp?.externalServers) ? S.settings.mcp.externalServers : []
};
if (!LLM_PROTOCOLS.includes(S.settings.llm?.protocol)) {
  if (S.settings.llm?.protocol === 'mcp') {
    if (S.settings.llm.mcpChannel?.trim()) S.settings.mcp.channel = S.settings.llm.mcpChannel.trim();
    if (Number.isFinite(Number(S.settings.llm.mcpTimeout))) S.settings.mcp.timeout = Math.min(600, Math.max(15, Number(S.settings.llm.mcpTimeout)));
    if (S.settings.llm.apiKey?.trim() && !S.settings.mcp.token) S.settings.mcp.token = S.settings.llm.apiKey.trim();
    S.settings.mcp.takeoverMode = 'always';
  }
  S.settings.llm = {
    protocol: 'openai',
    baseUrl: S.settings.llm?.protocol === 'mcp' ? 'https://api.openai.com/v1' : (S.settings.llm?.baseUrl || 'https://api.openai.com/v1'),
    model: S.settings.llm?.model || '',
    apiKey: S.settings.llm?.protocol === 'mcp' ? '' : (S.settings.llm?.apiKey || '')
  };
}
ensureImageWorkflowsState(S.settings);
ensureTtsWorkflowsState(S.settings);
const audioEngine = createAudioEngine();
const voiceSettings = character => ttsPlaybackForWorkflow(S.settings, resolveTtsWorkflowForTask(S.settings, { character }).workflow);
const GAME_MEDIA_LIBRARY_VERSION = 3;
const stageSpriteOverrides = () => S.story.spriteManualOverrides ||= {};

S.stories ||= [];
S.characterLibrary ||= [];
if (!Array.isArray(S.cgHistory)) {
  S.cgHistory = S.gallery.filter(item => item.kind === 'cg' && item.prompt).map(item => ({
    id: item.id, assetId: item.id, name: 'CG · ' + item.scene, scene: item.scene,
    at: item.at, prompt: item.prompt, workflowId: '', cast: []
  }));
}
const needsWorldLibraryMigration = !Array.isArray(S.worldLibrary);
S.worldLibrary ||= [];
S.worldUnits ||= [];
S.assetPacks ||= [];
S.libraryFolders = { assets: [], characters: [], assetTree: [], ...S.libraryFolders };
S.libraryFolders.assetTree ||= [];
S.libraryLocations = { assets: {}, characters: {}, ...S.libraryLocations };
S.userCards ||= [];
S.activeUserCardId ||= '';
if (S.world?.name?.trim()) {
  if (!Array.isArray(S.world.factions) && S.worldUnits.length) S.world.factions = clone(S.worldUnits);
  const exists = S.worldLibrary.some(w => (S.world.id && w.id === S.world.id) || w.name === S.world.name);
  if (needsWorldLibraryMigration && !exists) {
    S.world.id ||= uid();
    S.worldLibrary.unshift({ ...clone(S.world), group: S.world.group || '主世界书' });
  }
}

function activePlayerInfo(state = S) {
  const raw = state.userCards?.find(u => u.id === state.activeUserCardId) || state.userCards?.[0];
  if (raw) {
    const card = normalizeUnifiedCard(raw);
    return {
      id: card.id,
      name: card.name,
      gameMediaId: card.gameMediaId,
      packageRoleId: card.packageRoleId,
      ttsWorkflowId: card.ttsWorkflowId,
      imageWorkflowId: card.imageWorkflowId,
      decisionWorkflowId: card.decisionWorkflowId,
      voice: card.voice,
      age: card.age,
      subtitle: card.subtitle,
      bio: card.subtitle,
      description: card.description,
      identity: card.description,
      personality: card.personality,
      appearance: card.appearance,
      tags: card.tags,
      nameColor: card.nameColor,
      avatar: card.portrait,
      portrait: card.portrait,
      cover: card.cover,
      reference: card.reference,
      expressions: clone(card.expressions || []),
      actions: clone(card.actions || []),
      system_prompt: card.system_prompt || '',
      post_history_instructions: card.post_history_instructions || '',
      mes_example: card.mes_example || ''
    };
  }
  return { name: '旅人', age: 22, subtitle: '', bio: '', description: '', identity: '', personality: '', appearance: '', tags: '', nameColor: '', avatar: '', portrait: '', expressions: [], actions: [] };
}

function syncActiveStoryPlayerName(prevName = '') {
  const prev = String(prevName || S.story?.player?.name || '').trim();
  const player = activePlayerInfo();
  S.story.player = player;
  if (!isStoryActive()) return;
  const targetName = String(player.name || '').trim();
  const effectivePlayer = targetName && targetName !== '旅人' ? targetName : '';
  const game = sourceGame();
  if (S.story.mode === 'script' && game) {
    showReplay(S, game, game.replay || S.story.sourceReplay);
    return;
  }
  const extraAliases = prev && prev !== targetName && prev !== '旅人' ? [prev] : [];
  if (S.story.line) {
    const curSp = S.story.line.speaker || '';
    const isPro = Boolean(S.story.line.isPlayer || (prev && curSp === prev) || isProtagonistSpeaker(curSp, game));
    if (effectivePlayer) {
      if (isPro) S.story.line.speaker = effectivePlayer;
      else S.story.line.speaker = resolveProtagonistSpeaker(curSp, { game, playerName: effectivePlayer });
      S.story.line.text = replaceProtagonistNamesInText(S.story.line.text || '', { game, playerName: effectivePlayer, extraAliases });
    }
  }
  if (Array.isArray(S.story.choices) && effectivePlayer) {
    S.story.choices = S.story.choices.map(c => ({
      ...c,
      text: replaceProtagonistNamesInText(c.text, { game, playerName: effectivePlayer, extraAliases })
    }));
  }
  if (S.story.mode === 'hijack') archiveTimeline(S, S.games);
}

const isStoryActive = () => Boolean(S.story?.active && S.story?.title);

let mcpBridgeStatus = null;
let activeTurnProtocol = '';

function hasMcpManagerPlugin() {
  return (S.plugins || []).some(p => p && p.enabled !== false && (p.id === 'galgame-mcp-manager' || p.entryModule === '/plugins/mcp-manager/client.js'));
}

function isMcpManagerEnabled() {
  return !window.AndroidBridge && hasMcpManagerPlugin();
}

function androidChatPayload(payload) {
  return payload.useExternalMcp ? { ...payload, externalMcpServers: S.settings.mcp?.externalServers || [] } : payload;
}

function isMcpAgentConnected() {
  if (!isMcpManagerEnabled()) return false;
  return Boolean((mcpBridgeStatus?.waitingAgents || 0) > 0 || (mcpBridgeStatus?.samplingClients || 0) > 0);
}

function isMcpTakeoverActive(character = null) {
  if (!isMcpManagerEnabled()) return false;
  const eff = resolveEffectiveLlmMode(character, S.settings, {
    mcpPluginEnabled: true,
    mcpAgentConnected: isMcpAgentConnected()
  });
  return Boolean(eff.viaMcpTakeover);
}

function isLlmConfigured(cfg) {
  if (!cfg) return false;
  if (cfg.protocol === 'mcp') return true;
  return Boolean(cfg.model?.trim());
}

function llmDisplayLabel(cfg) {
  if (!cfg) return '未配置模型';
  if (cfg.protocol === 'mcp') return 'MCP · 外部 Agent 额度';
  return cfg.model?.trim() || '未配置模型';
}

async function syncMcpBridgeConfig() {
  if (!isMcpManagerEnabled()) return null;
  try {
    mcpBridgeStatus = await api('mcp/config', {
      token: S.settings.mcp?.token || '',
      externalServers: S.settings.mcp?.externalServers || []
    });
    return mcpBridgeStatus;
  } catch {
    return null;
  }
}

async function resolveTurnLlm(actor = null, { refreshStatus = false } = {}) {
  const mcpEnabled = isMcpManagerEnabled();
  if (mcpEnabled && refreshStatus && !['off','always'].includes(S.settings.mcp?.takeoverMode)) await refreshMcpBridgeStatus(true);
  return resolveEffectiveLlmMode(actor, S.settings, {
    mcpPluginEnabled: mcpEnabled,
    mcpAgentConnected: isMcpAgentConnected()
  });
}

// One-time migration from legacy default palette or old preset brand names (preserving user customizations)
if (S.theme?.name === 'Antigravity 极简') S.theme.name = '晴空极简';
else if (S.theme?.name === 'Antigravity 深空') S.theme.name = '星夜深空';

if (!S.uiMigrated && S.theme?.name === '樱落手记' && S.theme.accent === '#b8336a' && S.theme.ground === '#fbf9fa') {
  S.theme = clone(defaultTheme);
  S.uiMigrated = true;
  persist(S).catch(() => {});
} else if (!S.uiMigrated) {
  S.uiMigrated = true;
  persist(S).catch(() => {});
}

let view = 'play';
let rail = 'scene';
let connectionTab = 'llm';
const openFolders = { assets: null, characters: null };
const librarySelection = new Set();
let assetGroupSelectionKeys = new Map();
let assetPageSelectionKeys = [];
let characterPanel = 'library';
let saveFilter = 'all';
let savePackageFilter = '';
let selectingSaves = false;
const selectedSaves = new Set();
let storiesManageMode = false;
const selectedStories = new Set();
let editingStoryTarget = null;
let charactersManageMode = false;
const selectedCharacterIds = new Set();
const selectedCharPackIds = new Set();
let chattingCharRef = null;
let pendingSubWorldCharRef = null;
let directChatBusy = false;
let directChatController = null;
let worldManageMode = false;
const selectedWorldIds = new Set();
let editingWorldId = null;
let assetNav = { packId: '', category: '', folderId: '' };
let assetsManageMode = false;
const selectedAssetPackIds = new Set();
let pluginsManageMode = false;
const selectedPluginIds = new Set();
let personasManageMode = false;
const selectedPersonaIds = new Set();
let saveWrite = Promise.resolve();
let pendingConfirm = null;
let busy = false;
let auto = false;
let menuOpen = false;
let sidebarCollapsed = (() => {
  try { return localStorage.getItem('galgame.sidebarCollapsed') === '1'; } catch { return false; }
})();
let speaking = false;
let isTyping = false;

let autoTimer = null;
let autoTickTimer = null;
let autoDeadline = 0;
let autoCharCount = 0;
let autoModeState = 'idle';
let typeTimer = null;
let toastTimer = null;
let controller = null;
let imageController = null;
let speechController = null;
let speechPlayback = null;
let speechAudio = null;
let speechUrl = null;
let shellMounted = false;
let activeWorkflowStudio = null;
let memoryWorkflowView = null;
let activeTimelineCanvas = null;
let timelinePresetMenuOpen = false;
let stageReplyOpen = false;
let workflowReturnContext = null;
let workflowSaveTimer = null;
let workflowSaveIdle = null;

const root = document.querySelector('#app');
const modal = document.querySelector('#modal');
const runningOnAndroid = Boolean(window.AndroidBridge);
document.documentElement.classList.toggle('native-android', runningOnAndroid);
const compactLandscape = matchMedia('(max-width: 1100px) and (max-height: 520px) and (orientation: landscape)');

function placeStageSourceTools() {
  if (!runningOnAndroid) return;
  const stage = root.querySelector('.play-main > .stage');
  const controls = root.querySelector('.play-main > .stage-source-tools');
  if (!stage || !controls) return;
  if (compactLandscape.matches) {
    if (stage.nextElementSibling !== controls) stage.after(controls);
  } else if (stage.previousElementSibling !== controls) stage.before(controls);
}
compactLandscape.addEventListener('change', placeStageSourceTools);

const safeImage = v => libraryUrls.get(v) || ( /^(?:data:image\/(?:png|jpeg|webp);base64,|\/(?:assets)\/[\w.-]+$)/.test(v || '') ? v : '');
const formatTime = value => new Date(value).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });

function toast(message, error = false) {
  const el = document.querySelector('#toast');
  if (!error && configWarning) {
    message = message + '。' + configWarning;
    error = true;
  }
  el.textContent = message;
  el.className = `visible ${error ? 'error' : ''}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = ''; }, error ? 6200 : 3400);
}

// An in-flight insertion is only a preview. A resize, pagehide or incidental
// settings save must not replace the last playable scene with an empty fork.
async function persist(state, options) {
  const previous = pendingInsertions.get(state.story);
  const { configError } = await persistWorkspace(previous ? { ...state, story: previous } : state, options);
  const warning = configError ? '连接配置未同步。' + configError.message : '';
  if (warning && warning !== configWarning) toast('工作区已保存。' + warning, true);
  configWarning = warning;
  return !configError;
}

function pendingEdits() {
  return stageSaveTimer !== undefined || workflowSaveTimer !== null || workflowSaveIdle !== null;
}

let workspaceWriteFailed = false;
async function save({ requireConfig = false, addMedia } = {}) {
  clearPendingStageSave();
  clearWorkflowSave();
  try {
    await saveWrite;
    if (!activeStageTimeline(S)) delete S.stageTimeline;
    if (!activeStageSnapshot(S)) delete S.stageSnapshot;
    archiveTimeline(S, S.games);
    const synced = await persist(S, {addMedia});
    workspaceWriteFailed = false;
    if (requireConfig && !synced) toast(configWarning, true);
    return synced || !requireConfig;
  } catch (error) {
    workspaceWriteFailed = true;
    toast(['WORKSPACE_CONFLICT','CONFIG_WRITE'].includes(error?.code) ? error.message : '本地存储写入失败，可能空间不足，请导出存档备份。', true);
    return false;
  }
}

let stageSaveTimer;
let stageSaveIdle;
let stageSaveStarted = 0;
function clearPendingStageSave() {
  clearTimeout(stageSaveTimer);
  stageSaveTimer = undefined;
  if (stageSaveIdle !== undefined) cancelIdleCallback(stageSaveIdle);
  stageSaveIdle = undefined;
  stageSaveStarted = 0;
}

async function savePlaybackProgress({ scriptLine = false } = {}) {
  if (scriptLine && stageSaveTimer === undefined) {
    try {
      await saveWrite;
      const { configError, playbackOnly } = await persistPlayback(S);
      if (!playbackOnly) {
        configWarning = configError ? '连接配置未同步。' + configError.message : '';
        if (configWarning) toast(configWarning, true);
      }
      return true;
    } catch (error) {
      workspaceWriteFailed = true;
      toast(error?.code === 'WORKSPACE_CONFLICT' ? error.message : '本地进度写入失败，请检查可用空间后再保存。', true);
      return false;
    }
  }
  if (!runningOnAndroid || document.hidden) return saveAfterStagePaint();
  const now = performance.now();
  stageSaveStarted ||= now;
  clearTimeout(stageSaveTimer);
  if (stageSaveIdle !== undefined) cancelIdleCallback(stageSaveIdle);
  stageSaveIdle = undefined;
  // Keep the full workspace write out of short bursts of dialogue advances.
  stageSaveTimer = setTimeout(() => {
    const timeout = Math.min(350, Math.floor(stageSaveStarted + 5000 - performance.now()));
    if (timeout > 0 && typeof requestIdleCallback === 'function' && !document.hidden) {
      stageSaveIdle = requestIdleCallback(save, { timeout });
    } else {
      void save();
    }
  }, Math.min(850, Math.max(0, stageSaveStarted + 5000 - now)));
}

// The DOM has already advanced here, but no transaction exists until after
// paint. Keep that interval visible to both hosts, even when frames stop.
let pendingStagePaint;
function saveAfterStagePaint() {
  if (pendingStagePaint) return pendingStagePaint.write;
  if (document.hidden) return save();
  const pending = pendingStagePaint = {};
  const ready = new Promise(resolve => { pending.flush = resolve; });
  const fallback = setTimeout(pending.flush, 100);
  const frame = requestAnimationFrame(() => setTimeout(pending.flush, 0));
  pending.write = ready.then(() => {
    clearTimeout(fallback);
    cancelAnimationFrame(frame);
    pendingStagePaint = null;
    return save();
  });
  return pending.write;
}

function flushStagePaint() {
  const pending = pendingStagePaint;
  pending?.flush();
  return pending?.write;
}

let nativeThemeKey;
let appliedThemeKey;
function normalizedRadius(value) {
  return value != null && value !== '' && Number.isFinite(Number(value))
    ? Math.max(0, Math.min(36, Number(value))) : defaultTheme.radius;
}

function applyTheme() {
  const t = S.theme;
  const style = document.documentElement.style;
  t.radius = normalizedRadius(t.radius);
  const fileFamily = t.fontFamily === 'loli' ? PRESET_FONT_FAMILY : t.fontFamily === 'custom' && customFace ? CUSTOM_FONT_FAMILY : '';
  const fontStack = fileFamily ? `"${fileFamily}", var(--font-ui-default)`
    : t.fontFamily === 'sans' ? 'var(--font-ui-default)' : 'var(--font-serif)';
  const nextThemeKey = JSON.stringify([t.accent, t.ground, t.surface, t.ink, t.dialogue, t.dialogueInk,
    t.opacity, t.radius, t.fontSize, t.fontFamily, t.fontScope, fileFamily, Boolean(t.dark)]);
  if (nextThemeKey === appliedThemeKey) return;
  appliedThemeKey = nextThemeKey;
  if (t.fontScope === 'all') style.setProperty('--font-sans', fontStack);
  else style.removeProperty('--font-sans');
  Object.entries({
    '--accent': t.accent,
    '--ground': t.ground,
    '--surface': t.surface,
    '--ink': t.ink,
    '--dialogue': t.dialogue,
    '--dialogue-ink': t.dialogueInk,
    '--dialogue-opacity': t.opacity / 100,
    '--dialogue-radius': `${t.radius}px`,
    '--dialogue-size': `${t.fontSize}px`,
    '--dialogue-font': fontStack
  }).forEach(([k, v]) => style.setProperty(k, v));

  document.documentElement.dataset.theme = t.dark ? 'dark' : 'light';
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.setAttribute('content', t.ground);
  const themeKey = `${t.ground}:${Boolean(t.dark)}`;
  if (window.AndroidBridge?.setThemeColor && nativeThemeKey !== themeKey) {
    nativeThemeKey = themeKey;
    try { window.AndroidBridge.setThemeColor(t.ground || (t.dark ? '#121316' : '#f8f9fb'), Boolean(t.dark)); } catch {}
  }
}

const navs = [
  ['play', '故事舞台', 'play'],
  ['stories', '故事库', 'book'],
  ['characters', '角色库', 'users'],
  ['world', '世界书', 'globe'],
  ['assets', '素材库', 'image'],
  ['plugins', '插件库', 'puzzle'],
  ['saves', '存档库', 'save']
];

const basePresets = [
  { ...defaultTheme },
  { ...defaultTheme, name: '星夜深空', accent: '#4d9eff', ground: '#0c0d10', surface: '#121317', ink: '#f2f4f8', dialogue: '#16181f', dialogueInk: '#f2f4f8', dark: true },
  { ...defaultTheme, name: '樱落手记', accent: '#b8336a', ground: '#fbf9fa', surface: '#ffffff', ink: '#29272d', dialogue: '#ffffff', dialogueInk: '#38313b', dark: false },
  { ...defaultTheme, name: '海盐来信', accent: '#287d8a', ground: '#f5f9fa', surface: '#ffffff', ink: '#172a30', dialogue: '#f6fcfd', dialogueInk: '#172a30', dark: false },
  { ...defaultTheme, name: '琥珀余晖', accent: '#a56b2a', ground: '#faf8f4', surface: '#ffffff', ink: '#2b2118', dialogue: '#fffaf0', dialogueInk: '#3e2d1d', dark: false }
];

const activePluginCaps = () => collectActivePluginCapabilities(S.plugins);
const allPresets = () => [...basePresets, ...activePluginCaps().themes];

const opLabel = op => ({ '>=': '至少', '<=': '至多', '==': '等于', '!=': '不等于', '>': '大于', '<': '小于' }[op] || op);

const sectionHeader = (title, count = '', actions = '') => `
  <div class="section-head-row">
    <h2 class="section-heading">${title}${count !== '' && count != null ? ` <span>${E(count)}</span>` : ''}</h2>
    ${actions ? `<div class="section-head-actions">${actions}</div>` : ''}
  </div>
`;

function syncFlagsWithWorld() {
  S.story.flags = {
    ...S.world.initialFlags,
    ...Object.fromEntries(Object.entries(S.story.flags).filter(([k]) => Object.hasOwn(S.world.initialFlags, k)))
  };
  S.story.endingId = null;
}

function confirmAction(options, finalStep = false) {
  const { title, message, confirmLabel = '确认清空', icon = 'trash', secondConfirm = false } = options;
  const review = secondConfirm && !finalStep;
  showModal(finalStep ? `最终确认 · ${title}` : title, `
    <p class="modal-intro">${E(message)}</p>
    <div class="modal-actions">
      <button type="button" class="btn quiet" data-action="close-modal">取消</button>
      ${review
        ? '<button type="button" class="btn quiet" data-action="confirm-next">继续确认</button>'
        : `<button type="button" class="btn primary ${icon === 'trash' ? 'confirm-danger' : ''}" data-action="confirm-action">${I(icon)}<span>${E(confirmLabel)}</span></button>`}
    </div>
  `);
  pendingConfirm = { options, review };
  modal.querySelector('.modal-actions [data-action="close-modal"]').focus({ preventScroll: true });
}

function isFullSprite(src) {
  return Boolean(src && (/^\/assets\/char-[\w.-]+$/.test(src) || src.startsWith('data:') || src.startsWith('blob:')));
}

function isAnimatedPortrait(src) {
  if (typeof src !== 'string') return false;
  if (src.startsWith('data:image/png;base64,')) {
    // acTL precedes IDAT in APNG. Walk chunk headers rather than scanning pixel data.
    try {
      const head = atob(src.slice(22, 22 + 8192));
      for (let p = 8; p + 8 <= head.length;) {
        const tag = head.slice(p + 4, p + 8);
        if (tag === 'acTL') return true;
        if (tag === 'IDAT') break;
        const n = ((head.charCodeAt(p) * 256 + head.charCodeAt(p+1)) * 256 + head.charCodeAt(p+2)) * 256 + head.charCodeAt(p+3);
        p += n + 12;
      }
    } catch { return false; }
    return false;
  }
  if (!src.startsWith('data:image/webp;base64,')) return false;
  try {
    // VP8X is the first extended WebP chunk. Inspect the animation bit
    // without decoding a multi-megabyte image for every line of dialogue.
    const head = atob(src.slice(23, 55));
    return head.slice(0, 4) === 'RIFF' && head.slice(8, 16) === 'WEBPVP8X' && !!(head.charCodeAt(20) & 2);
  } catch { return false; }
}

function storedImage(value, character) {
  const ref = characterMediaRef(character, value);
  return libraryAsset(ref) ? ref : (/^(?:data:image\/(?:png|jpeg|webp);base64,|\/assets\/[\w.-]+$)/.test(value || '') ? value : '');
}

function imagePreview(value, label) {
  return parseMediaReference(value) ? `<img data-library-image="${E(value)}" alt="${E(label)}">`
    : value ? `<img src="${E(value)}" alt="${E(label)}">` : '<span>空白</span>';
}

function observeLibraryImages(container) {
  for (const image of container.querySelectorAll('[data-library-image]')) portraitObserver.observe(image);
}

function characterThumb(c, cls = '') {
  const ref = characterMediaRef(c, c?.portrait);
  const src = safeImage(ref);
  if (!src && parseMediaReference(ref)) return `<img class="character-thumb is-sprite ${cls}" data-library-image="${E(ref)}" alt="${E(c.name)}">`;
  const game = S.games?.[c?.gameMediaId];
  if (!src && game && Object.hasOwn(game.manifest.assets, c.portrait)) {
    return `<img class="character-thumb is-sprite ${cls}" data-game-portrait="${E(c.portrait)}" data-game-id="${E(game.id)}" alt="${E(c.name)}">`;
  }
  if (!src) {
    const initial = E((c?.name || '角色').trim().slice(0, 1) || '角');
    return `<div class="character-thumb is-empty ${cls}" aria-label="${E(c?.name || '角色')}暂无立绘"><span>${initial}</span><small>未绑定立绘</small></div>`;
  }
  const spriteCls = isFullSprite(src) ? 'is-sprite' : '';
  return `<img class="character-thumb ${spriteCls} ${cls}" src="${E(src)}" alt="${E(c.name)}" />`;
}

function resetStorySession({ world, characters, title, backgroundDesc, bg, player, scene, chapter = '序章', line, choices, mode, storyProjectId = '', authoredNodeId = '' }) {
  S.saves = savesOnStorySwitch(S, { storyProjectId });
  delete S.stageTimeline;
  delete S.stageSnapshot;
  S.world = world;
  S.characters = characters;
  if (mode !== 'chat') {
    S.world.name = title;
    S.world.background = backgroundDesc;
  }
  S.story = {
    ...emptyStory(player),
    id: uid(),
    active: true,
    title,
    ...(mode && { mode }),
    ...(storyProjectId && { storyProjectId }),
    ...(authoredNodeId && { authoredNodeId }),
    chapter,
    scene,
    background: bg,
    player,
    flags: clone(S.world.initialFlags),
    memory: '',
    line,
    choices
  };
}

function sidebarHtml() {
  return `
    <nav class="nav-list" aria-label="主导航">
      ${navs.map(([v, label, icon]) => `
        <button type="button" class="nav-item" data-action="nav" data-view="${v}" title="${E(label)}" aria-label="${E(label)}">
          ${I(icon)}
          <span class="sidebar-label">${label}</span>
        </button>
      `).join('')}
    </nav>
    <div class="sidebar-bottom">
      <button type="button" class="nav-item" data-action="nav" data-view="connections" title="模型与连接" aria-label="模型与连接">
        ${I('link')}<span class="sidebar-label">模型与连接</span>
      </button>
      <button type="button" class="nav-item" data-action="nav" data-view="theme" title="外观与主题" aria-label="外观与主题">
        ${I('palette')}<span class="sidebar-label">外观与主题</span>
      </button>
      <button type="button" class="local-user" data-action="nav" data-view="personas" title="管理用户卡与形象" aria-label="管理用户卡与形象">
        <span class="user-monogram"></span>
        <div class="local-user-meta">
          <strong></strong>
          <small>点击管理用户卡</small>
        </div>
        <span class="local-indicator" title="${isDesktop ? '个人资料保存在本机 data 文件夹' : '数据保存在当前设备'}"></span>
      </button>
    </div>
  `;
}

function topbarHtml(mcpTakeover) {
  const isLive = mcpTakeover || S.settings.mode === 'live';
  const badgeText = mcpTakeover ? 'MCP 接手' : (isLive ? 'AI 实时' : 'Demo');
  return `
    <div class="topbar-left">
      ${iconButton('menu', '展开或收起菜单', 'menu', '', 'mobile-menu-btn')}
      <div class="breadcrumb">
        <span class="breadcrumb-current"></span>
      </div>
    </div>
    <div class="topbar-right">
      <button type="button" class="announcement-pill" data-action="${mcpTakeover ? 'open-mcp-manager' : 'nav'}" ${mcpTakeover ? '' : 'data-view="connections"'} title="${mcpTakeover ? '管理 MCP 服务与外部 Agent 接手' : '配置 AI 模型与连接'}">
        <span class="pill-badge ${isLive ? 'live' : ''}">
          <span class="status-dot ${isLive ? 'live' : ''}" aria-hidden="true"></span>
          <span>${badgeText}</span>
        </span>
        <span class="pill-text"></span>
        ${I('chevron')}
      </button>
      ${iconButton('toggle-dark', S.theme.dark ? '切换浅色外观' : '切换深色外观', S.theme.dark ? 'sun' : 'moon')}
      ${iconButton('help', '使用说明与快捷键', 'info')}
    </div>
  `;
}

function railSceneData() {
  const bgSrc = safeImage(S.story.background) || sourceUrl(S.story.sourceStage?.bg);
  const aud = S.settings.audio || DEFAULT_AUDIO_SETTINGS;
  const game = sourceGame();
  const stage = S.story.sourceStage;
  const gameBgms = game ? bgmRowsForGame(game) : [];
  const activeStageBgmName = stage?.bgm ? (game?.manifest?.assets?.[stage.bgm] || stage.bgm).split('/').at(-1) : '';
  const selectedBgmId = aud.bgmId || (stage ? '' : BGM_OFF);
  const extraBgm = parseMediaReference(selectedBgmId)
    && !gameBgms.some(r => mediaReference(game.id, r.path) === selectedBgmId)
    ? libraryAsset(selectedBgmId) : null;
  return { bgSrc, aud, game, stage, gameBgms, activeStageBgmName, selectedBgmId, extraBgm };
}

function railSceneBgInnerHtml(bgSrc) {
  return `
    <div class="section-label">当前场景 ${button('upload-background', '更换背景', null, 'text-btn')}</div>
    <div class="scene-thumbnail">
      ${bgSrc ? `<img src="${E(bgSrc)}" alt="当前场景缩略图" />` : '<div class="scene-thumbnail-empty"></div>'}
      <span>${E(S.story.scene || '未设置场景')}</span>
    </div>
    <div class="scene-caption">
      <span>场景背景</span>
      <span>${!bgSrc ? '纯色暗幕' : '场景素材'}</span>
    </div>
  `;
}

function railSceneAudioStructKey(data) {
  return JSON.stringify([
    Boolean(data.stage),
    data.selectedBgmId,
    (S.audioAssets || []).map(a => [a.id, a.name]),
    data.gameBgms.map(r => [r.path, r.name]),
    data.extraBgm?.name || ''
  ]);
}

function railSceneAudioInnerHtml(data) {
  const { aud, game, stage, gameBgms, activeStageBgmName, selectedBgmId, extraBgm } = data;
  return `
    <div class="section-label">音乐与环境音 ${button('toggle-audio-mute', aud.muted ? '取消静音' : '静音', null, 'text-btn')}</div>
    <label class="field compact-field">
      <span>背景音乐 (BGM)</span>
      <select data-audio-setting="bgmId">
        ${stage ? `<option value="" ${selectedBgmId === '' ? 'selected' : ''}>跟随原作场景（${E(activeStageBgmName || '静音片段')}）</option>` : ''}
        <option value="${BGM_OFF}" ${selectedBgmId === BGM_OFF ? 'selected' : ''}>关闭 BGM</option>
        ${(S.audioAssets || []).map(a => `<option value="${E(a.id)}" ${selectedBgmId === a.id ? 'selected' : ''}>${E(a.name)}</option>`).join('')}
        ${gameBgms.map(r => {
          const ref = mediaReference(game.id, r.path);
          return `<option value="${E(ref)}" ${selectedBgmId === ref ? 'selected' : ''}>${E(r.name)} · 原作 BGM</option>`;
        }).join('')}
        ${extraBgm ? `<option value="${E(selectedBgmId)}" selected>${E(extraBgm.name)} · 导入素材</option>` : ''}
      </select>
    </label>
    <div class="range-heading">
      <span>BGM 音量</span>
      <output id="bgm-vol-output">${Math.round((aud.bgmVolume ?? 0.45) * 100)}%</output>
    </div>
    <input aria-label="BGM 音量" type="range" min="0" max="1" step="0.05" value="${aud.bgmVolume ?? 0.45}" data-audio-setting="bgmVolume" />
  `;
}

function railCastSectionKey() {
  return JSON.stringify((S.characters || []).slice(0, 6).map(c => [
    c.id || '',
    c.name || '',
    c.subtitle || (c.personality || '').slice(0, 22),
    characterMediaRef(c, c.portrait) || '',
    c.gameMediaId || '',
    c.portrait || ''
  ]));
}

function railSceneCastInnerHtml() {
  return `
    <div class="section-label">登场角色 ${button('nav', '管理舞台角色', null, 'text-btn', 'data-view="characters" data-character-panel="stage"')}</div>
    ${S.characters.slice(0, 6).map((c, i) => `
      <button type="button" class="cast-row" data-action="edit-character" data-index="${i}">
        ${characterThumb(c)}
        <span class="cast-row-meta">
          <strong>${E(c.name)}</strong>
          <small>${E(c.subtitle || c.personality.slice(0, 22))}</small>
        </span>
        <span class="cast-presence" title="当前在场"></span>
      </button>
    `).join('')}
  `;
}

function railPrefsSectionKey() {
  return JSON.stringify([
    S.settings.streaming !== false,
    voiceSettings(stageVoiceCharacter()).autoVoice
  ]);
}

function railScenePrefsInnerHtml() {
  return `
    <div class="section-label">演出偏好 ${button('memory-settings', '对话设置', null, 'text-btn')}</div>
    <label class="switch-row">
      <span>视觉小说流式输出<small>实时逐字流式呈现台词，不闪现源码</small></span>
      <input type="checkbox" role="switch" data-setting="streaming" ${S.settings.streaming !== false ? 'checked' : ''} />
    </label>
    <label class="switch-row">
      <span>自动语音<small>让角色的声音陪伴故事</small></span>
      <input type="checkbox" role="switch" data-stage-auto-voice ${voiceSettings(stageVoiceCharacter()).autoVoice ? 'checked' : ''} />
    </label>
  `;
}

function railThemeSectionKey() {
  return JSON.stringify([S.theme.name, allPresets().map(t => [t.name, t.accent, Boolean(t.dark)])]);
}

function railSceneThemeInnerHtml() {
  return `
    <div class="section-label">故事的颜色 ${button('nav', '自定义', null, 'text-btn', 'data-view="theme"')}</div>
    <div class="preset-dots">${presetButtons(S.theme, allPresets())}</div>
    <p>点击色点，即时切换整个工作台的氛围。</p>
  `;
}

function railScene() {
  const data = railSceneData();
  const audioKey = railSceneAudioStructKey(data);
  const castKey = railCastSectionKey();
  const prefsKey = railPrefsSectionKey();
  const themeKey = railThemeSectionKey();
  return `
    <section class="rail-section" data-rail-section="scene">${railSceneBgInnerHtml(data.bgSrc)}</section>
    <section class="rail-section" data-rail-section="audio" data-section-key="${E(audioKey)}">${railSceneAudioInnerHtml(data)}</section>
    <section class="rail-section" data-rail-section="cast" data-section-key="${E(castKey)}">${railSceneCastInnerHtml()}</section>
    <section class="rail-section" data-rail-section="prefs" data-section-key="${E(prefsKey)}">${railScenePrefsInnerHtml()}</section>
    <section class="rail-section theme-shortcut" data-rail-section="theme" data-section-key="${E(themeKey)}">${railSceneThemeInnerHtml()}</section>
  `;
}

function activeRegexScripts(character = S.characters.find(c => c.name === S.story.line.speaker), renderer) {
  const seen = new Set();
  const out = [];
  const pushAll = list => {
    for (const s of list || []) {
      if (!s || !s.findRegex) continue;
      const key = s.id || `${s.scriptName}:${s.findRegex}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(s);
    }
  };
  pushAll(renderer ? renderer.regexScripts : S.regexScripts);
  pushAll(renderer ? renderer.pluginRegexScripts : activePluginCaps().regexScripts);
  pushAll(character?.regex_scripts);
  return out;
}

function currentRenderedTurn() {
  if (S.story.mode === 'script') return { dialogueHtml: E(S.story.line.text).replace(/\n/g, '<br>'), widgets: [] };
  const renderer = activeStageSnapshot(S)?.renderer;
  const rendered = processTurnForDisplay(S.story.line.text, {
    state: S,
    scripts: activeRegexScripts(undefined, renderer),
    renderSettings: S.settings.render
  });
  const widgets = [...rendered.widgets];
  if (S.settings.render?.enabled && isStoryActive()) {
    for (const pw of (renderer ? renderer.widgets : activePluginCaps().widgets)) {
      widgets.push({ id: `plugin_${pw.id}`, kind: 'plugin', title: pw.title, html: pw.html });
    }
    if (S.settings.render?.builtinHud && !widgets.length) {
      widgets.push(buildBuiltinHudWidget(S));
    }
  }
  return { ...rendered, widgets };
}

function isStageShowingCg() {
  const st = S.story;
  const game = sourceGame();
  if (st.background && (S.gallery.some(g => g.data === st.background) || /(?:^|\/)cgs?\//i.test(st.background))) return true;
  const bgKey = st.sourceStage?.bg;
  if (!bgKey) return false;
  const assetPath = game?.manifest?.assets?.[bgKey] || '';
  const catalogRoles = game?.manifest?.mediaCatalog?.[assetPath]?.roles || [];
  return catalogRoles.includes('cg')
    || /(?:^|\/)cgs?\//i.test(assetPath || bgKey)
    || /^(?:ev|cg|h_?ev|hv)\d/i.test(bgKey);
}

const readLiveModel = id => getGameMedia(0,id);
const stageModels = createLivePlayers(readLiveModel, error => toast('动态立绘已回退到普通立绘。' + error.message, true));
const castCues = new Map();
const fallbackPortraits = new Map();
let castFrame = 0;
function syncStageModels(stage) {
  const requests = [];
  if (stage?.isConnected && castCues.size) {
    for (const host of stage.querySelectorAll('.stage-cast:not([data-leaving]) .stage-actor')) {
      const key = host.dataset.actor, cue = castCues.get(key);
      if (cue) requests.push({host,key,cue});
    }
  }
  stageModels.sync(requests);
  // A cast transition may still display the previous image for a moment.
  for (const [id,item] of fallbackPortraits) if (item.frame !== castFrame || !stage) {
    fallbackPortraits.delete(id);
    setTimeout(() => URL.revokeObjectURL(item.url), 750);
  }
}
function stageImage(src, id) {
  if (src.length < 65536 || !src.startsWith('data:image/')) return src;
  // Avoid constructing and parsing megabytes of identical HTML every turn.
  const existing = fallbackPortraits.get(id);
  if (existing?.src === src) { existing.frame = castFrame; return existing.url; }
  try {
    const raw = atob(src.slice(src.indexOf(',')+1)), data = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) data[i] = raw.charCodeAt(i);
    const url = URL.createObjectURL(new Blob([data],{type:src.slice(5,src.indexOf(';'))}));
    if (existing) setTimeout(() => URL.revokeObjectURL(existing.url),750);
    fallbackPortraits.set(id,{src,url,frame:castFrame});
    return url;
  } catch { return src; }
}
function liveFallback(key, character, active, sprite, path) {
  if (!character?.live2d) return '';
  const story = S.story;
  const cue = resolveLiveCues(character,{active,line:story.line,sprite,path,scripted:story.mode === 'script',
    manualVariantId:stageSpriteOverrides()[character.id]});
  if (!cue) return '';
  const source = S.assets.find(item => item.live2d?.id === cue.id);
  castCues.set(key,{...cue,idle:character.live2d.idle,event:active ? story.nodeId + ':' + story.turn : 'inactive'});
  return safeImage(source?.poster) || safeImage(characterMediaRef(character,character.portrait)) ||
    sourceUrl(sprite?.src) || 'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=';
}

function stagePortraitsHtml() {
  const st = S.story;
  castCues.clear();
  castFrame++;
  if (isStageShowingCg()) return '';
  if (st.sourceStage) {
    const game = sourceGame();
    const actors = scriptCast(st,game,S.characters).map(sprite => {
      const active = st.mode === 'hijack' ? sprite.characterKey === st.line.speaker
        : (sprite.activeSpeaker ?? sprite.characterKey === st.line.speaker);
      const character = S.characters.find(c => c.name === sprite.characterKey);
      const currentPath = game?.manifest?.assets?.[sprite.src] || sprite.src || '';
      const live = liveFallback(sprite.characterKey,character,active,sprite,currentPath);
      if (live) return {sprite,active,src:live};
      const manualVariantId = character ? stageSpriteOverrides()[character.id] || '' : '';
      const animated = isAnimatedPortrait(character?.portrait) ? character.portrait : '';
      const canOverride = manualVariantId || (active && st.mode === 'hijack');
      const chosen = character && canOverride ? resolveCharacterSprite(character,{
        mood: active ? st.line.mood : '', action: active ? st.line.action : '', text: active ? st.line.text : '',
        manualVariantId,currentSrc:currentPath,scene:st.scene || ''
      }).src : '';
      const ref = chosen || animated;
      const src = safeImage(characterMediaRef(character,ref)) || sourceUrl(ref) || sourceUrl(sprite.src);
      return {sprite,active,src};
    }).filter(a => a.src);
    const anySpeaker = st.mode === 'hijack' && actors.some(a => a.active);
    return actors.length ? `<div class="stage-cast source-cast count-${Math.min(actors.length, 3)}">${actors.map(({sprite,active,src}) => {
      const dimmed = anySpeaker && actors.length > 1 && !active;
      const position = ['left','right','center','truecenter'].includes(sprite.position) ? sprite.position : '';
      return `<div class="stage-actor ${castCues.has(sprite.characterKey) ? 'has-live-model ' : ''}${active ? 'is-speaking' : (dimmed ? 'is-dimmed' : '')}" data-actor="${E(sprite.characterKey)}" data-position="${position}"><img class="stage-portrait-img" src="${E(stageImage(src,sprite.characterKey))}" alt="${E(sprite.characterKey)}"></div>`;
    }).join('')}</div>` : '';
  }
  if (S.gallery.some(g => g.data === st.background)) return '';
  const visible = (S.characters || []).slice(0, 3).map(c => {
    const isSpeaker = c.name === st.line.speaker;
    const live = liveFallback(c.id,c,isSpeaker);
    if (live) return {c,src:stageImage(live,c.id),label:'',isSpeaker};
    const resolved = resolveCharacterSprite(c, {
      mood: isSpeaker ? st.line.mood : '',
      action: isSpeaker ? (st.line.action || '') : '',
      text: isSpeaker ? st.line.text : '',
      manualVariantId: stageSpriteOverrides()[c.id] || '',
      scene: st.scene || ''
    });
    const src = safeImage(characterMediaRef(c, resolved.src));
    if (!isFullSprite(src)) return null;
    return { c, src:stageImage(src,c.id), label: resolved.label, isSpeaker };
  }).filter(Boolean);

  if (!visible.length) return '';
  const anySpeaker = visible.some(v => v.isSpeaker);
  return `
    <div class="stage-cast count-${visible.length}">
      ${visible.map(v => `
        <div class="stage-actor ${castCues.has(v.c.id) ? 'has-live-model ' : ''}${v.isSpeaker ? 'is-speaking' : (anySpeaker && visible.length > 1 ? 'is-dimmed' : '')}" data-actor="${E(v.c.id)}">
          <img class="stage-portrait-img" src="${E(v.src)}" alt="${E(v.c.name)}${v.label ? ` · ${E(v.label)}` : ''}" />
        </div>
      `).join('')}
    </div>
  `;
}

function stageWidgetsHtml(widgets) {
  if (!widgets?.length) return '';
  const allowScripts = Boolean(S.settings.render?.allowScripts && activeStageSnapshot(S)?.allowWidgetScripts !== false);
  const sandboxAttr = allowScripts ? 'allow-scripts' : '';
  return widgets.map((w, idx) => {
    const widgetId = `${w.id}_${idx}`;
    const srcdoc = buildSandboxSrcdoc(w.html, {
      state: S,
      theme: S.theme,
      widgetId,
      allowScripts
    });
    const label = w.title
      ? w.title
      : w.kind === 'builtin-hud'
        ? '实时状态 HUD'
        : w.kind === 'status'
          ? '状态栏组件'
          : '前端互动组件';
    return `
      <div class="tavo-widget-shell" data-widget-shell="${E(widgetId)}">
        <div class="tavo-widget-bar">
          <span class="tavo-widget-badge">${E(label)} · ${allowScripts ? '交互沙箱' : '静态安全模式'}</span>
          <button type="button" class="text-btn" data-action="toggle-widget-collapse" data-widget="${E(widgetId)}">收起</button>
        </div>
        <iframe class="tavo-widget-frame" data-widget-id="${E(widgetId)}" sandbox="${sandboxAttr}" srcdoc="${E(srcdoc)}" title="${E(label)}" style="height:140px"></iframe>
      </div>
    `;
  }).join('');
}

function railRenderSettingsKey(rs) {
  return JSON.stringify([Boolean(rs.enabled), Boolean(rs.allowScripts), Boolean(rs.builtinHud)]);
}

function railRenderSettingsInnerHtml(rs) {
  return `
    <div class="section-label">前端渲染组件</div>
    <label class="switch-row">
      <span>启用高级前端渲染<small>支持 HTML/CSS 卡片、状态栏与 Markdown</small></span>
      <input type="checkbox" role="switch" data-render-setting="enabled" ${rs.enabled ? 'checked' : ''} />
    </label>
    <label class="switch-row">
      <span>允许沙箱 JS 脚本<small>隔离 iframe 内运行交互脚本与组件桥接接口</small></span>
      <input type="checkbox" role="switch" data-render-setting="allowScripts" ${rs.allowScripts ? 'checked' : ''} />
    </label>
    <label class="switch-row">
      <span>内置实时状态 HUD<small>无自定义状态栏时自动展示变量进度面板</small></span>
      <input type="checkbox" role="switch" data-render-setting="builtinHud" ${rs.builtinHud ? 'checked' : ''} />
    </label>
  `;
}

function railRenderRegexKey(charScripts) {
  return JSON.stringify([
    (S.regexScripts || []).map(r => [r.id || '', r.scriptName, Boolean(r.disabled), Boolean(r.markdownOnly)]),
    charScripts.length
  ]);
}

function railRenderRegexInnerHtml(charScripts) {
  return `
    <div class="section-label">正则渲染脚本 ${button('add-regex-script', '新建', 'plus', 'text-btn')}</div>
    ${S.regexScripts.length ? S.regexScripts.map((r, i) => `
      <div class="regex-row">
        <div class="regex-row-meta">
          <strong>${E(r.scriptName)}</strong>
          <small>${r.disabled ? '已停用' : '生效中'} · ${r.markdownOnly ? '仅格式化显示' : '全局替换'}</small>
        </div>
        <div class="regex-row-actions">
          ${iconButton('toggle-regex-script', r.disabled ? '启用脚本' : '停用脚本', r.disabled ? 'play' : 'stop', `data-index="${i}"`)}
          ${iconButton('edit-regex-script', '编辑脚本', 'edit', `data-index="${i}"`)}
          ${iconButton('delete-regex-script', '删除脚本', 'trash', `data-index="${i}"`, 'danger')}
        </div>
      </div>
    `).join('') : '<p class="muted rail-prose">暂无全局正则脚本。可创建脚本或导入正则 JSON。</p>'}
    ${charScripts.length ? `<p class="muted rail-prose" style="margin-top:8px">当前角色卡自带 ${charScripts.length} 条内嵌正则脚本（自动生效）。</p>` : ''}
    <div class="inline-actions" style="margin-top:10px">
      ${button('import-regex-scripts', '导入正则', 'upload', 'quiet compact')}
      ${S.regexScripts.length ? button('export-regex-scripts', '导出', 'download', 'quiet compact') : ''}
    </div>
  `;
}

function railRender() {
  const rs = S.settings.render || DEFAULT_RENDER_SETTINGS;
  const charScripts = (S.characters || []).flatMap(c => (c.regex_scripts || []).map(r => ({ ...r, owner: c.name })));
  return `
    <section class="rail-section" data-rail-section="render-settings" data-section-key="${E(railRenderSettingsKey(rs))}">${railRenderSettingsInnerHtml(rs)}</section>
    <section class="rail-section" data-rail-section="render-regex" data-section-key="${E(railRenderRegexKey(charScripts))}">${railRenderRegexInnerHtml(charScripts)}</section>
  `;
}

function inspectorHtml() {
  const activeRail = rail === 'render' ? 'render' : 'scene';
  return `
    <div class="rail-tabs" role="tablist" aria-label="舞台设置">
      ${[['scene', '场景'], ['render', '前端']].map(([id, name]) => `
        <button type="button" role="tab" aria-selected="${activeRail === id}" class="${activeRail === id ? 'active' : ''}" data-action="rail" data-tab="${id}">${name}</button>
      `).join('')}
    </div>
    ${activeRail === 'render' ? railRender() : railScene()}
  `;
}

function updateInspectorInPlace(inspector, { revealTabSwitch = false } = {}) {
  if (!inspector) return;
  const activeRail = rail === 'render' ? 'render' : 'scene';
  const expectedSections = activeRail === 'render'
    ? ['render-settings', 'render-regex']
    : ['scene', 'audio', 'cast', 'prefs', 'theme'];
  const missingSection = expectedSections.some(name => !inspector.querySelector(`[data-rail-section="${name}"]`));
  if (inspector.dataset.railTab !== activeRail || missingSection) {
    inspector.dataset.railTab = activeRail;
    inspector.innerHTML = inspectorHtml();
    for (const thumb of inspector.querySelectorAll('[data-game-portrait], [data-library-image]')) portraitObserver.observe(thumb);
    if (revealTabSwitch) revealContent(inspector);
    return;
  }

  if (activeRail === 'render') {
    const rs = S.settings.render || DEFAULT_RENDER_SETTINGS;
    const settingsSection = inspector.querySelector('[data-rail-section="render-settings"]');
    const settingsKey = railRenderSettingsKey(rs);
    if (settingsSection && settingsSection.dataset.sectionKey !== settingsKey) {
      settingsSection.innerHTML = railRenderSettingsInnerHtml(rs);
      settingsSection.dataset.sectionKey = settingsKey;
    }
    const charScripts = (S.characters || []).flatMap(c => (c.regex_scripts || []).map(r => ({ ...r, owner: c.name })));
    const regexSection = inspector.querySelector('[data-rail-section="render-regex"]');
    const regexKey = railRenderRegexKey(charScripts);
    if (regexSection && regexSection.dataset.sectionKey !== regexKey) {
      regexSection.innerHTML = railRenderRegexInnerHtml(charScripts);
      regexSection.dataset.sectionKey = regexKey;
    }
    return;
  }

  const data = railSceneData();
  const sceneSection = inspector.querySelector('[data-rail-section="scene"]');
  if (sceneSection) {
    const thumbBox = sceneSection.querySelector('.scene-thumbnail');
    if (thumbBox) {
      const existingImg = thumbBox.querySelector('img');
      const existingEmpty = thumbBox.querySelector('.scene-thumbnail-empty');
      if (data.bgSrc) {
        if (existingImg) {
          if (existingImg.getAttribute('src') !== data.bgSrc) existingImg.src = data.bgSrc;
        } else {
          const img = document.createElement('img');
          img.alt = '当前场景缩略图';
          img.src = data.bgSrc;
          if (existingEmpty) existingEmpty.replaceWith(img);
          else thumbBox.prepend(img);
        }
      } else if (existingImg || !existingEmpty) {
        const empty = document.createElement('div');
        empty.className = 'scene-thumbnail-empty';
        if (existingImg) existingImg.replaceWith(empty);
        else thumbBox.prepend(empty);
      }
      const sceneLabel = thumbBox.querySelector('span');
      const nextSceneLabel = S.story.scene || '未设置场景';
      if (sceneLabel && sceneLabel.textContent !== nextSceneLabel) sceneLabel.textContent = nextSceneLabel;
    }
    const captionKind = sceneSection.querySelector('.scene-caption > span:last-child');
    const nextCaptionKind = !data.bgSrc ? '纯色暗幕' : '场景素材';
    if (captionKind && captionKind.textContent !== nextCaptionKind) captionKind.textContent = nextCaptionKind;
  }

  const audioSection = inspector.querySelector('[data-rail-section="audio"]');
  if (audioSection) {
    const structKey = railSceneAudioStructKey(data);
    if (audioSection.dataset.sectionKey !== structKey) {
      audioSection.innerHTML = railSceneAudioInnerHtml(data);
      audioSection.dataset.sectionKey = structKey;
    } else {
      const muteBtn = audioSection.querySelector('[data-action="toggle-audio-mute"]');
      const nextMuteLabel = data.aud.muted ? '取消静音' : '静音';
      if (muteBtn && muteBtn.textContent !== nextMuteLabel) muteBtn.textContent = nextMuteLabel;
      const select = audioSection.querySelector('select[data-audio-setting="bgmId"]');
      if (select) {
        const followOpt = select.querySelector('option[value=""]');
        if (followOpt) {
          const nextFollowText = `跟随原作场景（${data.activeStageBgmName || '静音片段'}）`;
          if (followOpt.textContent !== nextFollowText) followOpt.textContent = nextFollowText;
        }
        if (document.activeElement !== select && select.value !== data.selectedBgmId) {
          select.value = data.selectedBgmId;
        }
      }
      const volOut = audioSection.querySelector('#bgm-vol-output');
      const nextVolText = `${Math.round((data.aud.bgmVolume ?? 0.45) * 100)}%`;
      if (volOut && volOut.textContent !== nextVolText) volOut.textContent = nextVolText;
      const volRange = audioSection.querySelector('input[data-audio-setting="bgmVolume"]');
      const nextVolVal = String(data.aud.bgmVolume ?? 0.45);
      if (volRange && document.activeElement !== volRange && volRange.value !== nextVolVal) {
        volRange.value = nextVolVal;
      }
    }
  }

  const castSection = inspector.querySelector('[data-rail-section="cast"]');
  if (castSection) {
    const castKey = railCastSectionKey();
    if (castSection.dataset.sectionKey !== castKey) {
      castSection.innerHTML = railSceneCastInnerHtml();
      castSection.dataset.sectionKey = castKey;
      for (const thumb of castSection.querySelectorAll('[data-game-portrait], [data-library-image]')) {
        portraitObserver.observe(thumb);
      }
    }
  }

  const prefsSection = inspector.querySelector('[data-rail-section="prefs"]');
  if (prefsSection) {
    const prefsKey = railPrefsSectionKey();
    if (prefsSection.dataset.sectionKey !== prefsKey) {
      const streamingInput = prefsSection.querySelector('input[data-setting="streaming"]');
      if (streamingInput) streamingInput.checked = S.settings.streaming !== false;
      const autoVoiceInput = prefsSection.querySelector('[data-stage-auto-voice]');
      if (autoVoiceInput) autoVoiceInput.checked = voiceSettings(stageVoiceCharacter()).autoVoice;
      prefsSection.dataset.sectionKey = prefsKey;
    }
  }

  const themeSection = inspector.querySelector('[data-rail-section="theme"]');
  if (themeSection) {
    const themeKey = railThemeSectionKey();
    if (themeSection.dataset.sectionKey !== themeKey) {
      themeSection.innerHTML = railSceneThemeInnerHtml();
      themeSection.dataset.sectionKey = themeKey;
    }
  }
}

function dialogueBoxContent(ending, rendered = null) {
  const st = S.story;
  const display = rendered || currentRenderedTurn();
  const canInsertDialogue = st.mode !== 'chat';
  const spColor = resolveSpeakerNameColor(S, st.line.speaker, { isPlayer: Boolean(st.line.isPlayer), game: sourceGame() });
  return `
    <div class="speaker-row">
      <span class="speaker-name" ${spColor ? `style="--speaker-color:${E(spColor)}"` : ''}><span class="speaker-dot" aria-hidden="true"></span>${E(st.line.speaker)}</span>
      ${st.line.mood ? `<span class="speaker-mood">${E(st.line.mood)}</span>` : ''}
      <div class="dialogue-controls">
        <label class="dialogue-opacity-ctrl" title="调节对话框透明度（0%–100%）">
          <span>透明度</span>
          <input type="range" min="0" max="100" step="1" value="${S.theme.opacity}" data-theme="opacity" data-unit="%" aria-label="对话框透明度" />
          <output class="dialogue-opacity-val">${S.theme.opacity}%</output>
        </label>
        <button type="button" class="line-voice ${speaking ? 'on' : ''}" data-action="speak" aria-label="朗读当前台词" title="朗读当前台词">
          ${I('volume')}
        </button>
      </div>
    </div>
    <div class="dialogue-content-wrap">
      ${busy
        ? '<p id="dialogue-text"><span class="thinking-dots" aria-label="正在生成剧情"><span></span><span></span><span></span></span></p>'
        : `<div id="dialogue-text" class="dialogue-rich">${display.dialogueHtml}</div>`}
      <div class="dialogue-side-actions">
        ${canInsertDialogue ? `
          <button type="button" class="dialogue-insert-btn ${stageReplyOpen ? 'is-active' : ''}" data-action="toggle-stage-reply" title="以主角身份在此插入自由对话，AI 将自动承接并发展分支或转回原作" ${busy || ending ? 'disabled' : ''}>
            ${I('plus')}<span>在此插入对话</span>
          </button>
        ` : ''}
        <button type="button" class="next-line" data-action="continue" aria-label="继续剧情" title="点击继续（Space / →）" ${busy || ending || (['script', 'timeline'].includes(st.mode) && (st.choices.length || st.scriptFinished)) ? 'disabled' : ''}>
          ${I(busy ? 'clock' : 'chevron')}
        </button>
      </div>
    </div>
  `;
}

function stageInlineComposerHtml(ending) {
  const st = S.story;
  const playerName = st.player?.name || '旅人';
  const playerColor = resolveSpeakerNameColor(S, playerName, { isPlayer: true, game: sourceGame() });
  return `
    <form id="stage-inline-composer" class="stage-inline-composer" ${(stageReplyOpen && !ending) ? '' : 'hidden'}>
      <div class="stage-reply-head">
        <span class="stage-reply-who" ${playerColor ? `style="--speaker-color:${E(playerColor)}"` : ''}>扮演主角 · ${E(playerName)}</span>
        <small>${st.mode === 'timeline' ? 'AI 回应后，可按时间轴继续。' : '自由发言或行动，AI 会接续剧情。'}</small>
        <button type="button" class="stage-reply-close" data-action="close-stage-reply" aria-label="收起输入框">${I('close')}</button>
      </div>
      <div class="stage-reply-row">
        <input type="text" name="utterance" maxlength="2000" placeholder="写下你想说的话或行动（Enter 发送，Esc 收起）…" autocomplete="off" ${busy || ending ? 'disabled' : ''} />
        <button type="button" class="stage-ai-assist-btn" data-action="ai-assist-reply" data-target="inline" title="读取上下文剧情与当前用户卡，由 AI 帮写回复" ${busy || ending ? 'disabled' : ''}>${I('sparkles')}<span>AI 帮回</span></button>
        <button type="submit" class="btn primary compact" ${busy || ending ? 'disabled' : ''}>${I('send')}<span>发送对话</span></button>
      </div>
    </form>
  `;
}

function stageChoicesHtml(ending) {
  if (ending) return '';
  return S.story.choices.map((c, i) => `
    <button type="button" class="choice" data-action="choice" data-index="${i}" ${busy ? 'disabled' : ''}>
      <span class="choice-number">${String(i + 1).padStart(2, '0')}</span>
      <span class="choice-text">${E(c.text)}</span>
      ${I('chevron')}
    </button>
  `).join('');
}

function autoStatusText() {
  if (busy) return activeTurnProtocol === 'mcp' ? '等待外部 MCP Agent 接手回复…' : '正在编织接下来的故事…';
  if (auto) {
    if (autoModeState === 'tts' || speaking) return '自动演出中 · 等待语音播放结束…';
    const remSec = Math.max(0, (autoDeadline - Date.now()) / 1000).toFixed(1);
    if (autoModeState === 'tts-buffer') return `自动演出中 · 语音已结束，${remSec} 秒后推进`;
    return `自动演出中 · ${remSec} 秒后推进（按 ${autoCharCount} 字计算）`;
  }
  return runningOnAndroid ? (S.story.choices?.length ? '点选回应' : '轻触对话框继续') : '点击对话框或按 1–4 数字键选择回应';
}

function updateAutoFootnoteText() {
  const el = document.querySelector('.play-footnote-status');
  if (el) el.textContent = autoStatusText();
}

function playFootnoteHtml() {
  return `
    <span class="play-footnote-status">${E(autoStatusText())}</span>
    ${busy
      ? button('cancel', '取消生成', 'close', 'text-btn')
      : runningOnAndroid ? '' : S.story.mode === 'script' ? '<span class="play-footnote-hint">Space 继续 · 数字键选择</span>' : '<span class="play-footnote-hint">Enter 发送 · Space 继续</span>'}
  `;
}

function activeEndingObj(st = S.story) {
  if (!st?.endingId) return null;
  return S.world.endings.find(e => e.id === st.endingId)
    || { id: st.endingId, title: st.endingTitle || '故事完结', description: st.endingDescription || st.line?.text || '' };
}

function canRollbackStage(st) {
  return st.mode === 'script' ? canRollbackScript(sourceGame(), st.sourceReplay) : Boolean(st.checkpoints?.length);
}

function endingContent(st, ending) {
  // A timeline can start on its actual final frame, with no earlier checkpoint.
  const hasSource = S.games?.[st.gameId] || (st.storyProjectId && S.stories?.some(s => s.id === st.storyProjectId));
  const back = canRollbackStage(st)
    ? button('rollback', '回溯', 'back', 'inverse-secondary')
    : hasSource ? button('game-timeline', '返回时间轴', 'back', 'inverse-secondary') : '';
  return `
    <span class="ending-badge">故事抵达了一个终点</span>
    <h2>${E(ending.title)}</h2>
    <p>${E(ending.description || '')}</p>
    <div class="ending-actions">
      ${back}
      ${button('new-story', '自定义开篇', 'plus', 'inverse-primary')}
    </div>`;
}

function storyKickerText(st) {
  if (st.mode === 'timeline') return `${st.timelineName || '时间轴'} · ${st.chapter}`;
  if (st.mode === 'script') return `原作回放 · ${st.chapter}`;
  if (st.mode === 'hijack') {
    if (st.fork?.status === 'ended') return `独立结局 · ${st.fork.name || ''}`;
    if (st.fork?.status === 'converging') return 'AI 分支 · 收束回原作';
    if (st.fork?.status === 'diverged') return `AI 独立分支 · ${st.fork.name}`;
    return `AI 对话分支 · ${st.fork?.name || ''}`;
  }
  return '正在续写';
}

function stageSourceToolsHtml(st) {
  if (st?.gameId) {
    return `
      ${button('game-timeline', '时间轴', 'book', 'quiet')}
      ${st.mode === 'hijack' && st.fork?.pendingRejoinNodeId ? button('game-rejoin-canon', '衔接回原作剧情', 'play', 'primary compact', `data-node-id="${E(st.fork.pendingRejoinNodeId)}"`) : ''}
      ${Object.keys(sourceGame()?.manifest.mediaIssues || {}).length ? button('game-media-review', '核对素材', null, 'quiet', `data-id="${E(st.gameId)}"`) : ''}
      ${['script', 'timeline'].includes(st.mode) ? `<span class="source-ending" ${st.scriptFinished ? '' : 'hidden'}>路线已结束</span>` : ''}
    `;
  }
  if (st?.storyProjectId && (S.stories || []).some(s => s.id === st.storyProjectId)) {
    return `${button('game-timeline', '时间轴', 'book', 'quiet')}
      ${st.mode === 'timeline' ? `<span class="source-ending" ${st.scriptFinished ? '' : 'hidden'}>路线已结束</span>` : ''}`;
  }
  return '';
}

function playView() {
  if (!isStoryActive()) {
    const hasLoadedContent = S.characters.length || S.characterLibrary.length || S.worldLibrary.length || S.subWorlds.length || S.worldUnits.length
      || S.story.memory || S.world.name || S.world.background || S.world.entries.length || S.world.endings.length || Object.keys(S.world.initialFlags).length;
    return `
      ${pageTitle('故事舞台', '', (S.cgHistory.length ? button('cg-history', 'CG 记录', 'image', 'quiet') : '')
        + (hasLoadedContent ? button('reset-stage-cache', '重置舞台', 'trash', 'quiet danger-text') : ''))}
      <section class="empty-stage" aria-label="空白故事舞台">
        <div class="empty-stage-inner">
          <div class="empty-stage-icon">${I('book')}</div>
          <h2>当前舞台未载入剧本</h2>
          <div class="empty-stage-actions">
            ${button('nav', '前往故事库', 'book', 'primary', 'data-view="stories"')}
          </div>
        </div>
      </section>
    `;
  }

  const st = S.story;
  const ending = activeEndingObj(st);
  const bgSrc = (safeImage(st.background) || sourceUrl(st.sourceStage?.bg));
  const rendered = currentRenderedTurn();
  const pluginActions = activePluginCaps().stageActions;
  const sourceTools = stageSourceToolsHtml(st);

  return `
    <div class="play-page-heading">
      ${pageTitle('故事舞台', '',
        button('reset-stage-cache', '重置舞台', 'trash', 'quiet danger-text')
        + button('quick-save', '快速存档', 'save', 'quiet'))}
    </div>
    <div class="play-layout">
      <div class="play-main">
        <div class="story-heading">
          <div class="story-heading-title">
            <span class="story-kicker ${st.gameId ? 'source-mode' : ''}">${E(storyKickerText(st))}</span>
            <h2>${E(st.title)}</h2>
          </div>
          <div class="story-heading-actions">
            ${iconButton('quick-save', '快速存档', 'save', '', 'mobile-stage-action')}
            ${iconButton('reset-stage-cache', '重置舞台', 'trash', '', 'mobile-stage-action danger')}
            <button type="button" class="text-btn" data-action="story-settings">${I('settings')}<span>故事设定</span></button>
          </div>
        </div>
        ${sourceTools ? `<div class="game-toolbar stage-source-tools">${sourceTools}</div>` : ''}
        <section class="stage" data-story-id="${E(st.id)}" aria-label="故事演出画面">
          <div class="stage-canvas">
            ${bgSrc ? `<img class="stage-background" src="${E(bgSrc)}" alt="${E(st.scene)}" />` : '<div class="stage-background stage-background-empty" aria-hidden="true"></div>'}
            <div class="stage-scrim" aria-hidden="true"></div>
            ${stagePortraitsHtml()}
          </div>
          <div class="stage-top">
            <div class="stage-hud-group">
              <span class="stage-hud-pill">${I('book')}<span>${E(st.chapter)}</span><span class="stage-hud-sep">·</span><span class="mono">第 ${st.turn + 1} 幕</span></span>
              <span class="stage-hud-pill">${I('globe')}<span>${E(st.scene)}</span></span>
            </div>
            <button type="button" class="stage-fullscreen-btn" data-action="immersive" aria-label="切换全屏沉浸模式" title="全屏沉浸模式 (F)">${I('expand')}</button>
          </div>
          <div class="choices">${stageChoicesHtml(ending)}</div>
          ${stageInlineComposerHtml(ending)}
          <div class="dialogue-box ${busy ? 'thinking' : ''}" data-action="dialogue-advance">
            ${dialogueBoxContent(ending, rendered)}
          </div>
          ${ending ? `<div class="ending-overlay">${endingContent(st, ending)}</div>` : ''}
        </section>
        <div class="stage-widgets" id="stage-widgets">${stageWidgetsHtml(rendered.widgets)}</div>
        <div class="stage-tools ${st.gameId ? 'source-stage-tools' : ''}">
          <div class="stage-tools-left">
            ${button('history', '回看', 'clock', 'tool')}
            ${button('rollback', '回溯', 'back', 'tool', canRollbackStage(st) && !busy ? '' : 'disabled')}
            ${button('auto', auto ? '暂停' : '自动', auto ? 'stop' : 'play', `tool ${auto ? 'selected' : ''}`)}
            ${button('speak', speaking ? '停止' : '语音', 'volume', `tool ${speaking ? 'selected' : ''}`)}
            ${pluginActions.map(pa => `<button type="button" class="tool plugin-tool" data-action="run-plugin-action" data-prompt="${E(pa.prompt)}" ${busy || ending ? 'disabled' : ''}>${I('puzzle')}<span>${E(pa.label)}</span></button>`).join('')}
          </div>
          <div class="stage-tools-left">
            ${button('cg-history', 'CG 记录', 'clock', 'tool')}
            ${button('cg', '生成 CG', 'image', 'cg-button', busy ? 'disabled' : '')}
          </div>
        </div>
        <form id="composer" class="composer" ${['script', 'timeline'].includes(st.mode) ? 'hidden' : ''}>
          <input name="message" aria-label="你的回应或行动" placeholder="${S.characters.length > 1 && st.mode !== 'chat' ? '写下回应，或用 @角色名 指定发言人…' : '写下你的回应，或按 Enter 继续…'}" maxlength="3000" ${busy || ending ? 'disabled' : ''} />
          <button type="button" class="composer-assist-btn" data-action="ai-assist-reply" data-target="composer" title="读取上下文剧情与当前用户卡，由 AI 帮写回复" ${busy || ending ? 'disabled' : ''}>${I('sparkles')}<span>AI 帮回</span></button>
          <button type="submit" aria-label="发送回应" ${busy || ending ? 'disabled' : ''}>${I(busy ? 'clock' : 'send')}</button>
        </form>
        <div class="play-footnote">${playFootnoteHtml()}</div>
      </div>
      <aside class="inspector" data-rail-tab="${rail === 'render' ? 'render' : 'scene'}">${inspectorHtml()}</aside>
    </div>
  `;
}

function resolveStoryCoverSrc(coverVal, fallbackGame = null) {
  if (coverVal) {
    const safe = safeImage(coverVal);
    if (safe) return { type: 'img', src: safe };
    const ref = parseMediaReference(coverVal);
    if (ref && S.games[ref.gameId] && !S.games[ref.gameId].mediaRemoved) return { type: 'lib', ref: coverVal };
  }
  if (fallbackGame) {
    const rows = rowsForGame(fallbackGame);
    const bgRow = rows.find(r => r.roles.includes('bg')) || rows.find(r => r.roles.includes('cg')) || rows[0];
    if (bgRow) return { type: 'lib', ref: mediaReference(fallbackGame.id, bgRow.path) };
  }
  return { type: 'empty' };
}

function renderCoverBox(coverVal, title, fallbackGame = null, badgeHtml = '') {
  const cover = resolveStoryCoverSrc(coverVal, fallbackGame);
  const media = cover.type === 'img'
    ? `<img src="${E(cover.src)}" alt="${E(title)}" />`
    : cover.type === 'lib'
      ? `<img data-library-image="${E(cover.ref)}" alt="${E(title)}" />`
      : `<div class="cover-card-placeholder"><span>${E((title || '故').slice(0, 1))}</span></div>`;
  return `<div class="cover-card-media">${media}${badgeHtml}</div>`;
}

function findEditingStoryObj() {
  if (!editingStoryTarget) return null;
  if (editingStoryTarget.kind === 'story') {
    const proj = (S.stories || []).find(s => s.id === editingStoryTarget.id);
    return proj ? { kind: 'story', proj } : null;
  }
  const game = S.games?.[editingStoryTarget.id];
  return game ? { kind: 'game', game } : null;
}

function timelineSummaryText(wf, treeSrc) {
  const nodes = treeSrc?.nodes || wf?.nodes || [];
  if (!nodes.length) return '暂无时间轴节点';
  const map = new Map(nodes.map(n => [n.id, n]));
  const root = map.get(treeSrc?.entryNodeId || wf?.entryNodeId) || nodes[0];
  const titles = [];
  const seen = new Set();
  let cur = root;
  while (cur && !seen.has(cur.id) && titles.length < 4) {
    seen.add(cur.id);
    titles.push(cur.title || cur.chapter || cur.id);
    const nextId = cur.nextNodeId || cur.choices?.[0]?.targetNodeId;
    cur = nextId ? map.get(nextId) : null;
  }
  const suffix = nodes.length > titles.length ? ` 等共 ${nodes.length} 幕` : '';
  return titles.join(' → ') + suffix;
}

function storyTimelineJumpButtonHtml(info) {
  const { obj, treeSrc, selectedNode } = info;
  if (selectedNode?.isHistoryTurn) return '';
  if (selectedNode?.isFork || selectedNode?.isForkEnding) {
    return button('game-switch', '继续此分支对话', 'play', 'primary compact', `data-id="${E(selectedNode.timelineId)}" data-game-id="${E(obj.id)}"`);
  }
  const id = selectedNode?.id || treeSrc?.entryNodeId;
  return id ? button('play-timeline-node', selectedNode ? '从此节点游玩' : '游玩时间轴', 'play', 'primary compact', `data-node-id="${E(id)}"`) : '';
}

const formatTimelineDeltas = data => Object.entries(data || {}).map(([key, value]) => `${key}=${value}`).join('\n');
function parseTimelineDeltas(text = '') {
  return Object.fromEntries(text.split(/\r?\n/).map(line => line.trim()).filter(Boolean).map(line => {
    const match = line.match(/^(.+?)\s*[=＝]\s*([+-]?(?:\d+(?:\.\d+)?|\.\d+))$/);
    if (!match || !isValidStoryFlagKey(match[1].trim()) || !Number.isFinite(Number(match[2]))) {
      throw new Error(`数值格式无效，请按「数值名=变动值」填写：${line}`);
    }
    return [match[1].trim(), Number(match[2])];
  }));
}

function storyTimelineInspectorHtml(info) {
  const { target, isCustom, obj, activeWf, treeSrc, layout, selectedNode, selectedEdge } = info;
  const wfNodes = activeWf?.nodes || [];

  if (selectedEdge) {
    const srcNode = (treeSrc?.nodes || []).find(n => n.id === selectedEdge.fromId);
    const dstNode = (treeSrc?.nodes || []).find(n => n.id === selectedEdge.toId);
    const editable = selectedEdge.kind !== 'generated';
    return `
      <div class="rf-inspector-head">
        <div>
          <h3>连线关系</h3>
          <small>${E(srcNode?.title || selectedEdge.fromId)} → ${E(dstNode?.title || selectedEdge.toId)}</small>
        </div>
        <div class="inline-actions" style="margin-top:0">
          ${editable ? button('story-tl-disconnect-edge', '断开连线', 'close', 'quiet compact danger-text rf-disconnect-btn') : ''}
          <button type="button" class="btn quiet compact" data-action="story-tl-clear-selection">完成</button>
        </div>
      </div>
      ${editable ? renderWorkflowEdgeNameForm(selectedEdge.id, selectedEdge.customLabel, selectedEdge.defaultLabel)
        : `<p class="muted">${E(selectedEdge.label)}</p>`}
    `;
  }

  if (!selectedNode) {
    return `
      <div class="rf-inspector-head">
        <div>
          <h3>${E(activeWf?.name || (isCustom ? obj.title : obj.manifest?.title) || '时间轴工作流')}</h3>
          <small>${activeWf?.isDefault ? '默认流程' : '自定义流程'} · ${treeSrc.nodes.length} 个节点 · ${layout.edges.length} 条连线</small>
        </div>
      </div>
      <div class="rf-summary-box">${E(timelineSummaryText(activeWf, treeSrc))}</div>
      ${renderBadgeColorPickerHtml({ label: '默认标签颜色', value: activeWf?.defaultBadgeColor || '', scope: 'timeline-workflow', resetText: '主题默认' })}
      <p class="muted" style="font-size:12px;line-height:1.6;margin:4px 0 12px">
        拖动节点右侧的圆点即可连线。选中连线后按 Delete 可断开。
      </p>
      <div class="inline-actions" style="margin-top:0">
        ${storyTimelineJumpButtonHtml(info)}
        ${button('story-add-node', '添加后续节点', 'plus', 'quiet compact', `data-node-id="${E(treeSrc.entryNodeId)}"`)}
      </div>
    `;
  }

  if (selectedNode.isHistoryTurn) {
    return `<div class="rf-inspector-head"><h3>${E(selectedNode.title)}</h3>
      <div class="inline-actions">
        ${iconButton('story-delete-node', '删除剧情记录节点', 'trash', `data-node-id="${E(selectedNode.id)}"`, 'danger')}
        <button type="button" class="btn quiet compact" data-action="story-tl-clear-selection">完成</button>
      </div></div>
      <p><strong>${E(selectedNode.speaker)}</strong></p><p>${E(selectedNode.text)}</p>`;
  }
  if (selectedNode.isForkEnding) {
    return `
      <div class="rf-inspector-head">
        <div>
          <h3>${E(selectedNode.title || '独立结局')}</h3>
          <small>独立分支结局 · ${E(selectedNode.speaker || '旁白')}</small>
        </div>
        <div class="inline-actions" style="margin-top:0">
          ${iconButton('story-delete-node', '删除结局节点', 'trash', `data-node-id="${E(selectedNode.id)}"`, 'danger')}
          ${button('game-switch', '回到分支', 'play', 'primary compact', `data-id="${E(selectedNode.timelineId)}" data-game-id="${E(obj.id)}"`)}
          <button type="button" class="btn quiet compact" data-action="story-tl-clear-selection">完成</button>
        </div>
      </div>
      ${renderBadgeColorPickerHtml({ label: '标签颜色', value: selectedNode.badgeColor || '', scope: 'timeline-node', resetText: '默认' })}
      <p style="margin:6px 0;font-size:13px;line-height:1.6">${E(selectedNode.text || 'AI 根据主角对话自行演化出的独立结局。')}</p>
      <div class="inline-actions">
        ${button('game-switch', '返回原作线', 'back', 'quiet compact', `data-game-id="${E(obj.id)}"`)}
      </div>
    `;
  }

  if (selectedNode.isFork) {
    const statusText = selectedNode.forkStatus === 'converged'
      ? `已转回原作节点 ${E(selectedNode.rejoinedNodeId || '')}`
      : selectedNode.forkStatus === 'converging'
        ? 'AI 正在收束对话，准备转回原作'
        : selectedNode.forkStatus === 'ended'
          ? '已发展出独立结局'
          : selectedNode.forkStatus === 'diverged'
            ? '独立分支演绎中（可继续自由对话发展独立结局，或主动把剧情拉回原作）'
            : 'AI 对话承接中';
    return `
      <div class="rf-inspector-head">
        <div>
          <h3>${E(selectedNode.title || 'AI 对话分支')}</h3>
          <small>${E(selectedNode.chapter || 'AI 对话分支')} · 已对话 ${selectedNode.turnCount || 0} 轮</small>
        </div>
        <div class="inline-actions" style="margin-top:0">
          ${iconButton('game-delete-timeline', '删除此分支', 'trash', `data-game-id="${E(obj.id)}" data-timeline-id="${E(selectedNode.timelineId)}"`, 'danger')}
          <button type="button" class="btn quiet compact" data-action="story-tl-clear-selection">完成</button>
        </div>
      </div>
      ${renderBadgeColorPickerHtml({ label: '标签颜色', value: selectedNode.badgeColor || '', scope: 'timeline-node', resetText: '默认' })}
      ${selectedNode.instruction ? `<p class="muted" style="margin:6px 0;font-size:12.5px">主角插入对话：${E(selectedNode.instruction)}</p>` : ''}
      <p style="margin:6px 0;font-size:13px;line-height:1.6"><strong>${E(selectedNode.speaker || 'AI')}：</strong>${E(selectedNode.text || '（暂无台词）')}</p>
      <small class="muted">${statusText}</small>
      <div class="inline-actions">
        ${button('game-switch', '继续此分支对话', 'play', 'primary compact', `data-id="${E(selectedNode.timelineId)}" data-game-id="${E(obj.id)}"`)}
        ${button('game-switch', '转回原作线', 'back', 'quiet compact', `data-game-id="${E(obj.id)}"`)}
      </div>
    `;
  }

  const otherNodes = wfNodes.filter(n => n.id !== selectedNode.id);
  const targets = [['', '未连接'], ...otherNodes.map(n => [n.id, E(n.title || n.id)])];
  const conditionLinks = conditionTargets(selectedNode);
  // Dynamic returns and existing loop edges may have no visible node option.
  // Saving an unrelated title or line must leave those targets intact.
  const existingTargets = new Set(targets.map(([id]) => id));
  for (const id of [selectedNode.nextNodeId, selectedNode.rejoinTargetId, conditionLinks.trueNodeId,
    conditionLinks.falseNodeId, ...(selectedNode.choices || []).map(c => c.targetNodeId)]) {
    if (!id || existingTargets.has(id)) continue;
    existingTargets.add(id);
    targets.push([id, id === selectedNode.id ? '返回本节点' : '保留原作跳转 · ' + E(id)]);
  }
  const canDelete = selectedNode.id !== activeWf?.entryNodeId && wfNodes.length > 1;
  return `
    <form id="story-node-form" class="story-node-inspector" data-story-id="${E(obj.id)}" data-kind="${target.kind}" data-node-id="${E(selectedNode.id)}">
      <div class="rf-inspector-head">
        <div>
          <h3>${E(selectedNode.title || selectedNode.id)}</h3>
          <small>${isCustom ? '故事节点' : (selectedNode.canonNodeId ? '原作剧本节点' : '新增剧情节点')}</small>
        </div>
        <div class="inline-actions" style="margin-top:0">
          ${canDelete ? button('story-delete-node', '删除', 'trash', 'quiet compact danger-text', `data-node-id="${E(selectedNode.id)}"`) : ''}
          <button type="button" class="btn quiet compact" data-action="story-tl-clear-selection">完成</button>
        </div>
      </div>
      <input type="hidden" name="badgeColor" value="${E(selectedNode.badgeColor || '')}" />
      ${renderBadgeColorPickerHtml({ label: '标签颜色', value: selectedNode.badgeColor || '', scope: 'timeline-node', resetText: '默认' })}
      <div class="form-grid">
        ${select('节点类型', 'nodeKind', selectedNode.nodeKind || (selectedNode.isEnding ? 'ending' : 'dialogue'), [
          ['dialogue', '剧情对话节点'],
          ['choice', '分支选择节点'],
          ['player-free', '主角自由插话'],
          ['condition', '数值条件判定节点'],
          ['rejoin', '汇回主线节点'],
          ['ending', '独立结局终点']
        ])}
        ${field('节点标题', 'title', selectedNode.title || '', { placeholder: '例如：雨夜咖啡厅重逢' })}
        ${field('章节', 'chapter', selectedNode.chapter || '')}
        ${field('场景地点', 'scene', selectedNode.scene || '')}
        ${field('发言角色', 'speaker', selectedNode.speaker || '旁白')}
        ${field('情绪标签', 'mood', selectedNode.mood || '', { placeholder: '如：微笑、紧张' })}
      </div>
      ${selectedNode.nodeKind === 'condition' ? `
        <div class="form-grid">
          ${field('判定数值名', 'conditionFlag', selectedNode.condition?.flag || '', { placeholder: '例如：千绘莉好感' })}
          ${select('比较方式', 'conditionOp', selectedNode.condition?.op || '>=', TIMELINE_OPERATORS.map(op => [op, E(op)]))}
          ${field('判定阈值', 'conditionValue', selectedNode.condition?.value ?? 1, { type: 'number', step: 'any' })}
          ${select('满足条件时', 'trueNodeId', conditionLinks.trueNodeId, targets)}
          ${select('不满足条件时', 'falseNodeId', conditionLinks.falseNodeId, targets)}
        </div>
      ` : ''}
      ${selectedNode.nodeKind === 'rejoin' ? `
        ${select('汇回节点', 'rejoinTargetId', selectedNode.rejoinTargetId || '', targets)}
      ` : ''}
      ${isCustom ? select('背景图片', 'bg', selectedNode.bg || '', [
        ['', '沿用上一幕 / 默认背景'],
        ...S.assets.filter(a => a.kind !== 'portrait').map(a => [a.data, `素材 · ${a.name}`]),
        ...S.gallery.map(g => [g.data, `CG · ${g.scene}`]),
        ...libraryRows().filter(r => isImageRole(r.roles[0])).slice(0, 80).map(r => [r.ref, `${r.game.manifest.title} · ${r.name}`])
      ]) : ''}
      ${field(selectedNode.nodeKind === 'condition' ? '节点备注' : '剧情正文 / 台词', 'text', selectedNode.text || '', { textarea: true, rows: 3 })}
      ${field('进入节点时调整数值', 'flagsDelta', formatTimelineDeltas(selectedNode.flagsDelta), { textarea: true, rows: 2, placeholder: '每行一项，例如 好感=2' })}
      ${selectedNode.nodeKind === 'ending' ? field('结局名称', 'endingTitle', selectedNode.endingTitle || '') : ''}
      ${!['condition', 'rejoin', 'ending'].includes(selectedNode.nodeKind) ? select('下一节点', 'nextNodeId', selectedNode.nextNodeId || '', targets) : ''}
      ${!['condition', 'rejoin', 'ending'].includes(selectedNode.nodeKind) && (selectedNode.nodeKind === 'choice' || selectedNode.choices?.length) ? `
        <div class="variant-section">
          <div class="variant-section-head">
            <strong>分支选项列表 (${selectedNode.choices.length})</strong>
            ${button('story-add-branch', '新增分支', 'plus', 'quiet compact', `data-node-id="${E(selectedNode.id)}"`)}
          </div>
          <div class="variant-list">
            ${selectedNode.choices.map((c, ci) => `
              <div class="variant-row">
                <div class="variant-fields">
                  <input type="text" name="choiceText_${ci}" value="${E(c.text)}" placeholder="选项文案" aria-label="选项文案" />
                  <select name="choiceTarget_${ci}" aria-label="指向目标节点">
                    ${targets.map(([id, label]) => `<option value="${E(id)}" ${c.targetNodeId === id ? 'selected' : ''}>${label}</option>`).join('')}
                  </select>
                  ${field('选项调整数值', `choiceEffects_${ci}`, formatTimelineDeltas(c.effects), { textarea: true, rows: 2, placeholder: '每行一项，例如 好感=2' })}
                </div>
                <div class="variant-row-actions">
                  ${iconButton('story-delete-choice', '移除该分支', 'trash', `data-node-id="${E(selectedNode.id)}" data-choice-index="${ci}"`, 'danger')}
                </div>
              </div>
            `).join('')}
          </div>
        </div>
      ` : ''}
      <div class="inline-actions">
        <button type="submit" class="btn primary compact">${I('check')}<span>保存节点</span></button>
        ${storyTimelineJumpButtonHtml(info)}
        ${!isCustom ? button('game-fork-target', '在此插入对话', 'plus', 'quiet compact', `data-game-id="${E(obj.id)}" data-node-id="${E(selectedNode.id)}"`) : ''}
      </div>
    </form>
  `;
}

function savesForEditingTarget(target, obj) {
  if (!target || !obj) return [];
  const isCustom = target.kind === 'story';
  return (S.saves || []).filter(save => isCustom
    ? (save.timelineState?.kind === 'story' ? save.timelineState.storyProjectId === obj.id : save.story?.storyProjectId === obj.id)
    : resolveSavePackage(save, S.games)?.id === obj.id);
}

function prepareImportedSave(rawSnapshot, state = S) {
  const resolvedGame = rawSnapshot.story?.gameId ? resolveSavePackage(rawSnapshot, state.games) : null;
  return scrubSavedModelKeys(resolvedGame ? rebindSavePackage(rawSnapshot, resolvedGame.id) : rawSnapshot);
}

function resolveCurrentTimelineData() {
  const target = findEditingStoryObj();
  if (!target || editingStoryTarget?.tab !== 'tree') return null;
  const isCustom = target.kind === 'story';
  const source = isCustom ? target.proj : target.game;
  const liveObj = stageTimelineSource(S, source, target.kind);
  const matchingSaves = savesForEditingTarget(target, liveObj);
  const obj = liveObj;
  const options = { kind: target.kind, playerName: S.story.player?.name || '' };
  const activeWf = getActiveTimelineWorkflow(obj, options);
  const ownStage = isCustom ? S.story.storyProjectId === obj.id : S.story.gameId === obj.id;
  const treeSrc = resolveTimelineRenderTree(obj, activeWf, { ...options, story: ownStage ? S.story : null });
  const layout = buildStoryTreeLayout(treeSrc.nodes, treeSrc.entryNodeId);
  const activeNodeId = isCustom
      ? (S.story.storyProjectId === obj.id ? (S.story.authoredNodeId || obj.currentNodeId) : obj.currentNodeId)
      : (S.story.gameId === obj.id && S.story.mode === 'hijack' && S.story.timelineId
        ? `fork:${S.story.timelineId}`
        : (S.story.gameId === obj.id ? (S.story.nodeId || obj.replay?.nodeId) : obj.replay?.nodeId));

  const edgeTarget = editingStoryTarget.selectedEdge;
  const selectedEdge = layout.edges.find(edge => edge.id === edgeTarget) || null;
  const selectedEdgeKey = selectedEdge?.id || '';

  let selectedId = '';
  if (!selectedEdge) {
    const rawSel = editingStoryTarget.selectedNodeId;
    if (rawSel === '') {
      selectedId = '';
    } else if (rawSel && treeSrc.nodes.some(n => n.id === rawSel)) {
      selectedId = rawSel;
    } else {
      selectedId = activeNodeId && treeSrc.nodes.some(n => n.id === activeNodeId) ? activeNodeId : treeSrc.entryNodeId;
    }
  }
  // Display aliases belong to the canvas. The editor must save the raw text.
  const selectedNode = selectedId ? (activeWf.nodes.find(n => n.id === selectedId) || treeSrc.nodes.find(n => n.id === selectedId) || null) : null;
  return { target, isCustom, obj, liveObj, matchingSaves, activeWf, treeSrc, layout, activeNodeId, selectedId, selectedNode, selectedEdge, selectedEdgeKey };
}

function selectTimelineItem(nodeId = '', edgeId = null) {
  if (!editingStoryTarget) return;
  editingStoryTarget.selectedNodeId = nodeId;
  editingStoryTarget.selectedEdge = edgeId;
  const info = resolveCurrentTimelineData();
  if (!info) return;
  const inspector = root.querySelector('#story-timeline-inspector');
  if (inspector) inspector.innerHTML = storyTimelineInspectorHtml(info);
  const jump = root.querySelector('#story-timeline-jump-wrap');
  if (jump) jump.innerHTML = storyTimelineJumpButtonHtml(info);
}

function preserveTimelineLayout(info) {
  const layout = activeTimelineCanvas?.getLayout();
  if (layout) info.activeWf.timelineLayout = layout;
}

async function applyTimelineBadgeColor(scope, color, picker) {
  const info = resolveCurrentTimelineData();
  if (!info) return;
  if (scope === 'timeline-workflow') {
    info.activeWf.defaultBadgeColor = color;
    activeTimelineCanvas?.updateDefaultBadgeColor(color);
  } else if (scope === 'timeline-node' && info.selectedNode) {
    const node = info.selectedNode;
    if (node.isFork || node.isForkEnding) {
      const timeline = info.obj.timelines?.find(item => item.id === node.timelineId);
      if (timeline) timeline[node.isForkEnding ? 'endingBadgeColor' : 'badgeColor'] = color;
    } else {
      const workflowNode = info.activeWf.nodes.find(item => item.id === node.id);
      if (workflowNode) workflowNode.badgeColor = color;
      if (info.isCustom) syncActiveTimelineToStoryProject(info.obj, info.activeWf);
    }
    const field = root.querySelector('#story-node-form [name="badgeColor"]');
    if (field) field.value = color;
    activeTimelineCanvas?.updateNodeBadgeColor(node.id, color);
  } else return;
  for (const swatch of picker.querySelectorAll('.rf-color-swatch')) {
    swatch.classList.toggle('is-active', swatch.dataset.pickBadgeColor === color);
  }
  picker.querySelector('.rf-color-input').value = color || S.theme.accent;
  await save();
}

async function disconnectTimelineEdge(edgeId) {
  if (busy) return;
  const info = resolveCurrentTimelineData();
  if (!info) return;
  const edge = info.layout.edges.find(item => item.id === edgeId);
  if (!edge || edge.kind === 'generated') return;
  if (!disconnectStoryNodes(info.activeWf, edge.fromId, edge.toId, edge)) return;
  preserveTimelineLayout(info);
  if (info.isCustom) syncActiveTimelineToStoryProject(info.obj, info.activeWf);
  editingStoryTarget.selectedEdge = null;
  activeTimelineCanvas?.setSelectedEdge('');
  const saved = await save();
  render();
  if (saved) toast('已断开节点连线');
}

function deleteGameBranch(g, tlId) {
  if (!g || !tlId) return;
  const targetTl = (g.timelines || []).find(t => t.id === tlId);
  if (!targetTl) return;
  return confirmAction({
    title: '删除分支线',
    message: `确定删除 AI 分支「${targetTl.name}」吗？`,
    confirmLabel: '确认删除',
    onConfirm: async () => {
      g.timelines = (g.timelines || []).filter(t => t.id !== tlId);
      if (S.story.gameId === g.id && S.story.timelineId === tlId) {
        openGameTimeline(S, g, '');
        await refreshGameMedia();
      }
      await save();
      if (editingStoryTarget?.kind === 'game' && editingStoryTarget.id === g.id && editingStoryTarget.selectedNodeId === `fork:${tlId}`) {
        editingStoryTarget.selectedNodeId = '';
      }
      render();
      toast(`已删除分支「${targetTl.name}」`);
    }
  });
}

async function deleteTimelineNode(nodeId) {
  if (busy) return;
  const info = resolveCurrentTimelineData();
  if (!info) return;
  const node = info.treeSrc.nodes.find(n => n.id === nodeId);
  if (node?.isHistoryTurn || node?.isForkEnding) {
    const { obj, isCustom } = info;
    const ownStage = isCustom ? S.story.storyProjectId === obj.id : S.story.gameId === obj.id;
    const branchId = node.historyBranchId || node.timelineId;
    const session = branchId
      ? (ownStage && S.story.timelineId === branchId && S.story.mode === 'hijack'
        ? S.story : obj.timelines?.find(t => t.id === branchId)?.story)
      : (ownStage ? S.story : obj.snapshot?.story);
    return confirmAction({
      title: node.isForkEnding ? '删除结局节点' : '删除剧情记录节点',
      message: node.isForkEnding ? '分支将恢复为未完结状态，保留结局条件和已解锁记录。'
        : '从时间轴删除这一轮节点并自动接续前后节点。保留对话和舞台记忆。',
      confirmLabel: '确认删除',
      onConfirm: async () => {
        if (!deleteGeneratedNode(session, node)) return toast('节点已变化，请重新选择', true);
        preserveTimelineLayout(info);
        if (info.activeWf.timelineLayout?.positions) delete info.activeWf.timelineLayout.positions[nodeId];
        editingStoryTarget.selectedNodeId = '';
        editingStoryTarget.selectedEdge = null;
        const saved = await save();
        render();
        if (saved) toast('节点已删除');
      }
    });
  }
  if (node?.isFork) return deleteGameBranch(info.obj, node.timelineId);
  const nodes = info.activeWf.nodes;
  if (nodes.length < 2 || nodeId === info.activeWf.entryNodeId || !nodes.some(item => item.id === nodeId)) return;
  const retained = retainPlayingWorkflow(S, info.obj, info.activeWf, info.target.kind);
  if (!deleteStoryNode(info.activeWf, nodeId)) return;
  preserveTimelineLayout(info);
  if (info.activeWf.timelineLayout?.positions) delete info.activeWf.timelineLayout.positions[nodeId];
  if (info.isCustom) syncActiveTimelineToStoryProject(info.obj, info.activeWf);
  editingStoryTarget.selectedNodeId = info.activeWf.entryNodeId;
  editingStoryTarget.selectedEdge = null;
  const saved = await save();
  render();
  root.querySelector('#story-timeline-host .rf-canvas-shell')?.focus({ preventScroll: true });
  if (saved) toast(retained ? '节点已删除，当前进度仍可继续' : '节点已删除');
}

function timelineNodeDirectory(layout) {
  const nodes = layout.items.map(item => item.node);
  const chapterOf = node => node.chapter || '未分章';
  const chapters = [...new Set(nodes.map(chapterOf))];
  showModal('节点目录', `
    <div class="form-grid">
      ${field('查找节点', 'timelineQuery', '', { type: 'search', placeholder: '节点名、编号、角色或台词' })}
      ${select('章节', 'timelineChapter', '', [['', '全部章节'], ...chapters.map(chapter => [chapter, E(chapter)])])}
    </div>
    <div id="timeline-directory-results" class="timeline-directory-results"></div>
    <div id="timeline-directory-pages" class="inline-actions"></div>
  `, true);
  const search = modal.querySelector('[name="timelineQuery"]');
  const chapter = modal.querySelector('[name="timelineChapter"]');
  const results = modal.querySelector('#timeline-directory-results');
  const pages = modal.querySelector('#timeline-directory-pages');
  let page = 0;
  const renderRows = () => {
    const query = search.value.trim().toLocaleLowerCase();
    const matching = nodes.filter(node => (!chapter.value || chapterOf(node) === chapter.value)
      && (!query || [node.id, node.title, node.sceneTitle, node.speaker, node.text].some(value => value?.toLocaleLowerCase().includes(query))));
    const count = Math.max(1, Math.ceil(matching.length / 24));
    results.innerHTML = matching.slice(page * 24, (page + 1) * 24).map(node => `
      <div class="timeline-directory-row">
        <div><strong>${E(node.title || node.sceneTitle || node.chapter || node.id)}</strong>
          <small>${E([chapterOf(node), node.speaker, (node.text || '').slice(0, 66)].filter(Boolean).join(' · '))}</small>
        </div>
        ${button('timeline-focus-node', '定位', null, 'quiet compact', `data-node-id="${E(node.id)}"`)}
      </div>`).join('') || '<p class="muted">没有找到节点。</p>';
    pages.innerHTML = count > 1 ? `
      <button type="button" class="btn quiet compact" data-page="-1" ${page === 0 ? 'disabled' : ''}>上一页</button>
      <small>${page + 1} / ${count} 页 · ${matching.length} 个节点</small>
      <button type="button" class="btn quiet compact" data-page="1" ${page + 1 >= count ? 'disabled' : ''}>下一页</button>` : '';
  };
  const reset = () => { page = 0; renderRows(); };
  search.addEventListener('input', reset);
  chapter.addEventListener('change', reset);
  pages.addEventListener('click', event => {
    const step = event.target.closest('[data-page]');
    if (step) { page += Number(step.dataset.page); renderRows(); }
  });
  renderRows();
}

function mountStoryTimelineIfNeeded() {
  const host = root.querySelector('#story-timeline-host');
  if (!host || view !== 'stories') return;
  const info = resolveCurrentTimelineData();
  if (!info) return;
  activeTimelineCanvas?.destroy();
  activeTimelineCanvas = mountStoryTimelineCanvas(host, {
    layout: info.layout,
    selectedId: info.selectedId,
    selectedEdgeKey: info.selectedEdgeKey,
    activeNodeId: info.activeNodeId,
    kind: info.target.kind,
    defaultBadgeColor: info.activeWf?.defaultBadgeColor || '',
    savedLayout: info.activeWf?.timelineLayout || info.obj.timelineLayout || null,
    onSelectNode: nodeId => selectTimelineItem(nodeId),
    onSelectEdge: edge => selectTimelineItem('', edge.id),
    onClearSelection: () => selectTimelineItem(),
    onLayoutChange: layoutState => {
      const workflow = info.liveObj.timelineWorkflows.find(item => item.id === info.activeWf.id);
      if (!workflow) return;
      workflow.timelineLayout = layoutState;
      info.liveObj.timelineLayout = layoutState;
      scheduleWorkflowSave();
    },
    onAddNode: async (nodeKind, currentSelectedId) => {
      const current = resolveCurrentTimelineData();
      if (busy || !current) return;
      const parentId = currentSelectedId || current.selectedId || current.activeWf.entryNodeId;
      const added = addStoryChildNode(current.activeWf, parentId, { nodeKind });
      if (added) {
        if (current.isCustom) syncActiveTimelineToStoryProject(current.obj, current.activeWf);
        editingStoryTarget.selectedNodeId = added.id;
        editingStoryTarget.selectedEdge = null;
        await save();
        render();
        toast(`已添加「${added.title || '新节点'}」`);
      }
    },
    onConnectNodes: async (sourceId, targetId) => {
      const current = resolveCurrentTimelineData();
      if (busy || !current) return;
      const res = connectStoryNodes(current.activeWf, sourceId, targetId);
      if (!res.ok) {
        if (res.reason) toast(res.reason, true);
        return;
      }
      preserveTimelineLayout(current);
      if (current.isCustom) syncActiveTimelineToStoryProject(current.obj, current.activeWf);
      const saved = await save();
      render();
      if (saved) toast('已连接时间轴节点');
    },
    onDisconnectNodes: edge => disconnectTimelineEdge(edge?.id),
    onDeleteNode: deleteTimelineNode
  });
}

function storyEditorView() {
  const target = findEditingStoryObj();
  if (!target) { editingStoryTarget = null; return storiesView(); }
  const isCustom = target.kind === 'story';
  const obj = isCustom ? target.proj : target.game;
  const tab = editingStoryTarget.tab || 'config';
  const title = isCustom ? obj.title : obj.manifest.title;
  const cover = isCustom ? obj.cover : obj.manifest.cover;
  const worldId = isCustom ? obj.worldId : (obj.lore?.world?.id || '');
  const charIds = new Set(isCustom ? resolveProjectCharacters(obj, S.characterLibrary).map(characterItemKey) : []);
  const flags = isCustom ? (obj.initialFlags || {}) : (obj.lore?.world?.initialFlags || {});
  const aiFlags = isCustom ? (obj.aiFlags || {}) : (obj.lore?.world?.aiFlags || {});
  const endings = isCustom ? (obj.endings || []) : (obj.lore?.world?.endings || []);
  const flagEntries = Object.entries(flags);

  let treePanelHtml = '';
  if (tab === 'tree') {
    const info = resolveCurrentTimelineData();
    const { activeWf, treeSrc, matchingSaves } = info;
    const loadedId = (isCustom ? S.story.storyProjectId === info.obj.id : S.story.gameId === info.obj.id)
      ? S.story.loadedSaveId : '';
    const tlList = info.obj.timelineWorkflows || [];
    S.settings.timelinePresets = Array.isArray(S.settings.timelinePresets)
      ? S.settings.timelinePresets.map(normalizeTimelinePreset).filter(Boolean)
      : [];
    const tlPresets = S.settings.timelinePresets;
    treePanelHtml = `
      <div class="rf-studio story-rf-studio">
        <div class="rf-studio-bar">
          <div class="rf-studio-bar-left">
            <div class="rf-wf-picker">
              <select class="rf-wf-select" data-tl-control="select-workflow" aria-label="选择故事时间轴工作流">
                ${tlList.map(item => `<option value="${E(item.id)}" ${item.id === activeWf.id ? 'selected' : ''}>${E(item.isDefault ? item.name : `[自定义] ${item.name}`)}</option>`).join('')}
              </select>
              <span class="rf-binding-pill ${activeWf.isDefault ? 'is-global' : 'is-custom'}">${activeWf.isDefault ? '默认流程' : '自定义'}</span>
            </div>
            ${matchingSaves.length ? `
              <div class="rf-wf-picker">
                <select class="rf-wf-select" data-tl-control="select-save-timeline" aria-label="在舞台和时间轴中读取存档">
                  <option value="" disabled ${loadedId && matchingSaves.some(item => item.id === loadedId) ? '' : 'selected'}>当前舞台</option>
                  ${matchingSaves.map(item => `<option value="${E(item.id)}" ${loadedId === item.id ? 'selected' : ''}>${E(item.label || '未命名存档')}${item.at ? ` · ${formatTime(item.at)}` : ''}</option>`).join('')}
                </select>
              </div>
            ` : ''}
            <span class="chip">${treeSrc.nodes.length}${treeSrc.summarized ? ` / ${treeSrc.totalNodes} 幕` : ' 节点'}</span>
            ${!isCustom && info.obj.timelines?.length ? `<span class="chip">AI 分支 ${info.obj.timelines.length}</span>` : ''}
          </div>
          <div class="rf-studio-bar-actions">
            ${button('timeline-directory', '节点目录', 'search', 'quiet compact')}
              <button type="button" class="btn quiet compact" data-action="story-tl-new">+ 新建</button>
              <button type="button" class="btn quiet compact" data-action="story-tl-rename">重命名</button>
              <button type="button" class="btn quiet compact" data-action="story-tl-duplicate">复制</button>
              ${!activeWf.isDefault ? `<button type="button" class="btn quiet compact danger-text" data-action="story-tl-delete">删除</button>` : ''}
              <div class="rf-preset-wrap">
                <button type="button" class="btn quiet compact" data-action="story-timeline-toggle-presets">预设 ▾</button>
                ${timelinePresetMenuOpen ? `
                  <div class="rf-preset-menu">
                    <button type="button" class="rf-preset-item rf-preset-save" data-action="story-timeline-save-preset">+ 将当前时间轴保存为预设</button>
                    <button type="button" class="rf-preset-item rf-preset-reset" data-action="story-timeline-reset-default">${I('refresh')}<span>恢复默认流程（默认预设）</span></button>
                    ${tlPresets.length ? tlPresets.map(p => `
                      <div class="rf-preset-row">
                        <button type="button" class="rf-preset-item" data-action="story-timeline-apply-preset" data-preset-id="${E(p.id)}">${E(p.name)}</button>
                        <button type="button" class="rf-preset-del" data-action="story-timeline-delete-preset" data-preset-id="${E(p.id)}" title="删除预设" aria-label="删除预设 ${E(p.name)}">${I('trash')}</button>
                      </div>
                    `).join('') : '<div class="rf-preset-empty">暂无自定义预设，编排时间轴后点击上方保存</div>'}
                  </div>
                ` : ''}
              </div>
              ${!isCustom && S.story.gameId === info.obj.id && S.story.mode === 'hijack'
                ? button('game-switch', '返回原作线', 'back', 'quiet compact', `data-game-id="${E(info.obj.id)}"`)
                : ''}
            <span id="story-timeline-jump-wrap">${storyTimelineJumpButtonHtml(info)}</span>
          </div>
        </div>
        <div class="rf-studio-body">
          <div id="story-timeline-host" class="story-rf-host"></div>
          <aside id="story-timeline-inspector" class="rf-inspector panel">${storyTimelineInspectorHtml(info)}</aside>
        </div>
      </div>
    `;
  }

  return `
    <div class="editor-top-bar">
      ${button('story-editor-back', '返回故事库', 'back', 'quiet compact')}
      <h2>${E(title)}</h2>
      <div class="inline-actions" style="margin-top:0">
        ${button('story-start-fresh', '从头开始', 'play', 'quiet compact', `data-kind="${target.kind}" data-id="${E(obj.id)}"`)}
        ${button('story-continue', '继续故事', 'play', 'primary compact', `data-kind="${target.kind}" data-id="${E(obj.id)}"`)}
      </div>
    </div>
    <nav class="settings-tabs" role="tablist">
      ${[['config', '基础与配置'], ['tree', '时间轴与剧本走向'], ['endings', '数值与结局条件']].map(([id, lbl]) => `
        <button type="button" role="tab" aria-selected="${tab === id}" class="${tab === id ? 'active' : ''}" data-action="story-editor-tab" data-tab="${id}">${lbl}</button>
      `).join('')}
    </nav>
    ${tab === 'config' ? `
      <form id="story-config-form" class="settings-form panel" data-kind="${target.kind}" data-id="${E(obj.id)}">
        <div class="story-cover-editor">
          <div class="story-cover-preview">${renderCoverBox(cover, title, isCustom ? null : obj)}</div>
          <div class="story-cover-actions">
            <strong>故事封面（可自定义）</strong>
            <div class="inline-actions" style="margin-top:6px">
              ${button('upload-story-cover', '上传封面', 'upload', 'quiet compact')}
              ${button('pick-story-cover', '从素材库选取', 'image', 'quiet compact')}
              ${cover ? button('clear-story-cover', '清除封面', 'unlink', 'quiet compact danger-text') : ''}
            </div>
          </div>
        </div>
        <input type="hidden" name="cover" value="${E(cover || '')}" />
        <div class="form-grid">
          ${field('故事名称', 'title', title, { required: true })}
          ${isCustom ? select('叙事模式', 'mode', obj.mode || 'demo', [['demo', '本地演示 / 剧本演绎'], ['live', '真实 AI 续写']]) : field('引擎格式', 'engineView', ENGINE_LABELS[obj.manifest?.engine] || obj.manifest?.engine || '标准包', { placeholder: '' })}
        </div>
        ${isCustom ? `
          <div class="form-grid">
            ${field('初始章节', 'chapter', obj.chapter || '序章')}
            ${field('开场场景', 'scene', obj.scene || '')}
          </div>
          ${field('故事简介', 'summary', obj.summary || '', { textarea: true, rows: 3 })}
          <div class="form-grid">
            ${select('绑定世界书（纯世界观与势力）', 'worldId', worldId || '', [
              ['', '不使用外部世界书（仅自由叙事）'],
              ...(S.worldLibrary || []).map(w => [w.id, E(w.name)])
            ])}
            ${select('绑定主角（用户卡）', 'userCardId', obj.userCardId || '', [
              ['', '跟随当前全局用户卡'],
              ...(S.userCards || []).map(u => [u.id, E(u.name)])
            ])}
          </div>
          <div class="field">
            <span>绑定登场角色（从角色库选取，共 ${S.characterLibrary.length} 位）</span>
            ${S.characterLibrary.length ? `
              <div class="char-bind-grid">
                ${S.characterLibrary.map(c => `
                  <label class="char-bind-chip">
                    <input type="checkbox" name="characterIds" value="${E(characterItemKey(c))}" ${charIds.has(characterItemKey(c)) ? 'checked' : ''} />
                    <span>${E(c.name)} · ${E(characterPackName(c))}</span>
                  </label>
                `).join('')}
              </div>
            ` : '<small class="muted">角色库暂无角色，可前往「角色库」创建或导入后再来绑定。</small>'}
          </div>
        ` : ''}
        <div class="modal-actions">
          <button type="submit" class="btn primary">${I('check')}<span>保存故事配置</span></button>
        </div>
      </form>
    ` : ''}
    ${tab === 'tree' ? treePanelHtml : ''}
    ${tab === 'endings' ? `
      <div class="panel story-ai-rules-bar">
        <label class="switch-row">
          <span>允许 AI 根据对话与剧情动态新增数值与结局条件<small>开启后，AI 在主角对话或剧情推进出现新关系、约定、线索或路线时，会自动补充合理的数值与结局条件并同步至此</small></span>
          <input type="checkbox" role="switch" data-setting="allowAiDynamicRules" ${S.settings.allowAiDynamicRules !== false ? 'checked' : ''} />
        </label>
      </div>
      <div class="world-columns">
        <section class="panel" style="padding:18px">
          ${sectionHeader('故事数值', flagEntries.length)}
          ${flagEntries.length ? `
            <div class="flag-edit-grid">
              ${flagEntries.map(([k, val]) => {
                const label = storyFlagLabel(k);
                const aiMeta = aiFlags?.[k];
                const titleParts = [];
                if (label !== k) titleParts.push(`原标识：${k}`);
                if (aiMeta?.reason) titleParts.push(`AI 新增原因：${aiMeta.reason}`);
                return `
                <div class="flag-edit-row">
                  <div class="flag-edit-name" title="${E(titleParts.join(' · ') || k)}">
                    <div class="flag-edit-title"><strong>${E(label)}</strong>${aiMeta ? '<span class="ai-rule-badge">AI 新增</span>' : ''}</div>
                    <small>初始值：${val}</small>
                  </div>
                  <input type="number" step="1" value="${val}" data-story-flag="${E(k)}" aria-label="${E(label)} 初始值" />
                  ${iconButton('delete-story-flag', `删除数值 ${E(label)}`, 'trash', `data-flag="${E(k)}"`, 'danger')}
                </div>
              `;
              }).join('')}
            </div>
          ` : '<p class="muted" style="margin:8px 0 12px">暂无故事数值。添加后可用于记录角色好感、线索进度与多结局触发条件。</p>'}
          <form id="story-add-flag-form" class="add-flag-row">
            <input name="flagKey" placeholder="输入数值名称（如：信任度、千绘莉好感）" required />
            <label class="add-flag-val">
              <span>初始值</span>
              <input name="flagValue" type="number" step="1" value="0" aria-label="初始数值" required />
            </label>
            <button type="submit" class="btn quiet">${I('plus')}<span>添加数值</span></button>
          </form>
        </section>
        <section class="panel" style="padding:18px">
          ${sectionHeader('结局条件', endings.length, button('add-story-ending', '添加结局', 'plus', 'primary compact'))}
          ${endings.map((e, i) => `
            <article class="ending-rule" style="margin-bottom:10px">
              <span class="ending-no">${String(i + 1).padStart(2, '0')}</span>
              <div>
                <div class="ending-rule-head">
                  <h3>${E(e.title)}</h3>
                  <div class="entry-card-actions">
                    ${e.source === 'ai' ? '<span class="ai-rule-badge">AI 新增</span>' : ''}
                    <span class="ending-mode-pill">${e.mode === 'all' ? '需满足全部' : '满足任一'}</span>
                    ${iconButton('edit-story-ending', '编辑结局', 'edit', `data-index="${i}"`)}
                    ${iconButton('delete-story-ending', '删除结局', 'trash', `data-index="${i}"`, 'danger')}
                  </div>
                </div>
                <p>${E(e.description || '')}</p>
                <div class="condition-pill-row">
                  ${(e.conditions || []).map(c => `<span class="condition-pill">${E(storyFlagLabel(c.flag))} ${opLabel(c.op)} ${c.value}</span>`).join('')}
                </div>
              </div>
            </article>
          `).join('') || empty('暂无结局条件', '点击右上角「添加结局」配置多分支结局判定规则。')}
        </section>
      </div>
    ` : ''}
  `;
}

function storiesView() {
  if (editingStoryTarget) return storyEditorView();

  const customStories = S.stories || [];
  const importedGames = Object.values(S.games || {}).filter(g => !g.manifest?.assetOnly && !g.storyRemoved);
  const cards = [
    ...customStories.map(proj => ({
      key: `story:${proj.id}`,
      kind: 'story',
      id: proj.id,
      title: proj.title,
      cover: proj.cover,
      fallbackGame: null,
      active: isStoryActive() && S.story.storyProjectId === proj.id,
      meta: `${(proj.nodes || []).length} 节点 · ${(proj.characterIds || []).length} 角色 · ${(proj.endings || []).length} 结局`
    })),
    ...importedGames.map(g => ({
      key: `game:${g.id}`,
      kind: 'game',
      id: g.id,
      title: g.manifest.title,
      cover: g.manifest.cover,
      fallbackGame: g,
      active: isStoryActive() && S.story.gameId === g.id,
      meta: `${g.graph?.nodes?.filter(n => !n.internal)?.length || 0} 幕 · ${(g.lore?.characters || []).length} 角色 · ${(g.lore?.world?.endings || []).length} 结局`
    }))
  ];

  return `
    ${pageTitle('故事库', '',
      button('new-story', '新建', 'plus', 'primary')
      + button('game-workshop', '导入', 'upload', 'quiet')
      + button('toggle-stories-manage', storiesManageMode ? '完成' : '管理', 'settings', storiesManageMode ? 'primary' : 'quiet'))}
    ${storiesManageMode ? `
      <div class="manage-toolbar">
        <span>已选择 ${selectedStories.size} 项</span>
        <div class="inline-actions" style="margin-top:0">
          ${cards.length ? button('select-all-stories', '全选', 'check', 'quiet compact') : ''}
          ${cards.length ? button('delete-selected-stories', '删除所选', 'trash', 'quiet compact danger-text', selectedStories.size ? '' : 'disabled') : ''}
        </div>
      </div>
    ` : ''}
    ${cards.length ? `
      <div class="cover-card-grid">
        ${cards.map(card => `
          <article class="cover-card ${card.active ? 'is-active' : ''}">
            ${renderCoverBox(card.cover, card.title, card.fallbackGame,
              (card.active ? '<span class="cover-card-badge is-active">游玩中</span>' : '')
              + (storiesManageMode ? `<label class="cover-select-check"><input type="checkbox" data-select-story="${E(card.key)}" ${selectedStories.has(card.key) ? 'checked' : ''} aria-label="选择 ${E(card.title)}" /></label>` : ''))}
            <div class="cover-card-body">
              <h3>${E(card.title)}</h3>
              <small>${E(card.meta)}</small>
            </div>
            <div class="cover-card-actions cols-3">
              ${button('story-start-fresh', '从头开始', null, 'quiet compact', `data-kind="${card.kind}" data-id="${E(card.id)}"`)}
              ${button('story-continue', '继续故事', null, 'primary compact', `data-kind="${card.kind}" data-id="${E(card.id)}"`)}
              ${button('story-edit', '编辑', null, 'quiet compact', `data-kind="${card.kind}" data-id="${E(card.id)}"`)}
            </div>
          </article>
        `).join('')}
      </div>
    ` : empty('暂无故事', '', 'book')}
  `;
}

const unitLabel = id => S.worldUnits.find(item => item.id === id)?.name || id;
const namesFromText = value => uniqueLabels((value || '').split(/[,，、\r\n]+/));
const characterFolderKey = c => 'group:' + (c.group || '');
const legacyCharacterItemKey = c => 'character:' + c.id;
const sameCharacter = (a, b) => Boolean(a?.id && b?.id && characterItemKey(a) === characterItemKey(b));
const characterFolderId = card => itemFolder('characters', characterItemKey(card), characterFolderKey(card));
const libraryCardFor = card => S.characterLibrary.find(item => sameCharacter(item, card));
function characterPackName(card) {
  const linked = libraryCardFor(card) || card;
  const folder = libraryFolders('characters').find(item => item.id === characterFolderId(linked));
  return folder?.name || linked.group || S.games?.[linked.gameMediaId]?.manifest?.title || '未分类角色';
}
const assetItemKey = (kind, item) => `${kind}:${item.id}`;
function assignNewAsset(kind, item) {
  if (view !== 'assets') return;
  const category = kind === 'audio' ? 'audio' : assetNav.category === 'audio' ? '' : assetNav.category;
  if (assetNav.packId) item.packId = assetNav.packId;
  if (category) item.category = category;
  if (category === 'portrait' && kind === 'asset') item.kind = 'portrait';
  if (assetNav.folderId && category === assetNav.category) S.libraryLocations.assets[assetItemKey(kind, item)] = assetNav.folderId;
}

function customAssetPackModal() {
  showModal('新建素材包', `
    <form id="custom-pack-create-form">
      ${field('素材包名称', 'name', '', { required: true, maxlength: 80, placeholder: '例如：雨夜都市立绘合集' })}
      <div class="modal-actions">
        <button type="button" class="btn quiet" data-action="close-modal">取消</button>
        <button type="submit" class="btn primary">${I('check')}<span>创建素材包</span></button>
      </div>
      <p class="form-error" role="alert"></p>
    </form>
  `);
}

function assetSubfolderModal(folderId = '') {
  const category = assetNav.category || 'custom';
  const entries = collectNormalizedAssets(S, libraryRows());
  const existing = getAllFoldersInPack(S, entries, assetNav.packId, category).find(f => f.id === folderId);
  if (folderId && !existing) throw new Error('找不到该分类');
  showModal(existing ? '重命名子分类' : '新建子分类', `
    <form id="asset-subfolder-form" data-folder-id="${E(folderId)}" data-pack-id="${E(assetNav.packId)}" data-category="${E(category)}" data-parent-id="${E(assetNav.folderId || '')}">
      ${!assetNav.category && !existing ? select('上级分类', 'category', 'custom',
        ASSET_CATEGORIES.map(item => [item.id, E(assetCategoryLabel(S, assetNav.packId, item.id))])) : ''}
      ${field('分类名称', 'name', existing?.name || '', { required: true, maxlength: 60, placeholder: '例如：白银 / 表情差分 / 夜街背景' })}
      <div class="modal-actions">
        <button type="button" class="btn quiet" data-action="close-modal">取消</button>
        <button type="submit" class="btn primary">${I('check')}<span>保存分类</span></button>
      </div>
      <p class="form-error" role="alert"></p>
    </form>
  `);
}

function assetCategoryRenameModal(category = assetNav.category) {
  const { packId } = assetNav;
  showModal('重命名分类', `
    <form id="asset-category-form" data-pack-id="${E(packId)}" data-category="${E(category)}">
      ${field('分类名称', 'name', assetCategoryLabel(S, packId, category), { required: true, maxlength: 60 })}
      <div class="modal-actions">
        <button type="button" class="btn quiet" data-action="close-modal">取消</button>
        <button type="submit" class="btn primary">保存分类</button>
      </div>
      <p class="form-error" role="alert"></p>
    </form>`);
}

function moveAssetTreeModal() {
  const keys = [...librarySelection];
  if (!keys.length) return;
  const entries = collectNormalizedAssets(S, libraryRows());
  const folders = getAllFoldersInPack(S, entries, assetNav.packId);
  const catOptions = ASSET_CATEGORIES.map(c => [`cat:${c.id}`, `分类根目录：${E(assetCategoryLabel(S, assetNav.packId, c.id))}`]);
  const folderOptions = folders.filter(f => !f.virtual).map(f => [`folder:${f.id}`, `📁 ${E(f.name)}`]);
  showModal(`移动 ${keys.length} 项素材`, `
    <form id="asset-tree-move-form" data-keys="${E(JSON.stringify(keys))}" data-pack-id="${E(assetNav.packId)}">
      ${select('目标位置', 'destination', assetNav.folderId ? `folder:${assetNav.folderId}` : `cat:${assetNav.category || 'custom'}`, [
        ...catOptions,
        ...folderOptions
      ])}
      <div class="modal-actions">
        <button type="button" class="btn quiet" data-action="close-modal">取消</button>
        <button type="submit" class="btn primary">${I('check')}<span>移动到此分类</span></button>
      </div>
      <p class="form-error" role="alert"></p>
    </form>
  `);
}

function openAssetImportChooserModal() {
  showModal('导入素材', `
    <div class="export-format-grid">
      <button type="button" class="export-format-btn primary-pick" data-action="assets-import-image">
        <strong>导入图片（背景 / 立绘）</strong>
        <small>支持 PNG、JPG、WebP、GIF、APNG、AVIF、BMP、TGA、DDS 和 PSD / PSB 合成图</small>
      </button>
      <button type="button" class="export-format-btn" data-action="assets-import-portrait">
        <strong>动态立绘</strong>
        <small>从 PSB、psb.noa、PIMG 或 Live2D 模型选择动作并预览</small>
      </button>
      <button type="button" class="export-format-btn" data-action="assets-import-audio">
        <strong>导入音频（BGM / 音效 / 语音）</strong>
        <small>支持 MP3 / OGG / WAV / M4A 等本机支持格式</small>
      </button>
      <button type="button" class="export-format-btn" data-action="game-workshop">
        <strong>导入或解包整部作品包</strong>
        <small>支持 .zip / XP3 / ARC / PFS 等归档一键解包与分类</small>
      </button>
    </div>
  `);
}

function mountCoverPickerPanel(container, { allCandidates, onPick, onCancel = null, clearOnRender = true, categoryLabel = '封面素材分类' }) {
  const packMap = new Map();
  const catCounts = { all: allCandidates.length, bg: 0, cg: 0, portrait: 0, custom: 0, other: 0 };
  for (const item of allCandidates) {
    if (!packMap.has(item.packId)) packMap.set(item.packId, { id: item.packId, title: item.packTitle, count: 0 });
    packMap.get(item.packId).count += 1;
    if (Object.hasOwn(catCounts, item.category)) catCounts[item.category] += 1;
    else catCounts.other += 1;
  }
  const packs = [...packMap.values()];
  const categoryDefs = [
    ['all', '全部'],
    ['bg', '场景背景'],
    ['cg', '事件 CG'],
    ['portrait', '角色立绘'],
    ['custom', '本地素材'],
    ['other', '其他图片']
  ].filter(([key]) => key === 'all' || catCounts[key] > 0);

  let category = 'all';
  let packId = 'all';
  let query = '';
  let page = 0;
  const pageSize = 48;
  const localUrls = new Set();

  const cleanupLocalUrls = () => {
    for (const u of localUrls) URL.revokeObjectURL(u);
    localUrls.clear();
  };

  container.innerHTML = `
    ${onCancel ? `
      <div class="cover-picker-inline-head">
        <strong>从素材库选择卡片封面</strong>
        <button type="button" class="btn quiet compact" data-cover-cancel>${I('back')}<span>返回角色编辑</span></button>
      </div>
    ` : ''}
    <div class="cover-picker-controls">
      <div class="cover-picker-toolbar">
        <div class="cover-picker-tabs" role="tablist" aria-label="${E(categoryLabel)}">
          ${categoryDefs.map(([key, label]) => `
            <button type="button" class="cover-picker-tab ${key === 'all' ? 'active' : ''}" data-cover-cat="${key}">${E(label)} (${catCounts[key]})</button>
          `).join('')}
        </div>
        <div class="cover-picker-filters">
          ${packs.length > 1 ? `
            <select id="cover-picker-pack" aria-label="筛选作品或来源">
              <option value="all">全部来源 (${allCandidates.length})</option>
              ${packs.map(p => `<option value="${E(p.id)}">${E(p.title)} (${p.count})</option>`).join('')}
            </select>
          ` : ''}
          <input id="cover-picker-search" type="search" placeholder="按文件名、角色或作品搜索…" aria-label="搜索封面图片" />
        </div>
      </div>
      <div class="cover-picker-meta" id="cover-picker-meta"></div>
    </div>
    <div class="asset-picker-grid" id="cover-picker-grid"></div>
    <div class="cover-picker-pager" id="cover-picker-pager"></div>
  `;

  const gridEl = container.querySelector('#cover-picker-grid');
  const metaEl = container.querySelector('#cover-picker-meta');
  const pagerEl = container.querySelector('#cover-picker-pager');
  const searchEl = container.querySelector('#cover-picker-search');
  const packEl = container.querySelector('#cover-picker-pack');
  let pageItems = [];

  const loadGridImages = () => {
    if (clearOnRender) {
      loadModalLibraryImages(gridEl);
      return;
    }
    for (const el of gridEl.querySelectorAll('[data-library-image]')) {
      const ref = el.dataset.libraryImage;
      loadLibraryUrl(ref).then(url => {
        if (!url) return;
        if (!el.isConnected || !modal.open) { URL.revokeObjectURL(url); return; }
        el.src = url;
        localUrls.add(url);
      }).catch(() => {});
    }
  };

  const renderPage = () => {
    const filtered = filterCoverPickerCandidates(allCandidates, { category, packId, query });
    const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
    if (page >= totalPages) page = totalPages - 1;
    if (page < 0) page = 0;
    pageItems = filtered.slice(page * pageSize, (page + 1) * pageSize);

    for (const tab of container.querySelectorAll('[data-cover-cat]')) {
      tab.classList.toggle('active', tab.dataset.coverCat === category);
    }
    metaEl.textContent = filtered.length
      ? `共 ${filtered.length} 张图片${totalPages > 1 ? ` · 第 ${page + 1} / ${totalPages} 页` : ''}`
      : '未找到符合条件的图片';

    if (clearOnRender) clearModalUrls();
    else cleanupLocalUrls();

    gridEl.innerHTML = pageItems.length ? pageItems.map((item, idx) => `
      <button type="button" class="panel pick-cover-tile" data-pick-cover-idx="${idx}" title="${E(item.tooltip)}">
        <div class="cover-card-media pick-cover-media">
          ${parseMediaReference(item.val)
            ? `<img data-library-image="${E(item.val)}" alt="${E(item.label)}" style="object-position:${item.category === 'portrait' ? 'top center' : 'center'}">`
            : `<img src="${E(safeImage(item.val))}" alt="${E(item.label)}" style="object-position:${item.category === 'portrait' ? 'top center' : 'center'}">`}
        </div>
        <small>${E(item.label)}</small>
      </button>
    `).join('') : '<p class="muted" style="grid-column:1/-1;padding:24px 0;text-align:center">暂无匹配图片，请切换分类或清空搜索词。</p>';
    loadGridImages();
    gridEl.scrollTop = 0;

    pagerEl.innerHTML = totalPages > 1 ? `
      <button type="button" class="btn quiet compact" data-cover-page="prev" ${page <= 0 ? 'disabled' : ''}>上一页</button>
      <span class="muted">第 ${page + 1} / ${totalPages} 页</span>
      <button type="button" class="btn quiet compact" data-cover-page="next" ${page >= totalPages - 1 ? 'disabled' : ''}>下一页</button>
    ` : '';
  };

  container.querySelector('.cover-picker-tabs')?.addEventListener('click', ev => {
    const btn = ev.target.closest('[data-cover-cat]');
    if (!btn) return;
    category = btn.dataset.coverCat || 'all';
    page = 0;
    renderPage();
  });
  packEl?.addEventListener('change', () => {
    packId = packEl.value || 'all';
    page = 0;
    renderPage();
  });
  searchEl?.addEventListener('input', () => {
    query = searchEl.value || '';
    page = 0;
    renderPage();
  });
  pagerEl.addEventListener('click', ev => {
    const btn = ev.target.closest('[data-cover-page]');
    if (!btn || btn.disabled) return;
    page += btn.dataset.coverPage === 'prev' ? -1 : 1;
    renderPage();
  });
  container.querySelector('[data-cover-cancel]')?.addEventListener('click', () => {
    cleanupLocalUrls();
    onCancel?.();
  });
  gridEl.addEventListener('click', ev => {
    const tile = ev.target.closest('[data-pick-cover-idx]');
    if (!tile) return;
    const chosen = pageItems[Number(tile.dataset.pickCoverIdx)];
    cleanupLocalUrls();
    if (chosen) onPick(chosen.val, chosen);
  });

  renderPage();
}

function pickCoverFromAssetsModal(onPicked) {
  const allCandidates = collectCoverPickerCandidates(S, libraryRows());
  if (!allCandidates.length) {
    toast('素材库暂无可用图片，请先上传或导入素材', true);
    return;
  }
  showModal('从素材库选择封面', '<div id="cover-picker-host"></div>', true);
  mountCoverPickerPanel(modal.querySelector('#cover-picker-host'), {
    allCandidates,
    clearOnRender: true,
    onPick: val => {
      modal.close();
      onPicked(val);
    }
  });
}

async function launchCustomStory(proj, { fresh = true, startNodeId = '', workflow = null } = {}) {
  if (!proj) return;
  if (busy) throw new Error('剧情生成中，请先等待完成或停止生成');
  const staged = activeStageTimeline(S);
  const useSnapshot = Boolean(workflow && staged?.storyProjectId === proj.id);
  const savedStage = activeStageSnapshot(S);
  const savedPlayer = useSnapshot ? clone(S.story.player) : null;
  const savedLabel = S.story.loadedSaveLabel;
  const { world, characters } = useSnapshot ? { world: S.world, characters: S.characters } : resolveStoryWorkspaceConfig(proj, S);
  // Opening a saved frame or following an authored node is entirely local.
  // Resolve credentials only when a turn actually requires generation.
  stopAuto();
  stopSpeech();
  finishTyping();

  if (!fresh && proj.snapshot?.story) {
    if (S.story.storyProjectId !== proj.id || !isStoryActive()) await restoreWorkspaceSave(proj.snapshot);
    else await save();
    view = 'play';
    render(true);
    syncStageAudio();
    return;
  }

  const targetId = startNodeId || workflow?.entryNodeId || proj.entryNodeId;
  const nodes = workflow?.nodes || proj.nodes || [];
  const node = nodes.find(n => n.id === targetId) || (!startNodeId && nodes[0]);
  if (!node) throw new Error('该故事尚无开篇节点');
  const userCard = proj.userCardId ? S.userCards?.find(u => u.id === proj.userCardId) : null;
  if (userCard) S.activeUserCardId = userCard.id;
  const player = savedPlayer || activePlayerInfo();

  const choices = (node.choices || []).map((c, idx) => ({
    text: c.text,
    delta: c.delta || {},
    targetNodeId: c.targetNodeId || '',
    choiceIndex: idx
  }));

  resetStorySession({
    world: {
      ...validateWorld(clone(world)),
      ...(!useSnapshot && { name: proj.title, background: proj.summary || world.background,
        initialFlags: clone(proj.initialFlags || {}), aiFlags: clone(proj.aiFlags || {}), endings: clone(proj.endings || []) })
    },
    characters: characters.map(c => validateCharacter(clone(c))),
    title: proj.title,
    backgroundDesc: (useSnapshot ? world.background : proj.summary || world.background) || proj.title,
    bg: node.bg || proj.cover || '',
    player,
    scene: node.scene || proj.scene || proj.title,
    chapter: node.chapter || proj.chapter || '序章',
    line: {
      speaker: node.speaker || '旁白',
      text: node.text || proj.summary || '',
      mood: node.mood || ''
    },
    choices,
    storyProjectId: proj.id,
    authoredNodeId: node.id
  });
  if (useSnapshot) {
    S.stageTimeline = staged;
    S.stageSnapshot = savedStage;
    Object.assign(S.story, { loadedSaveId: staged.saveId, loadedSaveLabel: savedLabel });
  }
  S.worldUnits = clone(S.world.factions || []);
  if (node.isEnding) {
    S.story.endingId = node.id;
    S.story.endingTitle = node.endingTitle || node.title || '故事完结';
  }
  const authored = workflow || (proj.nodes.length > 1 || node.nodeKind !== 'dialogue'
    ? getActiveTimelineWorkflow(proj, { kind: 'story' }) : null);
  if (authored) {
    S.story.endingId = null;
    beginTimelineRun(S, authored, null, node.id);
  }
  stageReplyOpen = false;
  if (!useSnapshot) S.settings.mode = proj.mode || S.settings.mode;
  proj.currentNodeId = S.story.authoredNodeId || node.id;
  if (!useSnapshot) proj.snapshot = makeSave(S, '自动进度');
  await refreshGameMedia();
  view = 'play';
  render(true);
  syncStageAudio();
  await saveAfterStagePaint();
}

async function sendDirectChatMessage(inputText) {
  const resolved = resolveChattingCharacter();
  if (!resolved || directChatBusy || !inputText.trim()) return;
  const { char: c } = resolved;
  const text = inputText.trim();
  c.directChat ||= { messages: [], greetingIndex: 0 };
  c.directChat.messages.push({ role: 'user', text, at: new Date().toISOString() });
  if (voiceSettings(c).autoUser) void speak(text, { playbackCharacter: c, role: 'user', automatic: true });
  directChatBusy = true;
  const chatController = new AbortController();
  directChatController = chatController;
  const { signal } = chatController;
  render();
  const scrollBox = root.querySelector('#char-chat-messages');
  if (scrollBox) scrollBox.scrollTop = scrollBox.scrollHeight;

  try {
    const player = activePlayerInfo();
    const fakeState = {
      ...S,
      characters: [validateCharacter(clone(c))],
      world: resolveUnitPool().length ? { ...clone(S.world), factions: clone(resolveUnitPool()) } : clone(S.world),
      story: {
        ...emptyStory(player),
        active: true,
        mode: 'chat',
        title: `与 ${c.name} 对话`,
        scene: c.scenario || `${c.name} 的私人空间`,
        chapter: '角色对话',
        memory: c.directChat.memory || '',
        promptVariables: c.directChat.promptVariables,
        player,
        line: { speaker: c.name, text: c.directChat.messages.at(-2)?.text || c.first_mes || '', mood: '交谈' },
        history: c.directChat.messages.slice(0, -1).map(m => ({
          role: m.role === 'user' ? 'user' : 'assistant',
          content: m.text,
          at: m.at
        }))
      }
    };
    const llmCfg = await resolveTurnLlm(c, { refreshStatus: true });
    signal.throwIfAborted();
    let reply;
    if (llmCfg.mode === 'demo' || !isLlmConfigured(llmCfg.config)) {
      await new Promise(resolve => setTimeout(resolve, 350));
      signal.throwIfAborted();
      reply = demoTurn(fakeState, text);
    } else {
      const variables = {};
      const messages = await buildLiveDialogueMessages(fakeState, text, null, variables, signal);
      const options = { ...samplingOptions(S.settings), stageJson: true };
      const response = await api('chat', { config: llmCfg.config, messages, options, useExternalMcp: hasMcpManagerPlugin() }, signal);
      signal.throwIfAborted();
      reply = parseStageTurn(response.text, c.name);
      c.directChat.promptVariables = variables.chat;
      S.settings.promptVariables = variables.global;
    }
    reply.text = firstDialogueSentence(reply.text);
    c.directChat.messages.push({
      role: 'assistant',
      text: reply.text || '…',
      mood: reply.mood || '',
      at: new Date().toISOString()
    });
    const memory = { ...defaultMemory, ...S.settings.dialogueMemory };
    if (memory.enabled && memory.strategy === 'inline' && reply.memory) c.directChat.memory = reply.memory;
    const history = c.directChat.messages.map(message => ({ role: message.role, content: message.text }));
    if (llmCfg.mode !== 'demo') await refreshDialogueMemory(c.directChat, history, llmCfg.config, signal, fakeState);
    const discarded = Math.max(0, c.directChat.messages.length - 120);
    if (discarded) {
      c.directChat.messages = c.directChat.messages.slice(-120);
      c.directChat.memoryCursor = Math.max(0, (c.directChat.memoryCursor || 0) - discarded);
    }
    await save();
    if (voiceSettings(c).autoVoice && view === 'characters' && resolveChattingCharacter()?.char === c) {
      void speak(reply.text, { character: c, role: 'assistant', automatic: true });
    }
  } catch (error) {
    if (error.name !== 'AbortError') toast(error.message || '对话发送失败', true);
  } finally {
    if (directChatController === chatController) {
      directChatBusy = false;
      directChatController = null;
      if (view === 'characters' && chattingCharRef) {
        render();
        const box = root.querySelector('#char-chat-messages');
        if (box) box.scrollTop = box.scrollHeight;
      }
    }
  }
}

async function refreshDialogueMemory(target, history, dialogueConfig, signal, state = S, actor) {
  const settings = { ...defaultMemory, ...S.settings.dialogueMemory };
  const config = S.settings.memoryLlm || dialogueConfig;
  const previous = target.memory || '';
  try {
    const result = await updateDialogueMemory(previous, history, target.memoryCursor || 0, settings, async (prompt, content) => {
      const messages = [{ role: 'system', content: prompt }, ...dialogueSceneRules(state, 'quiet', actor), { role: 'user', content }];
      const response = await api('chat', { config, messages, options: { temperature: 0.2, maxTokens: 2048 }, useExternalMcp: false }, signal);
      return response.text;
    }, entries => historyVisibleTo(state.story, actor, entries));
    if (result && !signal.aborted && (target.memory || '') === previous) {
      target.memory = result.text;
      target.memoryCursor = result.cursor;
    }
  } catch (error) {
    if (error.name !== 'AbortError') toast('长期记忆总结失败，原有记忆已保留', true);
  }
}

function defaultLibraryFolders(kind) {
  if (kind === 'characters') {
    const unassigned = S.characterLibrary.filter(card => characterFolderId(card) === characterFolderKey(card));
    return [...new Map(unassigned.map(c => [characterFolderKey(c), c.group || '未分类角色']))]
      .map(([id, name]) => ({ id, name }));
  }
  return [
    ...Object.values(S.games || {}).map(game => ({ id: 'game:' + game.id, name: game.manifest.title })),
    { id: 'manual', name: '手动上传与生成' }
  ];
}

function libraryFolders(kind) {
  const saved = S.libraryFolders[kind];
  const ids = new Set(saved.map(folder => folder.id));
  return [...saved, ...defaultLibraryFolders(kind).filter(folder => !ids.has(folder.id))];
}

function itemFolder(kind, key, fallback) {
  const folder = S.libraryLocations[kind][key];
  return folder && S.libraryFolders[kind].some(item => item.id === folder) ? folder : fallback;
}

function setLibraryFolder(kind, id = null) {
  openFolders[kind] = id;
  librarySelection.clear();
  if (kind !== 'characters') {
    gameMediaQuery = '';
    gameMediaPages = { image: 0, audio: 0, cg: 0, other: 0 };
  }
}

function libraryFolderModal(kind, id = '') {
  const isCharacterFolder = kind === 'characters';
  const folder = libraryFolders(kind).find(item => item.id === id);
  const label = isCharacterFolder ? '文件夹' : '分类';
  showModal(folder ? (isCharacterFolder ? '重命名文件夹' : '编辑分类') : '新建' + label, `
    <form id="library-folder-form" data-kind="${kind}" data-id="${E(id)}">
      ${field(label + '名称', 'name', folder?.name || '', { required: true, maxlength: 60 })}
      <div class="modal-actions">
        ${(isCharacterFolder && folder) || (!isCharacterFolder && folder?.id.startsWith('custom:')) ? button('library-delete', '删除' + label, 'trash', 'quiet danger-text', `data-kind="${kind}" data-id="${E(id)}"`) : ''}
        <button class="btn primary" type="submit">保存${label}</button>
      </div>
      <p class="form-error" role="alert"></p>
    </form>`);
}

function characterMoveFolders() {
  const folders = libraryFolders('characters');
  return folders.some(folder => folder.id === 'group:') ? folders : [...folders, { id: 'group:', name: '未分类角色' }];
}

function deleteCharacterFolder(id, strategy) {
  const folder = libraryFolders('characters').find(item => item.id === id);
  if (!folder) return;
  const cards = S.characterLibrary.filter(card => characterFolderId(card) === id);
  if (!strategy && cards.length && id !== 'group:') {
    return showModal('删除角色库文件夹', `
      <p class="modal-intro">「${E(folder.name)}」中有 ${cards.length} 张角色卡。请选择如何处理它们。</p>
      <div class="modal-actions">
        ${button('close-modal', '取消', null, 'quiet')}
        ${button('delete-character-folder', '保留角色卡', 'folder', 'quiet', `data-id="${E(id)}" data-strategy="keep"`)}
        ${button('delete-character-folder', '删除角色卡', 'trash', 'quiet danger-text', `data-id="${E(id)}" data-strategy="remove"`)}
      </div>`);
  }
  const keep = strategy === 'keep';
  const unclassified = characterMoveFolders().find(item => item.id === 'group:');
  const message = !cards.length ? `删除空文件夹「${folder.name}」。`
    : keep ? `删除「${folder.name}」，其中 ${cards.length} 张角色卡将移至「${unclassified.name}」。`
    : `删除「${folder.name}」及其中 ${cards.length} 张角色卡。舞台上的角色和已导入的作品包仍可使用。`;
  return confirmAction({
    title: '删除角色库文件夹',
    message,
    confirmLabel: cards.length && !keep ? '删除文件夹及角色卡' : '删除文件夹',
    secondConfirm: cards.length > 0 && id === 'group:',
    onConfirm: async () => {
      const selected = new Set(cards.map(characterItemKey));
      const locations = { ...S.libraryLocations.characters };
      const folders = S.libraryFolders.characters.filter(item => item.id !== id);
      for (const [key, target] of Object.entries(locations)) {
        if (target === id || selected.has(key)) delete locations[key];
      }
      if (keep && selected.size) {
        if (!folders.some(item => item.id === 'group:')) folders.push({ ...unclassified });
        for (const key of selected) locations[key] = 'group:';
      }
      const library = keep ? S.characterLibrary : S.characterLibrary.filter(card => !selected.has(characterItemKey(card)));
      const next = {
        ...S, characterLibrary: library,
        libraryFolders: { ...S.libraryFolders, characters: folders },
        libraryLocations: { ...S.libraryLocations, characters: locations }
      };
      await persist(next);
      S = next;
      if (openFolders.characters === id) {
        setLibraryFolder('characters');
        selectedCharacterIds.clear();
      } else {
        for (const key of selected) selectedCharacterIds.delete(key);
      }
      render();
      toast(`已删除文件夹「${folder.name}」`);
    }
  });
}

function libraryMoveModal(kind, keys = [...librarySelection]) {
  const isCharacters = kind === 'characters';
  if (isCharacters) {
    const existing = new Set(S.characterLibrary.map(characterItemKey));
    keys = keys.filter(key => existing.has(key));
  }
  if (!keys.length) return;
  const folders = isCharacters
    ? characterMoveFolders().filter(folder => folder.id !== openFolders.characters)
    : S.libraryFolders[kind];
  const options = [['', isCharacters ? '请选择目标文件夹' : '移回原分类'], ...folders.map(folder => [folder.id, E(folder.name)])];
  showModal(isCharacters ? '移动角色' : '移动所选', `
    <form id="library-move-form" data-kind="${kind}" data-keys="${E(JSON.stringify(keys))}">
      ${select(isCharacters ? '目标文件夹' : '目标分类', 'folder', isCharacters ? '' : folders[0]?.id || '', options)}
      ${isCharacters && !folders.length ? '<p class="muted">当前只有一个文件夹，可以先新建目标文件夹。</p>' : ''}
      <div class="modal-actions"><button type="submit" class="btn primary" ${isCharacters && !folders.length ? 'disabled' : ''}>移动 ${keys.length} 项</button></div>
      <p class="form-error" role="alert"></p>
    </form>`);
}

function resolveUnitPool() {
  const activeLib = S.worldLibrary?.find(w => (S.world.id && w.id === S.world.id) || (S.world.name && w.name === S.world.name));
  return activeLib?.factions || S.world?.factions || S.worldUnits || [];
}

function factionModal(id = '', worldLibId = '') {
  const libWorld = worldLibId ? S.worldLibrary?.find(w => w.id === worldLibId) : null;
  const pool = libWorld ? (libWorld.factions ||= []) : resolveUnitPool();
  const unit = pool.find(item => item.id === id);
  showModal(unit ? '编辑势力' : '添加势力', `
    <form id="world-unit-form" data-id="${E(id)}" data-world-id="${E(worldLibId)}">
      ${field('势力名称', 'name', unit?.name || '', { required: true, maxlength: 60 })}
      ${field('势力说明（可选）', 'description', unit?.description || '', { textarea: true, rows: 3, placeholder: '简述该势力的阵营立场与背景规则…' })}
      <div class="modal-actions">
        <button type="button" class="btn quiet" data-action="close-modal">取消</button>
        <button class="btn primary" type="submit">保存势力</button>
      </div>
      <p class="form-error" role="alert"></p>
    </form>`);
}

function factionEntries(pool = S.worldUnits, worldLibId = '') {
  return `<section class="world-factions" aria-label="势力设定">
    ${sectionHeader('势力设定', pool.length, button('edit-faction', '添加势力', 'plus', 'quiet compact', worldLibId ? `data-world-id="${E(worldLibId)}"` : ''))}
    ${pool.map(unit => `
      <article class="world-entry">
        <div class="world-entry-head">
          <h3>${E(unit.name)}</h3>
          <div class="entry-card-actions">
            ${iconButton('edit-faction', '编辑势力', 'edit', `data-id="${E(unit.id)}" data-world-id="${E(worldLibId)}"`)}
            ${iconButton('delete-faction', '删除势力', 'trash', `data-id="${E(unit.id)}" data-world-id="${E(worldLibId)}"`, 'danger')}
          </div>
        </div>
        ${unit.description ? `<p>${E(unit.description)}</p>` : ''}
      </article>`).join('') || '<p class="muted">暂无势力条目，可在本世界书中直接添加势力并关联角色。</p>'}
  </section>`;
}

function unitBindings(name, selected, pool = resolveUnitPool()) {
  const choices = new Map(pool.map(unit => [unit.id, unit.name || unitLabel(unit.id)]));
  for (const id of selected || []) if (!choices.has(id)) choices.set(id, id);
  return choices.size ? checkboxChips(name, choices, selected) : '<small class="muted">可在所属世界书的「编辑 → 势力设定」添加势力。</small>';
}

function checkboxChips(name, choices, selected = []) {
  const checked = new Set(selected);
  return `<div class="char-bind-grid">${Array.from(choices, ([id, label]) => `
    <label class="char-bind-chip"><input type="checkbox" name="${name}" value="${E(id)}" ${checked.has(id) ? 'checked' : ''}><span>${E(label)}</span></label>
  `).join('')}</div>`;
}

function addStageCharacterModal() {
  const onStage = new Set(S.characters.map(characterItemKey));
  const available = S.characterLibrary.filter(card => !onStage.has(characterItemKey(card)));
  if (!available.length) return characterModal(-1, 'story');
  showModal('添加舞台角色', `
    <form id="stage-character-form">
      ${select('角色库', 'card', characterItemKey(available[0]), available.map(card =>
        [characterItemKey(card), E(`${card.name} · ${characterPackName(card)}`)]))}
      <div class="modal-actions">
        ${button('create-stage-character', '新建角色', 'plus', 'quiet')}
        <button type="submit" class="btn primary">加入舞台</button>
      </div>
    </form>
  `);
}

function resolveChattingCharacter() {
  if (!chattingCharRef) return null;
  const list = chattingCharRef.scope === 'story' ? S.characters : S.characterLibrary;
  const c = list?.[chattingCharRef.index];
  return c ? { char: c, list, ...chattingCharRef } : null;
}

function charModelBadges(c) {
  const pills = [];
  if (c.modelOverrides?.llm?.enabled && isLlmConfigured(c.modelOverrides.llm)) pills.push(`LLM: ${llmDisplayLabel(c.modelOverrides.llm)}`);
  const hasCharWf = Boolean(resolveImageWorkflowForTask(S.settings, { kind: 'portrait', character: c }).source === 'character');
  if (hasCharWf || (c.modelOverrides?.image?.enabled && c.modelOverrides.image.model)) pills.push('专属生图流');
  const hasCharTtsWf = Boolean(resolveTtsWorkflowForTask(S.settings, { character: c }).source === 'character');
  if (hasCharTtsWf || c.modelOverrides?.tts?.enabled) pills.push('专属语音流');
  const extCount = (S.subWorlds || []).filter(sw => sw.boundCharacterIds?.includes(c.id) || sw.boundCharacterIds?.includes(c.name)).length + (c.character_book?.entries?.length ? 1 : 0);
  if (extCount) pills.push(`扩展设定 ${extCount}`);
  return pills;
}

function characterDirectChatView() {
  const resolved = resolveChattingCharacter();
  if (!resolved) { chattingCharRef = null; return charactersView(); }
  const { char: c, scope, index } = resolved;
  const llmCfg = resolveCharacterModelConfig(c, 'llm', S.settings);
  const ttsCfg = resolveCharacterModelConfig(c, 'tts', S.settings);
  c.directChat ||= { messages: [], greetingIndex: 0 };
  const msgs = c.directChat.messages || [];
  if (!msgs.length) {
    const greetings = [c.first_mes, ...(c.alternate_greetings || [])].filter(g => typeof g === 'string' && g.trim());
    const rawGreet = greetings[c.directChat.greetingIndex || 0] || greetings[0] || `你好，我是${c.name}。`;
    const fakeState = { story: { player: activePlayerInfo(), line: { speaker: c.name, mood: '' } }, characters: [c] };
    msgs.push({ role: 'assistant', text: renderAuthoredDialogue(rawGreet, fakeState, c), mood: '初见', at: new Date().toISOString() });
    c.directChat.messages = msgs;
  }
  const latestAi = [...msgs].reverse().find(m => m.role === 'assistant');
  const sprite = resolveCharacterSprite(c, { mood: latestAi?.mood || '', text: latestAi?.text || '' });
  const portraitRef = characterMediaRef(c, sprite.src || c.portrait);
  const portraitUrl = safeImage(portraitRef);
  const greetings = [c.first_mes, ...(c.alternate_greetings || [])].filter(g => typeof g === 'string' && g.trim());
  const modelPill = llmCfg.isCustom ? `独立模型 · ${llmDisplayLabel(llmCfg.config) || llmCfg.mode}` : (S.settings.mode === 'live' ? `全局 · ${llmDisplayLabel(S.settings.llm)}` : '本地演示');

  return `
    <div class="editor-top-bar">
      ${button('close-char-direct-chat', '返回角色库', 'back', 'quiet compact')}
      <h2>${E(c.name)}</h2>
      <span class="chip">${E(modelPill)}</span>
      ${ttsCfg.isCustom ? `<span class="chip">语音: ${E(ttsCfg.config.voice || ttsCfg.config.protocol)}</span>` : ''}
      <div class="inline-actions" style="margin-top:0;margin-left:auto">
        ${greetings.length > 1 ? button('cycle-char-direct-greeting', '换个开场白', 'refresh', 'quiet compact') : ''}
        ${button('clear-char-direct-chat', '清空对话', 'trash', 'quiet compact')}
        ${button(scope === 'library' ? 'edit-library-character' : 'edit-character', '编辑角色与模型', 'edit', 'quiet compact', `data-index="${index}"`)}
      </div>
    </div>
    <div class="char-direct-chat-layout">
      <div class="char-chat-portrait-panel panel">
        <div class="char-chat-portrait-box">
          ${portraitUrl ? `<img src="${E(portraitUrl)}" alt="${E(c.name)}" />`
            : parseMediaReference(portraitRef) ? `<img data-library-image="${E(portraitRef)}" alt="${E(c.name)}" />`
            : characterThumb(c)}
        </div>
        <div class="char-chat-portrait-meta">
          <strong>${E(c.name)}</strong>
          ${c.subtitle ? `<small>${E(c.subtitle)}</small>` : ''}
          ${latestAi?.mood ? `<span class="speaker-mood" style="align-self:flex-start">${E(latestAi.mood)}</span>` : ''}
          ${latestAi ? button('speak-direct-chat', speaking ? '停止朗读' : '朗读回复', 'volume', 'quiet compact', `data-text="${E(latestAi.text)}"`) : ''}
        </div>
      </div>
      <div class="char-chat-main panel">
        <div class="char-chat-messages" id="char-chat-messages">
          ${msgs.map(m => {
            const isUser = m.role === 'user';
            const body = isUser
              ? `<p>${E(m.text).replace(/\n/g, '<br>')}</p>`
              : processTurnForDisplay(m.text, { state: { ...S, story: { ...S.story, player: activePlayerInfo() } }, scripts: activeRegexScripts(c), renderSettings: S.settings.render }).dialogueHtml;
            return `
              <div class="char-chat-bubble ${isUser ? 'is-user' : 'is-char'}">
                <div class="char-chat-bubble-meta">
                  <strong>${E(isUser ? activePlayerInfo().name : c.name)}</strong>
                  ${m.mood ? `<span>${E(m.mood)}</span>` : ''}
                </div>
                <div class="char-chat-bubble-text">${body}</div>
              </div>
            `;
          }).join('')}
          ${directChatBusy ? '<div class="char-chat-bubble is-char"><div class="thinking-dots"><span></span><span></span><span></span></div></div>' : ''}
        </div>
        <form id="char-direct-chat-form" class="composer" style="margin-top:auto">
          <input name="message" placeholder="直接与 ${E(c.name)} 对话…" maxlength="3000" ${directChatBusy ? 'disabled' : ''} autocomplete="off" />
          <button type="submit" ${directChatBusy ? 'disabled' : ''} aria-label="发送">${I(directChatBusy ? 'clock' : 'send')}</button>
        </form>
      </div>
    </div>
  `;
}

function charPackEditModal(folderId = '') {
  const folders = libraryFolders('characters');
  const pack = folderId ? listCharacterPacks(S, folders, characterFolderId, libraryRows()).find(p => p.id === folderId) : null;
  if (folderId && !pack) return;
  showModal(pack ? `编辑角色包 · ${E(pack.name)}` : '新建角色包', `
    <form id="char-pack-edit-form" data-folder-id="${E(pack?.id || '')}">
      <div class="story-cover-editor">
        <div class="story-cover-preview">${renderCoverBox(pack?.cover || '', pack?.name || '新建角色包', pack?.coverCleared ? null : (pack?.game || null))}</div>
        <div class="story-cover-actions">
          <strong>角色包封面（可自定义）</strong>
          <div class="inline-actions" style="margin-top:6px">
            ${button('upload-char-pack-cover', '上传封面', 'upload', 'quiet compact')}
            ${button('pick-char-pack-cover', '从素材库选取', 'image', 'quiet compact')}
            <button type="button" class="btn quiet compact danger-text" data-action="clear-char-pack-cover" ${pack?.cover ? '' : 'hidden'}>${I('unlink')}<span>清除封面</span></button>
          </div>
        </div>
      </div>
      <input type="hidden" name="cover" value="${E(pack?.cover || '')}" />
      <input type="hidden" name="coverCleared" value="${pack?.coverCleared ? '1' : '0'}" />
      ${field('角色包名称', 'name', pack?.name || '', { required: true, maxlength: 60, placeholder: '例如：夕渚镇伙伴 / 原创角色集' })}
      <div class="modal-actions">
        ${pack ? button('export-char-pack', '导出角色包', 'download', 'quiet', `data-folder-id="${E(pack.id)}"`) : ''}
        ${pack ? button('library-delete', '删除角色包', 'trash', 'quiet danger-text', `data-kind="characters" data-id="${E(pack.id)}"`) : ''}
        <button type="button" class="btn quiet" data-action="close-modal">取消</button>
        <button type="submit" class="btn primary">${I('check')}<span>${pack ? '保存' : '创建角色包'}</span></button>
      </div>
      <p class="form-error" role="alert"></p>
    </form>
  `);
}

function charactersView() {
  if (chattingCharRef) return characterDirectChatView();

  const isStage = characterPanel === 'stage';
  const folders = libraryFolders('characters');
  const packs = listCharacterPacks(S, folders, characterFolderId, libraryRows());
  const activePack = !isStage && openFolders.characters
    ? packs.find(p => p.id === openFolders.characters) || null
    : null;
  if (!isStage && openFolders.characters && !activePack) openFolders.characters = null;

  const newAction = isStage
    ? 'add-stage-character'
    : (activePack ? 'add-library-character' : 'add-char-pack');

  const topHeader = pageTitle('角色库', '',
    button(newAction, isStage ? '添加角色' : '新建', 'plus', 'primary')
    + button('import-character', '导入', 'upload', 'quiet')
    + button('toggle-characters-manage', charactersManageMode ? '完成' : '管理', 'settings', charactersManageMode ? 'primary' : 'quiet'));

  const topPills = `
    <div class="asset-work-pills" style="margin-bottom:14px">
      <button type="button" class="asset-work-pill ${!isStage ? 'active' : ''}" data-action="character-filter-scope" data-panel="library" data-folder="">角色包库 <small>${packs.length}</small></button>
      <button type="button" class="asset-work-pill ${isStage ? 'active' : ''}" data-action="character-filter-scope" data-panel="stage" data-folder="">舞台角色 <small>${S.characters.length}</small></button>
    </div>
  `;

  if (!isStage && !activePack) {
    const allPackIds = packs.map(p => p.id);
    const allPacksSelected = allPackIds.length > 0 && allPackIds.every(id => selectedCharPackIds.has(id));
    return `
      ${topHeader}
      ${topPills}
      ${charactersManageMode && packs.length ? `
        <div class="manage-toolbar">
          <span>已选择 ${selectedCharPackIds.size} 个角色包</span>
          <div class="inline-actions" style="margin-top:0">
            ${button('select-all-char-packs', allPacksSelected ? '取消全选' : '全选', 'check', 'quiet compact')}
            ${button('delete-selected-char-packs', `删除所选 (${selectedCharPackIds.size})`, 'trash', 'quiet compact danger-text', selectedCharPackIds.size ? '' : 'disabled')}
          </div>
        </div>
      ` : ''}
      ${packs.length ? `
        <div class="cover-card-grid">
          ${packs.map(p => `
            <article class="cover-card char-pack-card ${selectedCharPackIds.has(p.id) ? 'is-active' : ''}">
              <div class="cover-card-media-wrap">
                <div class="asset-pack-trigger" data-action="char-open-pack" data-folder-id="${E(p.id)}" role="button" tabindex="0">
                  ${renderCoverBox(p.cover, p.name, p.coverCleared ? null : (p.game || null), `<span class="cover-card-badge">${p.count} 位角色</span>`)}
                </div>
                ${charactersManageMode ? `<label class="cover-select-check"><input type="checkbox" data-select-char-pack="${E(p.id)}" ${selectedCharPackIds.has(p.id) ? 'checked' : ''} aria-label="选择 ${E(p.name)}" /></label>` : ''}
              </div>
              <div class="cover-card-body">
                <h3>${E(p.name)}</h3>
                <small>${E(p.subtitle)}</small>
              </div>
              <div class="cover-card-actions cols-2">
                ${button('char-open-pack', '打开', 'folder', 'primary compact', `data-folder-id="${E(p.id)}"`)}
                ${button('edit-char-pack', '编辑', 'edit', 'quiet compact', `data-folder-id="${E(p.id)}"`)}
              </div>
            </article>
          `).join('')}
        </div>
      ` : empty('暂无角色包', '点击右上角「新建」创建角色包文件夹，或导入作品/角色卡', 'folder')}
    `;
  }

  const activeList = isStage ? S.characters : S.characterLibrary;
  const indexed = activeList.map((c, idx) => ({ c, idx, folderId: characterFolderId(c) }));
  const visible = !isStage && activePack
    ? indexed.filter(row => row.folderId === activePack.id)
    : indexed;
  const visibleKeys = visible.map(({ c }) => characterItemKey(c));
  const allVisibleSelected = visibleKeys.length > 0 && visibleKeys.every(k => selectedCharacterIds.has(k));

  return `
    ${topHeader}
    ${topPills}

    ${!isStage && activePack ? `
      <div class="asset-breadcrumb-bar">
        <div class="asset-crumbs">
          <button type="button" class="text-btn" data-action="char-open-pack" data-folder-id="">角色包库</button>
          <span>/</span>
          <span class="is-active-crumb">${E(activePack.name)}</span>
        </div>
        <div class="inline-actions" style="margin-top:0">
          ${button('edit-char-pack', '编辑角色包', 'edit', 'quiet compact', `data-folder-id="${E(activePack.id)}"`)}
        </div>
      </div>
    ` : ''}

    ${charactersManageMode ? `
      <div class="manage-toolbar">
        <span>${activePack ? `当前角色包「${E(activePack.name)}」 · ` : ''}已选择 ${selectedCharacterIds.size} 位角色</span>
        <div class="inline-actions" style="margin-top:0">
          ${visible.length ? button('select-all-characters', allVisibleSelected ? '取消全选' : '全选', 'check', 'quiet compact') : ''}
          ${!isStage && visible.length ? button('move-selected-characters', '移动角色包', 'folder', 'quiet compact', selectedCharacterIds.size ? '' : 'disabled') : ''}
          ${visible.length ? button('delete-selected-characters', '删除所选', 'trash', 'quiet compact danger-text', selectedCharacterIds.size ? '' : 'disabled') : ''}
          ${isStage && S.characters.length ? button('clear-stage-characters', '清空舞台', 'trash', 'quiet compact danger-text') : ''}
        </div>
      </div>
    ` : ''}

    ${visible.length ? `
      <div class="cover-card-grid char-cover-grid">
        ${visible.map(({ c, idx }) => {
          const scope = isStage ? 'story' : 'library';
          const key = characterItemKey(c);
          const badges = charModelBadges(c);
          const coverState = resolveCharacterCoverState({
            cover: storedImage(c.cover || '', c),
            portrait: storedImage(c.portrait || '', c)
          });
          const coverHtml = (() => {
            const coverRef = coverState.effectiveCover;
            const safe = safeImage(coverRef);
            if (safe) return `<div class="cover-card-media portrait-cover"><img src="${E(safe)}" alt="${E(c.name)}" /></div>`;
            if (parseMediaReference(coverRef)) return `<div class="cover-card-media portrait-cover"><img data-library-image="${E(coverRef)}" alt="${E(c.name)}" /></div>`;
            return `<div class="cover-card-media portrait-cover">${characterThumb(c)}</div>`;
          })();
          return `
            <article class="cover-card char-cover-card">
              <div class="cover-card-media-wrap">
                ${coverHtml}
                ${charactersManageMode ? `<label class="cover-select-check"><input type="checkbox" data-select-character="${E(key)}" ${selectedCharacterIds.has(key) ? 'checked' : ''} aria-label="选择 ${E(c.name)}" /></label>` : ''}
                ${badges.length ? `<span class="cover-card-badge">${E(badges[0])}</span>` : ''}
              </div>
              <div class="cover-card-body">
                <h3>${sanitizeNameColor(c.nameColor) ? `<span class="card-name-dot" style="background:${E(sanitizeNameColor(c.nameColor))}"></span>` : ''}${E(c.name)} <small>${c.age} 岁</small></h3>
                <small>${E(c.subtitle || c.group || '故事角色')}</small>
                ${isStage ? `<small class="stage-card-source">角色包 · ${E(characterPackName(c))}</small>` : ''}
              </div>
              <div class="cover-card-actions cols-2">
                ${button('open-char-direct-chat', '对话', 'play', 'primary compact', `data-index="${idx}" data-scope="${scope}"`)}
                ${button(isStage ? 'edit-character' : 'edit-library-character', '编辑', 'edit', 'quiet compact', `data-index="${idx}"`)}
              </div>
            </article>
          `;
        }).join('')}
      </div>
    ` : empty(activePack ? '当前角色包暂无角色' : '暂无角色', activePack ? '点击右上角「新建」或「导入」添加角色' : '', 'users')}
  `;
}

function personasView() {
  const activeId = S.activeUserCardId;
  return `
    ${pageTitle('用户卡', '',
      button('add-persona', '新建', 'plus', 'primary')
      + button('import-persona', '导入', 'upload', 'quiet')
      + button('toggle-personas-manage', personasManageMode ? '完成' : '管理', 'settings', personasManageMode ? 'primary' : 'quiet'))}
    ${personasManageMode && S.userCards.length ? `
      <div class="manage-toolbar">
        <span>已选择 ${selectedPersonaIds.size} 张用户卡</span>
        <div class="inline-actions" style="margin-top:0">
          ${button('export-tavern-personas', '导出批量备份', 'download', 'quiet compact')}
          ${button('select-all-personas', '全选', 'check', 'quiet compact')}
          ${button('delete-selected-personas', '删除所选', 'trash', 'quiet compact danger-text', selectedPersonaIds.size ? '' : 'disabled')}
        </div>
      </div>
    ` : ''}
    ${S.userCards.length ? `
      <div class="cover-card-grid char-cover-grid">
        ${S.userCards.map((rawCard, i) => {
          const u = normalizeUnifiedCard(rawCard);
          const isActive = u.id === activeId || (!activeId && u.name === S.story.player.name);
          const coverState = resolveCharacterCoverState({
            cover: storedImage(u.cover || '', u),
            portrait: storedImage(u.portrait || u.avatar || '', u)
          });
          const coverRef = coverState.effectiveCover;
          const av = safeImage(coverRef);
          const avLib = !av && parseMediaReference(coverRef) ? coverRef : '';
          const badges = charModelBadges(u);
          return `
            <article class="cover-card char-cover-card ${isActive ? 'is-active' : ''}">
              <div class="cover-card-media-wrap">
                <div class="cover-card-media portrait-cover">
                  ${av ? `<img src="${E(av)}" alt="${E(u.name)}" />`
                    : avLib ? `<img data-library-image="${E(avLib)}" alt="${E(u.name)}" />`
                    : `<div class="cover-card-placeholder"><span>${E((u.name || '你').slice(0, 1))}</span></div>`}
                </div>
                ${isActive ? '<span class="cover-card-badge is-active">当前使用</span>' : (badges.length ? `<span class="cover-card-badge">${E(badges[0])}</span>` : '')}
                ${personasManageMode ? `<label class="cover-select-check"><input type="checkbox" data-select-persona="${E(u.id)}" ${selectedPersonaIds.has(u.id) ? 'checked' : ''} /></label>` : ''}
              </div>
              <div class="cover-card-body">
                <h3>${u.nameColor ? `<span class="card-name-dot" style="background:${E(u.nameColor)}"></span>` : ''}${E(u.name)} <small>${u.age} 岁</small></h3>
                <small>${E(u.subtitle || u.bio || '玩家用户卡')}</small>
              </div>
              <div class="cover-card-actions cols-2">
                ${button('use-persona', isActive ? '应用中' : '应用', 'check', isActive ? 'quiet compact' : 'primary compact', `data-index="${i}"`)}
                ${button('edit-persona', '编辑', 'edit', 'quiet compact', `data-index="${i}"`)}
              </div>
            </article>
          `;
        }).join('')}
      </div>
    ` : empty('暂无用户卡', '', 'user')}
  `;
}

function allKnownCharacters() {
  const map = new Map();
  for (const c of [...(S.characters || []), ...(S.characterLibrary || [])]) {
    if (!c || !c.name) continue;
    if (!map.has(characterItemKey(c))) map.set(characterItemKey(c), c);
  }
  return [...map.values()];
}

function allKnownMainWorlds() {
  const list = [];
  const seenIds = new Set();
  const seenNames = new Set();
  const push = (w, source) => {
    if (!w || !w.name?.trim()) return;
    const id = (w.id || '').trim();
    const name = w.name.trim();
    if ((id && seenIds.has(id)) || seenNames.has(name)) return;
    if (id) seenIds.add(id);
    seenNames.add(name);
    list.push({ ...w, id, name, _source: source });
  };
  if (S.world?.name?.trim()) push(S.world, 'current');
  for (const w of S.worldLibrary || []) push(w, 'library');
  return list;
}

function resolveParentWorld(sw) {
  if (!sw) return null;
  const pid = (sw.parentWorldId || '').trim();
  const pname = (sw.parentWorldName || '').trim();
  if (!pid && !pname) return null;
  const known = allKnownMainWorlds();
  return known.find(w => subWorldMatchesMainWorld(sw, w)) || null;
}

function worldEditorView() {
  const libIdx = (S.worldLibrary || []).findIndex(w => w.id === editingWorldId);
  if (libIdx < 0) { editingWorldId = null; return worldView(); }
  const w = S.worldLibrary[libIdx];
  w.entries ||= [];
  w.factions ||= [];
  const isCurrent = Boolean((S.world.id && w.id && S.world.id === w.id) || (S.world.name && S.world.name === w.name));

  return `
    <div class="editor-top-bar">
      ${button('world-editor-back', '返回世界书', 'back', 'quiet compact')}
      <h2>${E(w.name || '未命名世界书')}</h2>
      <div class="inline-actions" style="margin-top:0;margin-left:auto">
        ${button('apply-library-world', isCurrent ? '同步到当前' : '应用此世界书', 'play', 'primary compact', `data-index="${libIdx}"`)}
        ${button('export-library-world', '导出', 'download', 'quiet compact', `data-index="${libIdx}"`)}
        ${iconButton('delete-library-world', '删除此世界书', 'trash', `data-index="${libIdx}"`, 'danger')}
      </div>
    </div>

    <form id="world-book-editor-form" class="settings-form panel" data-index="${libIdx}" style="margin-bottom:20px">
      <div class="story-cover-editor">
        <div class="story-cover-preview">${renderCoverBox(w.cover, w.name)}</div>
        <div class="story-cover-actions">
          <strong>世界书封面（可自定义）</strong>
          <div class="inline-actions" style="margin-top:6px">
            ${button('upload-world-cover', '上传封面', 'upload', 'quiet compact')}
            ${button('pick-world-cover', '从素材库选取', 'image', 'quiet compact')}
            ${w.cover ? button('clear-world-cover', '清除封面', 'unlink', 'quiet compact danger-text') : ''}
          </div>
        </div>
      </div>
      <input type="hidden" name="cover" value="${E(w.cover || '')}" />
      <div class="form-grid">
        ${field('世界书名称', 'name', w.name || '', { required: true })}
        ${field('分类标签', 'group', w.group || '主世界书')}
      </div>
      ${field('世界观与核心背景', 'background', w.background || '', { textarea: true, rows: 4, required: true, placeholder: '设定世界时代、风貌、物理或社会规则…' })}
      <div class="modal-actions">
        <button type="submit" class="btn primary">${I('check')}<span>保存世界书设定</span></button>
      </div>
    </form>

    <div class="world-columns">
      <section>
        ${sectionHeader('世界设定条目', w.entries.length,
          (w.entries.length ? button('clear-world-entries', '清空条目', 'trash', 'quiet compact danger-text', `data-world-id="${E(w.id)}"`) : '')
          + button('add-world-entry', '添加条目', 'plus', 'primary compact', `data-world-id="${E(w.id)}"`))}
        ${w.entries.map((e, i) => `
          <article class="world-entry">
            <div class="world-entry-head">
              <h3>${E(e.name)}</h3>
              <div class="entry-card-actions">
                <button type="button" class="entry-mode-toggle ${e.alwaysOn ? 'always-on' : ''}" data-action="toggle-entry-mode" data-index="${i}" data-world-id="${E(w.id)}">
                  ${e.alwaysOn ? '始终生效' : '关键词触发'}
                </button>
                ${iconButton('edit-world-entry', '编辑条目', 'edit', `data-index="${i}" data-world-id="${E(w.id)}"`)}
                ${iconButton('delete-world-entry', '删除条目', 'trash', `data-index="${i}" data-world-id="${E(w.id)}"`, 'danger')}
              </div>
            </div>
            <p>${E(e.content)}</p>
            <div>${(e.keys || []).map(k => `<span class="keyword">${E(k)}</span>`).join('') || (e.alwaysOn ? '<small class="muted">始终作为世界事实生效</small>' : '<small class="muted">未设置关键词</small>')}</div>
          </article>
        `).join('') || empty('暂无世界条目', '点击右上角添加世界设定条目。')}
      </section>
      <section>
        ${factionEntries(w.factions || [], w.id)}
      </section>
    </div>
  `;
}

function worldView() {
  if (editingWorldId) return worldEditorView();

  const worlds = S.worldLibrary || [];
  return `
    ${pageTitle('世界书', '',
      button('add-library-world', '新建', 'plus', 'primary')
      + button('import-library-world', '导入', 'upload', 'quiet')
      + button('toggle-world-manage', worldManageMode ? '完成' : '管理', 'settings', worldManageMode ? 'primary' : 'quiet'))}
    ${worldManageMode && worlds.length ? `
      <div class="manage-toolbar">
        <span>已选择 ${selectedWorldIds.size} 本世界书</span>
        <div class="inline-actions" style="margin-top:0">
          ${button('select-all-worlds', '全选', 'check', 'quiet compact')}
          ${button('delete-selected-worlds', '删除所选', 'trash', 'quiet compact danger-text', selectedWorldIds.size ? '' : 'disabled')}
          ${button('clear-world-library', '清空全部', 'trash', 'quiet compact danger-text')}
        </div>
      </div>
    ` : ''}
    ${worlds.length ? `
      <div class="cover-card-grid">
        ${worlds.map((w, idx) => {
          const isCurrent = Boolean((S.world.id && w.id && S.world.id === w.id) || (S.world.name && S.world.name === w.name));
          const factionCount = Array.isArray(w.factions) ? w.factions.length : (isCurrent ? (S.worldUnits || []).length : 0);
          return `
            <article class="cover-card ${isCurrent ? 'is-active' : ''}">
              ${renderCoverBox(w.cover, w.name, null,
                (isCurrent ? '<span class="cover-card-badge is-active">应用中</span>' : '')
                + (worldManageMode ? `<label class="cover-select-check"><input type="checkbox" data-select-world="${E(w.id)}" ${selectedWorldIds.has(w.id) ? 'checked' : ''} aria-label="选择 ${E(w.name)}" /></label>` : ''))}
              <div class="cover-card-body">
                <h3>${E(w.name)}</h3>
                <small>${(w.entries || []).length} 条设定 · ${factionCount} 势力</small>
              </div>
              <div class="cover-card-actions cols-2">
                ${button('apply-library-world', isCurrent ? '同步' : '应用', 'play', 'primary compact', `data-index="${idx}"`)}
                ${button('open-world-editor', '编辑', 'edit', 'quiet compact', `data-id="${E(w.id)}"`)}
              </div>
            </article>
          `;
        }).join('')}
      </div>
    ` : empty('暂无世界书', '', 'globe')}
  `;
}

const mediaPageSize = 36;
let gameMediaQuery = '';
let gameMediaPages = { image: 0, audio: 0, cg: 0, other: 0 };
const catalogRows = new WeakMap();
const libraryUrls = new Map();
let selectedMediaGeneration = 0;
let previewAudio;

function rowsForGame(game) {
  if (game.mediaRemoved) return [];
  if (!catalogRows.has(game.manifest)) catalogRows.set(game.manifest, gameMediaRows(game));
  return catalogRows.get(game.manifest);
}

function openGameMediaCollection(game) {
  view = 'assets';
  assetNav = { packId: assetPackKeyForGame(game.id), category: '', folderId: '' };
  gameMediaQuery = '';
  gameMediaPages = { image: 0, audio: 0, cg: 0, other: 0 };
  render();
  window.scrollTo({ top: 0, behavior: 'instant' });
}

const musicByRows = new WeakMap();
const libraryByGame = new WeakMap();
function bgmRowsForGame(game) {
  const rows = rowsForGame(game);
  if (!musicByRows.has(rows)) musicByRows.set(rows, rows.filter(r => r.roles.includes('bgm')));
  return musicByRows.get(rows);
}

function gameLibrary(game) {
  const rows = rowsForGame(game);
  let cached = libraryByGame.get(game);
  if (cached?.rows !== rows) {
    const entries = rows.map(row => ({ ...row, game, ref: mediaReference(game.id, row.path) }));
    cached = { rows, entries, byPath: new Map(entries.map(item => [item.path, item])) };
    libraryByGame.set(game, cached);
  }
  return cached;
}

function libraryRows() {
  const lists = Object.values(S.games || {}).filter(g => !g.mediaRemoved).map(game => gameLibrary(game).entries);
  return lists.length === 1 ? lists[0] : lists.flat();
}

async function deleteMediaPacks(packIds) {
  if (gameImportBusy) throw new Error('请等待文件导入完成');
  const entries = collectNormalizedAssets(S, libraryRows());
  const { patch, gameIds, removedKeys } = removeAssetPacks(S, entries, packIds);
  const isRemovedRef = ref => gameIds.includes(parseMediaReference(ref)?.gameId);
  const isRemovedSource = key => removedKeys.has(key) || isRemovedRef(key);
  const clearReferences = workflows => (workflows || []).map(flow => ({
    ...flow,
    nodes: (flow.nodes || []).map(node => isRemovedSource(node.data?.librarySource)
      ? { ...node, data: { ...node.data, imageDataUrl: '', imageName: '', librarySource: '' } }
      : node)
  }));
  const settings = {
    ...S.settings,
    imageWorkflows: clearReferences(S.settings.imageWorkflows),
    imageWorkflowPresets: clearReferences(S.settings.imageWorkflowPresets)
  };
  if (isRemovedRef(settings.audio.bgmId) || removedKeys.has(`audio:${settings.audio.bgmId}`)) {
    settings.audio = { ...settings.audio, bgmId: '' };
  }
  if (isRemovedRef(S.story.background) || entries.some(e => e.item?.data && e.item.data === S.story.background && removedKeys.has(e.key))) {
    patch.story = { ...S.story, background: '' };
  }
  await persist({ ...S, ...patch, settings }, { removeGameMedia: gameIds });
  Object.assign(S, patch, { settings });
  selectedMediaGeneration++;
  for (const [ref, url] of libraryUrls) {
    if (!isRemovedRef(ref)) continue;
    URL.revokeObjectURL(url);
    libraryUrls.delete(ref);
  }
  for (const key of removedKeys) librarySelection.delete(key);
  for (const id of packIds) selectedAssetPackIds.delete(id);
  if (packIds.has(assetNav.packId)) assetNav = { packId: '', category: '', folderId: '' };
  stopGameAudioPreview();
  if (gameIds.includes(S.story.gameId)) stopSpeech();
  await refreshGameMedia();
}

function characterMediaRef(character, value) {
  if (!value || parseMediaReference(value) || !character?.gameMediaId) return value;
  const game = S.games?.[character.gameMediaId];
  return game ? resolveGameAssetRef(game, value) || value : value;
}

function libraryAsset(value) {
  const ref = parseMediaReference(value);
  const game = ref && S.games?.[ref.gameId];
  if (!game) return null;
  return gameLibrary(game).byPath.get(ref.path);
}

async function loadLibraryUrl(ref) {
  const item = libraryAsset(ref);
  if (!item) return '';
  const blob = await getGameMedia(item.game.id, item.path);
  return blob ? URL.createObjectURL(blob) : '';
}

async function syncLibraryStage() {
  const generation = ++selectedMediaGeneration;
  const refs = [S.story.background, S.settings.audio.bgmId];
  for (const c of S.characters.slice(0, 6)) {
    refs.push(characterMediaRef(c, c.portrait));
  }
  for (const c of S.characters.slice(0, 3)) {
    const resolved = resolveCharacterSprite(c, {
      mood: c.name === S.story.line.speaker ? S.story.line.mood : '',
      action: c.name === S.story.line.speaker ? S.story.line.action : '',
      text: c.name === S.story.line.speaker ? S.story.line.text : '',
      manualVariantId: stageSpriteOverrides()[c.id] || ''
    });
    refs.push(characterMediaRef(c, resolved.src));
  }
  const required = new Set(refs.filter(parseMediaReference));
  const added = await Promise.all([...required].filter(ref => !libraryUrls.has(ref)).map(async ref => [ref, await loadLibraryUrl(ref)]));
  if (generation !== selectedMediaGeneration) {
    for (const [, url] of added) if (url) URL.revokeObjectURL(url);
    return false;
  }
  for (const [ref, url] of libraryUrls) if (!required.has(ref) && libraryUrls.size > 120) {
    URL.revokeObjectURL(url);
    libraryUrls.delete(ref);
  }
  for (const [ref, url] of added) if (url) libraryUrls.set(ref, url);
  return added.some(([, url]) => url);
}

function mediaPager(group, total) {
  const pages = Math.ceil(total / mediaPageSize);
  if (pages <= 1) return '';
  const page = gameMediaPages[group];
  return `<div class="game-toolbar asset-media-pages">
    ${button('game-media-page', '上一页', null, 'quiet compact', `data-group="${group}" data-index="${page - 1}" ${page === 0 ? 'disabled' : ''}`)}
    <span>${page + 1} / ${pages}</span>
    ${button('game-media-page', '下一页', null, 'quiet compact', `data-group="${group}" data-index="${page + 1}" ${page + 1 >= pages ? 'disabled' : ''}`)}
  </div>`;
}

function gameMediaThumb(row) {
  return `<img data-library-image="${E(row.ref)}" alt="${E(row.name)}">`;
}

function assetEntryCardHtml(entry) {
  const selectBox = assetsManageMode
    ? `<label class="library-select-item"><input type="checkbox" data-library-key="${E(entry.key)}" ${librarySelection.has(entry.key) ? 'checked' : ''} aria-label="选择 ${E(entry.name)}">选择</label>`
    : '';
  if (entry.type === 'game') {
    const row = entry.row;
    if (row.roles.some(isAudioRole)) {
      const playing = S.settings.audio.bgmId === row.ref && !S.settings.audio.muted;
      return `<article class="audio-card ${playing ? 'is-playing' : ''}">
        <div class="audio-card-meta">
          <strong title="${E(row.source)}">${E(row.name)}</strong>
          <small>${E(row.roles.map(role => mediaLabels[role]).join(' / '))}</small>
        </div>
        <div class="inline-actions">
          ${selectBox}
          ${button('game-audio-preview', previewAudio?.ref === row.ref ? '停止' : '试听', 'play', 'quiet compact', `data-ref="${E(row.ref)}"`)}
          ${row.roles.includes('bgm') ? button('play-bgm-asset', playing ? '停止 BGM' : '设为 BGM', null, 'quiet compact', `data-audio-id="${E(row.ref)}"`) : ''}
          ${row.roles.includes('audio') ? button('game-asset-classify', '分类', null, 'quiet compact', `data-ref="${E(row.ref)}"`) : ''}
          ${iconButton('game-asset-download', '下载', 'download', `data-ref="${E(row.ref)}"`)}
        </div>
      </article>`;
    }
    if (row.roles.some(isImageRole)) {
      const roles = row.roles.map(role => mediaLabels[role]).join(' / ');
      const cast = [...new Set(row.bindings.map(b => b.characterKey))].join('、');
      return `<article class="asset-card ${row.roles.includes('portrait') ? 'is-portrait' : ''}" data-library-card>
        ${gameMediaThumb(row)}
        <div>
          <span title="${E(row.source)}">${E(row.name)}<small>${E(roles)}${cast ? ' · ' + E(cast) : ''}</small></span>
          <div class="asset-card-footer">
            ${selectBox || '<span></span>'}
            ${button('game-asset-use', '使用', null, 'text-btn', `data-ref="${E(row.ref)}"`)}
          </div>
        </div>
      </article>`;
    }
    return `<article class="audio-card">
      <div class="audio-card-meta"><strong title="${E(row.source)}">${E(row.name)}</strong><small>原始资源</small></div>
      <div class="inline-actions">${selectBox}${iconButton('game-asset-download', '下载', 'download', `data-ref="${E(row.ref)}"`)}</div>
    </article>`;
  }
  if (entry.type === 'custom-asset') {
    const a = entry.item;
    return `<article class="asset-card ${a.kind === 'portrait' ? 'is-portrait' : ''}">
      <img src="${E(safeImage(a.data))}" alt="${E(a.name)}" />
      <div>
        <span>${E(a.name)}<small>${a.kind === 'portrait' ? '角色立绘' : '场景背景'}</small></span>
        <div class="asset-card-footer">
          ${selectBox || '<span></span>'}
          <div class="inline-actions" style="margin-top:0">
            ${button('use-asset', '使用', null, 'text-btn', `data-index="${entry.index}"`)}
            ${iconButton('delete-asset', '删除', 'trash', `data-index="${entry.index}"`, 'danger')}
          </div>
        </div>
      </div>
    </article>`;
  }
  if (entry.type === 'custom-cg') {
    const g = entry.item;
    return `<article class="asset-card">
      <button type="button" class="image-open" data-action="view-cg" data-index="${entry.index}">
        <img src="${E(safeImage(g.data))}" alt="${E(entry.name)}" />
      </button>
      <div>
        <span>${E(entry.name)}<small>${formatTime(g.at)}</small></span>
        <div class="asset-card-footer">
          ${selectBox || '<span></span>'}
          <div class="inline-actions" style="margin-top:0">
            ${button('cg-background', '设为背景', null, 'text-btn', `data-index="${entry.index}"`)}
            ${iconButton('download-cg', '下载', 'download', `data-index="${entry.index}"`)}
            ${iconButton('delete-cg', '删除', 'trash', `data-index="${entry.index}"`, 'danger')}
          </div>
        </div>
      </div>
    </article>`;
  }
  if (entry.type === 'custom-audio') {
    const a = entry.item;
    const playing = S.settings.audio?.bgmId === a.id && !S.settings.audio?.muted;
    return `<article class="audio-card ${playing ? 'is-playing' : ''}">
      <div class="audio-card-meta">
        <strong>${E(a.name)}</strong>
        <small>自定义音频 · ${formatTime(a.at)}</small>
      </div>
      <div class="inline-actions">
        ${selectBox}
        <button type="button" class="btn ${playing ? 'primary' : 'quiet'} compact" data-action="play-bgm-asset" data-audio-id="${E(a.id)}">
          ${I(playing ? 'stop' : 'play')}<span>${playing ? '停止' : '设为 BGM'}</span>
        </button>
        ${iconButton('delete-audio-asset', '删除', 'trash', `data-index="${entry.index}"`, 'danger')}
      </div>
    </article>`;
  }
  return '';
}

function assetPackEditModal(packId) {
  const entries = collectNormalizedAssets(S, libraryRows());
  const pack = listAssetPacks(S, entries).find(p => p.id === packId);
  if (!pack) return;
  showModal(`编辑素材包 · ${E(pack.name)}`, `
    <form id="asset-pack-edit-form" data-pack-id="${E(pack.id)}" data-pack-kind="${E(pack.kind)}">
      <div class="story-cover-editor">
        <div class="story-cover-preview">${renderCoverBox(pack.cover, pack.name, pack.coverCleared ? null : (pack.game || null))}</div>
        <div class="story-cover-actions">
          <strong>素材包封面（可自定义）</strong>
          <div class="inline-actions" style="margin-top:6px">
            ${button('upload-pack-cover', '上传封面', 'upload', 'quiet compact')}
            <button type="button" class="btn quiet compact danger-text" data-action="clear-pack-cover" ${pack.cover ? '' : 'hidden'}>${I('unlink')}<span>清除封面</span></button>
          </div>
        </div>
      </div>
      <input type="hidden" name="cover" value="${E(pack.cover || '')}" />
      <input type="hidden" name="coverCleared" value="${pack.coverCleared ? '1' : '0'}" />
      ${field('素材包名称', 'name', pack.name, { required: true, maxlength: 80 })}
      <div class="modal-actions">
        ${pack.kind === 'game' ? button('game-export-id', '导出 ZIP', 'download', 'quiet', `data-id="${E(pack.game.id)}"`) : ''}
        ${button('delete-asset-pack', '删除素材包', 'trash', 'quiet danger-text', `data-pack-id="${E(pack.id)}"`)}
        <button type="submit" class="btn primary">${I('check')}<span>保存</span></button>
      </div>
    </form>
  `);
}

function stopGameAudioPreview() {
  if (!previewAudio) return;
  previewAudio.audio.pause();
  URL.revokeObjectURL(previewAudio.url);
  previewAudio = null;
}

function showGameImageUse(row) {
  const bindTargets = collectSelectableCharacters(S.characters, S.characterLibrary);
  showModal('使用游戏素材', `
    <div class="game-workbench">
      <div class="use-asset-preview">${gameMediaThumb(row)}</div>
      <p title="${E(row.source)}">${E(row.game.manifest.title)} · ${E(row.name)}</p>
      <div class="game-toolbar">
        ${button('game-asset-background', '设为场景背景', 'image', 'quiet', `data-ref="${E(row.ref)}"`)}
        ${button('game-asset-download', '下载原始文件', 'download', 'quiet', `data-ref="${E(row.ref)}"`)}
        ${row.roles.includes('image') ? button('game-asset-classify', '分类', null, 'quiet', `data-ref="${E(row.ref)}"`) : ''}
      </div>
      ${bindTargets.length ? `<form id="game-image-bind-form" class="game-toolbar">
        <input type="hidden" name="ref" value="${E(row.ref)}">
        ${select('角色', 'target', '', [['', '选择角色'], ...bindTargets.map(item => [item.value, E(item.label)])])}
        ${field('差分名称', 'label', '', { placeholder: '留空设为默认立绘' })}
        <button class="btn primary" type="submit">绑定角色</button>
      </form>` : ''}
    </div>
  `);

}

function gameAssetClassification(row) {
  const roles = row.roles.includes('image') ? ['bg', 'portrait', 'cg'] : ['bgm', 'sfx', 'voice'];
  showModal('素材分类', `<form id="game-asset-classification" class="game-workbench">
    <p title="${E(row.source)}">${E(row.name)}</p>
    <input type="hidden" name="ref" value="${E(row.ref)}">
    ${select('分类', 'role', roles[0], roles.map(role => [role, mediaLabels[role]]))}
    <div class="modal-actions"><button type="submit" class="btn primary">保存分类</button></div>
  </form>`);
}

function gameBindingReview(game, id) {
  const issues = Object.entries(game.manifest.mediaIssues || {});
  const [key, issue] = issues.find(([key]) => key === id) || issues[0] || [];
  const rows = rowsForGame(game);
  showModal('核对素材引用', `
    <div class="game-workbench">
      <p>${E(game.manifest.title)} · ${issues.length ? `${issues.length} 项待确认` : '素材引用已核对完毕'}</p>
      ${issue ? `<label class="field"><span>待绑定引用</span><select data-game-binding-choice data-game-id="${E(game.id)}">${issues.map(([value, item]) => `<option value="${E(value)}" ${value === key ? 'selected' : ''}>${E(item.reference)} · ${E(mediaLabels[item.role])}${item.scriptPath ? ' · ' + E(item.scriptPath) : ''}</option>`).join('')}</select></label>
      <form class="game-workbench" data-game-binding>
        <input type="hidden" name="gameId" value="${E(game.id)}"><input type="hidden" name="issueId" value="${E(key)}">
        <p>${issue.candidates.length ? `找到 ${issue.candidates.length} 个同名候选，请核对完整路径。` : '找不到对应文件。可从已入库素材选取，或补传文件。'}</p>
        <label class="field"><span>从素材库选择</span><select name="path"><option value="">请选择完整路径</option>${rows.filter(row => supportsMediaRole(row.path, issue.role)).sort((a, b) => Number(issue.candidates.includes(b.path)) - Number(issue.candidates.includes(a.path))).map(row => `<option value="${E(row.path)}">${issue.candidates.includes(row.path) ? '候选 · ' : ''}${E(row.source)}</option>`).join('')}</select></label>
        ${filePicker({ name: 'replacement', label: '补传素材', accept: isImageRole(issue.role) ? 'image/*' : 'audio/*' })}
        <div class="modal-actions"><button class="btn primary" type="submit">确认绑定</button></div>
      </form>` : ''}
    </div>
  `, true);
}

const registeredMediaPaths = new WeakMap();
function resolveGameAssetRef(game, value) {
  if (!value || typeof value !== 'string') return '';
  const ref = parseMediaReference(value);
  if (!ref && safeImage(value)) return value;
  const assets = game?.manifest?.assets;
  if (!assets) return '';
  if (!ref && Object.hasOwn(assets, value)) return mediaReference(game.id, assets[value]);
  if (!registeredMediaPaths.has(assets)) registeredMediaPaths.set(assets, new Set(Object.values(assets)));
  const path = ref?.path || value;
  return registeredMediaPaths.get(assets).has(path) ? mediaReference(game.id, path) : '';
}

function syncGameLibraryCards(game, { register = false, state = S } = {}) {
  const rows = rowsForGame(game);
  for (const card of game.lore.characters) {
    const index = state.characterLibrary.findIndex(c => c.id === card.id && (
      c.gameMediaId === game.id || (!register && !c.gameMediaId && c.group === game.manifest.title)
    ));
    if (index >= 0) {
      const merged = {
        ...state.characterLibrary[index],
        ...(card.cover && !state.characterLibrary[index].cover ? { cover: card.cover } : {}),
        ...(card.unitIds?.length && !state.characterLibrary[index].unitIds?.length ? { unitIds: clone(card.unitIds) } : {})
      };
      state.characterLibrary[index] = attachGameVariants(game, [merged], rows)[0];
    } else if (register) state.characterLibrary.push({ ...clone(card), group: game.manifest.title });
  }
}

function configureWorkspaceFromGame(game, state) {
  const localPlayerId = reserveLibraryIds(state, game);
  const activate = !game.manifest.assetOnly;
  const manifestUpdates = {};
  const resolvedGameCover = resolveGameAssetRef(game, game.manifest.cover);
  if (resolvedGameCover) manifestUpdates.cover = resolvedGameCover;
  const resolvedAssetCover = resolveGameAssetRef(game, game.manifest.assetCover);
  if (resolvedAssetCover) manifestUpdates.assetCover = resolvedAssetCover;
  if (Object.keys(manifestUpdates).length) game.manifest = { ...game.manifest, ...manifestUpdates };
  for (const card of game.lore?.characters || []) {
    if (card?.cover) card.cover = resolveGameAssetRef(game, card.cover) || card.cover;
  }
  syncGameLibraryCards(game, { register: true, state });
  if (game.lore?.world) {
    const resolvedWorldCover = resolveGameAssetRef(game, game.lore.world.cover || '');
    const factions = Array.isArray(game.lore.world.factions) ? clone(game.lore.world.factions) : [];
    const worldCopy = {
      ...validateWorld(clone(game.lore.world)),
      id: game.lore.world.id || `world-${game.id}`,
      group: game.manifest.title,
      ...(resolvedWorldCover && { cover: resolvedWorldCover }),
      factions
    };
    game.lore.world.id = worldCopy.id;
    if (resolvedWorldCover) game.lore.world.cover = resolvedWorldCover;
    game.lore.world.factions = clone(factions);
    state.worldLibrary.unshift(clone(worldCopy));
    if (activate) state.worldUnits = clone(worldCopy.factions);
  }
  if (Array.isArray(game.lore?.subworlds) && game.lore.subworlds.length) {
    state.subWorlds.push(...clone(game.lore.subworlds));
  }
  const protagonist = game.lore?.protagonist;
  if (protagonist?.name) {
    state.userCards ||= [];
    const card = normalizeUnifiedCard({
      ...protagonist,
      id: localPlayerId,
      packageRoleId: protagonist.id,
      name: protagonist.name,
      subtitle: protagonist.subtitle || protagonist.bio || `${game.manifest.title} 原主人公`,
      description: protagonist.description || protagonist.identity || '',
      portrait: resolveGameAssetRef(game, protagonist.portrait || protagonist.avatar)
        || '',
      cover: resolveGameAssetRef(game, protagonist.cover) || '',
      reference: resolveGameAssetRef(game, protagonist.reference) || '',
      expressions: (protagonist.expressions || []).map(item => ({ ...item, image: resolveGameAssetRef(game, item.image) || item.image })),
      actions: (protagonist.actions || []).map(item => ({ ...item, image: resolveGameAssetRef(game, item.image) || item.image })),
      gameMediaId: game.id
    });
    state.userCards.unshift(card);
    if (activate && (!state.activeUserCardId || !state.userCards.some(u => u.id === state.activeUserCardId))) {
      state.activeUserCardId = card.id;
    }
  }
  if (!game.manifest?.assetOnly && state.settings.audio?.bgmId && parseMediaReference(state.settings.audio.bgmId)) {
    state.settings.audio = { ...DEFAULT_AUDIO_SETTINGS, ...(state.settings.audio || {}), bgmId: '' };
  }
}

async function commitGameInstall(item, media, { update = false, includeFlows = true } = {}) {
  if (busy) throw new Error('请先停止生成再导入作品');
  const flows = includeFlows ? prepareCharacterFlows(item) : [];
  stopAuto();
  try {
    await putGameMedia(item.id, media);
    await saveWrite;
    if (busy) throw new Error('正在生成剧情，请稍后重试');
    const staged = stageGameInstall(S, item);
    if (!update && !item.manifest.assetOnly) staged.saves = savesOnStorySwitch(S, { gameId: item.id });
    if (!update) configureWorkspaceFromGame(item, staged);
    installCharacterFlows(staged, item, flows);
    if (!update && !item.manifest.assetOnly) {
      if (item.lore?.protagonist?.name) staged.story.player = activePlayerInfo(staged);
      openGameTimeline(staged, item);
    }
    else archiveTimeline(staged, staged.games);
    clearPendingStageSave();
    await persist(staged);
    S = staged;
  } catch (error) {
    // The update contains only new paths. Never roll back previously
    // installed files or leave a failed import in the live workspace.
    await deleteGameMedia(item.id, update ? [...media.keys()] : null).catch(() => {});
    throw error;
  }
}

async function updateCompatibleGameLibrary(installed, incoming) {
  const { manifest, media } = incoming;
  const existingPaths = new Set(Object.values(installed.manifest.assets));
  const required = installed.mediaRemoved ? media : new Map([...media].filter(([path]) => !existingPaths.has(path)));
  const item = {
    ...installed, lore: clone(installed.lore), timelines: (installed.timelines || []).map(t => ({ ...t })),
    mediaRemoved: false, storyRemoved: false,
    manifest: {
      ...installed.manifest,
      ...(manifest.characterWorkflows && { characterWorkflows: manifest.characterWorkflows }),
      assets: { ...manifest.assets, ...installed.manifest.assets },
      mediaCatalog: { ...manifest.mediaCatalog, ...installed.manifest.mediaCatalog },
      characterAliases: { ...installed.manifest.characterAliases, ...manifest.characterAliases },
      presentationAssets: [...new Set([...(installed.manifest.presentationAssets || []), ...(manifest.presentationAssets || [])])],
      assetLibraryVersion: manifest.assetLibraryVersion
    }
  };
  await commitGameInstall(item, required, { update: true, includeFlows: !!manifest.characterWorkflows });
  if (S.story.gameId === item.id) await refreshGameMedia();
  if (modal.open) modal.close();
  render();
  toast(`已更新《${item.manifest.title}》的素材分类`);
}

function assetsView() {
  const entries = collectNormalizedAssets(S, libraryRows());
  const packs = listAssetPacks(S, entries);
  const currentPack = assetNav.packId ? packs.find(p => p.id === assetNav.packId) : null;
  const header = pageTitle('素材库', '',
    (currentPack ? '' : button('assets-new', '新建素材包', 'plus', 'primary'))
    + button('assets-import', '导入', 'upload', 'quiet')
    + button('toggle-assets-manage', assetsManageMode ? '完成' : '管理', 'settings', assetsManageMode ? 'primary' : 'quiet'));

  if (!currentPack) {
    assetNav = { packId: '', category: '', folderId: '' };
    const allPackIds = packs.map(p => p.id);
    const allPacksSelected = allPackIds.length > 0 && allPackIds.every(id => selectedAssetPackIds.has(id));
    return `
      ${header}
      ${assetsManageMode && packs.length ? `
        <div class="manage-toolbar">
          <span>已选择 ${selectedAssetPackIds.size} 个素材包</span>
          <div class="inline-actions" style="margin-top:0">
            <button type="button" class="btn quiet compact" data-action="select-all-asset-packs">${allPacksSelected ? '取消全选' : '全选'}</button>
            <button type="button" class="btn quiet compact danger-text" data-action="delete-selected-asset-packs" ${selectedAssetPackIds.size ? '' : 'disabled'}>删除所选 (${selectedAssetPackIds.size})</button>
          </div>
        </div>
      ` : ''}
      ${packs.length ? `
        <div class="cover-card-grid">
          ${packs.map(p => `
            <article class="cover-card asset-pack-card ${selectedAssetPackIds.has(p.id) ? 'is-active' : ''}">
              <div class="cover-card-media-wrap">
                <div class="asset-pack-trigger" data-action="asset-open-pack" data-pack-id="${E(p.id)}" role="button" tabindex="0">
                  ${renderCoverBox(p.cover, p.name, p.coverCleared ? null : (p.game || null), `<span class="cover-card-badge">${p.count} 项</span>`)}
                </div>
                ${assetsManageMode ? `<label class="cover-select-check"><input type="checkbox" data-select-asset-pack="${E(p.id)}" ${selectedAssetPackIds.has(p.id) ? 'checked' : ''} aria-label="选择 ${E(p.name)}" /></label>` : ''}
              </div>
              <div class="cover-card-body">
                <h3>${E(p.name)}</h3>
              </div>
              <div class="cover-card-actions cols-2">
                ${button('asset-open-pack', '打开', 'folder', 'primary compact', `data-pack-id="${E(p.id)}"`)}
                ${button('edit-asset-pack', '编辑', 'edit', 'quiet compact', `data-pack-id="${E(p.id)}"`)}
              </div>
            </article>
          `).join('')}
        </div>
      ` : empty('暂无素材包', '', 'image')}
    `;
  }
  if (librarySelection.size) {
    const packKeys = new Set(entries.filter(entry => entry.packId === currentPack.id).map(entry => entry.key));
    for (const key of librarySelection) if (!packKeys.has(key)) librarySelection.delete(key);
  }

  const nodeView = listNodeContents(S, entries, {
    packId: currentPack.id,
    category: assetNav.category || '',
    folderId: assetNav.folderId || null,
    query: gameMediaQuery
  });

  const catObj = ASSET_CATEGORIES.find(c => c.id === assetNav.category);
  const crumbs = [
    `<button type="button" class="text-btn" data-action="asset-crumb" data-pack-id="" data-category="" data-folder-id="">素材库</button>`,
    `<span>/</span>`,
    `<button type="button" class="text-btn ${!assetNav.category ? 'is-active-crumb' : ''}" data-action="asset-crumb" data-pack-id="${E(currentPack.id)}" data-category="" data-folder-id="">${E(currentPack.name)}</button>`
  ];
  if (catObj) {
    crumbs.push(`<span>/</span>`);
    crumbs.push(`<button type="button" class="text-btn ${!assetNav.folderId ? 'is-active-crumb' : ''}" data-action="asset-crumb" data-pack-id="${E(currentPack.id)}" data-category="${E(catObj.id)}" data-folder-id="">${E(assetCategoryLabel(S, currentPack.id, catObj.id))}</button>`);
  }
  for (const seg of nodeView.breadcrumb || []) {
    crumbs.push(`<span>/</span>`);
    crumbs.push(`<button type="button" class="text-btn ${seg.id === assetNav.folderId ? 'is-active-crumb' : ''}" data-action="asset-crumb" data-pack-id="${E(currentPack.id)}" data-category="${E(catObj?.id || 'custom')}" data-folder-id="${E(seg.id)}">${E(seg.name)}</button>`);
  }

  const audioItems = (nodeView.items || []).filter(e => e.type === 'custom-audio' || e.row?.roles?.some(isAudioRole));
  const visualItems = (nodeView.items || []).filter(e => !audioItems.includes(e));
  const pageIdx = gameMediaPages.image || 0;
  const pagedVisual = visualItems.slice(pageIdx * mediaPageSize, (pageIdx + 1) * mediaPageSize);
  const audioPageIdx = gameMediaPages.audio || 0;
  const pagedAudio = audioItems.slice(audioPageIdx * mediaPageSize, (audioPageIdx + 1) * mediaPageSize);
  assetGroupSelectionKeys = assetsManageMode ? assetSelectionGroups(entries, currentPack.id, nodeView) : new Map();
  assetPageSelectionKeys = [...new Set([
    ...[...assetGroupSelectionKeys.values()].flat(),
    ...[...pagedVisual, ...pagedAudio].map(entry => entry.key)
  ])];
  const groupCheckbox = (id, name) => `
    <label class="asset-group-select">
      <input type="checkbox" data-asset-group="${E(id)}" aria-label="选择 ${E(name)} 中的素材"
        ${assetGroupSelectionKeys.get(id)?.length ? '' : 'disabled'}>
    </label>`;

  return `
    ${header}
    <div class="asset-breadcrumb-bar">
      <div class="asset-crumbs">${crumbs.join('')}</div>
      <div class="inline-actions" style="margin-top:0">
        ${button('create-asset-subfolder', '新建子分类', 'plus', 'quiet compact')}
        ${assetNav.folderId
          ? button('rename-asset-subfolder', '重命名子分类', 'edit', 'quiet compact', `data-folder-id="${E(assetNav.folderId)}"`)
          : assetNav.category
            ? button('rename-asset-category', '重命名分类', 'edit', 'quiet compact')
            : button('edit-asset-pack', '编辑素材包', 'edit', 'quiet compact', `data-pack-id="${E(currentPack.id)}"`)}
      </div>
    </div>

    ${assetsManageMode ? `
      <div class="manage-toolbar" data-asset-selection-toolbar>
        <span></span>
        <div class="inline-actions" style="margin-top:0">
          ${assetPageSelectionKeys.length ? button('library-select-page', '选中本页', null, 'quiet compact') : ''}
          ${button('library-clear-selection', '清空已选', null, 'quiet compact', 'hidden')}
          ${button('move-asset-tree-items', '移动到分类', null, 'primary compact', 'disabled')}
          ${button('delete-selected-assets', '删除所选', null, 'quiet compact danger-text', 'disabled')}
        </div>
      </div>
    ` : ''}

    <form id="game-media-search" class="game-toolbar" style="margin-bottom:16px">
      <input type="search" name="query" value="${E(gameMediaQuery)}" placeholder="在当前位置按文件名或角色搜索…" aria-label="搜索素材">
      <button type="submit" class="btn quiet">搜索</button>
    </form>

    ${nodeView.mode === 'categories' ? `
      <div class="asset-category-grid">
        ${nodeView.categories.map(cat => `
          <div class="asset-category-tile">
            <button type="button" class="export-format-btn asset-cat-card" data-action="asset-open-category" data-category="${E(cat.id)}">
              ${I(cat.icon)}
              <strong>${E(cat.label)}</strong>
              <small>${cat.count} 项</small>
            </button>
            ${assetsManageMode ? `<div class="asset-category-controls">
              ${groupCheckbox(cat.id, cat.label)}
              ${iconButton('rename-asset-category', `重命名 ${E(cat.label)}`, 'edit', `data-category="${E(cat.id)}"`)}
            </div>` : ''}
          </div>
        `).join('')}
      </div>
    ` : ''}

    ${nodeView.folders?.length ? `
      <div class="library-directory">
        ${nodeView.folders.map(f => `
          <div class="character-folder-row">
            <button type="button" class="export-format-btn library-folder" data-action="asset-open-folder" data-folder-id="${E(f.id)}">
              ${I('folder')}<strong>${E(f.name)}</strong><small>${f.itemCount} 项</small>
            </button>
            ${assetsManageMode ? `
              ${groupCheckbox(f.id, f.name)}
              ${iconButton('rename-asset-subfolder', '重命名分类', 'edit', `data-folder-id="${E(f.id)}"`)}
              ${f.virtual ? '' : iconButton('delete-asset-subfolder', '删除分类', 'trash', `data-folder-id="${E(f.id)}"`, 'danger')}
            ` : ''}
          </div>
        `).join('')}
      </div>
    ` : ''}

    ${pagedVisual.length ? `<div class="asset-grid">${pagedVisual.map(assetEntryCardHtml).join('')}</div>${mediaPager('image', visualItems.length)}` : ''}
    ${pagedAudio.length ? `<div class="audio-grid" style="margin-top:16px">${pagedAudio.map(assetEntryCardHtml).join('')}</div>${mediaPager('audio', audioItems.length)}` : ''}
    ${nodeView.mode === 'folder' && !nodeView.folders.length && !nodeView.items.length
      ? empty('当前分类暂无素材', '可新建子分类或导入素材。', assetNav.category === 'custom' ? 'folder' : 'image') : ''}
  `;
}

function syncAssetSelection() {
  const toolbar = root.querySelector('[data-asset-selection-toolbar]');
  if (!toolbar) return;
  const count = librarySelection.size;
  const removableCount = [...librarySelection].filter(key => /^(?:asset|cg|audio):/.test(key)).length;
  const allPage = assetPageSelectionKeys.length > 0 && assetPageSelectionKeys.every(key => librarySelection.has(key));
  toolbar.firstElementChild.textContent = `已选择 ${count} 项`;
  const pageButton = toolbar.querySelector('[data-action="library-select-page"] span');
  if (pageButton) pageButton.textContent = allPage ? '取消本页全选' : '选中本页';
  toolbar.querySelector('[data-action="library-clear-selection"]').hidden = count === 0;
  const move = toolbar.querySelector('[data-action="move-asset-tree-items"]');
  move.disabled = count === 0;
  move.querySelector('span').textContent = `移动到分类 (${count})`;
  const remove = toolbar.querySelector('[data-action="delete-selected-assets"]');
  remove.disabled = removableCount === 0;
  remove.querySelector('span').textContent = `删除所选 (${removableCount})`;
  for (const input of root.querySelectorAll('[data-library-key]')) {
    input.checked = librarySelection.has(input.dataset.libraryKey);
  }
  for (const input of root.querySelectorAll('[data-asset-group]')) {
    const keys = assetGroupSelectionKeys.get(input.dataset.assetGroup) || [];
    const selected = keys.filter(key => librarySelection.has(key)).length;
    input.checked = selected > 0 && selected === keys.length;
    input.indeterminate = selected > 0 && selected < keys.length;
  }
}

function groupSaves() {
  const groups = new Map();
  for (const save of S.saves) {
    const game = resolveSavePackage(save, S.games);
    const packageId = save.story?.gameId;
    const key = packageId ? 'package:' + (game ? savedPackageKey(game) : save.package?.key || packageId) : 'standalone';
    const title = packageId ? game?.manifest.title || save.package?.title || save.story?.title || '未知作品包' : '自建故事与独立对话';
    if (!groups.has(key)) groups.set(key, { title, entries: [] });
    groups.get(key).entries.push({ save, missingPackage: Boolean(packageId && !game) });
  }
  return groups;
}

function savesView() {
  const groups = groupSaves();
  const packageFilter = groups.has(savePackageFilter) ? savePackageFilter : '';
  const filtered = [...groups].filter(([key]) => !packageFilter || key === packageFilter)
    .map(([, group]) => ({
      ...group,
      entries: group.entries.filter(({ save }) => saveFilter === 'all' || (saveFilter === 'auto') === isAutomaticSave(save))
    })).filter(group => group.entries.length);
  const totalVisible = filtered.reduce((total, group) => total + group.entries.length, 0);
  const autoCount = S.saves.filter(isAutomaticSave).length;
  const kindName = { manual: '手动存档', auto: '自动存档', switch: '切换快照', import: '导入存档' };
  return `
    ${pageTitle('存档库', '',
      button('quick-save', '新建', 'plus', 'primary')
      + button('import-save-direct', '导入', 'upload', 'quiet')
      + button('select-saves', selectingSaves ? '完成' : '管理', 'settings', selectingSaves ? 'primary' : 'quiet'))}
    ${selectingSaves && S.saves.length ? `
      <div class="manage-toolbar">
        <span>已选择 ${selectedSaves.size} 项</span>
        <div class="inline-actions" style="margin-top:0">
          ${totalVisible ? button('select-visible-saves', '全选当前', 'check', 'quiet compact') : ''}
          ${button('delete-selected-saves', `删除所选 (${selectedSaves.size})`, 'trash', 'quiet compact danger-text', selectedSaves.size ? '' : 'disabled')}
          ${autoCount ? button('clear-autosaves', '清理自动快照', 'trash', 'quiet compact') : ''}
          ${button('clear-saves', '清空全部', 'trash', 'quiet compact danger-text')}
        </div>
      </div>
    ` : ''}
    ${S.saves.length ? `<div class="save-filters">
      ${select('作品来源', 'savePackageFilter', packageFilter, [['', '全部来源'], ...[...groups].map(([key, group]) => [key, E(group.title)])])}
      <div class="filter-pills">
        ${[['all', '全部'], ['manual', '手动与导入'], ['auto', '自动快照']].map(([id, lbl]) => `
          <button type="button" aria-pressed="${saveFilter === id}" class="filter-pill ${saveFilter === id ? 'active' : ''}" data-action="filter-saves" data-filter="${id}">${lbl}</button>
        `).join('')}
      </div>
    </div>` : ''}
    ${filtered.map(({ title, entries }) => `<section class="save-group">
      ${sectionHeader(E(title), entries.length)}
      <div class="save-list">
      ${entries.map(({ save: s, missingPackage }) => {
        const story = s.story || {};
        const kind = kindName[saveKind(s)];
        const name = s.label || kind;
        const subtitle = [story.title, story.fork?.name, story.chapter, Number.isFinite(story.turn) ? `第 ${story.turn + 1} 幕` : ''].filter(Boolean).join(' · ');
        const target = `data-save-id="${E(s.id)}"`;
        const memory = describeStageMemories(story).trim();
        return `
          <article class="save-row">
            ${selectingSaves ? `<input type="checkbox" aria-label="选择 ${E(name)}" data-save-choice="${E(s.id)}" ${selectedSaves.has(s.id) ? 'checked' : ''}>` : ''}
            <div class="save-row-body">
              <h3>${E(name)}</h3>
              <small>${E(subtitle)}</small>
              <small>${E([name !== kind ? kind : '', s.at ? formatTime(s.at) : '', missingPackage ? '需要原作品包' : ''].filter(Boolean).join(' · '))}</small>
              ${memory ? `<small>记忆：${E(memory.slice(0, 52))}${memory.length > 52 ? '…' : ''}</small>` : ''}
            </div>
            <div class="save-row-actions">
              ${button('load-save', '读取', 'play', 'primary compact', target)}
              ${iconButton('rename-save', '编辑存档', 'edit', target)}
              ${iconButton('export-save', '导出', 'download', target)}
              ${iconButton('delete-save', '删除', 'trash', target, 'danger')}
            </div>
          </article>
        `;
      }).join('')}
      </div></section>`).join('') || empty('暂无存档', '', 'save')}
    ${S.story.checkpoints.length ? `
      ${sectionHeader('当前舞台时间线', `${S.story.checkpoints.length} 个节点`, button('clear-checkpoints', '清空时间线', 'trash', 'quiet compact danger-text'))}
      <div class="timeline">
        ${S.story.checkpoints.map((p, i) => `
          <div class="timeline-row">
            <button type="button" class="timeline-item-btn" data-action="rollback-to" data-index="${i}">
              <span class="timeline-dot"></span>
              <span class="timeline-index">${String(p.turn + 1).padStart(2, '0')}</span>
              <span class="timeline-body">
                <strong>${E(p.chapter || '序章')} · ${E(p.line?.speaker || '旁白')}</strong>
                <small>${E((p.line?.text || '').slice(0, 96))}</small>
              </span>
              <span class="timeline-back">回溯 ${I('back')}</span>
            </button>
            ${iconButton('delete-checkpoint', '删除节点', 'trash', `data-index="${i}"`, 'danger')}
          </div>
        `).join('')}
      </div>
    ` : ''}
  `;
}

async function refreshMcpBridgeStatus(silent = true) {
  if (typeof window !== 'undefined' && window.AndroidBridge) return null;
  if (!isMcpManagerEnabled()) { mcpBridgeStatus = null; return null; }
  try {
    mcpBridgeStatus = await api('mcp/status', {});
    return mcpBridgeStatus;
  } catch (err) {
    if (!silent) toast(err.message || '获取 MCP 状态失败', true);
    return null;
  }
}

async function copySnippetText(text) {
  if (!text) return;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      toast('已复制到剪贴板');
      return;
    }
  } catch {}
  const area = document.createElement('textarea');
  area.value = text;
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  document.execCommand('copy');
  area.remove();
  toast('已复制到剪贴板');
}

function connectionForm(kind) {
  if (kind === 'image') {
    return `
      <div class="rf-page-head">
        <div>
          <h2>图像生成工作流</h2>
          <p class="muted">可视化串联提示词整理、多协议图像生成与后处理节点；每个角色与素材包均可保存一条专属工作流。</p>
        </div>
      </div>
      <div id="image-workflow-studio-mount" class="rf-studio-host"></div>
    `;
  }
  if (kind === 'tts') {
    return `
      <div class="rf-page-head">
        <div>
          <h2>语音合成工作流</h2>
          <p class="muted">在「试听与保存」节点设置自动朗读与播放规则。角色可绑定专属工作流。</p>
        </div>
      </div>
      <div id="tts-workflow-studio-mount" class="rf-studio-host"></div>
    `;
  }
  const c = S.settings.llm;
  const sampling = dialogueSamplingValues(S.settings);
  const protocols = [['openai', 'OpenAI Chat Completions / 兼容网关'], ['openai-responses', 'OpenAI Responses'], ['anthropic', 'Anthropic Messages'], ['gemini', 'Google Gemini']];
  return `
    <div class="model-columns">
      <div class="model-column">
        <form id="connection-form" data-kind="llm" class="settings-form panel">
          <h2>连接</h2>
          ${select('API 协议', 'protocol', c.protocol, protocols)}
          ${field('API 地址', 'baseUrl', c.baseUrl || '', { type: 'url', required: true })}
          ${field('API Key', 'apiKey', c.apiKey, { type: 'password', placeholder: '保存在本机，清空后保存即可删除' })}
          ${field('模型名称', 'model', c.model, { required: true, placeholder: '填写模型 ID' })}
          ${select('运行模式', 'mode', S.settings.mode, [['demo', '本地演示'], ['live', 'AI 自主叙事']])}
          <div class="inline-actions">
            <button class="btn primary" type="submit">${I('check')}<span>保存连接</span></button>
            ${button('test-connection', '测试连接', 'play', 'quiet', 'data-kind="llm"')}
          </div>
          <p class="form-error" role="alert"></p>
        </form>
        <form id="sampling-form" class="settings-form panel">
          <h2>采样参数</h2>
          <div class="form-grid">
            ${field('温度', 'temperature', sampling.temperature, { type: 'number', min: 0, max: 2, step: 0.01, required: true })}
            ${field('Top-P', 'topP', sampling.topP ?? '', { type: 'number', min: 0, max: 1, step: 'any', placeholder: '服务端默认' })}
            ${field('最大输出 tokens', 'maxTokens', sampling.maxTokens ?? '', { type: 'number', min: 256, max: 8192, placeholder: '服务端默认' })}
            ${field('Top-K', 'topK', sampling.topK || '', { type: 'number', min: 1, max: 1000, step: 1, placeholder: '服务端默认' })}
          </div>
          <button class="btn primary" type="submit">保存采样参数</button>
        </form>
      </div>
      <div class="model-column">
        ${memoryForm(protocols)}
        ${dialoguePresetsPanel()}
      </div>
    </div>`;
}

function memoryForm(protocols) {
  const m = { ...defaultMemory, ...S.settings.dialogueMemory };
  const c = S.settings.memoryLlm || {};
  return `
    <form id="memory-form" class="settings-form panel">
      <h2>记忆</h2>
      <div class="form-grid">
        ${field('短期记忆（轮）', 'memoryLength', S.settings.memoryLength, { type: 'number', min: 2, max: 100, required: true })}
        ${select('长期记忆', 'memoryEnabled', m.enabled ? 'on' : 'off', [['on', '开启'], ['off', '关闭']])}
      </div>
      ${field('舞台记忆', 'memory', S.story.memory || '', {
        textarea: true, rows: 4, hint: '手动编辑后会作为舞台公开记忆，自动总结按角色和时间线保存。'
      })}
      ${Object.values(S.story.roleLongMemories || {}).some(record => record?.memory) ? `
        <details><summary>角色与旁白的记忆</summary>
          <textarea aria-label="角色与旁白的记忆" rows="6" readonly>${E(describeStageMemories({ roleLongMemories: S.story.roleLongMemories }))}</textarea>
        </details>` : ''}
      <details>
        <summary>注入与总结</summary>
        <div class="form-grid">
          ${select('记忆策略', 'strategy', m.strategy, [['inline', '随剧情更新'], ['rolling', '滚动保留'], ['compress', '达到上限时压缩'], ['relevant', '按相关度选取']])}
          ${select('注入位置', 'position', m.position, memoryPositions)}
          ${select('深度注入角色', 'memoryRole', m.role, [['system', '系统'], ['user', '用户'], ['assistant', '助手']])}
          ${field('注入深度', 'memoryDepth', m.depth, { type: 'number', min: 0, max: 999, required: true })}
          ${field('自动总结间隔（消息）', 'interval', m.interval, { type: 'number', min: 0, max: 200, required: true, hint: '0 关闭定期总结' })}
          ${field('记忆上限（条）', 'limit', m.limit, { type: 'number', min: 1, max: 1000, required: true })}
          ${field('压缩目标（%）', 'target', m.target, { type: 'number', min: 1, max: 99, required: true })}
        </div>
        ${field('注入提示词', 'injection', m.injection, { textarea: true, rows: 2, hint: '用 {{memories}} 引用记忆' })}
        ${field('总结提示词', 'summary', m.summary, { textarea: true, rows: 3 })}
        ${field('压缩提示词', 'compression', m.compression, { textarea: true, rows: 3 })}
      </details>
      <details>
        <summary>长期记忆 API</summary>
        ${select('API 协议', 'memoryProtocol', c.protocol || '', [['', '跟随对话模型'], ...protocols])}
        ${field('API 地址', 'memoryUrl', c.baseUrl || '', { type: 'url' })}
        ${field('模型名称', 'memoryModel', c.model || '')}
        ${field('API Key', 'memoryKey', c.apiKey || '', { type: 'password' })}
      </details>
      <button class="btn primary" type="submit">保存记忆设置</button>
      <p class="form-error" role="alert"></p>
    </form>`;
}

const dialogueRoles = [['system', '系统'], ['user', '用户'], ['assistant', '助手']];
const dialogueRuleScenes = [
  ['normal', '正常回复'], ['continue', '继续剧情'], ['impersonate', '代写玩家回复'],
  ['regenerate', '重新生成'], ['quiet', '后台请求'], ['swipe', '切换回复']
];
function dialoguePresetsPanel() {
  const active = activeDialoguePreset(S.settings);
  const presets = S.settings.dialoguePresets || [];
  const isDefault = active.id === DEFAULT_DIALOGUE_PRESET_ID;
  const rules = new Map(active.prompts.map(row => [row.identifier, row]));
  const order = ruleOrder(active);
  return `
    <section class="settings-form panel">
      <h2>对话预设</h2>
      ${select('当前预设', 'activeDialoguePreset', active.id, [[DEFAULT_DIALOGUE_PRESET_ID, '默认叙事'], ...presets.map(p => [p.id, E(p.name)])])}
      <div class="inline-actions">
        ${button('new-dialogue-preset', '新建', 'plus', 'quiet compact')}
        ${button('import-dialogue-preset', '导入 JSON', 'upload', 'quiet compact')}
        ${button('export-dialogue-preset', '导出', 'download', 'quiet compact')}
        ${button('edit-dialogue-preset', '预设设置', 'settings', 'quiet compact')}
        ${button('edit-dialogue-rule', '添加规则', 'plus', 'quiet compact')}
        ${isDefault ? button('reset-default-dialogue-preset', '恢复默认预设', 'refresh', 'quiet compact') : ''}
      </div>
      <div class="model-rule-list">${order.map(({ identifier, enabled }, index) => {
        const rule = rules.get(identifier);
        if (!rule) return '';
        const attrs = `data-id="${E(identifier)}"`;
        return `<div class="model-rule">
          <label><input type="checkbox" data-dialogue-rule="${E(identifier)}" ${enabled ? 'checked' : ''}> <span>${E(rule.name)}</span></label>
          <small>${rule.injection_position ? `深度 ${rule.injection_depth}` : ''}</small>
          <div class="model-rule-actions">
            ${iconButton('move-dialogue-rule', '上移', 'up', `${attrs} data-step="-1" ${index === 0 ? 'disabled' : ''}`)}
            ${iconButton('move-dialogue-rule', '下移', 'down', `${attrs} data-step="1" ${index === order.length - 1 ? 'disabled' : ''}`)}
            ${iconButton('edit-dialogue-rule', '编辑规则', 'edit', attrs)}
          </div>
        </div>`;
      }).join('')}</div>
    </section>`;
}

function dialogueRuleModal(preset, id = '') {
  const rule = preset.prompts.find(item => item.identifier === id);
  showModal(rule ? '编辑预设规则' : '添加预设规则', `
    <form id="dialogue-rule-form" data-id="${E(id)}" data-preset-id="${E(preset.id)}">
      ${field('名称', 'name', rule?.name || '', { required: true, maxlength: 100 })}
      <div class="form-grid">
        ${select('消息角色', 'role', rule?.role || 'system', dialogueRoles)}
        ${select('注入方式', 'position', String(rule?.injection_position || 0), [['0', '按规则顺序'], ['1', '按聊天深度']])}
        ${field('深度', 'depth', rule?.injection_depth ?? 4, { type: 'number', min: 0, max: 999, required: true })}
        ${field('同深度顺序', 'order', rule?.injection_order ?? 100, { type: 'number', min: -9999, max: 9999, required: true })}
      </div>
      ${field('提示词', 'content', rule?.content || '', {
        textarea: true, rows: 7, maxlength: 100000,
        hint: id === STAGE_OUTPUT_RULE_ID ? '舞台读取带 text 的 JSON。{{stageExtraFields}} 和 {{stageStateRules}} 会按本轮剧情展开。'
          : id === 'chatHistory' ? '聊天记录保留原有消息角色。填写的提示词可加在记录前，或按聊天深度插入。'
            : rule?.marker ? '填写的提示词会加在本规则自动插入的内容前。' : ''
      })}
      <fieldset class="field character-factions">
        <legend>适用场景</legend>
        ${checkboxChips('triggers', dialogueRuleScenes, rule?.injection_trigger)}
        <small>未勾选时用于正常回复和继续剧情。</small>
      </fieldset>
      <label class="toggle-row"><input type="checkbox" name="forbid" ${rule?.forbid_overrides ? 'checked' : ''}>保留预设内容，优先于角色卡指令</label>
      <div class="modal-actions">
        ${rule && !rule.marker ? button('remove-dialogue-rule', '删除规则', 'trash', 'quiet danger-text', `data-id="${E(id)}"`) : ''}
        ${button('close-modal', '取消', null, 'quiet')}
        <button class="btn primary" type="submit">${preset.id === DEFAULT_DIALOGUE_PRESET_ID ? '保存默认规则' : '保存规则'}</button>
      </div>
    </form>`, true);
}

function editDialoguePresetModal(preset) {
  const fields = [['new_chat_prompt', '开场提示'], ['new_group_chat_prompt', '群聊开场提示'], ['new_example_chat_prompt', '对话示例前缀'],
    ['continue_nudge_prompt', '继续剧情提示'], ['impersonation_prompt', '代写提示'], ['group_nudge_prompt', '指定发言者提示'],
    ['wi_format', '世界书模板'], ['scenario_format', '场景模板'], ['personality_format', '性格模板']];
  showModal('预设设置', `
    <form id="dialogue-preset-form" data-id="${E(preset.id)}">
      ${preset.id === DEFAULT_DIALOGUE_PRESET_ID ? '' : field('预设名称', 'name', preset.name, { required: true, maxlength: 100 })}
      <details><summary>辅助提示词</summary>
        ${fields.map(([key, label]) => field(label, key, preset[key] || '', { textarea: true, rows: 2, maxlength: 12000 })).join('')}
      </details>
      <div class="modal-actions">
        ${preset.id === DEFAULT_DIALOGUE_PRESET_ID ? '' : button('delete-dialogue-preset', '删除预设', 'trash', 'quiet danger-text', `data-id="${E(preset.id)}"`)}
        ${button('close-modal', '取消', null, 'quiet')}
        <button class="btn primary" type="submit">保存预设</button>
      </div>
    </form>`, true);
}

function connectionsView() {
  const tabs = [['llm', '对话模型', 'play'], ['image', '图像生成', 'image'], ['tts', '语音合成', 'volume']];
  return `
    ${pageTitle('模型与连接')}
    <div class="settings-tabs" role="tablist">
      ${tabs.map(([v, t, i]) => `<button type="button" id="connection-tab-${v}" role="tab" aria-controls="connection-panel" aria-selected="${connectionTab === v}" class="${connectionTab === v ? 'active' : ''}" data-action="connection-tab" data-tab="${v}">${I(i)}<span>${t}</span></button>`).join('')}
    </div>
    <div id="connection-panel" role="tabpanel" aria-labelledby="connection-tab-${connectionTab}">${connectionForm(connectionTab)}</div>
  `;
}

function switchConnectionTab(tab) {
  if (tab === connectionTab) return;
  const panel = root.querySelector('#connection-panel');
  if (!panel) return;
  activeWorkflowStudio?.destroy();
  activeWorkflowStudio = null;
  connectionTab = tab;
  for (const item of root.querySelectorAll('.settings-tabs [data-action="connection-tab"]')) {
    const selected = item.dataset.tab === tab;
    item.classList.toggle('active', selected);
    item.setAttribute('aria-selected', String(selected));
  }
  panel.setAttribute('aria-labelledby', `connection-tab-${tab}`);
  panel.innerHTML = connectionForm(tab);
  if (tab === 'image') mountConnectionsImageWorkflow();
  else if (tab === 'tts') mountConnectionsTtsWorkflow();
}

function pluginsView() {
  if (memoryWorkflowView) return `
    ${pageTitle(E(memoryWorkflowView.title), '', button('close-memory-workflow', '返回插件库', 'back', 'quiet'))}
    <div id="memory-workflow-studio-mount" class="rf-studio-host"></div>
  `;
  const allPlugins = S.plugins || [];
  const missingLocal = localDiskPlugins.filter(lp => !allPlugins.some(p => p.id === lp.id));
  return `
    ${pageTitle('插件库', '',
      (!window.AndroidBridge && (missingLocal.length || !allPlugins.length) ? button('restore-local-plugins', '加载本地插件', 'refresh', 'quiet') : '')
      + button('import-plugin-direct', '导入', 'upload', 'primary')
      + button('toggle-plugins-manage', pluginsManageMode ? '完成' : '管理', 'settings', pluginsManageMode ? 'primary' : 'quiet'))}

    ${pluginsManageMode && allPlugins.length ? `
      <div class="manage-toolbar">
        <span>已选择 ${selectedPluginIds.size} 项</span>
        <div class="inline-actions" style="margin-top:0">
          ${button('select-all-plugins', '全选', 'check', 'quiet compact')}
          ${button('delete-selected-plugins', '卸载所选', 'trash', 'quiet compact danger-text', selectedPluginIds.size ? '' : 'disabled')}
          ${button('clear-plugins', '全部卸载', 'trash', 'quiet compact danger-text')}
        </div>
      </div>
    ` : ''}

    ${allPlugins.length ? `
      <div class="plugin-grid">
        ${allPlugins.map((p, i) => `
          <article class="plugin-card ${p.enabled === false ? 'is-disabled' : ''} ${pluginsManageMode ? 'is-managing' : ''} ${pluginsManageMode && selectedPluginIds.has(p.id) ? 'is-selected' : ''}">
            ${pluginsManageMode ? `<label class="cover-select-check"><input type="checkbox" data-select-plugin="${E(p.id)}" ${selectedPluginIds.has(p.id) ? 'checked' : ''} aria-label="选择 ${E(p.name)}" /></label>` : ''}
            <div class="plugin-card-head">
              <div>
                <h3>${E(p.name)} <span class="plugin-ver">v${E(p.version)}</span>${p.enabled === false ? '<span class="plugin-ver is-paused">已停用</span>' : ''}</h3>
                <small>作者：${E(p.author || '社区插件')} · ID: ${E(p.id)}</small>
              </div>
            </div>
            <p class="plugin-desc">${E(p.description || '自定义 gAlgame 扩展插件。')}</p>
            ${Array.isArray(p.tools) && p.tools.length ? `
              <div class="inline-actions plugin-tool-actions${['galgame-mcp-manager', MEMORY_SERVICES_PLUGIN_ID].includes(p.id) ? ' is-paired' : ''}">
                ${p.tools.filter(t => !t.desktopOnly || !window.AndroidBridge).map(t => button(
                  'run-plugin-tool',
                  E(t.label),
                  t.icon || 'puzzle',
                  `${t.primary ? 'primary' : 'quiet'} compact`,
                  `data-plugin-id="${E(p.id)}" data-tool-id="${E(t.id)}" ${p.enabled === false ? 'disabled' : ''}`
                )).join('')}
              </div>
            ` : ''}
            <div class="inline-actions" style="margin-top:auto">
              ${button('toggle-plugin-enabled', p.enabled === false ? '重新启用' : '临时停用', p.enabled === false ? 'play' : 'stop', `${p.enabled === false ? 'primary' : 'quiet'} compact`, `data-index="${i}"`)}
              ${button('export-plugin-zip', '导出 .zip', 'download', 'quiet compact', `data-index="${i}"`)}
              ${iconButton('delete-plugin', '卸载插件', 'trash', `data-index="${i}"`, 'danger')}
            </div>
          </article>
        `).join('')}
      </div>
    ` : `
      <div class="empty-state">
        ${I('puzzle')}
        <h3>${missingLocal.length ? '暂无已启用插件' : '暂无插件'}</h3>
        <p>${missingLocal.length
          ? `检测到项目 plugins/ 目录中有 ${missingLocal.length} 个本地插件（${E(missingLocal.map(p => p.name).join('、'))}）尚未加载`
          : '可点击「导入」安装 .zip 插件包，或扫描项目 plugins/ 目录。'}</p>
        ${!window.AndroidBridge ? `
          <div class="inline-actions" style="justify-content:center;margin-top:12px">
            ${button('restore-local-plugins', missingLocal.length ? '立即加载本地插件' : '扫描本地插件', 'refresh', missingLocal.length ? 'primary' : 'quiet')}
          </div>
        ` : ''}
      </div>
    `}
  `;
}

const views = {
  play: playView,
  stories: storiesView,
  characters: charactersView,
  personas: personasView,
  world: worldView,
  assets: assetsView,
  plugins: pluginsView,
  saves: savesView,
  connections: connectionsView,
  theme: () => themeView(S.theme, allPresets(), customFont)
};

function mobileBottomNavHtml() {
  const tabs = [
    ['play', '舞台', 'play'],
    ['stories', '故事库', 'book'],
    ['characters', '角色库', 'users'],
    ['world', '世界书', 'globe']
  ];
  return tabs.map(([v, label, icon]) => `
    <button type="button" class="mobile-nav-tab" data-action="nav" data-view="${v}">
      ${I(icon)}
      <span>${label}</span>
    </button>
  `).join('');
}

function localWebAddress() {
  return !window.AndroidBridge && ['127.0.0.1', 'localhost'].includes(location.hostname)
    ? (location.port === '721' ? `${location.hostname}:0721` : location.host) : '';
}

function ensureShell() {
  if (shellMounted) return;
  const localAddress = localWebAddress();
  root.innerHTML = `
    <div class="sidebar-backdrop" data-action="close-menu"></div>
    <aside class="sidebar">
      <div class="sidebar-brand-row">
        ${iconButton('toggle-sidebar', '收起侧边栏', 'sidebar', 'aria-controls="sidebar-content" aria-expanded="true" aria-keyshortcuts="Control+B Meta+B"', 'sidebar-collapse-inner')}
        <a class="brand-lockup" href="#" data-action="nav" data-view="play">
          <span class="brand-text"><strong>gAlgame</strong><span>AI 视觉小说工作台</span></span>
        </a>
        ${iconButton('close-menu', '关闭菜单', 'close', '', 'mobile-drawer-close')}
      </div>
      <div class="sidebar-content" id="sidebar-content">${sidebarHtml()}</div>
    </aside>
    <div class="app-body">
      <header class="topbar"></header>
      <main class="main-content" id="main"></main>
      <footer class="app-footer">
        <span><span class="footer-wordmark">gAlgame</span>${localAddress ? `<span class="footer-address">${E(localAddress)}</span>` : ''}</span>
        <span><span class="status-dot live"></span> 本地存储</span>
      </footer>
    </div>
    <nav class="mobile-bottom-nav" aria-label="快捷导航">${mobileBottomNavHtml()}</nav>
  `;
  shellMounted = true;
}

const chromeMarkup = new WeakMap();
function setMarkup(element, markup) {
  if (!element || chromeMarkup.get(element) === markup) return false;
  element.innerHTML = markup;
  chromeMarkup.set(element, markup);
  return true;
}

let sidebarAvatarSource;
let sidebarAvatarUrl = '';
let sidebarAvatarRequest = 0;
function syncNavSelection(nav, highlight = true) {
  for (const button of nav.querySelectorAll('[data-view]')) {
    const current = button.dataset.view === view;
    button.classList.toggle('active', current && highlight);
    if (current && !button.hasAttribute('aria-current')) button.setAttribute('aria-current', 'page');
    else if (!current && button.hasAttribute('aria-current')) button.removeAttribute('aria-current');
  }
}

function syncSidebar() {
  const sidebar = root.querySelector('.sidebar-content');
  syncNavSelection(sidebar);
  const name = S.story.player.name;
  const nameEl = sidebar.querySelector('.local-user-meta strong');
  if (nameEl.textContent !== name) nameEl.textContent = name;
  const monogram = sidebar.querySelector('.user-monogram');
  const current = monogram.querySelector('img');
  if (current) {
    if (current.alt !== name) current.alt = name;
  } else {
    const initial = name.slice(0, 1) || '你';
    if (monogram.textContent !== initial) monogram.textContent = initial;
  }

  const card = S.userCards?.find(u => u.id === S.activeUserCardId || u.name === name);
  const source = S.story.player.avatar || card?.avatar || '';
  const ref = parseMediaReference(source);
  const owner = ref && S.games?.[ref.gameId];
  const selected = ref ? (owner && !owner.mediaRemoved ? source : '') : safeImage(source);
  if (selected === sidebarAvatarSource) return;
  sidebarAvatarSource = selected;
  const request = ++sidebarAvatarRequest;
  const replace = (image, url = '') => {
    if (sidebarAvatarUrl) URL.revokeObjectURL(sidebarAvatarUrl);
    sidebarAvatarUrl = url;
    monogram.replaceChildren(image || nameEl.textContent.slice(0, 1) || '你');
  };
  if (!selected) {
    if (current) replace(null);
    return;
  }

  const pending = async () => {
    const url = ref ? await loadLibraryUrl(selected).catch(() => '') : selected;
    const image = new Image();
    if (url) image.src = url;
    const ready = url && await imageReady(image);
    if (sidebarAvatarRequest === request && ready) {
      image.alt = nameEl.textContent;
      replace(image, ref ? url : '');
    } else {
      if (ref && url) URL.revokeObjectURL(url);
      if (sidebarAvatarRequest === request) replace(null);
    }
  };
  void pending();
}

function syncChrome() {
  ensureShell();
  root.classList.toggle('menu-open', menuOpen);
  root.classList.toggle('sidebar-collapsed', sidebarCollapsed);
  const toggle = root.querySelector('.sidebar-collapse-inner');
  const toggleLabel = sidebarCollapsed ? '展开侧边栏' : '收起侧边栏';
  if (toggle.getAttribute('aria-label') !== toggleLabel || !toggle.title) {
    toggle.setAttribute('aria-expanded', String(!sidebarCollapsed));
    toggle.setAttribute('aria-label', toggleLabel);
    toggle.title = `${toggleLabel} (Ctrl+B)`;
  }
  syncSidebar();
  const topbar = root.querySelector('.topbar');
  const mcpTakeover = isMcpTakeoverActive();
  setMarkup(topbar, topbarHtml(mcpTakeover));
  const title = navs.find(([id]) => id === view)?.[1] || ({
    personas: '用户卡', connections: '模型与连接', theme: '外观与主题'
  })[view] || '故事舞台';
  const breadcrumb = topbar.querySelector('.breadcrumb-current');
  if (breadcrumb.textContent !== title) breadcrumb.textContent = title;
  const label = topbar.querySelector('.pill-text');
  const model = mcpTakeover ? '外部 Agent 额度'
    : S.settings.mode === 'live' ? llmDisplayLabel(S.settings.llm)
    : isStoryActive() ? `本地演示 · 第 ${S.story.turn + 1} 幕` : '等待载入剧本';
  if (label.textContent !== model) label.textContent = model;
  syncNavSelection(root.querySelector('.mobile-bottom-nav'), !menuOpen);
}

function toggleSidebar() {
  sidebarCollapsed = !sidebarCollapsed;
  try { localStorage.setItem('galgame.sidebarCollapsed', sidebarCollapsed ? '1' : '0'); } catch {}
  toggleRail(root, syncChrome);
}

function clearWorkflowSave() {
  clearTimeout(workflowSaveTimer);
  if (workflowSaveIdle !== null) cancelIdleCallback(workflowSaveIdle);
  workflowSaveTimer = workflowSaveIdle = null;
}

// Let a burst of drags settle before cloning the workspace. Backgrounding,
// closing or an explicit save still flushes the latest layout immediately.
function scheduleWorkflowSave() {
  clearWorkflowSave();
  if (document.hidden || appInBackground) return void save();
  const write = () => {
    workflowSaveIdle = null;
    if (canvasGestureActive() && !document.hidden) {
      workflowSaveTimer = setTimeout(write, 150);
    } else {
      void save();
    }
  };
  workflowSaveTimer = setTimeout(() => {
    workflowSaveTimer = null;
    if (typeof requestIdleCallback === 'function' && !document.hidden) {
      workflowSaveIdle = requestIdleCallback(write, { timeout: 350 });
    } else write();
  }, 420);
}

function promptTextModal({ title, label, value = '', placeholder = '', confirmLabel = '确定' }) {
  return new Promise(resolve => {
    let settled = false;
    const finish = val => {
      if (settled) return;
      settled = true;
      resolve(val);
    };
    showModal(E(title), `
      <form id="workflow-name-form">
        <label class="field">
          <span>${E(label)}</span>
          <input type="text" name="value" value="${E(value)}" placeholder="${E(placeholder)}" required maxlength="80" />
        </label>
        <div class="modal-actions">
          <button type="button" class="btn quiet" data-action="close-modal">取消</button>
          <button type="submit" class="btn primary">${I('check')}<span>${E(confirmLabel)}</span></button>
        </div>
      </form>
    `);
    const form = modal.querySelector('#workflow-name-form');
    const onClose = () => finish(null);
    modal.addEventListener('close', onClose, { once: true });
    form?.addEventListener('submit', e => {
      e.preventDefault();
      const v = (form.elements.value?.value || '').trim();
      if (!v) return;
      finish(v);
      modal.close();
    });
  });
}

async function refineWorkflowPromptWithLlm(promptText, nodeCfg = {}, signal) {
  const effectivePromptLlm = await resolveTurnLlm(null, { refreshStatus: true });
  if (!isLlmConfigured(effectivePromptLlm.config)) {
    throw new Error('提示词节点设为「叙事 AI 润色」，请先在对话模型中配置叙事 AI');
  }
  const r = await api('prompt', {
    config: effectivePromptLlm.config,
    useExternalMcp: false,
    messages: [
      {
        role: 'system',
        content: 'Refine and enrich this visual novel illustration prompt. Keep all character traits unchanged, output ONLY the final prompt text without explanation.'
      },
      {
        role: 'user',
        content: [nodeCfg.prefix, promptText, nodeCfg.suffix].filter(Boolean).join(', ')
      }
    ],
    options: { maxTokens: 600, temperature: 0.45 }
  }, signal);
  return r.text || promptText;
}

let pendingConflictReportPayload = null;

async function aiAdaptCustomApiCall({ kind, config, errorMessage, signal } = {}) {
  const effectiveLlm = await resolveTurnLlm(null, { refreshStatus: true });
  if (!isLlmConfigured(effectiveLlm?.config)) return null;
  const endpoint = config?.endpointUrl || config?.baseUrl || '';
  if (!endpoint) return null;
  const prompt = kind === 'image'
    ? `An image generation HTTP request failed (${errorMessage}). Endpoint: ${endpoint}, model: ${config?.model || ''}. Available variables: {{prompt}}, {{negative}}, {{width}}, {{height}}, {{count}}, {{model}}, {{reference}}, {{seed}}. Output ONLY valid JSON {"endpointUrl":"...","bodyTemplate":"...","responsePath":"..."} with escaped JSON string for bodyTemplate.`
    : `A text-to-speech HTTP request failed (${errorMessage}). Endpoint: ${endpoint}, model: ${config?.model || ''}. Available variables: {{text}}, {{voice}}, {{speed}}, {{model}}, {{language}}, {{referenceAudio}}, {{promptText}}. Output ONLY valid JSON {"endpointUrl":"...","bodyTemplate":"...","responsePath":"..."}.`;
  const res = await api('prompt', {
    config: effectiveLlm.config,
    useExternalMcp: false,
    messages: [
      { role: 'system', content: 'You infer REST API JSON schemas. Never include API keys. Return ONLY raw JSON without markdown fences.' },
      { role: 'user', content: prompt }
    ],
    options: { maxTokens: 500, temperature: 0.1 }
  }, signal);
  const raw = String(res?.text || '').trim().replace(/^```(?:json)?/i, '').replace(/```$/i, '').trim();
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      endpointUrl: typeof parsed.endpointUrl === 'string' && /^https?:\/\//i.test(parsed.endpointUrl) ? parsed.endpointUrl : '',
      bodyTemplate: typeof parsed.bodyTemplate === 'string' ? parsed.bodyTemplate : '',
      responsePath: typeof parsed.responsePath === 'string' ? parsed.responsePath : ''
    };
  } catch {
    return null;
  }
}

function showWorkflowConflictModal(error, { workflow = null, workflowKind = 'image' } = {}) {
  pendingConflictReportPayload = {
    error,
    workflow,
    workflowKind,
    logs: Array.isArray(error?.logs) ? error.logs : []
  };
  const conflicts = Array.isArray(error?.conflicts) && error.conflicts.length
    ? error.conflicts
    : [{
        code: error?.conflictCode || 'WORKFLOW_CONFLICT',
        title: error?.isWorkflowConflict ? '外部工作流存在冲突或节点报错' : '工作流执行中断',
        message: error?.message || '工作流执行遇到未知错误',
        nodeLabels: [],
        suggestion: '可导出报错日志（.zip）保存至本地排查具体字段与节点冲突。'
      }];
  showModal('工作流冲突与报错提示', `
    <div class="wf-conflict-modal">
      <div class="settings-note" style="margin-bottom:12px">
        ${I('info')}<span>已自动停止当前${workflowKind === 'tts' ? '语音' : '生图'}工作流执行，避免生成错误结果。</span>
      </div>
      <div class="wf-conflict-list">
        ${conflicts.map(c => `
          <div class="wf-conflict-item">
            <strong>${E(c.title || c.code)}</strong>
            <p>${E(c.message)}</p>
            ${c.nodeLabels?.length ? `<div class="wf-conflict-nodes">涉及节点：${c.nodeLabels.map(l => `<span class="chip">${E(l)}</span>`).join(' ')}</div>` : ''}
            ${c.suggestion ? `<small class="wf-conflict-suggestion">建议：${E(c.suggestion)}</small>` : ''}
          </div>
        `).join('')}
      </div>
      <p class="muted" style="margin:14px 0 6px">是否导出脱敏后的报错日志（.zip 格式，不含任何 API Key）并自选保存位置？</p>
      <div class="modal-actions">
        <button type="button" class="btn quiet" data-action="close-modal">暂不下载</button>
        <button type="button" class="btn primary" data-action="download-workflow-error-zip">${I('download')}<span>选择位置并下载报错日志 (.zip)</span></button>
      </div>
    </div>
  `);
}

function pickWorkspaceImageForWorkflowModal(background = false) {
  const entries = collectNormalizedAssets(S, libraryRows()).filter(entry =>
    entry.row ? entry.roles.some(isImageRole) : entry.type !== 'custom-audio' && safeImage(entry.item.data));
  const packs = listAssetPacks(S, entries).filter(pack => pack.count);
  const pageSize = 48;
  let active = { packId: '', category: '', folderId: '' };
  let query = '';
  let page = 0;

  return new Promise(resolve => {
    showModal(background ? '从素材库选择背景' : '从素材库选取参考图', `
      <div id="workflow-reference-picker"></div>
      <p class="form-error" role="status"></p>
      <div class="modal-actions">
        <button type="button" class="btn quiet" data-action="close-modal">取消</button>
      </div>
    `, true);
    const host = modal.querySelector('#workflow-reference-picker');
    const status = modal.querySelector('.form-error');
    let selecting = false;
    modal.addEventListener('close', () => resolve(null), { once: true });
    host.addEventListener('error', event => {
      if (event.target instanceof HTMLImageElement) event.target.hidden = true;
    }, true);

    const nav = (packId = '', category = '', folderId = '') =>
      `data-ref-nav data-pack-id="${E(packId)}" data-category="${E(category)}" data-folder-id="${E(folderId)}"`;
    const crumb = (label, ...target) =>
      `<button type="button" class="text-btn" ${nav(...target)}>${E(label)}</button>`;
    const renderPicker = () => {
      clearModalUrls();
      const pack = packs.find(item => item.id === active.packId);
      if (!pack) {
        host.innerHTML = packs.length ? `
          <div class="cover-card-grid">
            ${packs.map(item => `
              <article class="cover-card asset-pack-card">
                ${renderCoverBox(item.cover, item.name, item.game, `<span class="cover-card-badge">${item.count} 张</span>`)}
                <div class="cover-card-body"><h3>${E(item.name)}</h3></div>
                <div class="cover-card-actions">
                  <button type="button" class="btn primary compact" ${nav(item.id)} aria-label="打开 ${E(item.name)}">${I('folder')}<span>打开</span></button>
                </div>
              </article>`).join('')}
          </div>
        ` : empty('暂无素材包', '', 'image');
        loadModalLibraryImages(host);
        return;
      }
      const { category, folderId } = active;
      const node = listNodeContents(S, entries, { ...active, query });
      const categoryLabel = assetCategoryLabel(S, pack.id, category);
      const crumbs = [crumb('素材库'), crumb(pack.name, pack.id)];
      if (categoryLabel) crumbs.push(crumb(categoryLabel, pack.id, category));
      for (const folder of node.breadcrumb || []) crumbs.push(crumb(folder.name, pack.id, category, folder.id));
      const pageCount = Math.max(1, Math.ceil(node.items.length / pageSize));
      const pageItems = node.items.slice(page * pageSize, (page + 1) * pageSize);
      host.innerHTML = `
        <div class="asset-breadcrumb-bar"><div class="asset-crumbs">${crumbs.join('<span>/</span>')}</div></div>
        ${node.mode === 'categories' ? `
          <div class="asset-category-grid">
            ${node.categories.filter(cat => cat.count).map(cat => `
              <button type="button" class="export-format-btn asset-cat-card" ${nav(pack.id, cat.id)}>
                ${I(cat.icon)}<strong>${E(cat.label)}</strong><small>${cat.count} 张</small>
              </button>`).join('')}
          </div>
        ` : `
          <form class="game-toolbar" data-ref-search>
            <input type="search" name="query" value="${E(query)}" placeholder="在当前分类搜索图片…" aria-label="搜索图片">
            <button type="submit" class="btn quiet">搜索</button>
          </form>
          ${node.folders.some(folder => folder.itemCount) && !query ? `
            <div class="library-directory">
              ${node.folders.filter(folder => folder.itemCount).map(folder => `
                <button type="button" class="export-format-btn library-folder" ${nav(pack.id, category, folder.id)}>
                  ${I('folder')}<strong>${E(folder.name)}</strong><small>${folder.itemCount} 张</small>
                </button>`).join('')}
            </div>
          ` : ''}
          ${pageItems.length ? `
            <div class="asset-picker-grid">
              ${pageItems.map(entry => `
                <button type="button" class="panel pick-cover-tile" data-reference-key="${E(entry.key)}" title="${E(entry.name)}">
                  <div class="cover-card-media pick-cover-media">
                    <img ${entry.row ? `data-library-image="${E(entry.key)}"` : `src="${E(safeImage(entry.item.data))}"`}
                      alt="" style="object-position:${entry.roles.includes('portrait') ? 'top center' : 'center'}">
                  </div>
                  <span>${E(entry.name)}</span>
                </button>`).join('')}
            </div>` : folderId || query || !node.folders.some(folder => folder.itemCount) ? empty('当前分类暂无图片', '', 'image') : ''}
          ${pageCount > 1 ? `
            <div class="cover-picker-pager">
              <button type="button" class="btn quiet compact" data-ref-page="${page - 1}" ${page === 0 ? 'disabled' : ''}>上一页</button>
              <span>第 ${page + 1} / ${pageCount} 页</span>
              <button type="button" class="btn quiet compact" data-ref-page="${page + 1}" ${page + 1 === pageCount ? 'disabled' : ''}>下一页</button>
            </div>` : ''}
        `}
      `;
      loadModalLibraryImages(host);
    };

    host.addEventListener('submit', event => {
      if (!event.target.matches('[data-ref-search]')) return;
      event.preventDefault();
      event.stopPropagation();
      query = event.target.elements.query.value.trim();
      page = 0;
      renderPicker();
      host.querySelector('input[type="search"]')?.focus({ preventScroll: true });
    });
    host.addEventListener('click', async event => {
      const node = event.target.closest('button');
      if (!node || selecting) return;
      if (node.hasAttribute('data-ref-nav')) {
        const { packId, category, folderId } = node.dataset;
        active = { packId, category, folderId };
        query = '';
        page = 0;
      } else if (node.hasAttribute('data-ref-page')) {
        page = Number(node.dataset.refPage);
      } else if (node.hasAttribute('data-reference-key')) {
        const entry = entries.find(item => item.key === node.dataset.referenceKey);
        if (!entry) return;
        selecting = true;
        status.textContent = '正在读取图片…';
        try {
          if (background) {
            resolve(entry.row ? entry.key : entry.item.data);
            modal.close();
            return;
          }
          const dataUrl = await workflowReferenceImage(entry.row ? entry.key : entry.item.data);
          if (!modal.open || !host.isConnected) return;
          resolve({ dataUrl, name: entry.name, librarySource: entry.key });
          modal.close();
        } catch (error) {
          status.textContent = error.message || '参考图读取失败，请重新选择';
        } finally {
          selecting = false;
        }
        return;
      } else return;
      status.textContent = '';
      renderPicker();
      host.querySelector('.asset-crumbs button:last-of-type, .cover-card button')?.focus({ preventScroll: true });
    });
    renderPicker();
  });
}

function mountConnectionsImageWorkflow() {
  const host = root.querySelector('#image-workflow-studio-mount');
  if (!host) return;
  ensureImageWorkflowsState(S.settings);
  activeWorkflowStudio?.destroy();
  activeWorkflowStudio = mountImageWorkflowStudio(host, {
    toast,
    getSettings: () => S.settings,
    getPresets: () => S.settings.imageWorkflowPresets,
    getActiveWorkflow: () => S.settings.imageWorkflows.find(w => w.id === S.settings.activeImageWorkflowId) || S.settings.imageWorkflows[0],
    selectWorkflow: id => {
      const list = ensureImageWorkflowsState(S.settings);
      if (list.some(w => w.id === id)) {
        S.settings.activeImageWorkflowId = id;
        scheduleWorkflowSave();
      }
    },
    createWorkflow: async () => {
      const name = await promptTextModal({
        title: '新建图片工作流',
        label: '工作流名称',
        placeholder: '例如：赛博夜景专用流',
        confirmLabel: '创建'
      });
      if (!name) return null;
      const wf = createDefaultImageWorkflow(S.settings.image);
      wf.id = uid();
      wf.name = name;
      wf.binding = { kind: 'custom', targetId: '', targetName: name };
      S.settings.imageWorkflows.push(wf);
      S.settings.activeImageWorkflowId = wf.id;
      if (await save()) toast(`已创建工作流「${name}」`);
      return wf;
    },
    renameWorkflow: async () => {
      const list = ensureImageWorkflowsState(S.settings);
      const cur = list.find(w => w.id === S.settings.activeImageWorkflowId);
      if (!cur) return false;
      const name = await promptTextModal({
        title: '重命名工作流',
        label: '工作流名称',
        value: cur.name,
        confirmLabel: '保存名称'
      });
      if (!name) return false;
      cur.name = name;
      if (cur.binding) cur.binding.targetName = name;
      if (await save()) toast(`已重命名为「${name}」`);
      return true;
    },
    duplicateWorkflow: async () => {
      const list = ensureImageWorkflowsState(S.settings);
      const cur = list.find(w => w.id === S.settings.activeImageWorkflowId);
      if (!cur) return null;
      const copy = createDedicatedImageWorkflow({
        name: `${cur.name} 副本`,
        binding: { kind: 'custom', targetId: '', targetName: `${cur.name} 副本` },
        baseWorkflow: cur
      });
      S.settings.imageWorkflows.push(copy);
      S.settings.activeImageWorkflowId = copy.id;
      if (await save()) toast(`已复制工作流「${copy.name}」`);
      return copy;
    },
    deleteWorkflow: async () => {
      const list = ensureImageWorkflowsState(S.settings);
      const cur = list.find(w => w.id === S.settings.activeImageWorkflowId);
      if (!cur || cur.id === DEFAULT_IMAGE_WORKFLOW_ID) return false;
      return new Promise(resolve => {
        let confirmed = false;
        confirmAction({
          title: '删除工作流',
          message: `确定删除图片工作流「${cur.name}」吗？绑定的角色或素材将自动回退至默认全局工作流。`,
          confirmLabel: '确认删除',
          onConfirm: async () => {
            confirmed = true;
            S.settings.imageWorkflows = S.settings.imageWorkflows.filter(w => w.id !== cur.id);
            clearDeletedWorkflow(S, 'image', cur);
            for (const [k, v] of Object.entries(S.settings.assetWorkflowBindings || {})) {
              if (v === cur.id) delete S.settings.assetWorkflowBindings[k];
            }
            S.settings.activeImageWorkflowId = DEFAULT_IMAGE_WORKFLOW_ID;
            if (await save()) toast(`已删除工作流「${cur.name}」`);
            resolve(true);
          }
        });
        modal.addEventListener('close', () => {
          if (!confirmed) resolve(false);
        }, { once: true });
      });
    },
    savePreset: async wf => {
      if (!wf) return;
      const name = await promptTextModal({
        title: '保存图片工作流预设',
        label: '自定义预设名称',
        value: `${wf.name} 预设`,
        confirmLabel: '保存预设'
      });
      if (!name) return;
      ensureImageWorkflowsState(S.settings);
      S.settings.imageWorkflowPresets.unshift(createCustomImagePreset(wf, name));
      if (await save()) toast(`已保存自定义预设「${name}」`);
    },
    applyPreset: presetId => {
      ensureImageWorkflowsState(S.settings);
      const preset = S.settings.imageWorkflowPresets.find(p => p.id === presetId);
      const list = S.settings.imageWorkflows;
      const cur = list.find(w => w.id === S.settings.activeImageWorkflowId);
      if (!preset || !cur) return;
      applyCustomImagePreset(cur, preset);
      syncLegacyImageFromDefaultWorkflow(S.settings);
      scheduleWorkflowSave();
      toast(`已应用自定义预设「${preset.name}」`);
    },
    deletePreset: async presetId => {
      ensureImageWorkflowsState(S.settings);
      S.settings.imageWorkflowPresets = S.settings.imageWorkflowPresets.filter(p => p.id !== presetId);
      if (await save()) toast('已删除图片工作流预设');
    },
    pickWorkspaceImage: () => pickWorkspaceImageForWorkflowModal(),
    getImageDestinations: workflowImageDestinations,
    onKeepImage: async (imgDataUrl, idx, wf, target) => {
      const { packId, destinations } = workflowImageDestinations(target.targetPackId);
      const location = destinations.find(([id]) => id === target.targetDestination);
      if (!location) throw new Error('请重新选择素材包和分类');
      const [destination, path, category] = location;
      const record = {
        id: uid(), packId, category,
        name: `${wf.name || '工作流生图'} #${idx + 1}`,
        data: imgDataUrl, at: new Date().toISOString(),
        kind: category === 'portrait' ? 'portrait' : 'bg',
        scene: S.story?.scene || wf.name || '工作流试运行'
      };
      const patch = { assets: [...S.assets, record] };
      if (destination.startsWith('folder:')) {
        patch.libraryLocations = { ...S.libraryLocations, assets: {
          ...S.libraryLocations.assets, [assetItemKey('asset', record)]: destination.slice(7)
        } };
      }
      await persist({ ...S, ...patch });
      Object.assign(S, patch);
      toast(`已保留到素材库 / ${path}`);
    },
    onDownloadImage: async (imgDataUrl, idx, wf) => {
      const blob = await (await fetch(imgDataUrl)).blob();
      const res = await saveBlobWithLocationPicker(blob, `${wf?.name || 'gAlgame-image'}-${idx + 1}.png`, {
        description: 'PNG 图像文件',
        mime: 'image/png',
        extensions: ['.png'],
        fallbackDownload: downloadBlob
      });
      if (res.saved) toast(`已保存图片「${res.name}」`);
    },
    onWorkflowMutated: (_wf, reason) => {
      if (reason !== 'viewport' && reason !== 'move-node') syncLegacyImageFromDefaultWorkflow(S.settings);
      scheduleWorkflowSave();
    },
    onTestRun: async (wf, promptText, onNodeStatus) => {
      const res = await executeImageWorkflow(wf, {
        prompt: promptText,
        kind: 'background',
        loadReferences: () => {
          if (wf.binding?.kind !== 'character') return [];
          const cards = [...S.characters, ...S.characterLibrary, ...(S.userCards || [])];
          const bound = cards.find(c => c.imageWorkflowId === wf.id)
            || cards.find(c => c.imageWorkflowId === undefined && matchesWorkflowTarget(wf, 'character', c.id, c.gameMediaId));
          return workflowCharacterImages(wf, [bound]);
        },
        apiCall: api,
        refinePromptCall: refineWorkflowPromptWithLlm,
        adaptCustomApiCall: aiAdaptCustomApiCall,
        onNodeStatus
      });
      toast(`工作流「${wf.name}」运行完成（输出 ${res.images.length} 张）`);
      return res;
    },
    onWorkflowConflict: (err, wf) => {
      showWorkflowConflictModal(err, { workflow: wf, workflowKind: 'image' });
    },
    getReturnContext: () => workflowReturnContext,
    onReturnBack: () => {
      const ctx = workflowReturnContext;
      workflowReturnContext = null;
      if (!ctx) return;
      view = ctx.view || 'characters';
      render(true);
    }
  });
}

async function openDedicatedImageWorkflow({ kind, targetId, gameMediaId, targetName, existingWorkflowId = '', legacyOverride = null, returnView = 'characters', returnLabel = '返回', bindCallback }) {
  const list = ensureImageWorkflowsState(S.settings);
  const cleanName = String(targetName || '').trim() || (kind === 'character' ? '专属角色生图流' : '专属素材生图流');
  let wf = (existingWorkflowId && list.find(w => w.id === existingWorkflowId))
    || findBoundImageWorkflow(list, kind, targetId, gameMediaId);
  if (!wf) {
    const baseWf = list.find(w => w.id === DEFAULT_IMAGE_WORKFLOW_ID) || list[0];
    wf = createDedicatedImageWorkflow({
      name: cleanName,
      binding: { kind, targetId, gameMediaId, targetName: cleanName },
      baseWorkflow: baseWf,
      legacyOverride,
      legacyImageCfg: S.settings.image
    });
    list.push(wf);
  } else {
    wf.binding = { kind, targetId, gameMediaId, targetName: cleanName };
  }
  bindCallback?.(wf.id);
  S.settings.activeImageWorkflowId = wf.id;
  workflowReturnContext = { view: returnView, label: returnLabel };
  await save();
  if (modal.open) modal.close();
  view = 'connections';
  connectionTab = 'image';
  render(true);
  toast(`已打开「${wf.name}」专属图片工作流`);
}

async function rewriteTtsTextWithLlm(rawText, nodeCfg = {}, signal) {
  const effectivePromptLlm = await resolveTurnLlm(null, { refreshStatus: true });
  if (!isLlmConfigured(effectivePromptLlm.config)) {
    throw new Error('文本预处理节点设为「AI 润色」，请先在对话模型中配置叙事 AI');
  }
  const r = await api('prompt', {
    config: effectivePromptLlm.config,
    useExternalMcp: false,
    messages: [
      {
        role: 'system',
        content: nodeCfg.llmInstruction || 'Rewrite this visual novel dialogue naturally for speech synthesis. Output ONLY the spoken line.'
      },
      { role: 'user', content: rawText }
    ],
    options: { maxTokens: 400, temperature: 0.4 }
  }, signal);
  return r.text || rawText;
}

function mountConnectionsTtsWorkflow() {
  const host = root.querySelector('#tts-workflow-studio-mount');
  if (!host) return;
  ensureTtsWorkflowsState(S.settings);
  activeWorkflowStudio?.destroy();
  activeWorkflowStudio = mountTtsWorkflowStudio(host, {
    toast,
    getSettings: () => S.settings,
    getPresets: () => S.settings.ttsWorkflowPresets,
    getActiveWorkflow: () => S.settings.ttsWorkflows.find(w => w.id === S.settings.activeTtsWorkflowId) || S.settings.ttsWorkflows[0],
    selectWorkflow: id => {
      const list = ensureTtsWorkflowsState(S.settings);
      if (list.some(w => w.id === id)) {
        S.settings.activeTtsWorkflowId = id;
        scheduleWorkflowSave();
      }
    },
    createWorkflow: async () => {
      const name = await promptTextModal({
        title: '新建语音工作流',
        label: '工作流名称',
        placeholder: '例如：日配温情声线流',
        confirmLabel: '创建'
      });
      if (!name) return null;
      const wf = createDefaultTtsWorkflow(S.settings.tts);
      wf.id = uid();
      wf.name = name;
      wf.binding = { kind: 'custom', targetId: '', targetName: name };
      S.settings.ttsWorkflows.push(wf);
      S.settings.activeTtsWorkflowId = wf.id;
      if (await save()) toast(`已创建语音工作流「${name}」`);
      return wf;
    },
    renameWorkflow: async () => {
      const list = ensureTtsWorkflowsState(S.settings);
      const cur = list.find(w => w.id === S.settings.activeTtsWorkflowId);
      if (!cur) return false;
      const name = await promptTextModal({
        title: '重命名语音工作流',
        label: '工作流名称',
        value: cur.name,
        confirmLabel: '保存名称'
      });
      if (!name) return false;
      cur.name = name;
      if (cur.binding) cur.binding.targetName = name;
      if (await save()) toast(`已重命名为「${name}」`);
      return true;
    },
    duplicateWorkflow: async () => {
      const list = ensureTtsWorkflowsState(S.settings);
      const cur = list.find(w => w.id === S.settings.activeTtsWorkflowId);
      if (!cur) return null;
      const copy = createDedicatedTtsWorkflow({
        name: `${cur.name} 副本`,
        binding: { kind: 'custom', targetId: '', targetName: `${cur.name} 副本` },
        baseWorkflow: cur
      });
      S.settings.ttsWorkflows.push(copy);
      S.settings.activeTtsWorkflowId = copy.id;
      if (await save()) toast(`已复制语音工作流「${copy.name}」`);
      return copy;
    },
    deleteWorkflow: async () => {
      const list = ensureTtsWorkflowsState(S.settings);
      const cur = list.find(w => w.id === S.settings.activeTtsWorkflowId);
      if (!cur || cur.id === DEFAULT_TTS_WORKFLOW_ID) return false;
      return new Promise(resolve => {
        let confirmed = false;
        confirmAction({
          title: '删除语音工作流',
          message: `确定删除语音工作流「${cur.name}」吗？绑定的角色将自动回退至默认全局语音流。`,
          confirmLabel: '确认删除',
          onConfirm: async () => {
            confirmed = true;
            S.settings.ttsWorkflows = S.settings.ttsWorkflows.filter(w => w.id !== cur.id);
            clearDeletedWorkflow(S, 'tts', cur);
            S.settings.activeTtsWorkflowId = DEFAULT_TTS_WORKFLOW_ID;
            if (await save()) toast(`已删除语音工作流「${cur.name}」`);
            resolve(true);
          }
        });
        modal.addEventListener('close', () => {
          if (!confirmed) resolve(false);
        }, { once: true });
      });
    },
    savePreset: async wf => {
      if (!wf) return;
      const name = await promptTextModal({
        title: '保存语音工作流预设',
        label: '自定义预设名称',
        value: `${wf.name} 预设`,
        confirmLabel: '保存预设'
      });
      if (!name) return;
      ensureTtsWorkflowsState(S.settings);
      S.settings.ttsWorkflowPresets.unshift(createCustomTtsPreset(wf, name));
      if (await save()) toast(`已保存自定义语音预设「${name}」`);
    },
    applyPreset: presetId => {
      ensureTtsWorkflowsState(S.settings);
      const preset = S.settings.ttsWorkflowPresets.find(p => p.id === presetId);
      const list = S.settings.ttsWorkflows;
      const cur = list.find(w => w.id === S.settings.activeTtsWorkflowId);
      if (!preset || !cur) return;
      applyCustomTtsPreset(cur, preset);
      syncLegacyTtsFromDefaultWorkflow(S.settings);
      scheduleWorkflowSave();
      toast(`已应用自定义语音预设「${preset.name}」`);
    },
    deletePreset: async presetId => {
      ensureTtsWorkflowsState(S.settings);
      S.settings.ttsWorkflowPresets = S.settings.ttsWorkflowPresets.filter(p => p.id !== presetId);
      if (await save()) toast('已删除语音工作流预设');
    },
    onKeepAudio: async (blob, wf, sampleText = '') => {
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('音频编码失败'));
        reader.readAsDataURL(blob);
      });
      const rec = {
        id: uid(),
        name: `${wf?.name || '工作流配音'} · ${(sampleText || '试听').slice(0, 12)}`,
        kind: 'voice',
        data: dataUrl,
        mime: blob.type || 'audio/wav',
        at: new Date().toISOString()
      };
      S.audioAssets ||= [];
      S.audioAssets.unshift(rec);
      assignNewAsset('audio', rec);
      if (await save()) toast('已保留到音频库');
    },
    onDownloadAudio: async (blob, wf) => {
      const ext = (blob.type || '').includes('mpeg') ? 'mp3' : (blob.type || '').includes('opus') ? 'opus' : 'wav';
      const res = await saveBlobWithLocationPicker(blob, `${wf?.name || 'gAlgame-voice'}.${ext}`, {
        description: '音频文件',
        mime: blob.type || 'audio/wav',
        extensions: [`.${ext}`],
        fallbackDownload: downloadBlob
      });
      if (res.saved) toast(`已保存音频「${res.name}」`);
    },
    onWorkflowMutated: (_wf, reason) => {
      if (reason !== 'playback' && reason !== 'viewport' && reason !== 'move-node') syncLegacyTtsFromDefaultWorkflow(S.settings);
      scheduleWorkflowSave();
    },
    onEnrollVoice: payload => api('voice-enroll', payload),
    onTestRun: async (wf, sampleText, onNodeStatus) => {
      const text = filterSpokenText(sampleText, 'assistant', ttsPlaybackForWorkflow(S.settings, wf).rules);
      if (!text) throw new Error('播放规则已跳过这段试听台词');
      const res = await executeTtsWorkflow(wf, {
        text,
        apiCall: api,
        rewriteTextCall: rewriteTtsTextWithLlm,
        adaptCustomApiCall: aiAdaptCustomApiCall,
        onNodeStatus
      });
      if (res.kind === 'browser' && 'speechSynthesis' in window) {
        globalThis.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(res.text);
        utter.lang = res.config?.lang || 'zh-CN';
        utter.rate = res.playbackRate || 1;
        utter.volume = res.volume ?? 1;
        const voices = speechSynthesis.getVoices();
        utter.voice = voices.find(v => v.name === res.config?.voice) || voices.find(v => v.lang.startsWith('zh')) || null;
        speechSynthesis.speak(utter);
      }
      toast(`语音工作流「${wf.name}」试听完成`);
      return res;
    },
    onWorkflowConflict: (err, wf) => {
      showWorkflowConflictModal(err, { workflow: wf, workflowKind: 'tts' });
    },
    getReturnContext: () => workflowReturnContext,
    onReturnBack: () => {
      const ctx = workflowReturnContext;
      workflowReturnContext = null;
      if (!ctx) return;
      view = ctx.view || 'characters';
      render(true);
    }
  });
}

async function openDedicatedTtsWorkflow({ targetId, gameMediaId, targetName, existingWorkflowId = '', legacyOverride = null, defaultVoice = '', returnView = 'characters', returnLabel = '返回', bindCallback }) {
  const list = ensureTtsWorkflowsState(S.settings);
  const cleanName = String(targetName || '').trim() || '专属语音工作流';
  let wf = (existingWorkflowId && list.find(w => w.id === existingWorkflowId))
    || findBoundTtsWorkflow(list, 'character', targetId, gameMediaId);
  if (!wf) {
    const baseWf = list.find(w => w.id === DEFAULT_TTS_WORKFLOW_ID) || list[0];
    wf = createDedicatedTtsWorkflow({
      name: cleanName,
      binding: { kind: 'character', targetId, gameMediaId, targetName: cleanName },
      baseWorkflow: baseWf,
      legacyOverride,
      defaultVoice,
      legacyTtsCfg: S.settings.tts
    });
    list.push(wf);
  } else {
    wf.binding = { kind: 'character', targetId, gameMediaId, targetName: cleanName };
  }
  bindCallback?.(wf.id);
  S.settings.activeTtsWorkflowId = wf.id;
  workflowReturnContext = { view: returnView, label: returnLabel };
  await save();
  if (modal.open) modal.close();
  view = 'connections';
  connectionTab = 'tts';
  render(true);
  toast(`已打开「${wf.name}」专属语音工作流`);
}

function render(animateView = false) {
  activeWorkflowStudio?.destroy();
  activeWorkflowStudio = null;
  activeTimelineCanvas?.destroy();
  activeTimelineCanvas = null;
  const game = sourceGame();
  if (!stageMedia.owns(game?.mediaRemoved ? null : game)) refreshGameMedia().then(() => { if (game && view === 'play') updatePlayStageInPlace(); }).catch(error => toast(error.message, true));
  applyTheme();
  syncChrome();
  const main = root.querySelector('#main');
  const viewChanged = main.dataset.module !== view;
  const themeScroll = view === 'theme' ? main.querySelector('.theme-page-editor')?.scrollTop : undefined;
  main.dataset.module = view;
  main.innerHTML = views[view]();
  syncStageModels(view === 'play' ? main.querySelector('.stage') : null);
  if (themeScroll) main.querySelector('.theme-page-editor').scrollTop = themeScroll;
  if (view === 'assets') syncAssetSelection();
  watchGamePortraits(main);
  if (view === 'play') {
    placeStageSourceTools();
    syncStageBackgroundAspect(root.querySelector('.stage'));
  }
  if (view === 'stories' && editingStoryTarget?.tab === 'tree') mountStoryTimelineIfNeeded();
  if (view === 'connections' && connectionTab === 'image') mountConnectionsImageWorkflow();
  if (view === 'connections' && connectionTab === 'tts') mountConnectionsTtsWorkflow();
  if (view === 'plugins' && memoryWorkflowView) {
    activeWorkflowStudio = memoryWorkflowView.mount(main.querySelector('#memory-workflow-studio-mount'));
  }
  if (animateView && viewChanged) revealPage(main);
  if (view === 'play') syncLibraryStage().then(changed => {
    syncStageAudio();
    if (changed && view === 'play') updatePlayStageInPlace();
  }).catch(error => toast(error.message, true));
  else syncStageAudio();
}

function updatePlayStageInPlace({ reveal = false } = {}) {
  if (view !== 'play' || !isStoryActive()) return render();
  applyTheme();
  syncChrome();
  const st = S.story;
  const ending = activeEndingObj(st);
  const stage = root.querySelector('.stage');
  const box = root.querySelector('.dialogue-box');
  const choicesEl = root.querySelector('.choices');
  const footnoteEl = root.querySelector('.play-footnote');
  const composerInput = root.querySelector('#composer input');
  const composerBtn = root.querySelector('#composer button[type="submit"]');
  const rollbackBtn = root.querySelector('.stage-tools [data-action="rollback"]');
  const cgBtn = root.querySelector('[data-action="cg"]');
  const autoBtn = root.querySelector('[data-action="auto"]');
  const speakBtn = root.querySelector('[data-action="speak"].tool');

  if (!stage || !box || stage.dataset.storyId !== st.id) return render();

  const nextBg = safeImage(st.background) || sourceUrl(st.sourceStage?.bg);
  updateStageBackground(stage, nextBg, st.scene);
  updateStageCast(stage, stagePortraitsHtml()).then(() => { if (stage.isConnected) syncStageModels(stage); });

  const sourceHeading = root.querySelector('.story-heading .story-kicker');
  if (sourceHeading) {
    const kicker = storyKickerText(st);
    if (sourceHeading.textContent !== kicker) sourceHeading.textContent = kicker;
  }
  const sourceTools = root.querySelector('.stage-source-tools');
  if (sourceTools) setMarkup(sourceTools, stageSourceToolsHtml(st));
  const sourceEnding = root.querySelector('.source-ending');
  if (sourceEnding) sourceEnding.hidden = !st.scriptFinished;

  const hudPills = stage.querySelectorAll('.stage-hud-pill');
  setMarkup(hudPills[0], `${I('book')}<span>${E(st.chapter)}</span><span class="stage-hud-sep">·</span><span class="mono">第 ${st.turn + 1} 幕</span>`);
  setMarkup(hudPills[1], `${I('globe')}<span>${E(st.scene)}</span>`);

  const rendered = currentRenderedTurn();
  box.classList.toggle('thinking', busy);
  setMarkup(box, dialogueBoxContent(ending, { dialogueHtml: '' }));
  const dialogueText = box.querySelector('#dialogue-text');
  if (!busy && dialogueText && dialogueText.innerHTML !== rendered.dialogueHtml) {
    dialogueText.innerHTML = rendered.dialogueHtml;
  }
  if (reveal && !busy && !S.theme.textSpeed) revealContent(dialogueText);

  const widgetsEl = root.querySelector('#stage-widgets');
  setMarkup(widgetsEl, stageWidgetsHtml(rendered.widgets));

  const inlineComposer = stage.querySelector('#stage-inline-composer');
  if (inlineComposer) {
    inlineComposer.hidden = !(stageReplyOpen && !ending);
    const whoEl = inlineComposer.querySelector('.stage-reply-who');
    if (whoEl) {
      const pName = st.player?.name || '旅人';
      const pColor = resolveSpeakerNameColor(S, pName, { isPlayer: true, game: sourceGame() });
      whoEl.textContent = `扮演主角 · ${pName}`;
      if (pColor) whoEl.style.setProperty('--speaker-color', pColor);
      else whoEl.style.removeProperty('--speaker-color');
    }
    const inp = inlineComposer.querySelector('input[name="utterance"]');
    const assistBtn = inlineComposer.querySelector('.stage-ai-assist-btn');
    const sBtn = inlineComposer.querySelector('button[type="submit"]');
    if (inp) {
      inp.disabled = busy || !!ending;
      if (!stageReplyOpen && !busy) inp.value = '';
    }
    if (assistBtn) assistBtn.disabled = busy || !!ending;
    if (sBtn) sBtn.disabled = busy || !!ending;
  }

  const existingEnding = stage.querySelector('.ending-overlay');
  if (ending) {
    const overlay = existingEnding || document.createElement('div');
    if (!existingEnding) {
      overlay.className = 'ending-overlay';
      stage.append(overlay);
    }
    setMarkup(overlay, endingContent(st, ending));
  } else {
    existingEnding?.remove();
  }

  const choicesChanged = setMarkup(choicesEl, stageChoicesHtml(ending));
  if (reveal && !busy) {
    box.scrollTop = 0;
    if (choicesEl && st.choices.length) {
      choicesEl.scrollTop = 0;
      if (choicesChanged) revealContent(choicesEl);
    }
  }
  setMarkup(footnoteEl, playFootnoteHtml());
  if (composerInput) {
    composerInput.form.hidden = ['script', 'timeline'].includes(st.mode);
    composerInput.form.querySelector('.composer-assist-btn').disabled = busy || !!ending;
    composerInput.disabled = busy || !!ending;
    if (!busy) composerInput.value = '';
  }
  if (composerBtn) {
    composerBtn.disabled = busy || !!ending;
    setMarkup(composerBtn, I(busy ? 'clock' : 'send'));
  }
  if (rollbackBtn) rollbackBtn.disabled = busy || !canRollbackStage(st);
  if (cgBtn) cgBtn.disabled = busy;
  if (autoBtn) {
    autoBtn.classList.toggle('selected', auto);
    setMarkup(autoBtn, `${I(auto ? 'stop' : 'play')}<span>${auto ? '暂停' : '自动'}</span>`);
  }
  if (speakBtn) {
    speakBtn.classList.toggle('selected', speaking);
    setMarkup(speakBtn, `${I('volume')}<span>${speaking ? '停止' : '语音'}</span>`);
  }

  const inspector = root.querySelector('.inspector');
  updateInspectorInPlace(inspector);
}

const modalUrls = new Set();
function clearModalUrls() {
  for (const url of modalUrls) URL.revokeObjectURL(url);
  modalUrls.clear();
}
function loadModalLibraryImages(container) {
  for (const el of container.querySelectorAll('[data-library-image]')) {
    const ref = el.dataset.libraryImage;
    loadLibraryUrl(ref).then(url => {
      if (!url) return;
      if (!el.isConnected || !modal.open) { URL.revokeObjectURL(url); return; }
      el.src = url;
      modalUrls.add(url);
    }).catch(() => {});
  }
}

function showModal(title, body, wide = false) {
  pendingConfirm = null;
  modalExit?.cancel();
  modalExit = null;
  stopAuto();
  clearModalUrls();
  modal.className = [wide ? 'wide' : '', body.includes('game-workbench') ? 'game-dialog' : ''].filter(Boolean).join(' ');
  modal.innerHTML = `<div class="modal-header"><h2 id="modal-title">${title}</h2>${iconButton('close-modal', '关闭窗口', 'close')}</div><div class="modal-body" tabindex="-1">${body}</div>`;
  const replacing = modal.open;
  if (runningOnAndroid) watchImportPicker(replacing);
  if (!replacing) modal.showModal();
  else revealContent(modal.querySelector('.modal-body'));
  loadModalLibraryImages(modal);
  const firstInput = modal.querySelector('.modal-body input:not([type="hidden"]), .modal-body textarea, .modal-body select');
  if (firstInput) firstInput.focus({ preventScroll: true });
  else modal.querySelector('.modal-body')?.focus({ preventScroll: true });
}

const nativeDialogTransition = CSS.supports('transition-behavior', 'allow-discrete') && CSS.supports('overlay', 'auto');
let modalExit;
function dismissModal() {
  pendingSubWorldCharRef = null;
  if (!modal.open || modalExit) return;
  if (gameImportBusy && modal.querySelector('#game-import-form[aria-busy="true"], [data-unpack-confirm]')) {
    return toast('正在保存导入内容，请稍候');
  }
  if (nativeDialogTransition || !motionEnabled()) {
    modal.close();
    return;
  }
  modalExit = animateElement(modal, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(4px)' }], 240);
  if (!modalExit) { modal.close(); return; }
  const animation = modalExit;
  const complete = () => {
    if (modalExit !== animation) return;
    modalExit = null;
    if (modal.open) modal.close();
  };
  animation.finished.then(complete, complete);
}

modal.addEventListener('cancel', event => {
  event.preventDefault();
  dismissModal();
});
modal.addEventListener('click', event => {
  if (event.target === modal || event.target.closest('[data-action="close-modal"]')) dismissModal();
});
modal.addEventListener('close', () => {
  if (modal.open) return;
  setImportZip(null);
  modalExit?.cancel();
  modalExit = null;
  clearModalUrls();
  imageController?.abort();
  pendingConfirm = null;
});

let gameImportBusy = false;
const stageMedia = createStageMediaCache(getGameMediaBatch, { mobile: runningOnAndroid });
let lastSourceCue = '';
let sourceEffects;
const stageGame = id => stageTimelineSource(S, S.games?.[id], 'game');
const sourceGame = () => stageGame(S.story.gameId);
const sourceUrl = stageMedia.url;

async function refreshGameMedia() {
  const current = sourceGame();
  const game = current?.mediaRemoved ? null : current;
  const stage = S.story.sourceStage;
  const paths = new Map();
  const upcoming = new Map();
  const addKey = key => {
    if (key && game && Object.hasOwn(game.manifest.assets, key)) paths.set(key, game.manifest.assets[key]);
  };
  if (game && stage) {
    const audible = !S.settings.audio.muted;
    for (const key of [stage.bg, ...stage.sprites.map(s => s.src)]) addKey(key);
    if (audible) for (const key of [stage.bgm, stage.sfx, stage.voice]) addKey(key);
    let cur = replayNode(game, { nodeId: S.story.nodeId });
    for (let step = 0; step < 5 && cur; step++) {
      const nextId = cur.nextNodeId || cur.choices?.[0]?.targetNodeId;
      cur = nextId ? replayNode(game, { nodeId: nextId }) : null;
      if (!cur) break;
      const sounds = audible && step < 2 ? [cur.bgm, cur.sfx, cur.voice] : [];
      for (const key of [cur.bg, ...(cur.sprites || []).map(s => s.src), cur.sprite?.src, ...sounds]) {
        if (key && Object.hasOwn(game.manifest.assets, key)) upcoming.set(key, game.manifest.assets[key]);
      }
    }
  }
  if (game && S.story.mode === 'hijack') {
    const actor = S.characters.find(c => c.name === S.story.line.speaker);
    const prevSprite = actor && stage?.sprites?.find(s => s.characterKey === actor.name);
    const currentPath = prevSprite?.src ? (game.manifest.assets[prevSprite.src] || prevSprite.src) : '';
    const key = actor && resolveCharacterSprite(actor, {
      mood: S.story.line.mood,
      action: S.story.line.action,
      text: S.story.line.text,
      manualVariantId: stageSpriteOverrides()[actor.id] || '',
      currentSrc: currentPath,
      scene: S.story.scene || ''
    }).src;
    addKey(key);
    for (const c of S.characters) {
      if (stageSpriteOverrides()[c.id]) {
        addKey(resolveCharacterSprite(c, { manualVariantId: stageSpriteOverrides()[c.id] }).src);
      }
    }
  }
  if (!await stageMedia.load(game, paths, upcoming)) return;
  syncStageAudio();
  const cue = game && S.story.mode === 'script' ? `${game.id}:${S.story.nodeId}:${S.story.turn}` : '';
  if (cue === lastSourceCue) return;
  lastSourceCue = cue;
  sourceEffects?.pause();
  if (cue && !S.settings.audio.muted && sourceUrl(stage?.sfx)) {
    sourceEffects = new Audio(sourceUrl(stage.sfx));
    sourceEffects.play().catch(() => {});
  }
  if (cue && sourceUrl(stage?.voice) && !S.settings.audio.muted && voiceSettings(stageVoiceCharacter()).autoOriginalVoice) {
    void speak(undefined, { automatic: true });
  }
}

// Keep a small, bounded set of reusable preview URLs across page switches.
// Do not evict the URLs still being decoded by this page.
const portraitUrls = new Map();
const loadingPortraits = new Map();
function portraitSource(target) {
  const ref = target.dataset.libraryImage;
  const parsed = ref ? parseMediaReference(ref) : null;
  const game = S.games?.[parsed?.gameId || target.dataset.gameId];
  if (!game || game.mediaRemoved) return null;
  const path = parsed ? parsed.path : game.manifest.assets[target.dataset.gamePortrait];
  return path && { ref: ref || mediaReference(game.id, path), path, game };
}
function usePortrait(target, item) {
  const entry = portraitUrls.get(item.ref);
  const cached = libraryUrls.get(item.ref) || (entry?.manifest === item.game.manifest && entry.url);
  if (!cached) return false;
  if (entry) {
    portraitUrls.delete(item.ref);
    portraitUrls.set(item.ref, entry);
  }
  target.src = cached;
  return true;
}

const portraitObserver = new IntersectionObserver(entries => {
  for (const { target, isIntersecting } of entries) {
    if (!isIntersecting) continue;
    portraitObserver.unobserve(target);
    const item = portraitSource(target);
    if (!target.isConnected || !item || usePortrait(target,item)) continue;
    const { ref, path, game } = item;
    let pending = loadingPortraits.get(ref);
    if (!pending) {
      pending = getGameMedia(game.id, path).catch(() => null).finally(() => loadingPortraits.delete(ref));
      loadingPortraits.set(ref, pending);
    }
    pending.then(blob => {
      if (!blob || !target.isConnected || portraitSource(target)?.ref !== ref ||
          S.games?.[game.id]?.manifest !== game.manifest || usePortrait(target,item)) return;
      const url = URL.createObjectURL(blob);
      portraitUrls.set(ref, { url, manifest: game.manifest, gameId: game.id, bytes: blob.size });
      target.src = url;
    });
  }
});

function watchGamePortraits(element) {
  portraitObserver.disconnect();
  let budget = runningOnAndroid ? 8 * 1024 * 1024 : 16 * 1024 * 1024;
  let remaining = runningOnAndroid ? 12 : 24;
  for (const [ref, entry] of [...portraitUrls].reverse()) {
    const game = S.games?.[entry.gameId];
    if (!game?.mediaRemoved && game?.manifest === entry.manifest && remaining && entry.bytes <= budget) {
      budget -= entry.bytes;
      remaining--;
    } else {
      URL.revokeObjectURL(entry.url);
      portraitUrls.delete(ref);
    }
  }
  for (const thumbnail of element.querySelectorAll('[data-game-portrait], [data-library-image]')) {
    const source = portraitSource(thumbnail);
    if (!source || !usePortrait(thumbnail,source)) portraitObserver.observe(thumbnail);
  }
}

let appInBackground = false;
function setAppBackground(hidden) {
  appInBackground = Boolean(hidden);
  setLiveBackground(appInBackground);
  if (appInBackground) {
    if (pendingStagePaint) flushStagePaint();
    else if (pendingEdits() || advancingFrame) void save();
    stopAuto();
    if (!(speechPlayback || voiceSettings()).background) stopSpeech();
    sourceEffects?.pause();
    audioEngine.stopAll();
  } else {
    syncStageAudio();
  }
}
window.__galgameSetBackground = setAppBackground;

function syncStageAudio() {
  if (appInBackground || document.hidden || view !== 'play' || !isStoryActive()) {
    sourceEffects?.pause();
    return audioEngine.stopAll();
  }
  const stage = S.story.sourceStage;
  const settings = S.settings.audio || DEFAULT_AUDIO_SETTINGS;
  const url = libraryUrls.get(settings.bgmId);
  audioEngine.sync(settings, url ? [{ id: settings.bgmId, data: url }] : S.audioAssets, sourceUrl(stage?.bgm));
}

async function selectStageBgm(id) {
  const wasMuted = S.settings.audio.muted;
  S.settings.audio.bgmId = id;
  if (id !== BGM_OFF) S.settings.audio.muted = false;
  await syncLibraryStage();
  if (wasMuted && !S.settings.audio.muted) await refreshGameMedia();
  else syncStageAudio();
  await save();
}

function inferSceneBgmKey(game, sceneText = '', moodText = '') {
  if (!game?.manifest?.assets) return '';
  const combined = `${sceneText} ${moodText}`.trim();
  if (!combined) return '';
  const bgmRows = bgmRowsForGame(game);
  if (!bgmRows.length) return '';
  const findStem = pattern => {
    const hit = bgmRows.find(r => pattern.test(r.source));
    if (!hit) return '';
    return Object.entries(game.manifest.assets).find(([, path]) => path === hit.path)?.[0] || '';
  };
  if (/夜晚|深夜|夜空|星空|天台|月亮|月夜|夜色|dorm.*night/i.test(combined)) return findStem(/bgm005/i);
  if (/傍晚|黄昏|夕阳|放学|夕暮/i.test(combined)) return findStem(/bgm004/i);
  if (/清晨|早上|卧室|宿舍|醒来|早晨|morning/i.test(combined)) return findStem(/bgm002/i);
  if (/咖啡|Setaria|店内|女仆|柜台|甜点|烘焙/i.test(combined)) return findStem(/bgm011/i);
  if (/神社|巫女|神乐|祭典/i.test(combined)) return findStem(/bgm102|bgm005/i);
  if (/惊|慌|笑|闹|吐槽|打趣|惊讶|炸毛/i.test(combined)) return findStem(/bgm104/i);
  if (/告白|吻|甜蜜|温柔|心动|约定|感动|怀念/i.test(combined)) return findStem(/bgm201|bgm202/i);
  if (/街道|夕渚镇|商店街|出门|散步|海风/i.test(combined)) return findStem(/bgm003/i);
  return '';
}

// The native picker makes a temporary copy of a large ZIP. Keep it while
// the chooser offers a retry or a reader still owns slices of that file.
let importZip;
function releaseImportZip(file) {
  if (file && /\.zip$/i.test(file.name)) {
    window.AndroidBridge?.releaseImportedZip?.(file.name, file.size, file.lastModified);
  }
}

function setImportZip(file) {
  if (importZip?.file === file) return;
  const previous = importZip;
  importZip = file && /\.zip$/i.test(file.name) ? { file, readers: 0 } : null;
  if (previous && !previous.readers) releaseImportZip(previous.file);
}

function watchImportPicker(replacing) {
  // The unpacker passes the same archive through password and preview dialogs.
  if (!replacing || !modal.querySelector('#game-unpack-password-form, [data-unpack-confirm]')) setImportZip(null);
  const input = modal.querySelector('.game-workbench input[type="file"][name="files"]');
  // Listen on the input itself. Native staging can finish after it is detached.
  input?.addEventListener('change', () => {
    const file = input.files.length === 1 ? input.files[0] : null;
    if (!modal.open || !input.isConnected) return releaseImportZip(file);
    setImportZip(file);
  });
}

async function withImportZip(task) {
  const current = importZip;
  if (!current) return task();
  current.readers++;
  try { return await task(); }
  finally {
    if (!--current.readers && current !== importZip) releaseImportZip(current.file);
  }
}

function gameWorkshop() {
  const formats = '选择 .zip 作品包、剧本 JSON/TXT/KS/RPY、存档、角色卡、世界书、插件、动态立绘（PSB / Live2D）或图像/音视频素材';
  const accept = '.zip,.png,.json,.jsonl,.txt,.ks,.rpy,.psb,.noa,.mdf,.pimg,.moc3,.psd,.tga,.dds,.apng,image/*,audio/*,video/*';
  showModal('导入故事或素材', `
    <form id="game-import-form" class="game-workbench">
      <div class="game-drop">
        <small id="story-import-formats">${formats}，也可直接拖入。</small>
        ${filePicker({ name: 'files', accept, multiple: true, description: 'story-import-formats' })}
      </div>
      <div class="game-import-log" id="game-import-log" role="status" aria-live="polite"></div>
      <div class="modal-actions">
        <button type="button" class="btn quiet" data-action="close-modal">取消</button>
        <button type="submit" class="btn primary">导入</button>
      </div>
    </form>
  `);
  const form = modal.querySelector('form');
  const drop = form.querySelector('.game-drop');
  drop.addEventListener('dragover', event => event.preventDefault());
  drop.addEventListener('drop', event => {
    event.preventDefault();
    doGameImport([...event.dataTransfer.files], form).catch(error => toast(error.message, true));
  });
}

async function installGame(game) {
  if (game.manifest.sceneUpdateBase && game.manifest.id) {
    const candidates = Object.values(S.games || {}).filter(item =>
      item.manifest.id === game.manifest.id && !item.mediaRemoved);
    const existing = candidates.find(item => item.id === S.story.gameId) || candidates.at(-1);
    if (existing) {
      clearPendingStageSave();
      await saveWrite;
      const target = { ...existing, ...structuredClone({
        replay: existing.replay, replayHistory: existing.replayHistory,
        timelines: existing.timelines, timelineWorkflows: existing.timelineWorkflows
      }) };
      const draft = { ...S, games: { ...S.games, [target.id]: target },
        story: structuredClone(S.story), saves: structuredClone(S.saves), stageTimeline: structuredClone(S.stageTimeline) };
      const update = applySceneBackgroundUpdate(draft, game);
      if (update) {
        await persist(draft);
        S = draft;
        if (S.story.gameId === target.id) {
          await refreshGameMedia();
          view = 'play';
        }
        if (modal.open) modal.close();
        render(true);
        toast(update.count ? '场景背景已更新，剧情进度已保留' : '场景背景已是最新版本');
        return;
      }
    }
  }
  if (game.manifest.id && game.manifest.assetLibraryVersion === 1) {
    const candidates = Object.values(S.games || {}).filter(item => item.manifest.id === game.manifest.id);
    const installed = candidates.filter(item => savedPackageKey(item) === savedPackageKey(game));
    const existing = installed.find(item => item.id === S.story.gameId) || installed.at(-1);
    if (existing) return updateCompatibleGameLibrary(existing, game);
  }
  const { media, ...metadata } = game;
  delete metadata.timeline;
  const id = uid();
  const item = { ...metadata, id, lore: {}, timelines: [], exploredNodeIds: [] };
  item.replay = startReplay(item);
  if (!replayNode(item, item.replay) || replayNode(item, item.replay).internal) throw new Error('游戏入口无法进入可回放节点');
  if (metadata.lore?.world) {
    item.lore = validateGameLore(metadata.lore);
    item.lore.characters = attachGameVariants(item, item.lore.characters, rowsForGame(item));
  } else item.lore = deriveGameLore(item);
  if (Array.isArray(game.timeline?.workflows) && game.timeline.workflows.length) {
    const bindBackground = node => parseMediaReference(node.bg)
      ? { ...node, bg: resolveGameAssetRef(item, node.bg) } : node;
    item.timelineWorkflows = game.timeline.workflows.filter(flow => flow && Array.isArray(flow.nodes)).map(flow => ({
      ...flow, nodes: flow.nodes.filter(Boolean).map(bindBackground)
    }));
    item.activeTimelineWorkflowId = game.timeline.activeWorkflowId;
    ensureStoryTimelineWorkflows(item, { kind: 'game' });
  }
  if (game.timeline && Array.isArray(game.timeline.branches)) {
    const replacements = new Map();
    for (const branch of game.timeline.branches) {
      const st = branch?.story;
      if (!st?.fork || !Array.isArray(st.choices) || !Array.isArray(st.history) || !Array.isArray(st.checkpoints) || typeof st.line?.text !== 'string' || !item.graph.nodes.some(n => n.id === branch.nodeId)) continue;
      const branchId = uid();
      replacements.set(memoryTimelineId(st), branchId);
      const rekey = snapshot => ({
        ...snapshot, memoryTimelineId: branchId, background: resolveGameAssetRef(item, snapshot.background),
        gameId: id, id: branchId, timelineId: branchId, mode: 'hijack', active: true, title: item.manifest.title
      });
      item.timelines.push({ id: branchId, badgeColor: branch.badgeColor, endingBadgeColor: branch.endingBadgeColor, name: String(branch.name || '导入的分叉'), nodeId: branch.nodeId, story: rekey({ ...st, checkpoints: st.checkpoints.map(rekey) }) });
    }
    for (const book of item.lore.subworlds) for (const entry of book.entries) {
      const replacement = replacements.get(entry.unlock?.timelineId);
      if (replacement) entry.unlock.timelineId = replacement;
    }
  }
  item.mediaLibraryVersion = GAME_MEDIA_LIBRARY_VERSION;
  await commitGameInstall(item, media);
  if (item.manifest.assetOnly) {
    if (modal.open) modal.close();
    openGameMediaCollection(item);
    toast(`已将《${item.manifest.title}》的立绘、CG、音频与世界书设定一次性配置入库`);
    return;
  }
  await displayGame(item, '', { installed: true });
  toast(`已一次性配置好《${item.manifest.title}》的剧本、世界书、角色立绘、CG 与音频`);
}

async function runGameFileTask(files, form, initialMessage, task) {
  if (gameImportBusy) return;
  if (!files.length) throw new Error('请先选择文件');
  gameImportBusy = true;
  const log = form.querySelector('#game-import-log');
  const lines = [initialMessage];
  const report = line => { lines.push(line); log.textContent = lines.join('\n'); };
  const submit = form.querySelector('[type="submit"]');
  const picker = form.elements.files;
  if (picker) picker.disabled = true;
  submit.disabled = true;
  log.textContent = lines[0];
  try {
    const title = files[0].webkitRelativePath?.split('/')[0] || files[0].name.replace(/\.[^.]+$/, '');
    const progress = percent => { log.textContent = '正在校验 ZIP 条目 · ' + percent + '%'; };
    await withImportZip(() => task({ title, log: report, progress }, lines));
  } catch (error) {
    report(error.message);
  } finally {
    if (picker) picker.disabled = false;
    if (form.isConnected && form.hasAttribute('aria-busy')) {
      form.removeAttribute('aria-busy');
      for (const close of modal.querySelectorAll('[data-action="close-modal"]')) close.disabled = false;
    }
    submit.disabled = false;
    gameImportBusy = false;
  }
}

async function importPortrait(initialFiles) {
  const { openPortraitImport } = await import('./psb-import.js');
  if (!modal.open || modalExit) return;
  const packId = view === 'assets' && assetNav.packId || 'manual';
  const folderId = view === 'assets' && assetNav.category === 'portrait' ? assetNav.folderId : '';
  openPortraitImport({
    modal, showModal, initialFiles,
    async onSave({modelBlob,...result}) {
      const item = { ...result, id: uid(), kind: 'portrait', category: 'portrait', packId, at: new Date().toISOString() };
      S.assets.unshift(item);
      const key = assetItemKey('asset', item);
      if (folderId) S.libraryLocations.assets[key] = folderId;
      const addMedia = modelBlob && {gameId:0,path:item.live2d.id,blob:modelBlob};
      if (!await save({addMedia})) {
        const index = S.assets.indexOf(item);
        if (index >= 0) S.assets.splice(index, 1);
        if (folderId) delete S.libraryLocations.assets[key];
        throw new Error('未能保存，请检查本地空间后重试。');
      }
      modal.close();
      assetNav = { packId, category: 'portrait', folderId };
      view = 'assets';
      render(true);
      toast(item.live2d ? '模型已导入，可以在角色卡中分配表情和动作' : '立绘已导入，点击「使用」即可绑定角色');
    }
  });
}

function doGameImport(files, form) {
  if ((files.length === 1 && /\.(?:psb|pimg|noa|mdf)$/i.test(files[0].name)) ||
      files.some(file => /\.(?:moc3|model3\.json)$/i.test(file.name))) return importPortrait(files);
  return runGameFileTask(files, form, '正在识别文件…', async options => {
    if (files.some(file => /\.(?:psb|pimg|noa|mdf)$/i.test(file.name))) {
      throw new Error('请单独选择一个动态立绘文件。');
    }
    if (files.some(file => /\.(?:xp3|rpa|rpyc?|nsa|sar|ns2|pfs|arc|int|ypf|pac|npa|cpz|lpk|paz|vfs|gxp)$/i.test(file.name))) {
      throw new Error('请前往「插件库 → Galgame 通用解包器」处理此归档。');
    }
    if (files.length === 1 && extraRaster.test(files[0].name)) {
      files = [await (await import('./portrait-raster.js')).convertRaster(files[0])];
    }
    const result = await importStoryFiles(files, {...options, detectPortrait:true});
    if (!modal.open || modalExit || !form.isConnected) return;
    if (result.type === 'portrait') return importPortrait(files);
    // Parsing can be cancelled. Once writes start, closing the dialog would
    // suggest they were cancelled even though the transaction will commit.
    form.setAttribute('aria-busy', 'true');
    for (const close of modal.querySelectorAll('[data-action="close-modal"]')) close.disabled = true;
    if (result.type === 'save') {
      const rawSnapshot = { ...result.save, id: uid(), kind: 'import', label: result.save.label || '导入存档' };
      const snapshot = prepareImportedSave(rawSnapshot);
      if (rawSnapshot.story?.gameId && !resolveSavePackage(rawSnapshot, S.games)) {
        restoreSave({}, snapshot);
        await replaceSaves(saves => addSave(saves, snapshot));
        saveFilter = 'all';
        savePackageFilter = '';
        selectingSaves = false;
        selectedSaves.clear();
        modal.close();
        view = 'saves';
        render(true);
        toast('存档已导入。请导入对应版本的作品包，再读取进度。');
        return;
      }
      stopSpeech();
      finishTyping();
      await restoreWorkspaceSave(snapshot, { addToLibrary: true });
      modal.close();
      view = 'play';
      render(true);
      toast('故事存档已导入并读取');
      return;
    }
    if (result.type === 'card') return await showStoryCard(result);
    if (result.type === 'subworld') {
      const book = result.subworld;
      const index = S.subWorlds.findIndex(item => item.id === book.id);
      if (index < 0) S.subWorlds.unshift(book);
      else S.subWorlds[index] = book;
      updateGameSubWorld(book);
      return await finishLibraryImport('world', `已导入子世界书《${book.name}》`);
    }
    if (result.type === 'world') {
      const world = { ...result.world, id: result.world.id || uid(), group: result.world.group || '主世界书' };
      const index = S.worldLibrary.findIndex(item => item.id === world.id);
      if (index >= 0) S.worldLibrary[index] = world;
      else S.worldLibrary.unshift(world);
      await finishLibraryImport('world', `已导入世界书《${world.name}》`);
      return;
    }
    if (result.type === 'persona') {
      S.userCards.unshift(...result.personas.map(persona => ({ ...persona, avatar: safeImage(persona.avatar) })));
      await finishLibraryImport('personas', `已导入 ${result.personas.length} 张用户卡`);
      return;
    }
    if (result.type === 'plugin') {
      return confirmAction({
        title: '安装插件',
        message: `要安装「${result.plugin.name}」吗？`,
        confirmLabel: '安装', icon: 'plus',
        onConfirm: () => installPlugin(result.plugin, 'plugins')
      });
    }
    options.log(`正在保存作品及 ${result.game.media.size} 项素材…`);
    await installReviewedGame(result.game);
  });
}

async function installReviewedGame(game) {
  await installGame(game);
  if (Object.keys(game.manifest.mediaIssues || {}).length && !game.manifest.assetOnly) gameBindingReview(sourceGame());
}

async function finishLibraryImport(destination, message) {
  await save();
  if (modal.open) modal.close();
  view = destination;
  render(true);
  toast(message);
}

async function showStoryCard({ character, worldBook, regexScripts }) {
  const card = {
    ...character, character_book: worldBook,
    regex_scripts: regexScripts, portrait: safeImage(character.portrait), reference: safeImage(character.reference)
  };
  const existing = S.characterLibrary.find(item => sameCharacter(item, card));
  if (!existing) {
    S.characterLibrary.unshift({ ...clone(card), group: '标准卡导入' });
    await save();
    render();
  }
  toast(existing ? `角色库中已有「${existing.name}」` : `已导入角色卡「${card.name}」`);
  if (!modal.open) return;
  const greetings = [card.first_mes, ...(card.alternate_greetings || [])].map((text, index) => ({ text, index }))
    .filter(({ text }) => typeof text === 'string' && text.trim());
  if (!greetings.length) {
    modal.close();
    characterPanel = 'library';
    view = 'characters';
    render(true);
    return;
  }
  showModal(`角色卡已导入 · ${E(card.name)}`, `
    <div class="game-workbench">
      <div class="export-format-grid">
        ${greetings.map(({ text, index }) => `
          <button type="button" class="export-format-btn ${index === 0 ? 'primary-pick' : ''}" data-import-greeting="${index}">
            <strong>${index === 0 ? '使用默认开场' : `使用备用开场 ${index}`}</strong>
            <small>${E(text.slice(0, 160))}</small>
          </button>`).join('')}
      </div>
    </div>`);
  for (const control of modal.querySelectorAll('[data-import-greeting]')) {
    control.addEventListener('click', async () => {
      if (busy) return;
      modal.close();
      try { await startStoryFromCharacterCard(card, Number(control.dataset.importGreeting)); }
      catch (error) { toast(error.message, true); }
    });
  }
}

const BUILTIN_PLUGIN_MANIFESTS = [
  '/plugins/galgame-unpacker/manifest.json',
  '/plugins/mcp-manager/manifest.json',
  '/plugins/memory-services/manifest.json'
];
const pluginRuntimes = new Map();
let localDiskPlugins = [];

function pluginHost() {
  return {
    getState: () => S,
    isImportBusy: () => gameImportBusy,
    setImportBusy: value => { gameImportBusy = Boolean(value); },
    showModal,
    closeModal: () => { if (modal.open) modal.close(); },
    getModal: () => modal,
    button,
    iconButton,
    field,
    select,
    filePicker,
    updateFilePickerStatus,
    confirmAction,
    promptTextModal,
    openMemoryWorkflow(title, mount) {
      memoryWorkflowView = { title, mount };
      view = 'plugins';
      menuOpen = false;
      render(true);
      window.scrollTo({ top: 0, behavior: 'instant' });
    },
    runGameFileTask,
    scheduleWorkflowSave,
    installReviewedGame: game => withImportZip(() => installReviewedGame(game)),
    downloadBlob: (blob, name) => importZip ? withImportZip(() => downloadBlob(blob, name)) : downloadBlob(blob, name),
    setMarkup,
    api,
    save,
    syncChrome,
    copySnippetText,
    getMcpBridgeStatus: () => mcpBridgeStatus,
    setMcpBridgeStatus: next => { mcpBridgeStatus = next; },
    refreshMcpBridgeStatus,
    syncMcpBridgeConfig,
    toast,
    render,
    I,
    E
  };
}

async function getPluginRuntime(pluginId) {
  const plugin = (S.plugins || []).find(p => p.id === pluginId);
  if (!plugin || plugin.enabled === false) {
    throw new Error('该插件未安装或已停用，请先在「插件库」启用');
  }
  if (!plugin.entryModule) {
    throw new Error(`插件「${plugin.name}」不包含可执行模块`);
  }
  if (!pluginRuntimes.has(plugin.id)) {
    const mod = await import(plugin.entryModule);
    if (typeof mod.createPluginRuntime !== 'function') {
      throw new Error(`插件「${plugin.name}」入口模块无效`);
    }
    pluginRuntimes.set(plugin.id, mod.createPluginRuntime(pluginHost()));
  }
  return pluginRuntimes.get(plugin.id);
}

const buildLiveDialogueMessages = createLiveDialogue({ getPluginRuntime, toast, activePluginCaps });

function markPluginUninstalled(plugin) {
  if (!plugin) return;
  pluginRuntimes.delete(plugin.id);
  if (plugin.builtin || plugin.id === 'galgame-unpacker' || plugin.id === 'gAlgame-unpacker') {
    S.dismissedBuiltinPlugins = [...new Set([...(S.dismissedBuiltinPlugins || []), plugin.id])];
  }
}

async function ensureBuiltinPlugins({ forceRestore = false } = {}) {
  const rawManifests = [];
  let scannedApi = false;
  if (typeof window === 'undefined' || !window.AndroidBridge) {
    try {
      const resp = await fetch('/api/plugins/local', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
        cache: 'no-store'
      });
      if (resp.ok) {
        const data = await resp.json();
        if (Array.isArray(data?.plugins)) {
          rawManifests.push(...data.plugins);
          scannedApi = true;
        }
      }
    } catch {}
  }
  if (!scannedApi) {
    const bundled = await Promise.all(BUILTIN_PLUGIN_MANIFESTS.map(async url => {
      try {
        const resp = await fetch(url, { cache: 'no-store' });
        return resp.ok ? await resp.json() : null;
      } catch { return null; }
    }));
    rawManifests.push(...bundled.filter(Boolean));
  }

  const discovered = [];
  for (const raw of rawManifests) {
    try {
      discovered.push(validatePluginManifest(raw));
    } catch (err) {
      console.warn('Skipping invalid local plugin manifest:', err);
    }
  }
  const discoveryChanged = JSON.stringify(localDiskPlugins) !== JSON.stringify(discovered);
  localDiskPlugins = discovered;

  if (forceRestore) {
    const discoveredIds = new Set(discovered.map(m => m.id));
    S.dismissedBuiltinPlugins = (S.dismissedBuiltinPlugins || []).filter(id => !discoveredIds.has(id) && id !== 'galgame-unpacker');
  }

  const dismissed = new Set(S.dismissedBuiltinPlugins || []);
  let changed = false;
  for (const manifest of discovered) {
    const wasDismissed = dismissed.has(manifest.id)
      || (manifest.entryModule === '/plugins/galgame-unpacker/client.js' && dismissed.has('galgame-unpacker'));
    if (!forceRestore && wasDismissed) continue;
    const idx = S.plugins.findIndex(p => p.id === manifest.id || (manifest.entryModule && p.entryModule === manifest.entryModule));
    if (idx < 0) {
      S.plugins.push({ ...manifest, enabled: true });
      changed = true;
    } else {
      const existing = S.plugins[idx];
      const differs = existing.id !== manifest.id
        || existing.author !== manifest.author
        || existing.entryModule !== manifest.entryModule
        || existing.version !== manifest.version
        || existing.description !== manifest.description
        || JSON.stringify(existing.tools || []) !== JSON.stringify(manifest.tools || [])
        || !existing.bundleFiles?.length
        || JSON.stringify(existing.binaryDirs || []) !== JSON.stringify(manifest.binaryDirs || []);
      if (differs) {
        if (existing.id && existing.id !== manifest.id) pluginRuntimes.delete(existing.id);
        S.plugins[idx] = { ...manifest, enabled: existing.enabled !== false };
        changed = true;
      }
    }
  }
  if (changed) await save();
  return { changed, discoveryChanged, discovered: discovered.length, installedCount: S.plugins.length };
}

async function installPlugin(plugin, destination) {
  const characters = (plugin.characters || []).map(validateCharacter);
  S.dismissedBuiltinPlugins = (S.dismissedBuiltinPlugins || []).filter(id => id !== plugin.id);
  pluginRuntimes.delete(plugin.id);
  const index = S.plugins.findIndex(item => item.id === plugin.id);
  if (index >= 0) S.plugins[index] = plugin;
  else S.plugins.unshift(plugin);
  for (const character of characters) {
    if (!S.characterLibrary.some(item => item.id === character.id || item.name === character.name)) {
      S.characterLibrary.unshift({ ...character, group: `插件 · ${plugin.name}` });
    }
  }
  const notices = pluginInstallNotices(plugin);
  const message = `已安装插件「${plugin.name} v${plugin.version}」（${summarizePluginCapabilities(plugin).join(' / ')}）`
    + notices.map(note => `\n${note}`).join('');
  if (destination) return finishLibraryImport(destination, message);
  await save();
  render();
  toast(message);
}

// Serialize stage/library changes with manual saves. Only publish the draft
// after the transaction completes, so a failed import can safely be retried.
function commitWorkspaceChange(prepare, options) {
  const write = saveWrite.then(async () => {
    const base = { ...S };
    const draft = await prepare(base);
    // A quick save may overlap another line or a settings edit. Only replace
    // the fields staged by this operation, not every field from its snapshot.
    const changed = Object.keys(draft).filter(key => draft[key] !== base[key]);
    await persist(draft, options);
    for (const key of changed) S[key] = draft[key];
  });
  saveWrite = write.catch(() => {});
  return write;
}

async function restoreWorkspaceSave(snapshot, { addToLibrary = false } = {}) {
  await commitWorkspaceChange(async state => {
    const draft = { ...state, theme: { ...state.theme }, settings: { ...state.settings } };
    restoreWorkspaceSnapshot(draft, snapshot);
    draft.theme.fontFamily = normalizeFontChoice(draft.theme.fontFamily, Boolean(customFont));
    if (draft.theme.fontFamily === 'loli' && !await hasPresetFont()) draft.theme.fontFamily = 'serif';
    draft.saves = savesOnStorySwitch(state, draft.story);
    if (addToLibrary) draft.saves = addSave(draft.saves, snapshot);
    return draft;
  });
  if (editingStoryTarget) {
    editingStoryTarget.selectedNodeId = null;
    editingStoryTarget.selectedEdge = null;
  }
  lastSourceCue = '';
  await refreshGameMedia();
  await syncLibraryStage();
}

async function loadSaveRecord(id, { stayOnTimeline = false } = {}) {
  if (busy) throw new Error('请先停止生成再读取存档');
  const snapshot = S.saves.find(item => item.id === id);
  if (!snapshot) throw new Error('此存档已经移除');
  stopAuto();
  stopSpeech();
  finishTyping();
  await restoreWorkspaceSave(snapshot);
  if (!stayOnTimeline) view = 'play';
  render(true);
  window.scrollTo({ top: 0, behavior: 'instant' });
  toast('存档读取完成');
}

function replaceSaves(update) {
  return commitWorkspaceChange(state => ({ ...state, saves: update(state.saves) }));
}

async function recordManualSave() {
  if (busy || !isStoryActive()) throw new Error('请先载入故事并完成当前一幕，再保存进度');
  const snapshot = makeSave(S, '手动存档');
  await replaceSaves(saves => addSave(saves, snapshot));
  syncChrome();
  if (view === 'saves') render();
  toast('已保存当前进度');
}

function confirmSaveDeletion(ids) {
  const chosen = new Set(ids);
  const targets = S.saves.filter(save => chosen.has(save.id));
  if (!targets.length) return;
  const title = targets.length === 1 ? '删除存档' : '删除所选存档';
  return confirmAction({
    secondConfirm: targets.length > 1, title, confirmLabel: title,
    message: targets.length === 1 ? `删除存档「${targets[0].label || targets[0].story?.title || '未命名'}」。`
      : `删除选中的 ${targets.length} 条存档，其他存档仍可使用。`,
    onConfirm: async () => {
      await replaceSaves(saves => saves.filter(save => !chosen.has(save.id)));
      selectedSaves.clear();
      selectingSaves = false;
      render();
      toast(`已删除 ${targets.length} 条存档`);
    }
  });
}

async function displayGame(game, timeline = '', { installed = false } = {}) {
  stopAuto();
  stopSpeech();
  finishTyping();
  stageReplyOpen = false;
  if (!installed) {
    const saves = savesOnStorySwitch(S, { gameId: game.id });
    openGameTimeline(S, game, timeline);
    S.saves = saves;
  }
  if (modal.open) modal.close();
  const alreadyPlayingStage = view === 'play' && root.querySelector('.stage')?.dataset?.storyId === S.story.id;
  view = 'play';
  await refreshGameMedia();
  if (alreadyPlayingStage) updatePlayStageInPlace({ reveal: true });
  else render();
  window.scrollTo({ top: 0, behavior: 'instant' });
  if (!installed) await saveAfterStagePaint();
}

async function launchGameWorkflow(game, workflow, nodeId) {
  const useSnapshot = game.id === activeStageTimeline(S)?.gameId && game !== S.games[game.id];
  const lore = useSnapshot ? { world: S.world, characters: S.characters, subworlds: S.subWorlds }
    : game.lore?.world ? game.lore : deriveGameLore(game);
  const draft = {
    ...S, world: clone(lore.world), characters: clone(lore.characters), unlockedEndings: [...S.unlockedEndings],
    story: { ...emptyStory(useSnapshot ? S.story.player : activePlayerInfo()), id: uid(), title: game.manifest.title, active: true,
      ...(useSnapshot && { loadedSaveId: S.story.loadedSaveId, loadedSaveLabel: S.story.loadedSaveLabel }) }
  };
  beginTimelineRun(draft, workflow, game, nodeId);
  S.saves = savesOnStorySwitch(S, draft.story);
  archiveTimeline(S, S.games);
  if (!useSnapshot) {
    delete S.stageTimeline;
    delete S.stageSnapshot;
  }
  stopAuto();
  stopSpeech();
  finishTyping();
  stageReplyOpen = false;
  S.world = draft.world;
  S.worldUnits = clone(lore.world.factions || []);
  S.characters = draft.characters;
  if (!useSnapshot) S.subWorlds = [...S.subWorlds.filter(book => book.parentWorldId !== lore.world.id), ...clone(lore.subworlds || [])];
  S.unlockedEndings = draft.unlockedEndings;
  S.story = draft.story;
  view = 'play';
  await refreshGameMedia();
  render(true);
  window.scrollTo({ top: 0, behavior: 'instant' });
  await saveAfterStagePaint();
}

function gameForkPanel(game, nodeId) {
  const node = replayNode(game, { nodeId });
  if (!node || node.internal) throw new Error('找不到原作节点');
  const speaker = resolveProtagonistSpeaker(node.speaker || '旁白', { game, playerName: S.story.player?.name !== '旅人' ? S.story.player?.name : '', isPlayer: Boolean(node.isPlayer) });
  const text = replaceProtagonistNamesInText(node.text || '', { game, playerName: S.story.player?.name !== '旅人' ? S.story.player?.name : '' });
  showModal('在此插入对话 · 扮演主角', `
    <form id="game-fork-form" class="game-workbench">
      <input type="hidden" name="gameId" value="${E(game.id)}">
      <input type="hidden" name="nodeId" value="${E(nodeId)}">
      <p>${E([speaker, text].filter(Boolean).join('：').slice(0, 180) || '以主角身份从此节点展开对话')}</p>
      ${field('主角的对话或行动', 'instruction', '', { textarea: true, required: true, rows: 4, maxlength: 3000, placeholder: '写下你想说的话或行动，AI 将自动延续剧情并决定发展独立分支/结局或转回原作…' })}
      ${field('分支简称（可选，留空自动生成）', 'name', '', { maxlength: 100, placeholder: '例如：和千绘莉约定去海边' })}
      <p class="muted" style="margin-top:-6px">对话将在时间轴当前节点处接续：AI 会根据你的回答自动演绎后续发展、开启独立分支与独立结局，或在合适时机自然转回原作主线。</p>
      <div class="modal-actions"><button class="btn primary" type="submit">发送对话并开始演绎</button></div>
    </form>
  `);
}

async function exportGame(game, branchOnly) {
  archiveTimeline(S, S.games);
  const media = new Map();
  const paths = [...new Set(Object.values(game.manifest.assets))];
  for (let offset = 0; offset < paths.length; offset += 96) {
    const batch = paths.slice(offset, offset + 96);
    const blobs = await getGameMediaBatch(game.id, batch);
    batch.forEach((path, i) => {
      if (!blobs[i]) throw new Error('缺少素材，无法完整导出：' + path);
      media.set(path, blobs[i]);
    });
  }
  const branch = game.timelines.find(t => t.id === S.story.timelineId);
  const branches = branchOnly && branch ? [branch] : game.timelines;
  const manifest = { ...game.manifest, characterWorkflows: exportCharacterFlows(S.settings, game, S) };
  const blob = await packGameZip({ ...game, manifest, media, timeline: {
    branches, workflows: game.timelineWorkflows || [], activeWorkflowId: game.activeTimelineWorkflowId || ''
  } }, { asBlob: true });
  await downloadBlob(blob, `${game.manifest.title}${branchOnly && branch ? ' - ' + branch.name : ''}.zip`);
}

function storySourceSummary(sourceValue) {
  if (!sourceValue || sourceValue === 'blank') return '自由编写剧情节点、故事数值与结局条件';
  const libW = (S.worldLibrary || []).find(w => w.id === sourceValue);
  if (libW) return `世界书《${libW.name}》 · ${(libW.entries || []).length} 条设定 · ${(libW.factions || []).length} 个势力`;
  return '沿用指定世界书设定';
}

function newStoryModal() {
  const worldOptions = [
    ['', '暂不绑定世界书（创建后可在编辑页随时配置）'],
    ...(S.worldLibrary || []).map(w => [w.id, `《${w.name}》（${(w.entries || []).length} 条目）`])
  ];
  const userOptions = [
    ['', '使用当前默认用户卡'],
    ...(S.userCards || []).map(u => [u.id, E(u.name)])
  ];
  showModal('新建故事', `
    <form id="new-story-form">
      <div class="story-cover-editor">
        <div class="story-cover-preview">${renderCoverBox('', '新故事')}</div>
        <div class="story-cover-actions">
          <strong>故事封面（可选）</strong>
          <div class="inline-actions" style="margin-top:6px">
            ${button('upload-modal-story-cover', '上传封面', 'upload', 'quiet compact')}
            <button type="button" class="btn quiet compact danger-text" data-action="clear-modal-story-cover" hidden>${I('unlink')}<span>清除</span></button>
          </div>
        </div>
      </div>
      <input type="hidden" name="cover" value="" />
      <div class="form-grid">
        ${field('故事名称', 'title', '', { required: true, placeholder: '例如：雨夜档案室' })}
        ${select('叙事模式', 'mode', S.settings.mode, [['demo', '本地演示 / 剧本演绎'], ['live', '真实 AI 续写']])}
      </div>
      <div class="form-grid">
        ${field('开篇章节', 'chapter', '序章')}
        ${field('开场场景', 'scene', '', { required: true, placeholder: '例如：午夜咖啡厅' })}
      </div>
      ${field('故事简介与开场正文', 'summary', '', { textarea: true, rows: 3, required: true, placeholder: '简述背景或开场第一幕叙述…' })}
      <div class="form-grid">
        ${select('绑定世界书', 'worldId', S.worldLibrary?.[0]?.id || '', worldOptions)}
        ${select('绑定主角（用户卡）', 'userCardId', S.activeUserCardId || '', userOptions)}
      </div>
      ${S.characterLibrary?.length ? `
        <div class="field">
          <span>参演角色（可多选，从角色库选取）</span>
          <div class="char-bind-grid">
            ${S.characterLibrary.map(c => `
              <label class="char-bind-chip">
                <input type="checkbox" name="characterIds" value="${E(characterItemKey(c))}" />
                <span>${E(c.name)} · ${E(characterPackName(c))}</span>
              </label>
            `).join('')}
          </div>
        </div>
      ` : ''}
      <div class="modal-actions">
        <button type="button" class="btn quiet" data-action="close-modal">取消</button>
        <button type="submit" class="btn quiet" data-submit-mode="edit">${I('edit')}<span>创建并编辑时间轴</span></button>
        <button type="submit" class="btn primary" data-submit-mode="play">${I('play')}<span>创建并开始</span></button>
      </div>
      <p class="form-error" role="alert"></p>
    </form>
  `, true);
}

function worldEntryModal(index = -1, worldId = '') {
  const libWorld = worldId ? S.worldLibrary?.find(w => w.id === worldId) : null;
  const entries = libWorld ? (libWorld.entries ||= []) : S.world.entries;
  const existing = index >= 0 ? entries[index] : { id: uid(), name: '', keys: [], content: '', alwaysOn: false };
  showModal(index < 0 ? '添加世界条目' : `编辑条目 · ${E(existing.name)}`, `
    <form id="world-entry-form" data-index="${index}" data-world-id="${E(worldId)}">
      <div class="form-grid">
        ${field('条目名称', 'name', existing.name, { required: true, placeholder: '例如：雾汐区规则' })}
        ${select('生效方式', 'alwaysOn', existing.alwaysOn ? 'true' : 'false', [
          ['false', '出现关键词时触发'],
          ['true', '始终生效（每轮都带入）']
        ])}
      </div>
      ${field('触发关键词', 'keysText', (existing.keys || []).join('、'), {
        placeholder: '用顿号、逗号或空格分隔'
      })}
      ${field('条目设定内容', 'content', existing.content, { textarea: true, rows: 5, required: true })}
      <div class="modal-actions">
        <button type="button" class="btn quiet" data-action="close-modal">取消</button>
        <button type="submit" class="btn primary">${I('check')}<span>保存条目</span></button>
      </div>
      <p class="form-error" role="alert"></p>
    </form>
  `, true);
}

function endingConditionRowHtml(flag = '', op = '>=', value = 1, flagPool = null) {
  const flagNames = flagPool || Object.keys(S.world.initialFlags);
  return `
    <div class="condition-editor-row">
      <select name="condFlag" aria-label="选择故事数值" required>
        ${flagNames.map(k => `<option value="${E(k)}" ${k === flag ? 'selected' : ''}>${E(storyFlagLabel(k))}</option>`).join('')}
      </select>
      <select name="condOp" aria-label="比较方式">
        ${[['>=', '至少（大于等于）'], ['<=', '至多（小于等于）'], ['==', '正好等于'], ['!=', '不等于'], ['>', '大于'], ['<', '小于']].map(([v, lbl]) => `
          <option value="${v}" ${v === op ? 'selected' : ''}>${lbl}</option>
        `).join('')}
      </select>
      <input type="number" step="1" name="condValue" value="${Number.isFinite(value) ? value : 1}" aria-label="目标数值" required />
      ${iconButton('remove-condition-row', '移除该条件', 'trash', '', 'danger')}
    </div>
  `;
}

function syncEditedStoryRulesToActiveWorld(editingStory = findEditingStoryObj()) {
  if (!editingStory || activeStageTimeline(S)) return;
  const isCurrentActive = (editingStory.kind === 'story' && S.story.storyProjectId === editingStory.proj?.id)
    || (editingStory.kind === 'game' && S.story.gameId === editingStory.game?.id);
  if (!isCurrentActive) return;
  const { flags, aiFlags, endings } = getEditingStoryFlagsAndEndings();
  S.world.initialFlags = clone(flags);
  S.world.aiFlags = clone(aiFlags);
  S.world.endings = clone(endings);
  syncFlagsWithWorld();
}

function getEditingStoryFlagsAndEndings() {
  const t = findEditingStoryObj();
  if (!t) return { flags: S.world.initialFlags, aiFlags: S.world.aiFlags ||= {}, endings: S.world.endings };
  if (t.kind === 'story') return { flags: t.proj.initialFlags ||= {}, aiFlags: t.proj.aiFlags ||= {}, endings: t.proj.endings ||= [] };
  t.game.lore ||= {};
  t.game.lore.world ||= clone(defaultWorld);
  return {
    flags: t.game.lore.world.initialFlags ||= {},
    aiFlags: t.game.lore.world.aiFlags ||= {},
    endings: t.game.lore.world.endings ||= []
  };
}

function syncDynamicRulesToActiveStorySource(state, changes) {
  const addedFlags = changes?.addedFlags || [];
  const addedEndings = changes?.addedEndings || [];
  if (!addedFlags.length && !addedEndings.length) return '';

  const applyToTarget = (flagsObj, aiFlagsObj, endingsArr) => {
    for (const f of addedFlags) {
      if (!Object.hasOwn(flagsObj, f.key)) flagsObj[f.key] = f.initial;
      aiFlagsObj[f.key] = { reason: f.reason || 'AI 根据剧情动态新增', at: f.at || new Date().toISOString() };
    }
    for (const e of addedEndings) {
      if (!endingsArr.some(item => item.id === e.id)) endingsArr.push(clone(e));
    }
  };

  if (!activeStageTimeline(state) && state.story?.gameId && state.games?.[state.story.gameId]) {
    const game = state.games[state.story.gameId];
    game.lore ||= {};
    game.lore.world ||= clone(defaultWorld);
    applyToTarget(
      game.lore.world.initialFlags ||= {},
      game.lore.world.aiFlags ||= {},
      game.lore.world.endings ||= []
    );
  }
  if (!activeStageTimeline(state) && state.story?.storyProjectId && Array.isArray(state.stories)) {
    const proj = state.stories.find(p => p.id === state.story.storyProjectId);
    if (proj) {
      applyToTarget(
        proj.initialFlags ||= {},
        proj.aiFlags ||= {},
        proj.endings ||= []
      );
    }
  }

  const parts = [];
  if (addedFlags.length) parts.push(`AI 新增数值：${addedFlags.map(f => f.label || f.key).join('、')}`);
  if (addedEndings.length) parts.push(`AI 新增结局条件：${addedEndings.map(e => e.title).join('、')}`);
  return parts.join('；');
}

function worldEndingModal(index = -1) {
  const { flags, endings } = getEditingStoryFlagsAndEndings();
  const flagNames = Object.keys(flags);
  if (!flagNames.length) {
    toast('请先在左侧「故事数值」中添加至少一项数值，再设置结局条件', true);
    return;
  }
  const existing = index >= 0
    ? endings[index]
    : { id: uid(), title: '', description: '', mode: 'all', conditions: [{ flag: flagNames[0], op: '>=', value: 2 }] };
  showModal(index < 0 ? '添加结局条件' : `编辑结局 · ${E(existing.title)}`, `
    <form id="world-ending-form" data-index="${index}">
      <div class="form-grid">
        ${field('结局标题', 'title', existing.title, { required: true, placeholder: '例如：天亮前一起出逃' })}
        ${select('条件满足方式', 'mode', existing.mode || 'all', [
          ['all', '必须同时满足以下全部条件'],
          ['any', '满足以下任意一条即可达成']
        ])}
      </div>
      ${field('结局简介', 'description', existing.description || '', { textarea: true, rows: 3 })}
      <div class="field">
        <span>触发条件列表</span>
        <div class="condition-editor-list" id="ending-conditions-list">
          ${(existing.conditions || []).map(c => endingConditionRowHtml(c.flag, c.op, c.value, flagNames)).join('')}
        </div>
        <div>${button('add-condition-row', '增加一条条件', 'plus', 'quiet compact')}</div>
      </div>
      <div class="modal-actions">
        <button type="button" class="btn quiet" data-action="close-modal">取消</button>
        <button type="submit" class="btn primary">${I('check')}<span>保存结局规则</span></button>
      </div>
      <p class="form-error" role="alert"></p>
    </form>
  `, true);
}

function renameSaveModal(id) {
  const target = S.saves.find(save => save.id === id);
  if (!target) return;
  showModal('编辑存档', `
    <form id="rename-save-form" data-save-id="${E(id)}">
      ${field('存档名称', 'label', target.label || '手动存档', { required: true, maxlength: 100, placeholder: '例如：重大分支前' })}
      <label class="field">
        <span>保存时的舞台记忆</span>
        <textarea rows="5" readonly placeholder="暂无长期记忆">${E(describeStageMemories(target.story))}</textarea>
      </label>
      <div class="modal-actions">
        <button type="button" class="btn quiet" data-action="close-modal">取消</button>
        <button type="submit" class="btn primary">${I('check')}<span>保存名称</span></button>
      </div>
    </form>
  `, true);
}

const PORTRAIT_OUT_W = 800;
const PORTRAIT_OUT_H = 1200; // Standard 2:3 full-body visual novel sprite ratio

const CHAR_NAME_COLOR_SWATCHES = ['#1a73e8', '#e11d48', '#db2777', '#9333ea', '#2563eb', '#0891b2', '#059669', '#d97706', '#ea580c', '#475569'];

function cardListForScope(scope = 'story') {
  if (scope === 'persona') return S.userCards || (S.userCards = []);
  if (scope === 'library') return S.characterLibrary || (S.characterLibrary = []);
  return S.characters || (S.characters = []);
}

function renderNameColorPickerHtml(nameColor = '') {
  const clean = sanitizeNameColor(nameColor);
  const dotStyle = clean ? `--char-dot-color:${E(clean)}` : '--char-dot-color:var(--accent)';
  const fallbackHex = clean || sanitizeNameColor(S.theme?.accent) || '#1a73e8';
  return `
    <div class="char-color-trigger-wrap">
      <button type="button" class="char-color-dot-btn" data-action="toggle-char-color-popover" style="${dotStyle}" title="设置对话显示颜色（默认跟随当前主题强调色）" aria-label="设置对话显示颜色"></button>
      <div class="char-color-popover" hidden>
        <div class="char-color-popover-head">
          <span>对话显示颜色</span>
          <button type="button" class="btn quiet compact" data-action="reset-char-name-color">主题默认</button>
        </div>
        <div class="char-color-swatches">
          ${CHAR_NAME_COLOR_SWATCHES.map(hex => `<button type="button" class="char-color-swatch ${clean === hex ? 'is-selected' : ''}" data-action="pick-char-name-color" data-color="${hex}" style="background:${hex}" title="${hex}" aria-label="选择颜色 ${hex}"></button>`).join('')}
        </div>
        <label class="char-color-custom">
          <input type="color" data-char-color-native value="${E(fallbackHex)}" aria-label="自定义名字颜色" />
          <span>自定义取色</span>
        </label>
      </div>
      <input type="hidden" name="nameColor" value="${E(clean)}" />
    </div>
  `;
}

function syncCharMediaPreview(form) {
  if (!form) return;
  const idx = Number(form.dataset.index);
  const scope = form.dataset.scope || 'story';
  const list = cardListForScope(scope);
  const existing = idx >= 0 ? list?.[idx] : undefined;
  const p = storedImage(form.elements.portrait.value, existing);
  const r = storedImage(form.elements.reference.value, existing);
  const cVal = storedImage(form.elements.cover.value, existing);
  const coverState = resolveCharacterCoverState({ cover: cVal, portrait: p });

  const cThumb = form.querySelector('#char-cover-thumb');
  const cLabel = form.querySelector('#cover-status-label');
  const cClear = form.querySelector('[data-action="clear-char-cover"]');
  if (cThumb) cThumb.innerHTML = imagePreview(coverState.effectiveCover, '角色卡封面预览');
  if (cLabel) {
    cLabel.textContent = coverState.isCustomCover
      ? '已设置独立卡片封面（优先于默认立绘展示）'
      : (coverState.effectiveCover ? '当前跟随默认立绘展示' : '未设置封面（显示为默认占位）');
  }
  if (cClear) cClear.hidden = !coverState.isCustomCover;

  const pThumb = form.querySelector('#char-portrait-thumb');
  const pLabel = form.querySelector('#portrait-status-label');
  const pClear = form.querySelector('[data-action="clear-portrait"]');
  const copyBtn = form.querySelector('[data-action="copy-portrait-to-ref"]');
  const rThumb = form.querySelector('#char-ref-thumb');
  const rLabel = form.querySelector('#reference-status-label');
  const rClear = form.querySelector('[data-action="clear-reference"]');
  if (pThumb) pThumb.innerHTML = imagePreview(p, '立绘预览');
  if (pLabel) pLabel.textContent = p ? '已绑定立绘（2:3）' : '未绑定立绘（显示为空白）';
  if (pClear) pClear.hidden = !p;
  if (copyBtn) copyBtn.hidden = !p || p === r;
  if (rThumb) rThumb.innerHTML = imagePreview(r, '参考图预览');
  if (rLabel) rLabel.textContent = r ? '已绑定 AI 参考图' : '未绑定参考图';
  if (rClear) rClear.hidden = !r;
  loadModalLibraryImages(form);
  observeLibraryImages(form);
}

function mountPortraitCropper(container, srcUrl, { syncRefOption = true, onConfirm, onCancel }) {
  const existingSheet = container.querySelector('.crop-sheet');
  if (existingSheet) existingSheet.remove();

  const wrap = document.createElement('div');
  wrap.className = 'crop-sheet';
  if (isAnimatedPortrait(srcUrl)) {
    wrap.innerHTML = '<p class="modal-intro">保留动画、透明区域和原始比例。</p>' +
      '<div class="use-asset-preview"><img alt="动态立绘预览" /></div>' +
      '<div class="inline-actions"><button type="button" class="btn quiet" id="crop-cancel">返回</button>' +
      '<button type="button" class="btn primary" id="crop-apply">使用动态立绘</button></div>';
    wrap.querySelector('img').src = srcUrl;
    wrap.querySelector('#crop-cancel').onclick = () => { wrap.remove(); onCancel(); };
    wrap.querySelector('#crop-apply').onclick = () => { wrap.remove(); onConfirm(srcUrl, false); };
    container.append(wrap);
    return;
  }
  wrap.innerHTML = `
    <p class="modal-intro" style="margin-bottom:0">拖动图片调整位置、滑动缩放，将立绘裁剪为标准 <strong>2:3</strong> 比例。</p>
    <div class="crop-stage-wrap">
      <canvas id="crop-canvas" width="260" height="390"></canvas>
      <div class="crop-guides" aria-hidden="true"></div>
    </div>
    <div class="crop-controls">
      <label><span>缩放倍率</span><input id="crop-zoom" type="range" min="1" max="3.5" step="0.02" value="1" /></label>
      <label>
        <span>适配方式</span>
        <select id="crop-fit">
          <option value="cover">铺满 2:3 裁切（推荐）</option>
          <option value="contain">保留完整画面（空白透明）</option>
        </select>
      </label>
      ${syncRefOption ? '<label class="crop-check"><input id="crop-sync-ref" type="checkbox" checked /><span>同时将该立绘设为 AI 绘图参考图</span></label>' : ''}
    </div>
    <div class="inline-actions">
      <button type="button" class="btn quiet" id="crop-cancel">返回</button>
      <button type="button" class="btn primary" id="crop-apply">${I('check')}<span>确认裁剪 (2:3)</span></button>
    </div>
  `;
  container.appendChild(wrap);

  const canvas = wrap.querySelector('#crop-canvas');
  const ctx = canvas.getContext('2d');
  const zoomInput = wrap.querySelector('#crop-zoom');
  const fitSelect = wrap.querySelector('#crop-fit');
  const syncCheckbox = wrap.querySelector('#crop-sync-ref');

  const img = new Image();
  let fitMode = 'cover';
  let zoom = 1;
  let offsetX = 0;
  let offsetY = 0;
  let dragging = false;
  let lastX = 0;
  let lastY = 0;

  const baseScale = () => {
    if (!img.naturalWidth || !img.naturalHeight) return 1;
    const sx = canvas.width / img.naturalWidth;
    const sy = canvas.height / img.naturalHeight;
    return fitMode === 'cover' ? Math.max(sx, sy) : Math.min(sx, sy);
  };

  const clamp = () => {
    const sc = baseScale() * zoom;
    const dw = img.naturalWidth * sc;
    const dh = img.naturalHeight * sc;
    const maxX = fitMode === 'cover' ? Math.max(0, (dw - canvas.width) / 2) : dw / 2;
    const maxY = fitMode === 'cover' ? Math.max(0, (dh - canvas.height) / 2) : dh / 2;
    offsetX = Math.max(-maxX, Math.min(maxX, offsetX));
    offsetY = Math.max(-maxY, Math.min(maxY, offsetY));
  };

  const draw = () => {
    if (!img.naturalWidth) return;
    clamp();
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const sc = baseScale() * zoom;
    const dw = img.naturalWidth * sc;
    const dh = img.naturalHeight * sc;
    ctx.drawImage(img, (canvas.width - dw) / 2 + offsetX, (canvas.height - dh) / 2 + offsetY, dw, dh);
  };

  img.onload = draw;
  img.src = srcUrl;

  canvas.addEventListener('pointerdown', e => {
    dragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', e => {
    if (!dragging) return;
    offsetX += e.clientX - lastX;
    offsetY += e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    draw();
  });
  canvas.addEventListener('pointerup', () => { dragging = false; });
  canvas.addEventListener('pointercancel', () => { dragging = false; });

  zoomInput.addEventListener('input', () => { zoom = Number(zoomInput.value); draw(); });
  fitSelect.addEventListener('change', () => { fitMode = fitSelect.value; offsetX = 0; offsetY = 0; zoom = 1; zoomInput.value = '1'; draw(); });

  wrap.querySelector('#crop-cancel').addEventListener('click', () => {
    wrap.remove();
    onCancel?.();
  });
  wrap.querySelector('#crop-apply').addEventListener('click', () => {
    const out = document.createElement('canvas');
    out.width = PORTRAIT_OUT_W;
    out.height = PORTRAIT_OUT_H;
    const octx = out.getContext('2d');
    const ratio = PORTRAIT_OUT_W / canvas.width;
    const sc = baseScale() * zoom * ratio;
    const dw = img.naturalWidth * sc;
    const dh = img.naturalHeight * sc;
    octx.drawImage(img, (out.width - dw) / 2 + offsetX * ratio, (out.height - dh) / 2 + offsetY * ratio, dw, dh);
    const cropped = out.toDataURL('image/png');
    const syncRef = syncCheckbox ? syncCheckbox.checked : false;
    wrap.remove();
    onConfirm(cropped, syncRef);
  });
}

function syncPortraitAsset(label, dataUrl) {
  const safe = safeImage(dataUrl);
  if (!safe || !safe.startsWith('data:')) return;
  if (S.assets.some(a => a.data === safe)) return;
  const item = {
    id: uid(),
    name: `${label || '角色'} · 立绘`,
    data: safe,
    at: new Date().toISOString(),
    kind: 'portrait'
  };
  S.assets.unshift(item);
  return item;
}

function variantRowHtml(kind, v = {}, owner = null) {
  const id = v.id || uid();
  const img = storedImage(v.image || '', owner);
  const tagsStr = Array.isArray(v.tags) ? v.tags.join('、') : (v.tags || '');
  const namePh = kind === 'expressions' ? '表情名称（如：微笑、警惕、惊讶）' : '动作名称（如：举起棱镜、挥手、转身）';
  const tagPh = kind === 'expressions' ? '自定义 Tag（如：开心、温柔、嘴角上扬）' : '自定义 Tag（如：递出、举手、握紧）';
  return `
    <div class="variant-row" data-variant-kind="${kind}" data-variant-id="${E(id)}">
      <div class="variant-thumb">
        ${imagePreview(img, v.name || '差分立绘')}
      </div>
      <div class="variant-fields">
        <input type="text" class="variant-name-input" value="${E(v.name || '')}" placeholder="${namePh}" aria-label="差分名称" />
        <input type="text" class="variant-tags-input" value="${E(tagsStr)}" placeholder="${tagPh}" aria-label="自定义标签" />
        <input type="hidden" class="variant-img-input" value="${E(img)}" />
      </div>
      <div class="variant-row-actions">
        <button type="button" class="btn quiet compact" data-action="upload-variant-crop">${I('upload')}<span>${img ? '更换' : '上传 2:3'}</span></button>
        ${iconButton('remove-variant-row', '删除该差分', 'trash', '', 'danger')}
      </div>
    </div>
  `;
}

function characterModal(index = -1, scope = 'story', assigned = null) {
  const list = cardListForScope(scope);
  const isPersona = scope === 'persona';
  const rawExisting = index >= 0
    ? list[index]
    : { ...defaultCharacter, name: '', subtitle: '', personality: '', appearance: '', tags: '', portrait: '', reference: '', cover: '', nameColor: '', expressions: [], actions: [], modelOverrides: {}, id: uid() };
  const c = normalizeUnifiedCard(rawExisting);
  const unitPool = !isPersona && c.gameMediaId ? S.games?.[c.gameMediaId]?.lore?.world?.factions : undefined;
  const portraitSrc = storedImage(c.portrait, c);
  const refSrc = storedImage(c.reference, c);
  const coverSrc = storedImage(c.cover || '', c);
  const coverState = resolveCharacterCoverState({ cover: coverSrc, portrait: portraitSrc });
  const expressions = (c.expressions || []).map(v => ({ ...v, image: storedImage(v.image, c) }));
  const actions = (c.actions || []).map(v => ({ ...v, image: storedImage(v.image, c) }));
  const mo = c.modelOverrides || {};
  const llmO = mo.llm || {};
  const charWfRes = resolveImageWorkflowForTask(S.settings, { kind: 'portrait', character: c });
  const hasCharWf = charWfRes.source === 'character';
  const charTtsWfRes = resolveTtsWorkflowForTask(S.settings, { character: c });
  const hasCharTtsWf = charTtsWfRes.source === 'character';
  const boundExtList = (S.subWorlds || [])
    .map((sw, si) => ({ sw, si }))
    .filter(({ sw }) => (sw.boundCharacterIds || []).some(id => id === c.id || (c.name && id === c.name)));

  const title = isPersona
    ? (index < 0 ? '新建用户卡' : `编辑用户卡 · ${E(c.name)}`)
    : scope === 'library'
      ? (index < 0 ? '新建角色' : `编辑角色 · ${E(c.name)}`)
      : (index < 0 ? '添加舞台角色' : `编辑 · ${E(c.name)}`);
  showModal(title, `
    <form id="character-form" data-index="${index}" data-scope="${scope}" data-char-id="${E(c.id)}">
      <div class="form-grid">
        <label class="field">
          <span>${isPersona ? '用户姓名' : '角色姓名'}</span>
          <div class="char-name-color-row">
            <input name="name" value="${E(c.name)}" placeholder="${isPersona ? '例如：沈夜、顾清辞' : ''}" required />
            ${renderNameColorPickerHtml(c.nameColor)}
          </div>
        </label>
        ${field('年龄', 'age', c.age, { type: 'number', min: 0, max: 9999, required: true })}
      </div>
      ${field(isPersona ? '简介标签' : '角色的一句话介绍', 'subtitle', c.subtitle)}
      ${field('角色标签', 'tavernTagsText', (c.tavernTags || []).join('、'), { placeholder: '例如：侦探、旅人' })}
      ${!isPersona && index >= 0 ? `<small class="muted">角色包 · ${E(characterPackName(c))}</small>` : ''}
      <fieldset class="field character-factions">
        <legend>所属势力</legend>
        ${unitBindings('characterUnit', c.unitIds, unitPool)}
      </fieldset>

      <details class="tavern-fields-fold" open>
        <summary>人物设定${isPersona ? '（AI 自动判定主角注入深度）' : ''}</summary><div class="tavern-fields-inner">
        ${field('人物简介与经历', 'description', c.description || '', { textarea: true, rows: 3 })}
        ${field('个性与说话方式', 'personality', c.personality, { textarea: true, rows: 3 })}
        </div>
      </details>

      <details class="tavern-fields-fold">
        <summary>独立模型配置（对话大模型 · 生图模型 · 语音模型）</summary>
        <div class="tavern-fields-inner">
          <small class="muted">为该角色单独配置模型后，在「角色库对话」及「故事舞台」该角色发言时优先使用此配置；留空参数继承全局设置。</small>
          <div class="panel" style="padding:12px;margin-top:4px">
            <label class="switch-row" style="padding-top:0">
              <span>启用角色独立对话大模型<small>支持自由切换协议或模型 ID</small></span>
              <input type="checkbox" role="switch" name="llmOverrideEnabled" ${llmO.enabled ? 'checked' : ''} />
            </label>
            <div class="form-grid">
              ${select('对话模式', 'llmOverrideMode', llmO.mode || '', [['', '自动（有模型名即 AI）'], ['live', '真实 AI'], ['demo', '本地演示']])}
              ${select('API 协议', 'llmOverrideProtocol', LLM_PROTOCOLS.includes(llmO.protocol) ? llmO.protocol : '', [
                ['', '跟随全局'],
                ['openai', 'OpenAI Chat Completions（可自定义）'],
                ['openai-responses', 'OpenAI Responses'],
                ['anthropic', 'Anthropic Messages'],
                ['gemini', 'Google Gemini']
              ])}
            </div>
            <div class="form-grid">
              ${field('API 基础地址', 'llmOverrideBaseUrl', llmO.baseUrl || '', { placeholder: '留空继承全局' })}
              ${field('对话模型 ID', 'llmOverrideModel', llmO.model || '', { placeholder: '例如：gpt-4o 或 claude-sonnet-4-5' })}
            </div>
            ${field('API Key（本机保存）', 'llmOverrideApiKey', llmO.apiKey || '', { type: 'password', placeholder: '留空继承全局密钥' })}
          </div>

          <div class="panel" style="padding:12px">
            <input type="hidden" name="imageWorkflowId" value="${E(hasCharWf ? charWfRes.workflow.id : '')}" />
            <div class="workflow-binding-card" style="margin:0;border:none;padding:0;background:transparent">
              <div class="workflow-binding-meta">
                <strong>角色专属图片工作流</strong>
                <small id="char-wf-status-label">${hasCharWf ? `已绑定专属工作流：${E(charWfRes.workflow.name)} · ${E(summarizeWorkflow(charWfRes.workflow))}` : '当前跟随全局默认图片工作流；点击右侧按钮将在图片工作流画布保存一条以该角色命名的专属工作流。'}</small>
              </div>
              <div class="inline-actions" style="margin-top:0">
                ${button('open-char-image-workflow', '配置专属图片工作流', 'image', 'quiet compact', `data-index="${index}" data-scope="${scope}" data-char-id="${E(c.id)}"`)}
                <button type="button" class="btn quiet compact danger-text" data-action="unbind-char-image-workflow" data-char-id="${E(c.id)}" ${hasCharWf ? '' : 'hidden'}>${I('refresh')}<span>恢复全局</span></button>
              </div>
            </div>
          </div>

          <div class="panel" style="padding:12px">
            <input type="hidden" name="ttsWorkflowId" value="${E(hasCharTtsWf ? charTtsWfRes.workflow.id : '')}" />
            <div class="workflow-binding-card" style="margin:0;border:none;padding:0;background:transparent">
              <div class="workflow-binding-meta">
                <strong>角色专属语音工作流</strong>
                <small id="char-tts-wf-status-label">${hasCharTtsWf ? `已绑定专属语音流：${E(charTtsWfRes.workflow.name)} · ${E(summarizeTtsWorkflow(charTtsWfRes.workflow))}` : '当前跟随默认全局语音工作流；点击右侧按钮将在语音合成画布保存一条以该角色命名的专属语音流。'}</small>
              </div>
              <div class="inline-actions" style="margin-top:0">
                ${button('open-char-tts-workflow', '配置专属语音工作流', 'volume', 'quiet compact', `data-index="${index}" data-scope="${scope}" data-char-id="${E(c.id)}"`)}
                <button type="button" class="btn quiet compact danger-text" data-action="unbind-char-tts-workflow" data-char-id="${E(c.id)}" ${hasCharTtsWf ? '' : 'hidden'}>${I('refresh')}<span>恢复全局</span></button>
              </div>
            </div>
          </div>
        </div>
      </details>

      <details class="tavern-fields-fold">
        <summary>扩展设定${boundExtList.length ? ` (${boundExtList.length})` : ''}</summary>
        <div class="tavern-fields-inner">
          <div class="variant-section-head">
            <small>原角色专属设定条目（触发关键词或常驻注入，仅该角色登场或对话时生效）</small>
            ${index >= 0 ? button('char-add-extended-lore', '新建扩展设定', 'plus', 'quiet compact', `data-index="${index}" data-scope="${scope}"`) : '<small class="muted">先保存新建角色后再添加条目</small>'}
          </div>
          ${boundExtList.length ? boundExtList.map(({ sw, si }) => `
            <div class="panel" style="padding:10px 12px">
              <div class="world-entry-head">
                <strong>${E(sw.name)}（${(sw.entries || []).length} 条）</strong>
                <div class="entry-card-actions">
                  ${button('char-add-ext-entry', '加条目', 'plus', 'quiet compact', `data-sub="${si}" data-char-index="${index}" data-char-scope="${scope}"`)}
                  ${iconButton('char-edit-ext', '编辑扩展设定', 'edit', `data-sub="${si}" data-char-index="${index}" data-char-scope="${scope}"`)}
                  ${iconButton('char-delete-ext', '删除扩展设定', 'trash', `data-sub="${si}" data-char-index="${index}" data-char-scope="${scope}"`, 'danger')}
                </div>
              </div>
              ${(sw.entries || []).map((en, ei) => `
                <div class="subworld-entry-row" style="margin-top:6px">
                  <div class="subworld-entry-info">
                    <strong>${E(en.name)}</strong>
                    <small>${en.alwaysOn ? '始终生效' : `关键词：${E((en.keys || []).join('、') || '无')}`} · ${E((en.content || '').slice(0, 48))}</small>
                  </div>
                  <div class="entry-card-actions">
                    ${iconButton('char-edit-ext-entry', '编辑条目', 'edit', `data-sub="${si}" data-entry="${ei}" data-char-index="${index}" data-char-scope="${scope}"`)}
                    ${iconButton('char-delete-ext-entry', '删除条目', 'trash', `data-sub="${si}" data-entry="${ei}" data-char-index="${index}" data-char-scope="${scope}"`, 'danger')}
                  </div>
                </div>
              `).join('')}
            </div>
          `).join('') : '<small class="muted">暂无扩展设定集。</small>'}
        </div>
      </details>

      ${isPersona ? '' : liveCardPanel}
      <details class="tavern-fields-fold">
        <summary>封面、立绘、音色与差分</summary><div class="tavern-fields-inner">
      ${field('外貌与服装', 'appearance', c.appearance, { textarea: true, rows: 2 })}
      ${field('绘图关键词', 'tags', c.tags, { textarea: true, rows: 2 })}
      ${field('默认音色 ID', 'voice', c.voice)}

      <div class="char-media-grid">
        <div class="char-media-box is-cover">
          <div class="char-media-thumb cover-preview" id="char-cover-thumb">
            ${imagePreview(coverState.effectiveCover, '角色卡封面预览')}
          </div>
          <div class="char-media-info">
            <strong>角色卡封面（角色库实际展示）</strong>
            <small id="cover-status-label">${coverState.isCustomCover ? '已设置独立卡片封面（优先于默认立绘展示）' : (coverState.effectiveCover ? '当前跟随默认立绘展示' : '未设置封面（显示为默认占位）')}</small>
            <div class="inline-actions" style="margin-top:4px">
              ${button('upload-char-cover', '上传封面', 'upload', 'quiet compact')}
              ${button('pick-char-cover', '从素材库选取', 'image', 'quiet compact')}
              <button type="button" class="btn quiet compact danger-text" data-action="clear-char-cover" ${coverState.isCustomCover ? '' : 'hidden'}>${I('refresh')}<span>恢复跟随立绘</span></button>
            </div>
          </div>
        </div>
        <div class="char-media-box">
          <div class="char-media-thumb" id="char-portrait-thumb">
            ${imagePreview(portraitSrc, '角色立绘预览')}
          </div>
          <div class="char-media-info">
            <strong>默认立绘 · 舞台演出（2:3 比例）</strong>
            <small id="portrait-status-label">${portraitSrc ? '已绑定立绘（2:3）' : '未绑定立绘（显示为空白）'}</small>
            <div class="inline-actions" style="margin-top:4px">
              ${button('upload-portrait-crop', '上传并裁剪', 'upload', 'quiet compact')}
              ${index >= 0 ? button('generate-portrait', 'AI 生成', 'image', 'quiet compact', `data-index="${index}" data-scope="${scope}"`) : ''}
              <button type="button" class="btn quiet compact danger-text" data-action="clear-portrait" ${portraitSrc ? '' : 'hidden'}>${I('unlink')}<span>解除绑定</span></button>
            </div>
          </div>
        </div>
        <div class="char-media-box">
          <div class="char-media-thumb square" id="char-ref-thumb">
            ${imagePreview(refSrc, '参考图预览')}
          </div>
          <div class="char-media-info">
            <strong>AI 绘图参考图</strong>
            <small id="reference-status-label">${refSrc ? '已绑定 AI 参考图' : '未绑定参考图'}</small>
            <div class="inline-actions" style="margin-top:4px">
              ${button('upload-reference', '上传参考图', 'upload', 'quiet compact')}
              <button type="button" class="btn quiet compact" data-action="copy-portrait-to-ref" ${portraitSrc && portraitSrc !== refSrc ? '' : 'hidden'}><span>同立绘</span></button>
              <button type="button" class="btn quiet compact danger-text" data-action="clear-reference" ${refSrc ? '' : 'hidden'}>${I('unlink')}<span>解除绑定</span></button>
            </div>
          </div>
        </div>
      </div>

      <div class="variant-section">
        <div class="variant-section-head">
          <div>
            <strong>表情差分列表（按情绪与自定义 Tag 自动切换）</strong>
            <small>竖向管理各表情立绘，演出时根据台词 mood 或 Tag 自动切换。</small>
          </div>
          ${button('add-variant-row', '添加表情差分', 'plus', 'quiet compact', 'data-kind="expressions"')}
        </div>
        <div class="variant-list" id="expressions-list">
          ${expressions.map(v => variantRowHtml('expressions', v, c)).join('')}
        </div>
      </div>

      <div class="variant-section">
        <div class="variant-section-head">
          <div>
            <strong>动作差分列表（按姿态与自定义 Tag 自动切换）</strong>
            <small>竖向管理特殊动作/手持道具差分，命中动作 Tag 时优先展示。</small>
          </div>
          ${button('add-variant-row', '添加动作差分', 'plus', 'quiet compact', 'data-kind="actions"')}
        </div>
        <div class="variant-list" id="actions-list">
          ${actions.map(v => variantRowHtml('actions', v, c)).join('')}
        </div>
      </div>

      </div></details>
      <input type="hidden" name="portrait" value="${E(portraitSrc)}" />
      <input type="hidden" name="reference" value="${E(refSrc)}" />
      <input type="hidden" name="cover" value="${E(coverSrc)}" />

      <details class="tavern-fields-fold">
        <summary>对话与开场</summary>
        <div class="tavern-fields-inner">
          ${field('开场情境', 'scenario', c.scenario || '', { textarea: true, rows: 2 })}
          ${field('默认开场白', 'first_mes', c.first_mes || '', { textarea: true, rows: 3, placeholder: '支持 {{user}} 和 {{char}}，可留空' })}
          ${field('备用开场白', 'alternate_greetings_text', (c.alternate_greetings || []).join('\n---\n'), { textarea: true, rows: 2, hint: '多条开场白用单独一行 --- 分开。' })}
          ${field('示例对话', 'mes_example', c.mes_example || '', { textarea: true, rows: 2 })}
          ${field('角色系统指令', 'system_prompt', c.system_prompt || '', { textarea: true, rows: 2 })}
          ${field('历史后置指令', 'post_history_instructions', c.post_history_instructions || '', { textarea: true, rows: 2 })}
        </div>
      </details>
      <details class="tavern-fields-fold">
        <summary>角色卡发布信息</summary>
        <div class="tavern-fields-inner">
          <div class="form-grid">
            ${field('创作者', 'creator', c.creator || '')}
            ${field('版本', 'character_version', c.character_version || '')}
          </div>
          ${field('创作者备注', 'creator_notes', c.creator_notes || '', { textarea: true, rows: 2 })}
        </div>
      </details>

      <div class="modal-actions">
        ${index >= 0 ? button('export-character', '导出卡片', 'download', 'quiet', `data-index="${index}" data-scope="${scope}"`) : ''}
        ${index >= 0 ? button(isPersona ? 'delete-persona' : (scope === 'library' ? 'delete-library-character' : 'delete-character'), isPersona ? '删除用户卡' : '删除角色', 'trash', 'quiet danger-text', `data-index="${index}"`) : ''}
        <button type="button" class="btn quiet" data-action="close-modal">取消</button>
        <button type="submit" class="btn primary">${I('check')}<span>${isPersona ? '保存用户卡' : '保存角色'}</span></button>
      </div>
      <p class="form-error" role="alert"></p>
    </form>
  `, true);
  if (!isPersona) initLiveCard(modal.querySelector("#character-form"), c, S.assets, readLiveModel, assigned);
}

function personaModal(index = -1) {
  return characterModal(index, 'persona');
}

let androidBridgePromise = null;
function loadAndroidBridge() {
  if (!androidBridgePromise) androidBridgePromise = import('./android-bridge.js');
  return androidBridgePromise;
}

async function api(path, payload, signal) {
  if (typeof window !== 'undefined' && window.AndroidBridge) {
    const bridge = await loadAndroidBridge();
    return bridge.androidApiCall(path, path === 'chat' ? androidChatPayload(payload) : payload, signal);
  }
  const r = await fetch(`/api/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal
  });
  if (!r.ok) {
    const d = await r.json().catch(() => ({}));
    const err = new Error(d.error || `请求失败 HTTP ${r.status}`);
    if (d.isWorkflowConflict) {
      err.isWorkflowConflict = true;
      err.conflictCode = d.conflictCode || 'EXTERNAL_WORKFLOW_CONFLICT';
      err.externalDetail = d.externalDetail ?? null;
    }
    throw err;
  }
  return (path === 'tts' || path === 'tts-process') ? r.blob() : r.json();
}

function clearAutoTimers() {
  clearTimeout(autoTimer);
  clearInterval(autoTickTimer);
  autoTimer = null;
  autoTickTimer = null;
  autoDeadline = 0;
  autoModeState = 'idle';
}

function stopAuto() {
  auto = false;
  clearAutoTimers();
}

function scheduleAuto(overrideMs = null, mode = 'countdown') {
  clearAutoTimers();
  if (auto && S.story.mode === 'timeline' && (S.story.choices.length || S.story.scriptFinished || S.story.timelineNodeKind === 'player-free')) stopAuto();
  if (!auto || busy || !isStoryActive() || S.story.endingId) {
    updateAutoFootnoteText();
    return;
  }
  if (speaking && overrideMs == null) {
    autoModeState = 'tts';
    updateAutoFootnoteText();
    return;
  }
  const plain = currentRenderedTurn().plainText || S.story.line.text || '';
  const est = estimateAutoReadMs(plain, { textSpeed: isTyping ? S.theme.textSpeed : 0 });
  const waitMs = overrideMs != null ? overrideMs : est.ms;
  autoCharCount = est.charCount;
  autoModeState = mode;
  autoDeadline = Date.now() + waitMs;
  updateAutoFootnoteText();
  autoTickTimer = setInterval(() => {
    if (!auto || busy || !isStoryActive() || S.story.endingId) {
      clearAutoTimers();
      return;
    }
    updateAutoFootnoteText();
  }, 100);
  autoTimer = setTimeout(() => {
    clearAutoTimers();
    if (auto && !busy && isStoryActive() && !S.story.endingId) {
      advance('');
    }
  }, waitMs);
}

function onSpeechEndedForAuto(failed = false) {
  if (!auto || busy || !isStoryActive() || S.story.endingId) return;
  if (failed) scheduleAuto();
  else scheduleAuto(900, 'tts-buffer');
}

function stopSpeech() {
  speechController?.abort();
  speechController = null;
  speechPlayback = null;
  globalThis.speechSynthesis?.cancel();
  if (speechAudio) {
    speechAudio.pause();
    speechAudio = null;
  }
  if (speechUrl) URL.revokeObjectURL(speechUrl);
  speechUrl = null;
  speaking = false;
}

function syncSpeechIndicators() {
  const voiceBtn = root.querySelector('.line-voice');
  const speakTool = root.querySelector('[data-action="speak"].tool');
  if (voiceBtn) voiceBtn.classList.toggle('on', speaking);
  if (speakTool) {
    speakTool.classList.toggle('selected', speaking);
    setMarkup(speakTool, `${I('volume')}<span>${speaking ? '停止' : '语音'}</span>`);
  }
}

function activeUserVoiceCharacter() {
  if (S.story.loadedSaveId) return S.story.player;
  return S.userCards.find(card => card.id === S.activeUserCardId) || S.userCards[0];
}

function isPlayerStageLine() {
  const line = S.story.line;
  return line.isPlayer || line.speaker === S.story.player?.name;
}

function stageVoiceCharacter() {
  if (isPlayerStageLine()) return activeUserVoiceCharacter();
  return (S.story.mode === 'chat' ? turnCharacter(S) : null) || S.characters.find(c => c.name === S.story.line.speaker);
}

function autoSpeakStageLine() {
  if (speaking) return;
  const playback = voiceSettings(stageVoiceCharacter());
  if (isPlayerStageLine() ? playback.autoUser : playback.autoVoice) void speak(undefined, { automatic: true });
}

async function speak(text = S.story.line.text, { preview = false, character = null, playbackCharacter, role = '', automatic = false } = {}) {
  if (speaking && !preview && !automatic) {
    stopSpeech();
    syncSpeechIndicators();
    if (auto) scheduleAuto();
    return;
  }
  const stageLine = !preview && !character && role !== 'user' && view === 'play';
  const speakerRole = role || (stageLine && S.story.line.speaker === '旁白' ? 'narrator'
    : stageLine && isPlayerStageLine() ? 'user' : 'assistant');
  const current = character || (speakerRole === 'user' ? activeUserVoiceCharacter() : stageLine ? stageVoiceCharacter() : null);
  const ttsWfRes = resolveTtsWorkflowForTask(S.settings, { character: current });
  const playback = playbackCharacter ? voiceSettings(playbackCharacter) : ttsPlaybackForWorkflow(S.settings, ttsWfRes.workflow);
  if (!preview && (S.settings.audio.muted || (appInBackground || document.hidden) && !playback.background)) return;
  const filtered = preview ? text : filterSpokenText(text, speakerRole, playback.rules);
  if (!String(filtered || '').trim()) return;
  stopSpeech();
  const run = new AbortController();
  speechController = run;
  speechPlayback = playback;
  speaking = true;
  syncSpeechIndicators();
  if (auto) scheduleAuto();
  try {
    const originalVoice = stageLine && S.story.mode === 'script' && (!automatic || playback.autoOriginalVoice)
      ? sourceUrl(S.story.sourceStage?.voice) : '';
    if (originalVoice && filtered === String(text).trim()) {
      speechAudio = new Audio(originalVoice);
      speechAudio.onended = () => { stopSpeech(); syncSpeechIndicators(); onSpeechEndedForAuto(); };
      await speechAudio.play();
      return;
    }
    const res = await executeTtsWorkflow(ttsWfRes.workflow, {
      text: filtered,
      characterVoice: current?.voice || '',
      apiCall: api,
      rewriteTextCall: rewriteTtsTextWithLlm,
      adaptCustomApiCall: aiAdaptCustomApiCall,
      signal: run.signal
    }).catch(err => {
      if (err?.isWorkflowConflict && speechController === run) showWorkflowConflictModal(err, { workflow: ttsWfRes.workflow, workflowKind: 'tts' });
      throw err;
    });
    if (speechController !== run) return;
    if (res.kind === 'browser') {
      if (!('speechSynthesis' in window)) throw new Error('当前设备不支持本地语音，请配置 TTS API');
      const utter = new SpeechSynthesisUtterance(res.text || filtered);
      utter.lang = res.config?.lang || 'zh-CN';
      utter.rate = Number(res.playbackRate || res.config?.speed) || 1;
      utter.volume = res.volume ?? 1;
      const voices = speechSynthesis.getVoices();
      utter.voice = voices.find(v => v.name === res.config?.voice) || voices.find(v => v.lang.startsWith('zh')) || null;
      utter.onend = () => {
        if (speechController !== run) return;
        speechController = null;
        speechPlayback = null;
        speaking = false;
        syncSpeechIndicators();
        onSpeechEndedForAuto(false);
      };
      utter.onerror = () => {
        if (speechController !== run) return;
        speechController = null;
        speechPlayback = null;
        speaking = false;
        syncSpeechIndicators();
        toast('本地语音播放失败，请检查系统语音包或使用 TTS API', true);
        onSpeechEndedForAuto(true);
      };
      speechSynthesis.speak(utter);
    } else {
      speechUrl = URL.createObjectURL(res.blob);
      speechAudio = new Audio(speechUrl);
      if (Number.isFinite(res.volume)) speechAudio.volume = Math.min(1, Math.max(0, res.volume));
      if (Number.isFinite(res.playbackRate)) speechAudio.playbackRate = Math.min(2.5, Math.max(0.5, res.playbackRate));
      speechAudio.onended = () => {
        stopSpeech();
        syncSpeechIndicators();
        onSpeechEndedForAuto(false);
      };
      speechAudio.onerror = () => {
        stopSpeech();
        syncSpeechIndicators();
        onSpeechEndedForAuto(true);
      };
      await speechAudio.play();
    }
  } catch (error) {
    if (speechController !== run) return;
    stopSpeech();
    syncSpeechIndicators();
    if (error.name !== 'AbortError') {
      if (error.name !== 'NotAllowedError') toast(error.message, true);
      onSpeechEndedForAuto(true);
    }
  }
}

function finishTyping() {
  clearTimeout(typeTimer);
  isTyping = false;
  const el = document.querySelector('#dialogue-text');
  if (el && !busy) el.innerHTML = currentRenderedTurn().dialogueHtml;
}

function typeLine() {
  clearTimeout(typeTimer);
  isTyping = false;
  if (!S.theme.textSpeed || !motionEnabled()) return;
  const el = document.querySelector('#dialogue-text');
  if (!el) return;

  const rendered = currentRenderedTurn();
  // Rich formatted HTML / <details> / Tavo cards render directly without raw-tag typewriter flicker
  if (rendered.hasRichFormatting) {
    el.innerHTML = rendered.dialogueHtml;
    return;
  }

  const text = rendered.plainText;
  let index = 0;
  isTyping = true;
  el.textContent = '';
  const caret = document.createElement('span');
  caret.className = 'type-caret';
  caret.setAttribute('aria-hidden', 'true');

  const tick = () => {
    if (!el.isConnected) { isTyping = false; return; }
    index = Math.min(text.length, index + 2);
    el.textContent = text.slice(0, index);
    if (index < text.length) {
      el.appendChild(caret);
      typeTimer = setTimeout(tick, S.theme.textSpeed);
    } else {
      isTyping = false;
      el.innerHTML = rendered.dialogueHtml;
    }
  };
  tick();
}

async function streamChatApi(payload, signal, onPartial) {
  if (typeof window !== 'undefined' && window.AndroidBridge) {
    const bridge = await loadAndroidBridge();
    return bridge.androidStreamChat(androidChatPayload(payload), signal, onPartial);
  }
  const response = await fetch('/api/chat/stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal
  });
  if (!response.ok) {
    const d = await response.json().catch(() => ({}));
    throw new Error(d.error || `请求失败 HTTP ${response.status}`);
  }
  const encoder = new TextEncoder();
  let bytes = 0, partial = '';
  for await (const event of readJsonEvents(response, STREAM_LIMIT * 2)) {
    if (typeof event.delta === 'string' && event.delta) {
      bytes += encoder.encode(event.delta).byteLength;
      checkStreamSize(bytes);
      partial += event.delta;
      onPartial(partial);
    }
    if (event.done && typeof event.text === 'string') {
      checkStreamSize(encoder.encode(event.text).byteLength);
      return event.text;
    }
  }
  throw new Error('连接提前结束，本次对话未写入剧情。请重试。');
}

function startInsertion(game, name, instruction, cursor, fromEditor = false) {
  const previous = S.story;
  const draft = forkGameTimeline(S, game, { name, instruction, nodeId: cursor?.nodeId || previous.nodeId, draft: true }, cursor);
  pendingInsertions.set(draft, previous);
  stageReplyOpen = false;
  if (fromEditor) {
    modal.close();
    view = 'play';
    render();
  } else {
    const stage = root.querySelector('.stage');
    if (stage) stage.dataset.storyId = draft.id;
  }
  return advance(instruction);
}

// Ignore a repeat tap on the old frame only until its replacement is
// displayed. An IndexedDB flush may take longer and must not block reading.
let advancingFrame = false;
async function displayNextLine() {
  const story = S.story;
  const line = story.line;
  advancingFrame = true;
  try {
    stopSpeech();
    await refreshGameMedia();
    if (story !== S.story || line !== S.story.line) return false;
    if (view === 'play') {
      updatePlayStageInPlace({ reveal: true });
      autoSpeakStageLine();
      scheduleAuto();
    }
    return true;
  } finally {
    advancingFrame = false;
  }
}

async function advance(input = '', delta = {}, choiceIndex) {
  if (advancingFrame) return;
  const timelineRun = S.story.mode === 'timeline' ? currentTimelineWorkflow(S) : null;
  const freeTimelineReply = timelineRun && input.trim() && choiceIndex == null;
  if (timelineRun) {
    if (busy || S.story.endingId) return;
    if (!timelineRun.workflow) { toast('找不到此进度对应的时间轴，请读取原存档或重新开始', true); return; }
    if (!freeTimelineReply) {
      const chapter = S.story.chapter;
      const choicesCount = S.story.choices.length;
      const kind = S.story.timelineNodeKind;
      try {
        if (!stepTimelineRun(S, compileTimeline(timelineRun.workflow, timelineRun.source || null, S.world.initialFlags), choiceIndex)) return;
        stageReplyOpen = false;
        const st = S.story;
        const turning = detectPlotTurningPoint({
          mode: 'script', choiceIndex, prevChoicesCount: choicesCount, nextChoicesCount: st.choices.length,
          prevChapter: chapter, nextChapter: st.chapter, endingId: st.endingId, endingTitle: st.endingTitle,
          nodeId: st.authoredNodeId
        });
        if (turning || kind === 'rejoin') {
          const reason = turning || { reason: '汇回主线', turningKey: `timeline-rejoin:${st.authoredNodeId}` };
          S.saves = addSave(S.saves, makeSave(S, `自动快照 · ${reason.reason}`, { kind: 'auto', turningKey: reason.turningKey }));
        }
        if (timelineRun.project) {
          if (!st.retainedWorkflow) timelineRun.project.currentNodeId = st.authoredNodeId;
        }
        if (await displayNextLine()) {
          if (turning || kind === 'rejoin') await saveAfterStagePaint();
          else await savePlaybackProgress({ scriptLine: true });
        }
      } catch (error) { stopAuto(); toast(error.message, true); }
      return;
    }
  }
  if (S.story.mode === 'script') {
    if (busy) return;
    try {
      const prevChapter = S.story.chapter || '';
      const prevChoicesCount = S.story.choices?.length || 0;
      if (!replayStep(S, sourceGame(), choiceIndex)) { stopAuto(); return; }
      const currentGame = sourceGame();
      const reached = S.story.scriptFinished && resolveNodeEnding(S.world, S.story.flags, currentGame.manifest,
        replayNode(currentGame, S.story.sourceReplay));
      const turning = detectPlotTurningPoint({
        mode: 'script',
        choiceIndex,
        prevChoicesCount,
        nextChoicesCount: S.story.choices?.length || 0,
        prevChapter,
        nextChapter: S.story.chapter || '',
        endingId: reached?.id || null,
        endingTitle: reached?.title || '',
        nodeId: S.story.nodeId || ''
      });
      if (turning) {
        S.saves = addSave(S.saves, makeSave(S, `自动快照 · ${turning.reason}`, { kind: 'auto', turningKey: turning.turningKey }));
      }
      if (!await displayNextLine()) return;
      if (turning) await saveAfterStagePaint();
      else await savePlaybackProgress({ scriptLine:true });
    } catch (error) { toast(error.message, true); }
    return;
  }
  if (busy || !isStoryActive() || S.story.endingId) return;
  stopSpeech();
  finishTyping();

  if (S.story.mode === 'hijack' && S.story.fork?.pendingRejoinNodeId) {
    const choiceRejoin = choiceIndex != null ? (S.story.choices?.[choiceIndex]?.rejoinCanonNodeId || '') : '';
    const autoConverge = !input.trim();
    if (choiceRejoin || autoConverge) {
      try {
        convergeBranchToCanon(S, sourceGame(), choiceRejoin || S.story.fork.pendingRejoinNodeId);
        S.saves = addSave(S.saves, makeSave(S, '自动快照 · 转回原作剧情', {
          kind: 'auto',
          turningKey: `converge:${S.story.nodeId || ''}`
        }));
        const stage = root.querySelector('.stage');
        if (stage) stage.dataset.storyId = S.story.id;
        await refreshGameMedia();
        if (view === 'play') updatePlayStageInPlace({ reveal: true });
        if (await saveAfterStagePaint()) toast('已自然衔接回原作剧情，继续原作演出');
        autoSpeakStageLine();
        scheduleAuto();
        return;
      } catch (error) {
        stopAuto();
        toast(error.message || '回归原作失败，请检查目标节点', true);
        return;
      }
    }
  }

  const proj = stageTimelineSource(S, (S.stories || []).find(s => s.id === S.story.storyProjectId), 'story');
  if (proj && S.story.authoredNodeId) {
    const curNode = (proj.nodes || []).find(n => n.id === S.story.authoredNodeId);
    let nextNodeId = '';
    if (curNode) {
      if (choiceIndex != null && curNode.choices?.[choiceIndex]?.targetNodeId) {
        nextNodeId = curNode.choices[choiceIndex].targetNodeId;
      } else if (!input && !curNode.choices?.length) {
        nextNodeId = (curNode.nodeKind === 'rejoin' && curNode.rejoinTargetId) || curNode.nextNodeId;
      }
    }
    const nextNode = nextNodeId ? (proj.nodes || []).find(n => n.id === nextNodeId) : null;
    if (nextNode) {
      const prevChapter = S.story.chapter || '';
      const prevChoicesCount = S.story.choices?.length || 0;
      const prevAuthoredId = S.story.authoredNodeId || '';
      const prevTurn = S.story.turn || 0;
      pushStageCheckpoint(S.story);
      const speakerName = nextNode.speaker || '旁白';
      const lineText = nextNode.text || '';
      if (input) S.story.history.push({ role: 'user', content: input });
      S.story.history.push({ role: 'assistant', content: `${speakerName}: ${lineText}` });
      S.story.turn += 1;
      S.story.authoredNodeId = nextNode.id;
      S.story.chapter = nextNode.chapter || S.story.chapter;
      S.story.scene = nextNode.scene || S.story.scene;
      if (nextNode.bg) S.story.background = nextNode.bg;
      S.story.line = { speaker: speakerName, text: lineText, mood: nextNode.mood || '', action: '' };
      S.story.choices = (nextNode.choices || []).map((c, idx) => ({
        text: c.text,
        delta: c.delta || {},
        targetNodeId: c.targetNodeId || '',
        choiceIndex: idx
      }));
      S.story.flags = applyDelta(applyDelta(S.story.flags, delta), nextNode.flagsDelta || {});
      const ruleEnding = checkEnding(S.world, S.story.flags);
      if (nextNode.isEnding) {
        S.story.endingId = nextNode.id;
        S.story.endingTitle = nextNode.endingTitle || nextNode.title || '故事完结';
      } else if (ruleEnding) {
        S.story.endingId = ruleEnding.id;
        S.story.endingTitle = ruleEnding.title;
      }
      proj.currentNodeId = nextNode.id;
      if (!activeStageTimeline(S)) proj.snapshot = makeSave(S, '自动进度');
      const turning = detectPlotTurningPoint({
        mode: S.story.mode,
        choiceIndex,
        prevChoicesCount,
        nextChoicesCount: S.story.choices?.length || 0,
        prevChapter,
        nextChapter: S.story.chapter || '',
        prevTurn,
        endingId: S.story.endingId || null,
        endingTitle: S.story.endingTitle || '',
        authoredNodeChanged: nextNode.id !== prevAuthoredId,
        nextAuthoredNodeId: nextNode.id
      });
      if (turning) {
        S.saves = addSave(S.saves, makeSave(S, `自动快照 · ${turning.reason}`, { kind: 'auto', turningKey: turning.turningKey }));
      }
      await refreshGameMedia();
      await save();
      updatePlayStageInPlace({ reveal: true });
      typeLine();
      if (S.story.endingId) {
        stopAuto();
        toast(`已抵达结局：${S.story.endingTitle || '完结'}`);
      } else {
        autoSpeakStageLine();
        scheduleAuto();
      }
      return;
    }
  }

  const targetedActor = S.story.mode === 'chat' || input.trimStart().startsWith('@') ? turnCharacter(S, input) : null;
  const forcedSpeaker = targetedActor?.name || (S.characters.length ? '' : '旁白');
  const activeActor = targetedActor || (S.characters.length === 1 ? S.characters[0] : S.characters.find(c => c.name === S.story.line?.speaker));
  const turnStory = S.story;
  activeTurnProtocol = isMcpTakeoverActive(activeActor) ? 'mcp' : '';
  const prevTurn = S.story.turn || 0;
  const prevChapter = S.story.chapter || '';
  const prevImpact = S.story.fork?.impactLevel || '';
  const prevRejoinNodeId = S.story.fork?.pendingRejoinNodeId || '';
  busy = true;
  const turnController = new AbortController();
  controller = turnController;
  const { signal } = turnController;
  updatePlayStageInPlace();
  if (input.trim() && voiceSettings(activeUserVoiceCharacter()).autoUser) void speak(input, { role: 'user', automatic: true });

  try {
    const llmResolved = await resolveTurnLlm(activeActor, { refreshStatus: true });
    signal.throwIfAborted();
    if (S.story !== turnStory) return;
    activeTurnProtocol = llmResolved.config?.protocol || '';
    let result;
    let streamedVisualText = '';
    const variables = {};
    if (llmResolved.mode === 'live' && !isLlmConfigured(llmResolved.config)) {
      throw new Error('请先设置叙事模型、启用 MCP 服务管理接手，或切换本地演示');
    }
    if (llmResolved.mode === 'demo' || !isLlmConfigured(llmResolved.config)) {
      await new Promise(resolve => setTimeout(resolve, 420));
      signal.throwIfAborted();
      result = demoTurn(targetedActor ? { ...S, characters: [targetedActor] } : S, input || (S.story.mode === 'hijack' ? S.story.fork?.instruction : ''));
    } else {
      const stageCtx = S.story.mode === 'hijack' ? buildHijackStageContext(S, sourceGame()) : null;
      const messages = await buildLiveDialogueMessages(S, input, stageCtx, variables, signal);
      const options = { ...samplingOptions(S.settings), stageJson: true };
      const useExternalMcp = hasMcpManagerPlugin();
      if (S.settings.streaming !== false) {
        let frame = 0;
        let rawAccum = '';
        let paintedSpeaker = '';
        let paintedMood = '';
        const paintPartial = () => {
          frame = 0;
          if (signal.aborted || S.story !== turnStory) return;
          const partial = extractPartialTurn(rawAccum);
          const effSpeaker = forcedSpeaker || partial.speaker;
          if (effSpeaker && effSpeaker !== paintedSpeaker) {
            const spEl = document.querySelector('.speaker-name');
            if (spEl) {
              paintedSpeaker = effSpeaker;
              const spColor = resolveSpeakerNameColor(S, effSpeaker, { game: sourceGame() });
              if (spColor) spEl.style.setProperty('--speaker-color', spColor);
              else spEl.style.removeProperty('--speaker-color');
              spEl.innerHTML = `<span class="speaker-dot" aria-hidden="true"></span>${E(effSpeaker)}`;
            }
          }
          if (partial.mood && partial.mood !== paintedMood) {
            let moodEl = document.querySelector('.speaker-mood');
            const row = document.querySelector('.speaker-row');
            if (!moodEl && row) {
              moodEl = document.createElement('span');
              moodEl.className = 'speaker-mood';
              row.querySelector('.speaker-name')?.after(moodEl);
            }
            if (moodEl) {
              paintedMood = partial.mood;
              moodEl.textContent = partial.mood;
            }
          }
          const sentence = partial.text ? firstDialogueSentence(partial.text) : '';
          if (sentence && sentence !== streamedVisualText) {
            const textEl = document.querySelector('#dialogue-text');
            if (!textEl) return;
            streamedVisualText = sentence;
            textEl.textContent = sentence;
            const caret = document.createElement('span');
            caret.className = 'type-caret';
            caret.setAttribute('aria-hidden', 'true');
            textEl.appendChild(caret);
          }
        };
        try {
          const rawText = await streamChatApi({ config: llmResolved.config, messages, options, useExternalMcp }, signal, partial => {
            rawAccum = partial;
            if (!frame) frame = requestAnimationFrame(paintPartial);
          });
          result = parseStageTurn(rawText, turnCharacter(S, input)?.name);
        } finally {
          if (frame) cancelAnimationFrame(frame);
        }
      } else {
        const response = await api('chat', { config: llmResolved.config, messages, options, useExternalMcp }, signal);
        result = parseStageTurn(response.text, turnCharacter(S, input)?.name);
      }
    }
    signal.throwIfAborted();
    if (S.story !== turnStory) return;
    result.text = firstDialogueSentence(result.text);
    if (forcedSpeaker) result.speaker = forcedSpeaker;
    const memoryOptions = { ...defaultMemory, ...S.settings.dialogueMemory };
    const summarize = llmResolved.mode !== 'demo' && memoryOptions.enabled && memoryOptions.strategy !== 'inline' && memoryOptions.interval;
    const ending = summarize
      ? await commitTurnWithMemory(S, result, input, delta, (record, draft, actor) =>
          refreshDialogueMemory(record, draft.story.history, llmResolved.config, signal, draft, actor), signal)
      : commitTurn(S, result, input, delta);
    if (S.story !== turnStory) return;
    if (pendingInsertions.delete(turnStory)) {
      const game = sourceGame();
      (game.timelines ||= []).push({ id: turnStory.timelineId, name: turnStory.fork.name, nodeId: turnStory.fork.sourceNodeId });
      if (editingStoryTarget?.kind === 'game' && editingStoryTarget.id === game.id) {
        editingStoryTarget.selectedNodeId = 'fork:' + turnStory.timelineId;
      }
    }
    if (variables.chat) {
      S.story.promptVariables = variables.chat;
      S.settings.promptVariables = variables.global;
    }
    if (freeTimelineReply) {
      refreshTimelineChoices(S, compileTimeline(timelineRun.workflow, timelineRun.source || null, S.world.initialFlags));
    }
    const dynamicNotice = syncDynamicRulesToActiveStorySource(S, S.story.lastDynamicChanges);
    if (S.story.mode === 'hijack') {
      const game = sourceGame();
      applyHijackStageDirection(S, game, result, input || (S.story.turn === 1 ? S.story.fork?.instruction : ''), { manualOverrides: stageSpriteOverrides() });
      if (S.story.sourceStage) {
        const nextBgm = inferSceneBgmKey(game, S.story.scene || result.scene, result.mood);
        if (nextBgm) S.story.sourceStage.bgm = nextBgm;
      }
      archiveTimeline(S, S.games);
      await refreshGameMedia();
    } else if (!S.story.sourceStage && (result.bg || result.scene)) {
      const bgAssets = (S.assets || []).filter(a => a.kind === 'bg' && a.data && a.name);
      const needle = (result.bg || result.scene || '').trim().toLowerCase();
      const matchedBg = needle && (
        bgAssets.find(a => a.name.toLowerCase() === needle)
        || bgAssets.find(a => a.name.toLowerCase().includes(needle) || needle.includes(a.name.toLowerCase()))
      );
      if (matchedBg) S.story.background = matchedBg.data;
    }
    await syncLibraryStage();
    if (S.story !== turnStory) return;
    if (proj) {
      proj.currentNodeId = S.story.authoredNodeId || '';
      if (!activeStageTimeline(S)) proj.snapshot = makeSave(S, '自动进度');
    }
    const dyn = S.story.lastDynamicChanges || {};
    const turning = detectPlotTurningPoint({
      mode: S.story.mode,
      choiceIndex,
      prevChapter,
      nextChapter: S.story.chapter || '',
      prevTurn,
      prevImpact,
      nextImpact: S.story.fork?.impactLevel || '',
      prevRejoinNodeId,
      nextRejoinNodeId: S.story.fork?.pendingRejoinNodeId || '',
      endingId: ending?.id || S.story.endingId || null,
      endingTitle: ending?.title || S.story.endingTitle || '',
      nodeId: S.story.nodeId || '',
      timelineId: S.story.timelineId || '',
      addedFlagsCount: Array.isArray(dyn.addedFlags) ? dyn.addedFlags.length : 0,
      addedEndingsCount: Array.isArray(dyn.addedEndings) ? dyn.addedEndings.length : 0
    });
    if (turning) {
      S.saves = addSave(S.saves, makeSave(S, `自动快照 · ${turning.reason}`, { kind: 'auto', turningKey: turning.turningKey }));
    }
    if (ending) {
      stopAuto();
      toast(`已解锁结局：${ending.title}`);
    } else if (dynamicNotice) {
      toast(dynamicNotice);
    }
    if (S.story !== turnStory) return;
    busy = false;
    activeTurnProtocol = '';
    if (view === 'play') {
      updatePlayStageInPlace({ reveal: !streamedVisualText });
      if (!streamedVisualText) typeLine();
      autoSpeakStageLine();
      scheduleAuto();
    } else syncChrome();
    await saveAfterStagePaint();
  } catch (error) {
    if (S.story !== turnStory) return;
    busy = false;
    activeTurnProtocol = '';
    stopAuto();
    const previous = pendingInsertions.get(turnStory);
    if (previous) {
      pendingInsertions.delete(turnStory);
      S.story = previous;
      stageReplyOpen = view === 'play';
      const stage = root.querySelector('.stage');
      if (stage) stage.dataset.storyId = previous.id;
      await refreshGameMedia();
    }
    if (view === 'play') {
      const restoreInput = input.trim() && choiceIndex == null && !turnStory.endingId;
      if (restoreInput) stageReplyOpen = true;
      updatePlayStageInPlace();
      const draftInput = root.querySelector('#stage-inline-composer input[name="utterance"]');
      if (restoreInput && draftInput) draftInput.value = input;
    }
    if (error.name !== 'AbortError') toast(error.message, true);
    else toast('已停止生成，剧情保持在原节点');
  } finally {
    if (controller === turnController) {
      controller = null;
      busy = false;
      activeTurnProtocol = '';
    }
  }
}

function downloadBlob(blob, filename) {
  const safeName = filename.replace(/[<>:"/\\|?*]/g, '_');
  if (window.AndroidBridge?.beginDownload) {
    return writeAndroidBlob(blob, safeName).catch(error => toast(error.message, true));
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = safeName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}

async function writeAndroidBlob(blob, filename) {
  const bridge = window.AndroidBridge;
  const token = bridge.beginDownload(filename, blob.type || 'application/octet-stream', blob.size);
  if (!token) throw new Error('无法开始保存，请确认文件大小或稍后重试');
  try {
    const response = await fetch('/api/android-download', {
      method: 'POST', headers: { 'X-Download-Token': token }, body: blob
    });
    const result = await response.json();
    if (!response.ok || !result.ok) throw new Error(result.error || '文件保存失败');
  } finally {
    bridge.cancelDownload(token);
  }
}

if (typeof window !== 'undefined') {
  window.__galgameHandleBack = () => {
    if (closeSelectMenu()) return true;
    if (gameImportBusy) { toast('正在导入，请稍候'); return true; }
    if (modal?.open) { dismissModal(); return true; }
    if (menuOpen) { menuOpen = false; syncChrome(); return true; }
    if (document.fullscreenElement) { document.exitFullscreen?.().catch(() => {}); return true; }
    if (view !== 'play') { view = 'play'; render(true); window.scrollTo({ top: 0, behavior: 'instant' }); return true; }
    return false;
  };
}

function downloadJson(data, filename) {
  downloadBlob(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), filename);
}

function chooseFile(accept, multiple = false) {
  return new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = multiple;
    input.onchange = () => resolve([...input.files]);
    input.oncancel = () => resolve([]);
    input.click();
  });
}

async function readJson() {
  const [file] = await chooseFile('.json,application/json');
  if (!file) return null;
  if (file.size > 64 * 1024 * 1024) throw new Error('JSON 文件超过 64 MB');
  try {
    return JSON.parse(await file.text());
  } catch {
    throw new Error('文件不是有效的 JSON');
  }
}

const extraRaster = /\.(?:psd|psb|tga|dds|bmp|gif|apng|avifs?)$/i;
async function imageFile() {
  let [file] = await chooseFile('image/png,image/jpeg,image/webp,image/bmp,image/gif,image/avif,.avifs,.apng,.tga,.dds,.psd,.psb');
  if (!file) return null;
  if (extraRaster.test(file.name)) file = await (await import('./portrait-raster.js')).convertRaster(file);
  const data = await readReferenceFile(file);
  return { id: uid(), name: file.name, data, at: new Date().toISOString(), kind: 'upload' };
}

async function imageData(src) {
  if (!src) return null;
  if (src.startsWith('data:')) return src;
  const row = libraryAsset(src);
  let blob;
  if (row) blob = await getGameMedia(row.game.id, row.path);
  else if (safeImage(src)) {
    const response = await fetch(safeImage(src));
    if (response.ok) blob = await response.blob();
  }
  if (!blob) throw new Error('参考图读取失败');
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reader.onabort = () => reject(new Error('参考图读取失败'));
    reader.readAsDataURL(blob);
  });
}

async function workflowCharacterImages(wf, chars) {
  const priority = wf.binding?.targetId;
  const byRole = chars.filter(Boolean).sort((a,b) => Number(b.id === priority) - Number(a.id === priority));
  const refs = new Set();
  for (const c of byRole) {
    for (const value of new Set([c.reference, c.portrait])) {
      const src = characterMediaRef(c, value);
      if (!src || (parseMediaReference(src) && !libraryAsset(src))) continue;
      refs.add(await workflowReferenceImage(src));
      break;
    }
    if (refs.size === 4) break;
  }
  return [...refs];
}

async function workflowReferenceImage(src) {
  const data = await imageData(src);
  const img = new Image();
  img.src = data;
  try { await img.decode(); }
  catch { throw new Error('参考图无法解码，请重新选择图片'); }
  if (isWorkflowReferenceImage(data)) return data;

  // Some game packages include BMP and other browser-readable image formats.
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法转换参考图，请选择 PNG、JPEG 或 WebP 图片');
  ctx.drawImage(img, 0, 0);
  const png = canvas.toDataURL('image/png');
  if (!isWorkflowReferenceImage(png)) throw new Error('无法转换参考图，请选择 PNG、JPEG 或 WebP 图片');
  return png;
}

async function migrateWorkflowReferenceImages() {
  const cache = new Map();
  let updated = false;
  for (const flow of [...S.settings.imageWorkflows, ...S.settings.imageWorkflowPresets]) {
    for (const node of flow.nodes) {
      if (node.type !== 'reference-image') continue;
      const src = node.data.imageDataUrl;
      if (!parseMediaReference(src) && !src.startsWith('/assets/')) continue;
      if (!cache.has(src)) cache.set(src, await workflowReferenceImage(src).catch(() => ''));
      const converted = cache.get(src);
      if (!converted) continue;
      node.data.imageDataUrl = converted;
      updated = true;
    }
  }
  return updated;
}

function imageModal(kind = 'cg', index = 0, opts = {}) {
  const previous = opts.record;
  const scope = ['library', 'persona'].includes(opts.scope) ? opts.scope : 'story';
  const charList = cardListForScope(scope);
  const c = kind === 'cg' ? S.characters.find(card => card.name === S.story.line.speaker &&
    card.imageWorkflowId?.startsWith('pack-')) : charList?.[index];
  const packId = opts.packId || (view === 'assets' ? assetNav.packId : '');
  const workflows = ensureImageWorkflowsState(S.settings);
  const wfRes = resolveImageWorkflowForTask(S.settings, { kind, character: c, packId, explicitWorkflowId: previous?.workflowId });
  const activeWf = wfRes.workflow;
  const primaryGen = activeWf?.nodes?.find(n => n.type === 'image-generate')?.data || S.settings.image;
  const tags = primaryGen.gatewayHint === 'sdwebui' || /7860|sdapi/i.test(primaryGen.endpointUrl || primaryGen.baseUrl || '');
  const prompt = previous?.prompt ?? (kind === 'cg'
    ? cgPrompt(S, tags ? 'tags' : 'natural')
    : kind === 'portrait'
      ? tags
        ? `${c.tags}, solo, standing, full body, simple white background, visual novel character sprite`
        : `Visual novel character sprite, full body, isolated simple background. ${c.appearance}. Exact identity from any attached reference. High quality anime illustration, no text.`
      : tags
        ? 'atmospheric night street, warm lantern glow, gentle rain reflections, no humans, detailed background, visual novel background, cinematic lighting'
        : 'A refined anime visual novel background, quiet atmospheric street at dusk with warm lantern glow and subtle rain reflections, painterly cinematic lighting, no people, no text.');

  const modelLabel = `${activeWf.name}（${summarizeWorkflow(activeWf)}）`;

  showModal(previous ? '重新生成 CG' : kind === 'cg' ? '生成剧情 CG' : kind === 'portrait' ? '生成角色立绘' : '生成故事背景', `
    <form id="image-form" data-kind="${kind}" data-index="${index}" data-scope="${scope}" data-pack-id="${E(packId)}" data-cg-record="${E(previous?.id || '')}">
      <div class="generation-context">
        <span>${I('image')} ${E(modelLabel)}</span>
        <span>${tags ? 'Tags 提示词' : '自然语言提示词'}</span>
      </div>
      <div class="workflow-picker-row">
        ${select('执行工作流', 'workflowId', activeWf.id, workflows.map(w => [w.id, E(w.name)]))}
        ${kind === 'portrait' ? button('jump-workflow-from-image-modal', '编辑工作流', 'settings', 'quiet compact') : ''}
      </div>
      ${kind === 'cg' ? `<p class="muted">场景 · ${E(previous?.scene || S.story.scene || '当前场景')}</p>` : ''}
      <label class="field">
        <span>绘图提示词（可编辑）</span>
        <textarea name="prompt" rows="8" required>${E(prompt)}</textarea>
      </label>
      ${kind === 'cg' && !previous ? button('refine-prompt', '让叙事 AI 整理当前情节', 'edit', 'quiet', tags ? 'data-tags="true"' : '') : ''}
      <div class="modal-actions">
        ${kind === 'cg' ? button('cg-history', '生成记录', 'clock', 'quiet') : ''}
        <button type="button" class="btn quiet" data-action="close-modal">取消</button>
        <button type="submit" class="btn primary">${I('image')}<span>生成${kind === 'cg' ? ' CG' : kind === 'portrait' ? '立绘' : '背景'}</span></button>
      </div>
      <p class="form-error" role="alert"></p>
    </form>
  `, true);
}

function cgRecordImage(record) {
  return safeImage(record.assetId ? S.gallery.find(item => item.id === record.assetId)?.data : record.data);
}

function cgHistoryModal(page = 0) {
  const pageSize = 12;
  const lastPage = Math.max(0, Math.ceil(S.cgHistory.length / pageSize) - 1);
  page = Math.min(lastPage, Math.max(0, page));
  const records = S.cgHistory.slice(page * pageSize, (page + 1) * pageSize);
  showModal('CG 生成记录', `
    ${records.length ? `<div class="asset-picker-grid">${records.map(record => {
      const src = cgRecordImage(record);
      const status = record.assetId ? (src ? '已入库' : '素材已删除') : '待保存';
      return `<button type="button" class="panel pick-cover-tile" data-action="preview-generated-cg" data-id="${E(record.id)}">
        <div class="cover-card-media pick-cover-media">${src ? `<img src="${E(src)}" loading="lazy" alt="">` : I('image')}</div>
        <span>${E(record.name)}</span><small class="muted">${status} · ${formatTime(record.at)}</small>
      </button>`;
    }).join('')}</div>` : empty('暂无 CG 生成记录', '', 'image')}
    ${lastPage ? `<div class="cover-picker-pager">
      ${button('cg-history', '上一页', null, 'quiet compact', `data-index="${page - 1}" ${page ? '' : 'disabled'}`)}
      <span>第 ${page + 1} / ${lastPage + 1} 页</span>
      ${button('cg-history', '下一页', null, 'quiet compact', `data-index="${page + 1}" ${page < lastPage ? '' : 'disabled'}`)}
    </div>` : ''}
    <div class="modal-actions">
      ${isStoryActive() ? button('cg', '生成 CG', 'image', 'quiet') : ''}
      ${button('close-modal', '关闭', null, 'quiet')}
    </div>`, true);
}

function cgRecordModal(record) {
  const src = cgRecordImage(record);
  const flags = `data-id="${E(record.id)}"`;
  const canSave = Boolean(src && !record.assetId);
  showModal(E(record.name), `
    ${src ? `<img class="full-cg" src="${E(src)}" alt="${E(record.name)}">` : empty('素材已删除', '', 'image')}
    <p class="muted">${[record.storyTitle, formatTime(record.at), record.assetId && src ? '已入库' : ''].filter(Boolean).map(E).join(' · ')}</p>
    <details><summary>生成提示词</summary><pre>${E(record.prompt)}</pre></details>
    <div class="modal-actions">
      ${button('cg-history', '返回生成记录', 'back', 'quiet')}
      ${button('delete-generated-cg', '删除记录', 'trash', 'quiet danger-text', flags)}
      ${src ? button('download-generated-cg', '下载', 'download', 'quiet', flags) : ''}
      ${button('regenerate-cg', '重新生成', 'image', 'quiet', flags)}
      ${canSave ? button('close-modal', '暂不保存', null, 'quiet') + button('save-generated-cg', '保存到素材库', 'check', 'primary', flags) : ''}
    </div>`, true);
}

function workflowImageDestinations(requestedId) {
  const entries = collectNormalizedAssets(S, libraryRows());
  const packs = listAssetPacks(S, entries);
  const packId = packs.some(pack => pack.id === requestedId) ? requestedId : '';
  return { packs, packId, destinations: packId ? cgDestinations(packId, entries) : [] };
}

function cgDestinations(packId, entries) {
  const folders = getAllFoldersInPack(S, entries, packId);
  const names = new Map(folders.map(folder => [folder.id, folder]));
  return ASSET_CATEGORIES.filter(({ id }) => id !== 'audio').flatMap(({ id }) => {
    const categoryName = assetCategoryLabel(S, packId, id);
    return [[`category:${id}`, categoryName, id], ...folders.filter(folder => folder.category === id).map(folder => {
      const path = [folder.name];
      const seen = new Set([folder.id]);
      for (let parent = names.get(folder.parentId); parent && !seen.has(parent.id); parent = names.get(parent.parentId)) {
        seen.add(parent.id);
        path.unshift(parent.name);
      }
      return [`folder:${folder.id}`, [categoryName, ...path].join(' / '), id];
    })];
  });
}

function saveCgModal(record) {
  const entries = collectNormalizedAssets(S, libraryRows());
  const packs = listAssetPacks(S, entries);
  if (!packs.some(pack => pack.id === 'manual')) packs.push({ id: 'manual', name: S.manualAssetPackName || '默认个人素材库' });
  const packId = packs.some(pack => pack.id === record.packId) ? record.packId : 'manual';
  showModal('保存 CG 到素材库', `
    <form id="cg-save-form" data-id="${E(record.id)}">
      ${field('素材名称', 'name', record.name, { required: true, maxlength: 100 })}
      ${select('素材包', 'packId', packId, packs.map(pack => [pack.id, E(pack.name)]))}
      ${select('文件夹', 'destination', 'category:bg', cgDestinations(packId, entries).map(([id, name]) => [id, E(name)]))}
      <p class="form-error" role="alert"></p>
      <div class="modal-actions">
        ${button('preview-generated-cg', '返回', 'back', 'quiet', `data-id="${E(record.id)}"`)}
        <button type="submit" class="btn primary">保存 CG</button>
      </div>
    </form>`);
}

async function storeConnection(form) {
  if (!form.reportValidity()) return false;
  const kind = form.dataset.kind;
  const d = Object.fromEntries(new FormData(form));
  for (const k of ['width', 'height', 'steps', 'cfg', 'referenceStrength', 'speed']) {
    if (k in d) d[k] = Number(d[k]);
  }
  if (d.baseUrl) {
    const u = new URL(d.baseUrl);
    if (!['http:', 'https:'].includes(u.protocol)) throw new Error('基础地址必须使用 HTTP 或 HTTPS');
  }
  if (kind === 'llm') {
    S.settings.mode = d.mode;
    delete d.mode;
  }
  S.settings[kind] = { ...S.settings[kind], ...d };
  return save({ requireConfig:true });
}

async function renderCardCoverPngBytes(char) {
  const ref = characterMediaRef(char, char?.portrait || char?.reference);
  if (ref) {
    try {
      const row = libraryAsset(ref);
      const blob = row ? await getGameMedia(row.game.id, row.path) : await (await fetch(safeImage(ref))).blob();
      if (blob.type === 'image/png') {
        return new Uint8Array(await blob.arrayBuffer());
      }
      const bmpUrl = URL.createObjectURL(blob);
      try {
        const img = await new Promise((resolve, reject) => {
          const im = new Image();
          im.onload = () => resolve(im);
          im.onerror = reject;
          im.src = bmpUrl;
        });
        const cv = document.createElement('canvas');
        cv.width = img.naturalWidth || 800;
        cv.height = img.naturalHeight || 1200;
        cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
        const pngBlob = await new Promise(r => cv.toBlob(r, 'image/png'));
        return new Uint8Array(await pngBlob.arrayBuffer());
      } finally {
        URL.revokeObjectURL(bmpUrl);
      }
    } catch {
      // Fallback to generated cover below
    }
  }
  const cv = document.createElement('canvas');
  cv.width = 600;
  cv.height = 900;
  const ctx = cv.getContext('2d');
  const grad = ctx.createLinearGradient(0, 0, 600, 900);
  grad.addColorStop(0, '#161b28');
  grad.addColorStop(1, '#26334d');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 600, 900);
  ctx.fillStyle = 'rgba(255,255,255,0.08)';
  ctx.beginPath();
  ctx.arc(300, 340, 150, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = '600 120px "Noto Sans SC", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText((char?.name || '角').trim().slice(0, 1), 300, 345);
  ctx.font = '600 40px "Noto Sans SC", system-ui, sans-serif';
  ctx.fillText((char?.name || '角色卡').slice(0, 16), 300, 580);
  ctx.fillStyle = 'rgba(255,255,255,0.72)';
  ctx.font = '400 22px "Noto Sans SC", system-ui, sans-serif';
  ctx.fillText((char?.subtitle || 'gAlgame Character Card V3').slice(0, 26), 300, 636);
  const pngBlob = await new Promise(r => cv.toBlob(r, 'image/png'));
  return new Uint8Array(await pngBlob.arrayBuffer());
}

function exportCharacterModal(index, scope = 'story') {
  const list = cardListForScope(scope);
  const rawC = list?.[index];
  if (!rawC) return;
  const c = normalizeUnifiedCard(rawC);
  showModal(`导出卡片 · ${E(c.name)}`, `
    <p class="modal-intro">支持一键导出为通用 PNG 角色卡（内置 V2 + V3 双元数据块），或标准 JSON 格式。</p>
    <div class="export-format-grid">
      <button type="button" class="export-format-btn primary-pick" data-action="do-export-character" data-format="tavern-png" data-index="${index}" data-scope="${scope}">
        <strong>通用 PNG 角色卡（V2 + V3 双块）</strong>
        <small>兼容主流角色卡工具，完整打包立绘、设定、内嵌世界书与前端正则脚本</small>
      </button>
      <button type="button" class="export-format-btn" data-action="do-export-character" data-format="tavern-v3" data-index="${index}" data-scope="${scope}">
        <strong>Character Card V3 JSON（chara_card_v3）</strong>
        <small>最新 V3 角色卡规范，完整保留开场白、世界书与正则扩展</small>
      </button>
      <button type="button" class="export-format-btn" data-action="do-export-character" data-format="tavern-v2" data-index="${index}" data-scope="${scope}">
        <strong>Character Card V2 JSON（chara_card_v2）</strong>
        <small>广泛兼容各类角色卡编辑器与视觉小说客户端</small>
      </button>
      <button type="button" class="export-format-btn" data-action="do-export-character" data-format="${scope === 'persona' ? 'galgame-persona' : 'galgame'}" data-index="${index}" data-scope="${scope}">
        <strong>${scope === 'persona' ? '用户卡原生 JSON（Persona）' : 'gAlgame 原生 JSON（yume/1）'}</strong>
        <small>轻量备份，完整保留本地立绘、差分列表、自定义颜色与模型配置</small>
      </button>
    </div>
  `);
}

function exportWorldModal(libIndex = -1) {
  const target = libIndex >= 0 ? S.worldLibrary[libIndex] : S.world;
  if (!target) return;
  showModal(`导出世界书 · ${E(target.name || '未命名')}`, `
    <p class="modal-intro">可选择导出 gAlgame 完整格式（含结局与变量），或通用 Lorebook / World Info 格式。</p>
    <div class="export-format-grid">
      <button type="button" class="export-format-btn primary-pick" data-action="do-export-world" data-format="tavern-lorebook" data-lib-index="${libIndex}">
        <strong>通用 Lorebook JSON（World Info）</strong>
        <small>标准世界书交换格式，保留关键词、常驻开关与排序优先级</small>
      </button>
      <button type="button" class="export-format-btn" data-action="do-export-world" data-format="galgame" data-lib-index="${libIndex}">
        <strong>gAlgame 完整世界书 JSON（yume/1）</strong>
        <small>包含全部条目、故事数值与多分支结局条件</small>
      </button>
    </div>
  `);
}

function libraryWorldModal(index = -1) {
  const existing = index >= 0
    ? S.worldLibrary[index]
    : { ...clone(defaultWorld), id: uid(), group: '主世界书', factions: [] };
  showModal(index < 0 ? '新建世界书' : `编辑世界书 · ${E(existing.name)}`, `
    <form id="library-world-form" data-index="${index}">
      <div class="form-grid">
        ${field('世界书名称', 'name', existing.name || '', { required: true, placeholder: '例如：雾海车站' })}
        ${field('分类标签', 'group', existing.group || '', { placeholder: '例如：悬疑 · 治愈' })}
      </div>
      ${field('世界观与核心背景', 'background', existing.background || '', { textarea: true, rows: 4, required: true, placeholder: '简述时代、世界规则与背景设定…' })}
      <div class="modal-actions">
        ${index >= 0 ? `<button type="button" class="btn quiet" data-action="open-world-editor" data-id="${E(existing.id)}">${I('edit')}<span>进入详细编辑</span></button>` : ''}
        <button type="button" class="btn quiet" data-action="close-modal">取消</button>
        <button type="submit" class="btn primary">${I('check')}<span>保存世界书</span></button>
      </div>
      <p class="form-error" role="alert"></p>
    </form>
  `, true);
}

function regexScriptModal(index = -1) {
  const existing = index >= 0
    ? S.regexScripts[index]
    : { id: uid(), scriptName: '', findRegex: '', replaceString: '', placement: [2], disabled: false, markdownOnly: true, promptOnly: false };
  showModal(index < 0 ? '新建前端正则脚本' : `编辑正则脚本 · ${E(existing.scriptName)}`, `
    <form id="regex-script-form" data-index="${index}">
      <p class="modal-intro">匹配 AI 输出文本并替换为 HTML / <code>&lt;vn-card&gt;</code> 隔离沙箱组件，仅格式化显示时不占用上下文。</p>
      <div class="form-grid">
        ${field('脚本名称', 'scriptName', existing.scriptName, { required: true, placeholder: '例如：状态栏卡片渲染' })}
        ${select('生效范围', 'mode', existing.promptOnly ? 'prompt' : 'display', [
          ['display', '仅格式化显示（不污染上下文，推荐）'],
          ['prompt', '仅格式化发给 AI 的提示词'],
          ['both', '显示与上下文同时生效']
        ])}
      </div>
      ${field('查找正则（Find Regex）', 'findRegex', existing.findRegex, { required: true, placeholder: '例如：/<status>([\\s\\S]*?)<\\/status>/gi' })}
      ${field('替换为（Replace With，支持 $1、{{char}}、{{user}}、<vn-card>）', 'replaceString', existing.replaceString, { textarea: true, rows: 6, placeholder: '<vn-card>...</vn-card>' })}
      <div class="modal-actions">
        <button type="button" class="btn quiet" data-action="close-modal">取消</button>
        <button type="submit" class="btn primary">${I('check')}<span>保存脚本</span></button>
      </div>
      <p class="form-error" role="alert"></p>
    </form>
  `, true);
}

async function startStoryFromCharacterCard(char, greetingIdx = 0) {
  if (!char) return;
  if (busy) throw new Error('请先停止当前剧情生成');
  const greetings = [char.first_mes, ...(char.alternate_greetings || [])].filter(g => typeof g === 'string' && g.trim());
  const rawGreeting = greetings[greetingIdx] || `你可以向${char.name}打个招呼。`;
  const player = activePlayerInfo();
  const personalWorld = S.games?.[char.gameMediaId]?.lore?.world || S.subWorlds
    .filter(book => book.enabled !== false && (book.boundCharacterIds?.some(id => id === char.id || id === char.name)
      || book.boundUnitIds?.some(id => char.unitIds?.includes(id))))
    .map(resolveParentWorld).find(Boolean);
  const world = clone(personalWorld || defaultWorld);
  const fakeState = { story: { player, scene: char.scenario?.slice(0, 24) || char.name, chapter: '序章', turn: 0, flags: world.initialFlags, line: { speaker: char.name, mood: '' } }, characters: [char] };
  const openingText = renderAuthoredDialogue(rawGreeting, fakeState, char);

  stopAuto();
  stopSpeech();
  finishTyping();
  resetStorySession({
    world,
    characters: [clone(char)],
    title: `与${char.name}的对话`,
    mode: 'chat',
    backgroundDesc: char.scenario || world.background || `${char.name}的专属故事舞台。`,
    bg: '',
    player,
    scene: char.scenario ? char.scenario.slice(0, 28) : `${char.name} · 初始场景`,
    chapter: '序章',
    line: { speaker: greetings.length ? char.name : '旁白', text: openingText, mood: '初见' },
    choices: [
      { text: '你好。', delta: {} }
    ]
  });
  S.story.chatCharacterId = char.id;
  await syncLibraryStage();
  syncStageAudio();
  await save();
  view = 'play';
  render(true);
  toast(`已开始与${char.name}对话`);
}

async function audioFile() {
  const [file] = await chooseFile('audio/*,.mp3,.wav,.ogg,.m4a');
  if (!file) return null;
  if (file.size > 16 * 1024 * 1024) throw new Error('音频文件上限为 16 MB');
  const data = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
  return { id: uid(), name: file.name.replace(/\.[^.]+$/, ''), data, at: new Date().toISOString() };
}

function mainWorldOptionValue(w) {
  if (!w) return '';
  return w.id ? `id:${w.id}` : `name:${w.name}`;
}

function parseMainWorldOption(ref) {
  const val = (ref || '').trim();
  if (!val) return { parentWorldId: '', parentWorldName: '' };
  const known = allKnownMainWorlds();
  if (val.startsWith('id:')) {
    const id = val.slice(3);
    const hit = known.find(w => w.id === id);
    return { parentWorldId: id, parentWorldName: hit?.name || '' };
  }
  if (val.startsWith('name:')) {
    const name = val.slice(5);
    const hit = known.find(w => w.name === name);
    return { parentWorldId: hit?.id || '', parentWorldName: name };
  }
  return { parentWorldId: '', parentWorldName: val };
}

function subWorldModal(index = -1, presetParent = null) {
  const existing = index >= 0
    ? S.subWorlds[index]
    : { id: uid(), name: '', description: '', parentWorldId: '', parentWorldName: '', enabled: true, boundCharacterIds: [], entries: [] };
  const boundSet = new Set(existing.boundCharacterIds || []);
  const chars = allKnownCharacters();
  const mainWorlds = allKnownMainWorlds();

  let currentParentVal = '';
  if (index >= 0) {
    const matched = resolveParentWorld(existing);
    if (matched) currentParentVal = mainWorldOptionValue(matched);
    else if (existing.parentWorldId) currentParentVal = `id:${existing.parentWorldId}`;
    else if (existing.parentWorldName) currentParentVal = `name:${existing.parentWorldName}`;
  } else if (presetParent) {
    currentParentVal = mainWorldOptionValue(presetParent);
  } else if (S.world?.name?.trim()) {
    const cur = mainWorlds.find(w => (S.world.id && w.id === S.world.id) || w.name === S.world.name);
    if (cur) currentParentVal = mainWorldOptionValue(cur);
  } else if (mainWorlds[0]) {
    currentParentVal = mainWorldOptionValue(mainWorlds[0]);
  }

  const parentOptions = [
    ...mainWorlds.map(w => [
      mainWorldOptionValue(w),
      `${w.name}（${(w.entries || []).length} 条目 · ${Object.keys(w.initialFlags || {}).length} 项数值）`
    ]),
    ...(currentParentVal && !mainWorlds.some(w => mainWorldOptionValue(w) === currentParentVal)
      ? [[currentParentVal, `${existing.parentWorldName || existing.parentWorldId}（原主世界已移出书库）`]]
      : []),
    ['', '不限主世界（通用子世界书，兼容所有主世界）']
  ];

  showModal(index < 0 ? '新建扩展设定' : `编辑扩展设定 · ${E(existing.name)}`, `
    <form id="subworld-form" data-index="${index}">
      <p class="modal-intro">为角色配置专属扩展设定条目，同名条目对绑定角色优先生效。</p>
      ${select('所属世界书', 'parentWorldRef', currentParentVal, parentOptions)}
      ${field('扩展设定名称', 'name', existing.name, { required: true, placeholder: '例如：个人秘辛与背景档案' })}
      ${field('简要说明', 'description', existing.description || '', { textarea: true, rows: 2 })}
      <div class="field">
        <span>绑定角色（可多选）</span>
        ${chars.length || boundSet.size ? `
          <div class="char-bind-grid">
            ${[...chars, ...[...boundSet].filter(id => !chars.some(c => c.id === id || c.name === id)).map(id => ({ id, name: id }))].map(c => `
              <label class="char-bind-chip">
                <input type="checkbox" name="boundChar" value="${E(c.id)}" ${boundSet.has(c.id) || boundSet.has(c.name) ? 'checked' : ''} />
                <span>${E(c.name)}</span>
              </label>
            `).join('')}
          </div>
        ` : '<small class="muted">当前暂无可选角色。</small>'}
      </div>
      <div class="field"><span>势力（可多选）</span>${unitBindings('boundUnit', existing.boundUnitIds)}</div>
      <div class="modal-actions">
        <button type="button" class="btn quiet" data-action="close-modal">取消</button>
        <button type="submit" class="btn primary">${I('check')}<span>保存扩展设定</span></button>
      </div>
      <p class="form-error" role="alert"></p>
    </form>
  `, true);
}

function subWorldEntryModal(subIndex, entryIndex = -1) {
  const sw = S.subWorlds[subIndex];
  if (!sw) return;
  const existing = entryIndex >= 0
    ? sw.entries[entryIndex]
    : { id: uid(), name: '', keys: [], secondaryKeys: [], content: '', alwaysOn: false };
  showModal(entryIndex < 0 ? `向「${E(sw.name)}」添加条目` : `编辑扩展设定条目 · ${E(existing.name)}`, `
    <form id="subworld-entry-form" data-sub="${subIndex}" data-entry="${entryIndex}">
      <div class="form-grid">
        ${field('条目名称', 'name', existing.name, { required: true, placeholder: '例如：07号加密档案' })}
        ${select('生效方式', 'alwaysOn', existing.alwaysOn ? 'true' : 'false', [
          ['false', '出现关键词时触发（支持递归）'],
          ['true', '角色登场时始终生效']
        ])}
      </div>
      ${field('主关键词（任一命中触发）', 'keysText', (existing.keys || []).join('、'), { placeholder: '顿号、逗号或空格分隔' })}
      ${field('次关键词（可选，需同时命中）', 'secKeysText', (existing.secondaryKeys || []).join('、'), { placeholder: '留空则仅匹配主关键词' })}
      ${field('条目设定内容', 'content', existing.content, { textarea: true, rows: 5, required: true })}
      <details class="tavern-fields-fold" ${existing.unlock ? 'open' : ''}>
        <summary>时间线解锁</summary>
        <div class="tavern-fields-inner">
          <input type="hidden" name="unlockTimeline" value="${E(existing.unlock?.timelineId || memoryTimelineId(S.story) || '')}">
          ${field('原作节点编号', 'unlockNode', existing.unlock?.nodeId || '', { placeholder: '留空可改为按回合解锁', hint: '仅实际经过这个节点的原作路线和继承该节点的分叉会解锁。' })}
          ${field('所属时间线的解锁回合', 'unlockTurn', existing.unlock?.turn ?? '', { type: 'number', min: 0, step: 1, placeholder: '例如 5', hint: '只对编辑时所属时间线生效。两个字段都留空时，从开场开始判断触发条件。' })}
          ${isStoryActive() ? button('use-memory-point', '使用当前时间点', 'clock', 'quiet compact') : ''}
        </div>
      </details>
      <div class="modal-actions">
        <button type="button" class="btn quiet" data-action="close-modal">取消</button>
        <button type="submit" class="btn primary">${I('check')}<span>保存条目</span></button>
      </div>
      <p class="form-error" role="alert"></p>
    </form>
  `, true);
}

function updateGameSubWorld(book, remove = false) {
  const lore = sourceGame()?.lore;
  if (!lore?.world) return;
  const previous = lore.subworlds || [];
  const exists = previous.some(item => item.id === book.id);
  if (!exists && !(book.parentWorldId || book.parentWorldName)) return;
  if (!exists && !subWorldMatchesMainWorld(book, lore.world)) return;
  lore.subworlds = previous.filter(item => item.id !== book.id);
  if (!remove) lore.subworlds.push(clone(book));
}

document.addEventListener('click', async event => {
  if (timelinePresetMenuOpen && !event.target.closest('.rf-preset-wrap')) {
    timelinePresetMenuOpen = false;
    render();
  }
  const pickTlColor = event.target.closest('[data-pick-badge-color]');
  if (pickTlColor && editingStoryTarget?.tab === 'tree' && String(pickTlColor.dataset.colorScope || '').startsWith('timeline-')) {
    event.preventDefault();
    await applyTimelineBadgeColor(pickTlColor.dataset.colorScope, sanitizeHexColor(pickTlColor.dataset.pickBadgeColor), pickTlColor.closest('.rf-color-picker-row'));
    return;
  }
  if (event.target.closest('.cover-select-check, input[type="checkbox"]')) return;
  const el = event.target.closest('[data-action]');
  if (!el || el.disabled) return;
  event.preventDefault();
  const action = el.dataset.action;
  const index = Number(el.dataset.index || 0);

  try {
    if (busy && !['nav', 'rail', 'cancel', 'close-modal', 'menu', 'close-menu', 'toggle-sidebar', 'help', 'history', 'immersive', 'toggle-dark', 'toggle-secret'].includes(action)) {
      throw new Error('剧情生成中，请完成或取消后再修改故事');
    }
    if (action === 'game-workshop') return gameWorkshop();
    if (action === 'close-memory-workflow') {
      memoryWorkflowView = null;
      render(true);
      return;
    }
    if (action === 'run-plugin-tool') {
      const pluginId = el.dataset.pluginId || '';
      const toolId = el.dataset.toolId || '';
      if (!pluginId || !toolId) return;
      const runtime = await getPluginRuntime(pluginId);
      if (typeof runtime.runTool === 'function') await runtime.runTool(toolId, el);
      return;
    }
    if (action === 'delete-asset-pack' || action === 'delete-selected-asset-packs') {
      const packIds = action === 'delete-asset-pack' ? new Set([el.dataset.packId]) : new Set(selectedAssetPackIds);
      if (!packIds.size) return;
      return confirmAction({
        secondConfirm: true,
        title: '删除素材包',
        message: `将删除所选 ${packIds.size} 个素材包中的文件。使用这些文件的封面、立绘、背景和音频将丢失。`,
        confirmLabel: '确认删除',
        onConfirm: async () => {
          await deleteMediaPacks(packIds);
          assetsManageMode = false;
          render();
          toast('已删除所选素材包及文件');
        }
      });
    }
    if (action === 'library-edit') return libraryFolderModal(el.dataset.kind, el.dataset.id);
    if (action === 'character-panel') {
      characterPanel = el.dataset.panel;
      render();
      root.querySelector(`[data-action="character-panel"][aria-pressed="true"]`)?.focus({ preventScroll: true });
      return;
    }
    if (action === 'library-select-page') {
      const allSelected = assetPageSelectionKeys.every(key => librarySelection.has(key));
      for (const key of assetPageSelectionKeys) {
        if (allSelected) librarySelection.delete(key);
        else librarySelection.add(key);
      }
      syncAssetSelection();
      return;
    }
    if (action === 'library-clear-selection') {
      librarySelection.clear();
      syncAssetSelection();
      return;
    }
    if (action === 'library-delete') {
      const { kind, id } = el.dataset;
      if (kind === 'characters') return deleteCharacterFolder(id);
      return confirmAction({
        title: '删除分类',
        message: '分类内的项目将移回各自的原分类。',
        confirmLabel: '删除分类',
        onConfirm: async () => {
          S.libraryFolders[kind] = S.libraryFolders[kind].filter(folder => folder.id !== id);
          for (const [key, target] of Object.entries(S.libraryLocations[kind])) {
            if (target === id) delete S.libraryLocations[kind][key];
          }
          setLibraryFolder(kind);
          await save();
          render();
        }
      });
    }
    if (action === 'delete-character-folder') return deleteCharacterFolder(el.dataset.id, el.dataset.strategy);
    if (action === 'edit-faction') return factionModal(el.dataset.id, el.dataset.worldId || '');
    if (action === 'delete-faction') {
      const id = el.dataset.id;
      const worldId = el.dataset.worldId || '';
      const libWorld = worldId ? S.worldLibrary?.find(w => w.id === worldId) : null;
      const referenced = allKnownCharacters().some(c => c.unitIds?.includes(id)) || S.subWorlds.some(sw => sw.boundUnitIds?.includes(id));
      if (referenced) throw new Error('此势力仍绑定角色或扩展设定，请先解除绑定');
      if (libWorld) {
        libWorld.factions = (libWorld.factions || []).filter(unit => unit.id !== id);
        if ((S.world.id && S.world.id === libWorld.id) || (S.world.name && S.world.name === libWorld.name)) {
          S.world.factions = clone(libWorld.factions);
          S.worldUnits = clone(libWorld.factions);
        }
      } else {
        S.worldUnits = (S.worldUnits || []).filter(unit => unit.id !== id);
        if (Array.isArray(S.world.factions)) S.world.factions = clone(S.worldUnits);
      }
      await save();
      render();
      return;
    }
    if (action === 'game-export-id') {
      const game = S.games?.[el.dataset.id];
      if (game) return await exportGame(game, false);
      return;
    }
    if (action === 'game-timeline') {
      if (S.story?.gameId && S.games?.[S.story.gameId]) {
        const game = S.games[S.story.gameId];
        const activeNodeId = (S.story.mode === 'hijack' && S.story.timelineId)
          ? `fork:${S.story.timelineId}`
          : (S.story.nodeId || game.replay?.nodeId || '');
        editingStoryTarget = { kind: 'game', id: game.id, tab: 'tree', selectedNodeId: activeNodeId };
      } else if (S.story?.storyProjectId && (S.stories || []).some(s => s.id === S.story.storyProjectId)) {
        const proj = S.stories.find(s => s.id === S.story.storyProjectId);
        editingStoryTarget = { kind: 'story', id: proj.id, tab: 'tree', selectedNodeId: S.story.authoredNodeId || proj.currentNodeId || proj.entryNodeId || '' };
      } else {
        return;
      }
      stopAuto();
      stopSpeech();
      sourceEffects?.pause();
      audioEngine.stopAll();
      if (modal.open) modal.close();
      view = 'stories';
      menuOpen = false;
      render(true);
      window.scrollTo({ top: 0, behavior: 'instant' });
      return;
    }
    if (action === 'game-fork') return gameForkPanel(sourceGame(), el.dataset.id || S.story.nodeId);
    if (action === 'game-switch') {
      const g = el.dataset.gameId ? stageGame(el.dataset.gameId) : sourceGame();
      if (!g) return;
      return await displayGame(g, el.dataset.id || '');
    }
    if (action === 'game-rejoin-canon') {
      const g = sourceGame();
      if (!g) return;
      convergeBranchToCanon(S, g, el.dataset.nodeId || '');
      await refreshGameMedia();
      await save();
      render(true);
      toast('已自然衔接回原作剧情，继续原作演出');
      return;
    }
    if (action === 'game-delete-timeline') {
      return deleteGameBranch(stageGame(el.dataset.gameId) || sourceGame(), el.dataset.timelineId);
    }

    if (action === 'game-jump-target') {
      const game = stageGame(el.dataset.gameId) || sourceGame();
      if (!game) return;
      const cursor = jumpReplay(game, el.dataset.nodeId);
      game.replay = cursor;
      game.replayHistory = [];
      return await displayGame(game);
    }
    if (action === 'game-fork-target') {
      const game = stageGame(el.dataset.gameId) || sourceGame();
      if (!game) return;
      return gameForkPanel(game, el.dataset.nodeId);
    }
    if (action === 'close-modal') return dismissModal();
    if (action === 'menu') { menuOpen = !menuOpen; syncChrome(); return; }
    if (action === 'close-menu') { menuOpen = false; syncChrome(); return; }
    if (action === 'toggle-sidebar') return toggleSidebar();
    if (action === 'nav') {
      const next = el.dataset.view;
      memoryWorkflowView = null;
      const fromDirectChat = view === 'characters' && Boolean(chattingCharRef);
      if (next === 'characters') {
        if (view === 'characters') chattingCharRef = null;
        characterPanel = el.dataset.characterPanel || 'library';
      }
      if (next === 'stories' && view === 'stories') editingStoryTarget = null;
      if (next === 'world' && view === 'world') editingWorldId = null;
      if (next === 'assets' && view === 'assets') assetNav = { packId: '', category: '', folderId: '' };
      if (next !== 'play') {
        stopAuto();
        if (!fromDirectChat || (speechPlayback || voiceSettings()).stopOnChatChange) stopSpeech();
        sourceEffects?.pause();
        audioEngine.stopAll();
      }
      if (next !== 'assets') stopGameAudioPreview();
      const changed = view !== next;
      view = next;
      menuOpen = false;
      render(changed);
      if (changed) window.scrollTo({ top: 0, behavior: 'instant' });
      if (view === 'plugins') {
        ensureBuiltinPlugins({ forceRestore: false }).then(({ changed: pluginChanged, discoveryChanged }) => {
          if (view === 'plugins' && !memoryWorkflowView && (pluginChanged || discoveryChanged)) render();
        });
      }
      return;
    }
    if (action === 'rail') {
      rail = el.dataset.tab === 'render' ? 'render' : 'scene';
      updateInspectorInPlace(root.querySelector('.inspector'), { revealTabSwitch: true });
      return;
    }
    if (action === 'toggle-dark') {
      const nextPreset = S.theme.dark ? basePresets[0] : basePresets[1];
      S.theme = { ...S.theme, dark: !S.theme.dark, ground: nextPreset.ground, surface: nextPreset.surface, ink: nextPreset.ink, dialogue: nextPreset.dialogue, dialogueInk: nextPreset.dialogueInk, accent: nextPreset.accent, name: nextPreset.name };
      applyTheme();
      await save();
      syncChrome();
      if (view === 'play') {
        updateInspectorInPlace(root.querySelector('.inspector'));
      } else if (view === 'theme') {
        render();
      }
      return;
    }
    if (action === 'toggle-secret') {
      const wrap = el.closest('.password-wrap');
      const input = wrap?.querySelector('input');
      if (!input) return;
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      el.innerHTML = I(show ? 'eyeOff' : 'eye');
      return;
    }
    if (action === 'new-story') return newStoryModal();
    if (action === 'story-settings') { view = 'world'; render(true); return; }
    if (action === 'toggle-stage-reply') {
      if (busy || !isStoryActive()) return;
      if (activeEndingObj(S.story)) return;
      stopAuto();
      stageReplyOpen = !stageReplyOpen;
      const stage = root.querySelector('.stage');
      const form = stage?.querySelector('#stage-inline-composer');
      const btn = stage?.querySelector('[data-action="toggle-stage-reply"]');
      if (form) {
        form.hidden = !stageReplyOpen;
        if (btn) btn.classList.toggle('is-active', stageReplyOpen);
        if (stageReplyOpen) {
          const inp = form.querySelector('input[name="utterance"]');
          inp?.focus({ preventScroll: true });
        }
      } else {
        updatePlayStageInPlace();
      }
      return;
    }
    if (action === 'close-stage-reply') {
      stageReplyOpen = false;
      const stage = root.querySelector('.stage');
      const form = stage?.querySelector('#stage-inline-composer');
      const btn = stage?.querySelector('[data-action="toggle-stage-reply"]');
      if (form) form.hidden = true;
      if (btn) btn.classList.remove('is-active');
      return;
    }
    if (action === 'dialogue-advance') {
      if (event.target.closest('.dialogue-controls, .dialogue-side-actions, .dialogue-insert-btn, .line-voice, .next-line, .vn-thought, .stage-inline-composer')) return;
      if (isTyping) { finishTyping(); return; }
      return advance();
    }
    if (action === 'continue') {
      if (isTyping) { finishTyping(); return; }
      return advance();
    }
    if (action === 'choice') {
      stopAuto();
      const c = S.story.choices[index];
      if (c) return advance(c.text, c.delta, index);
      return;
    }
    if (action === 'cancel') { controller?.abort(); return; }
    if (action === 'auto') {
      auto = !auto;
      if (auto) autoSpeakStageLine();
      scheduleAuto();
      updatePlayStageInPlace();
      return;
    }
    if (action === 'speak') return speak();
    if (action === 'rollback' || action === 'rollback-to') {
      if (busy) throw new Error('请先停止正在进行的生成');
      stopAuto();
      stopSpeech();
      finishTyping();
      if (S.story.mode === 'script') {
        const game = sourceGame();
        const targetPathIndex = action === 'rollback-to' && el.dataset.pathIndex != null
          ? Number(el.dataset.pathIndex)
          : undefined;
        if (rollbackScriptTo(S, game, targetPathIndex)) {
          await refreshGameMedia();
          await save();
          view = 'play';
          if (modal.open) modal.close();
          if (root.querySelector('.stage')?.dataset?.storyId === S.story.id) updatePlayStageInPlace({ reveal: true });
          else render(true);
          toast(action === 'rollback-to' ? '已回溯到所选剧情节点' : '已回到上一幕');
        } else {
          toast('已位于故事起点，无法继续回溯');
        }
        return;
      }
      const targetIndex = action === 'rollback' ? undefined : Number(el.dataset.index);
      if (rollback(S, targetIndex)) {
        if (S.story.mode === 'hijack') archiveTimeline(S, S.games);
        if (S.story.storyProjectId) {
          const proj = stageTimelineSource(S, (S.stories || []).find(s => s.id === S.story.storyProjectId), 'story');
          if (proj) {
            proj.currentNodeId = S.story.authoredNodeId || '';
            if (!activeStageTimeline(S)) proj.snapshot = makeSave(S, '自动进度');
          }
        }
        if (S.story.gameId) await refreshGameMedia();
        await save();
        view = 'play';
        if (modal.open) modal.close();
        render(true);
        toast('已回溯到这个故事节点');
      }
      return;
    }
    if (action === 'history') return showHistory(S.story, sourceGame(), modal, showModal);
    if (action === 'immersive') {
      const stage = document.querySelector('.stage');
      if (!stage) return;
      if (!document.fullscreenElement) await stage.requestFullscreen();
      else await document.exitFullscreen();
      return;
    }
    if (action === 'quick-save') return await recordManualSave();
    if (action === 'load-save') return await loadSaveRecord(el.dataset.saveId);
    if (action === 'confirm-next') {
      if (pendingConfirm?.review) return confirmAction(pendingConfirm.options, true);
      return;
    }
    if (action === 'confirm-action') {
      if (pendingConfirm && !pendingConfirm.review) {
        const confirmation = pendingConfirm;
        pendingConfirm = null;
        el.disabled = true;
        try {
          await confirmation.options.onConfirm();
        } catch (error) {
          if (el.isConnected && modal.open) {
            pendingConfirm = confirmation;
            el.disabled = false;
          }
          throw error;
        }
        if (el.isConnected && modal.open) modal.close();
      }
      return;
    }
    if (action === 'export-save') {
      const snapshot = S.saves.find(save => save.id === el.dataset.saveId);
      if (snapshot) return downloadJson(scrubSavedModelKeys(clone(snapshot)), `${snapshot.story?.title || '故事'}-${snapshot.label || '存档'}.json`);
      return;
    }
    if (action === 'rename-save') return renameSaveModal(el.dataset.saveId);
    if (action === 'delete-save') return confirmSaveDeletion([el.dataset.saveId]);
    if (action === 'select-saves') { selectingSaves = !selectingSaves; selectedSaves.clear(); render(); return; }
    if (action === 'select-visible-saves') {
      for (const box of root.querySelectorAll('[data-save-choice]')) selectedSaves.add(box.dataset.saveChoice);
      render();
      return;
    }
    if (action === 'delete-selected-saves') return confirmSaveDeletion([...selectedSaves]);
    if (action === 'filter-saves') { saveFilter = el.dataset.filter || 'all'; selectedSaves.clear(); render(); return; }
    if (action === 'clear-autosaves') {
      return confirmAction({
        secondConfirm: true,
        title: '清理自动存档',
        message: '确定清除所有自动存档与切换快照吗？手动存档和导入存档会完整保留。',
        confirmLabel: '确认清理',
        onConfirm: async () => {
          await replaceSaves(saves => saves.filter(s => !isAutomaticSave(s)));
          selectedSaves.clear();
          render();
          toast('已清理自动快照');
        }
      });
    }
    if (action === 'clear-saves') {
      return confirmAction({
        secondConfirm: true,
        title: '清空全部存档',
        message: `确定清空全部 ${S.saves.length} 条存档吗？此操作无法撤销。`,
        onConfirm: async () => {
          await replaceSaves(() => []);
          selectedSaves.clear();
          selectingSaves = false;
          render();
          toast('已清空全部存档');
        }
      });
    }
    if (action === 'delete-checkpoint') {
      S.story.checkpoints.splice(index, 1);
      await save();
      render();
      toast('已移除该时间节点');
      return;
    }
    if (action === 'clear-checkpoints') {
      return confirmAction({
        secondConfirm: true,
        title: '清空故事时间线',
        message: '清空后将保留当前最新进度，移除所有可回溯的历史时间节点。',
        onConfirm: async () => {
          S.story.checkpoints = [];
          S.story.history = [];
          delete S.story.historyOpening;
          if (S.story.fork) S.story.fork.historyLength = 0;
          S.story.memoryCursor = 0;
          for (const item of Object.values(S.story.roleLongMemories || {})) if (item && typeof item === 'object') item.memoryCursor = 0;
          if (!await save()) return;
          render();
          toast('时间线已清空');
        }
      });
    }
    if (action === 'reset-stage-cache') {
      return confirmAction({
        secondConfirm: true,
        title: '重置舞台',
        message: '将清空当前剧本、进度、长期记忆、角色库、主世界书库、子世界书和势力，包括单独导入的卡和书。已导入的作品包及手动存档仍可重新打开。',
        confirmLabel: '重置舞台',
        onConfirm: async () => {
          if (gameImportBusy) throw new Error('请等待文件导入完成再重置舞台');
          controller?.abort();
          controller = null;
          busy = false;
          activeTurnProtocol = '';
          stopAuto();
          stopSpeech();
          finishTyping();
          stopGameAudioPreview();
          sourceEffects?.pause();
          audioEngine.stopAll();
          lastSourceCue = '';
          selectedMediaGeneration++;
          stageMedia.clear();
          const game = sourceGame();
          if (game && S.story.mode === 'script') {
            game.replay = startReplay(game);
            game.replayHistory = [];
            game.exploredNodeIds = [];
          }
          if (game && S.userCards.find(card => card.id === S.activeUserCardId)?.gameMediaId === game.id) S.activeUserCardId = '';
          clearStoryStage(S, S.activeUserCardId ? activePlayerInfo() : undefined);
          pluginRuntimes.get(MEMORY_SERVICES_PLUGIN_ID)?.clearRecallCache?.();
          setLibraryFolder('characters');
          if (!await save()) return;
          render(true);
          syncStageAudio();
          toast('已重置为空白舞台，未载入任何剧本');
        }
      });
    }
    if (action === 'edit-character') return characterModal(index, 'story');
    if (action === 'add-stage-character') return addStageCharacterModal();
    if (action === 'create-stage-character') return characterModal(-1, 'story');
    if (action === 'add-char-pack') return charPackEditModal('');
    if (action === 'edit-char-pack') return charPackEditModal(el.dataset.folderId || '');
    if (action === 'char-open-pack') {
      characterPanel = 'library';
      openFolders.characters = el.dataset.folderId || null;
      selectedCharacterIds.clear();
      selectedCharPackIds.clear();
      render();
      window.scrollTo({ top: 0, behavior: 'instant' });
      return;
    }
    if (action === 'upload-char-pack-cover' || action === 'clear-char-pack-cover') {
      const form = modal.querySelector('#char-pack-edit-form');
      if (!form) return;
      const val = action === 'upload-char-pack-cover' ? (await imageFile())?.data : '';
      if (action === 'upload-char-pack-cover' && !val) return;
      form.elements.cover.value = val;
      if (form.elements.coverCleared) form.elements.coverCleared.value = action === 'clear-char-pack-cover' ? '1' : '0';
      const preview = form.querySelector('.story-cover-preview');
      if (preview) preview.innerHTML = renderCoverBox(val, form.elements.name?.value || '角色包');
      const clearBtn = form.querySelector('[data-action="clear-char-pack-cover"]');
      if (clearBtn) clearBtn.hidden = !val;
      return;
    }
    if (action === 'pick-char-pack-cover') {
      const form = modal.querySelector('#char-pack-edit-form');
      const body = modal.querySelector('.modal-body');
      if (!form || !body) return;
      const allCandidates = collectCoverPickerCandidates(S, libraryRows());
      if (!allCandidates.length) {
        toast('素材库暂无可用图片，请先上传或导入素材', true);
        return;
      }
      body.querySelector('#char-pack-cover-picker-inline')?.remove();
      const host = document.createElement('div');
      host.id = 'char-pack-cover-picker-inline';
      form.hidden = true;
      body.appendChild(host);
      mountCoverPickerPanel(host, {
        allCandidates,
        clearOnRender: false,
        onCancel: () => {
          host.remove();
          form.hidden = false;
        },
        onPick: val => {
          form.elements.cover.value = val;
          if (form.elements.coverCleared) form.elements.coverCleared.value = '0';
          host.remove();
          form.hidden = false;
          const preview = form.querySelector('.story-cover-preview');
          if (preview) {
            preview.innerHTML = renderCoverBox(val, form.elements.name?.value || '角色包');
            loadModalLibraryImages(preview);
          }
          const clearBtn = form.querySelector('[data-action="clear-char-pack-cover"]');
          if (clearBtn) clearBtn.hidden = !val;
          toast('已选取角色包封面，点击「保存」后生效');
        }
      });
      return;
    }
    if (action === 'export-char-pack') {
      const fid = el.dataset.folderId || '';
      const pack = listCharacterPacks(S, libraryFolders('characters'), characterFolderId, libraryRows()).find(p => p.id === fid);
      if (!pack) return;
      downloadJson({
        type: 'galgame-character-pack',
        version: 1,
        name: pack.name,
        cover: safeImage(pack.cover) ? pack.cover : '',
        exportedAt: new Date().toISOString(),
        characters: pack.members.map(clone)
      }, `${pack.name || '角色包'}-角色包.json`);
      toast(`已导出角色包「${pack.name}」（${pack.count} 位角色）`);
      return;
    }
    if (action === 'add-library-character') return characterModal(-1, 'library');
    if (action === 'edit-library-character') return characterModal(index, 'library');
    if (action === 'delete-library-character') {
      const removed = S.characterLibrary.splice(index, 1)[0];
      if (removed) {
        const key = characterItemKey(removed);
        delete S.libraryLocations.characters[key];
        librarySelection.delete(key);
      }
      await save();
      render();
      toast(`已从角色库移除「${removed?.name || '角色'}」`);
      return;
    }
    if (action === 'add-persona') return personaModal(-1);
    if (action === 'edit-persona') return personaModal(index);
    if (action === 'delete-persona') {
      const removed = S.userCards.splice(index, 1)[0];
      if (removed) {
        if (S.activeUserCardId === removed.id) S.activeUserCardId = S.userCards[0]?.id || '';
        syncActiveStoryPlayerName(removed.name || '');
      }
      await save();
      modal.close();
      render();
      toast(`已移除用户卡「${removed?.name || '用户卡'}」`);
      return;
    }
    if (action === 'toggle-char-color-popover') {
      const pop = el.closest('.char-color-trigger-wrap')?.querySelector('.char-color-popover');
      if (pop) pop.hidden = !pop.hidden;
      return;
    }
    if (action === 'pick-char-name-color' || action === 'reset-char-name-color') {
      const form = el.closest('#character-form') || modal.querySelector('#character-form');
      if (!form) return;
      const nextColor = action === 'reset-char-name-color' ? '' : sanitizeNameColor(el.dataset.color);
      if (form.elements.nameColor) form.elements.nameColor.value = nextColor;
      const dot = form.querySelector('.char-color-dot-btn');
      if (dot) dot.style.setProperty('--char-dot-color', nextColor || 'var(--accent)');
      const nativeInp = form.querySelector('[data-char-color-native]');
      if (nativeInp) nativeInp.value = nextColor || sanitizeNameColor(S.theme?.accent) || '#1a73e8';
      for (const sw of form.querySelectorAll('.char-color-swatch')) {
        sw.classList.toggle('is-selected', Boolean(nextColor) && sw.dataset.color === nextColor);
      }
      const pop = form.querySelector('.char-color-popover');
      if (pop) pop.hidden = true;
      return;
    }
    if (action === 'ai-assist-reply') {
      if (busy || !isStoryActive() || S.story.endingId) return;
      const targetKind = el.dataset.target === 'composer' ? 'composer' : 'inline';
      const targetForm = targetKind === 'composer'
        ? root.querySelector('#composer')
        : root.querySelector('#stage-inline-composer');
      const inputEl = targetForm?.querySelector(targetKind === 'composer' ? 'input[name="message"]' : 'input[name="utterance"]');
      if (!inputEl) return;
      const activeCard = S.userCards?.find(u => u.id === S.activeUserCardId) || S.story.player || {};
      const game = sourceGame();
      const recentScriptLines = S.story.mode === 'script' && game
        ? indexScriptHistory(game, game.replay, S.story.player?.name).slice(-8)
        : [];
      const fallbackText = buildLocalAssistReply(S, { userCard: activeCard, recentScriptLines });
      const origHtml = el.innerHTML;
      el.disabled = true;
      el.innerHTML = `${I('clock')}<span>构思中…</span>`;
      try {
        const llmResolved = await resolveTurnLlm(null, { refreshStatus: true });
        if (llmResolved.mode !== 'demo' && isLlmConfigured(llmResolved.config)) {
          const messages = buildAiAssistReplyMessages(S, { userCard: activeCard, recentScriptLines });
          messages.splice(1, 0, ...dialogueSceneRules(S, 'impersonate'));
          const res = await api('chat', {
            config: llmResolved.config,
            messages,
            options: { ...samplingOptions(S.settings), maxTokens: 256 },
            useExternalMcp: hasMcpManagerPlugin()
          });
          const cleaned = String(res?.text || '').trim().replace(/^```[\w]*\s*/i, '').replace(/```$/g, '').replace(/^["“「『]|["”」』]$/g, '').trim();
          inputEl.value = cleaned || fallbackText;
          toast(cleaned ? 'AI 已结合剧情与用户卡生成回复' : '模型返回为空，已填充上下文参考回复');
        } else {
          inputEl.value = fallbackText;
          toast('已结合当前剧情与用户卡生成参考回复');
        }
      } catch (err) {
        inputEl.value = fallbackText;
        toast(`AI 帮回已回退到本地参考：${err.message}`, true);
      } finally {
        if (el.isConnected) {
          el.innerHTML = origHtml;
          el.disabled = busy || Boolean(S.story.endingId);
        }
        inputEl.focus();
      }
      return;
    }
    if (action === 'use-persona') {
      const u = S.userCards[index];
      if (!u) return;
      const prevName = S.story?.player?.name || '';
      S.activeUserCardId = u.id;
      syncActiveStoryPlayerName(prevName);
      await save();
      render();
      toast(`已切换用户身份为「${u.name}」`);
      return;
    }
    if (action === 'export-tavern-personas') {
      return downloadJson(exportTavernPersonasBackup(S.userCards, S.activeUserCardId), 'personas-backup.json');
    }
    if (action === 'import-persona') {
      const data = await readJson();
      if (!data) return;
      const { personas, defaultKey, format } = parsePersonaImport(data);
      for (const p of personas.reverse()) {
        p.avatar = safeImage(p.avatar);
        S.userCards.unshift(p);
      }
      if (defaultKey) {
        const def = S.userCards.find(u => u.tavernKey === defaultKey);
        if (def) {
          const prevName = S.story?.player?.name || '';
          S.activeUserCardId = def.id;
          syncActiveStoryPlayerName(prevName);
        }
      }
      await save();
      render();
      toast(format === 'tavern-personas-backup' ? `已导入 Persona 批量备份（共 ${personas.length} 张用户卡）` : `已导入用户卡「${personas[0].name}」`);
      return;
    }
    if (action === 'delete-character') {
      if (!S.characters[index]) return;
      removeStageCharacters(S, index);
      await syncLibraryStage();
      await save();
      render();
      toast('角色已删除');
      return;
    }
    if (action === 'clear-stage-characters') {
      return confirmAction({
        secondConfirm: true,
        title: '清空舞台角色',
        message: `从舞台移除全部 ${S.characters.length} 位角色。已收藏的角色卡仍可从角色库加入故事。`,
        confirmLabel: '清空舞台角色',
        onConfirm: async () => {
          removeStageCharacters(S);
          await syncLibraryStage();
          await save();
          render();
          toast('舞台角色已清空');
        }
      });
    }
    if (action === 'export-character') {
      return exportCharacterModal(index, el.dataset.scope || 'story');
    }
    if (action === 'do-export-character') {
      const scope = ['library', 'persona'].includes(el.dataset.scope) ? el.dataset.scope : 'story';
      const list = cardListForScope(scope);
      const rawChar = list?.[index];
      if (!rawChar) return;
      const srcChar = normalizeUnifiedCard(rawChar);
      const fmt = el.dataset.format;
      const attachedWorld = srcChar.character_book || (scope === 'story' && isStoryActive() ? S.world : null);
      const attachedScripts = srcChar.regex_scripts || [];
      if (fmt === 'galgame-persona') {
        downloadJson(exportSinglePersona(srcChar), `${srcChar.name}-用户卡.json`);
        modal.close();
        toast('已导出用户卡 JSON');
        return;
      }
      if (fmt === 'tavern-png') {
        const basePng = await renderCardCoverPngBytes(srcChar);
        const packed = embedTavernCharacterIntoPng(basePng, srcChar, attachedWorld, attachedScripts);
        downloadBlob(new Blob([packed], { type: 'image/png' }), `${srcChar.name}-角色卡.png`);
        modal.close();
        toast(`已导出通用 PNG 角色卡「${srcChar.name}」（V2 + V3 双块）`);
        return;
      }
      if (fmt === 'tavern-v3') {
        downloadJson(exportTavernCharacterV3(srcChar, attachedWorld, attachedScripts), `${srcChar.name}-card-v3.json`);
        modal.close();
        toast('已导出 V3 JSON 角色卡');
        return;
      }
      if (fmt === 'tavern-v2') {
        downloadJson(exportTavernCharacterV2(srcChar, attachedWorld, attachedScripts), `${srcChar.name}-card-v2.json`);
        modal.close();
        toast('已导出 V2 JSON 角色卡');
        return;
      }
      const c = clone(srcChar);
      delete c.modelOverrides;
      delete c.imageWorkflowId;
      delete c.ttsWorkflowId;
      delete c.directChat;
      c.reference = safeImage(c.reference);
      c.portrait = safeImage(c.portrait);
      downloadJson({ schema: SCHEMA, type: 'character', ...c }, `${c.name}-人物卡.json`);
      modal.close();
      toast('已导出 gAlgame 角色卡 JSON');
      return;
    }
    if (action === 'import-character') {
      const [file] = await chooseFile('.png,.json,image/png,application/json');
      if (!file) return;
      if (file.size > 64 * 1024 * 1024) throw new Error('文件超过 64 MB');
      let imported;
      if (file.type === 'image/png' || /\.png$/i.test(file.name)) {
        const buf = new Uint8Array(await file.arrayBuffer());
        const dataUrl = await new Promise((resolve, reject) => {
          const r = new FileReader();
          r.onload = () => resolve(r.result);
          r.onerror = reject;
          r.readAsDataURL(file);
        });
        imported = parseTavernCharacterPng(buf, dataUrl);
      } else {
        let parsed;
        try { parsed = JSON.parse(await file.text()); } catch { throw new Error('文件不是有效的 JSON'); }
        if (parsed?.type === 'galgame-character-pack' && Array.isArray(parsed.characters)) {
          const packName = String(parsed.name || file.name.replace(/\.json$/i, '') || '导入角色包').trim().slice(0, 60);
          const packId = `custom:${uid()}`;
          const cover = safeImage(parsed.cover) ? parsed.cover : '';
          S.libraryFolders.characters.unshift({ id: packId, name: packName, cover });
          let addedCount = 0;
          for (const rawChar of parsed.characters) {
            try {
              const card = validateCharacter({ ...clone(rawChar), id: rawChar?.id || uid(), group: packName });
              card.portrait = safeImage(card.portrait);
              card.reference = safeImage(card.reference);
              if (card.cover) card.cover = safeImage(card.cover);
              S.characterLibrary.push(card);
              S.libraryLocations.characters[characterItemKey(card)] = packId;
              addedCount += 1;
            } catch {}
          }
          setLibraryFolder('characters', packId);
          characterPanel = 'library';
          await save();
          render();
          toast(`已导入角色包「${packName}」（${addedCount} 位角色）`);
          return;
        }
        imported = parseCharacterImport(parsed);
      }
      const c = imported.character;
      c.reference = safeImage(c.reference);
      c.portrait = safeImage(c.portrait);
      syncPortraitAsset(c.name, c.portrait);
      const existing = S.characterLibrary.find(item => sameCharacter(item, c));
      if (existing) { toast(`角色库中已有「${existing.name}」`); return; }
      const card = { ...clone(c), group: imported.format.startsWith('tavern') ? '标准卡导入' : '已导入' };
      S.characterLibrary.unshift(card);
      const activeFolder = libraryFolders('characters').find(folder => folder.id === openFolders.characters);
      if (activeFolder) {
        if (!S.libraryFolders.characters.some(folder => folder.id === activeFolder.id)) S.libraryFolders.characters.push({ ...activeFolder });
        S.libraryLocations.characters[characterItemKey(card)] = activeFolder.id;
      }
      await save();
      render();
      const extras = [];
      if (imported.worldBook?.entries?.length) extras.push(`内嵌世界书 ${imported.worldBook.entries.length} 条`);
      if (imported.regexScripts?.length) extras.push(`前端正则 ${imported.regexScripts.length} 条`);
      const fmtLabel = imported.format === 'tavern-v3' ? 'Card V3' : imported.format === 'tavern-v2' ? 'Card V2' : imported.format === 'tavern-v1' ? 'Card V1' : 'gAlgame';
      toast(`已按 ${fmtLabel} 格式导入「${c.name}」${extras.length ? `（含 ${extras.join('、')}）` : ''}`);
      return;
    }
    if (action === 'add-variant-row') {
      const kind = el.dataset.kind === 'actions' ? 'actions' : 'expressions';
      const host = modal.querySelector(kind === 'actions' ? '#actions-list' : '#expressions-list');
      if (host) host.insertAdjacentHTML('beforeend', variantRowHtml(kind));
      return;
    }
    if (action === 'remove-variant-row') {
      el.closest('.variant-row')?.remove();
      return;
    }
    if (action === 'upload-variant-crop') {
      const row = el.closest('.variant-row');
      const form = el.closest('form');
      const body = modal.querySelector('.modal-body');
      if (!row || !form || !body) return;
      const img = await imageFile();
      if (!img) return;
      form.hidden = true;
      mountPortraitCropper(body, img.data, {
        syncRefOption: false,
        onCancel: () => { form.hidden = false; },
        onConfirm: (cropped) => {
          form.hidden = false;
          const imgInput = row.querySelector('.variant-img-input');
          const thumb = row.querySelector('.variant-thumb');
          if (imgInput) imgInput.value = cropped;
          if (thumb) thumb.innerHTML = `<img src="${E(cropped)}" alt="差分预览" />`;
          const btnSpan = el.querySelector('span');
          if (btnSpan) btnSpan.textContent = '更换';
          toast(isAnimatedPortrait(cropped) ? '已保留差分动画，保存后生效' : '差分立绘已裁剪为 2:3，保存后生效');
        }
      });
      return;
    }
    if (action === 'use-memory-point') {
      const form = el.closest('form');
      const script = S.story.mode === 'script';
      form.elements.unlockNode.value = script ? S.story.nodeId : '';
      form.elements.unlockTurn.value = script ? '' : S.story.turn;
      form.elements.unlockTimeline.value = memoryTimelineId(S.story) || '';
      return;
    }
    if (action === 'toggle-audio-mute') {
      S.settings.audio.muted = !S.settings.audio.muted;
      if (S.settings.audio.muted) {
        sourceEffects?.pause();
        stopSpeech();
      }
      await refreshGameMedia();
      await save();
      if (view === 'play') updatePlayStageInPlace();
      else render();
      return;
    }
    if (action === 'play-bgm-asset') {
      const id = el.dataset.audioId || '';
      const same = S.settings.audio.bgmId === id && !S.settings.audio.muted;
      await selectStageBgm(same ? BGM_OFF : id);
      render();
      toast(same ? '已关闭 BGM' : '已设为舞台 BGM');
      return;
    }
    if (action === 'delete-audio-asset') {
      const removed = S.audioAssets.splice(index, 1)[0];
      if (removed && S.settings.audio.bgmId === removed.id) {
        S.settings.audio.bgmId = '';
        syncStageAudio();
      }
      await save();
      render();
      toast(`已删除音频「${removed?.name || ''}」`);
      return;
    }
    if (action === 'restore-local-plugins') {
      const res = await ensureBuiltinPlugins({ forceRestore: true });
      await syncMcpBridgeConfig();
      syncChrome();
      render();
      toast(res.discovered ? '已从 plugins/ 目录加载本地插件' : 'plugins/ 目录下暂未发现可用插件', !res.discovered);
      return;
    }
    if (action === 'export-plugin-zip') {
      const p = S.plugins[index];
      if (!p) return;
      const extraFiles = {};
      if (p.entryModule && Array.isArray(p.bundleFiles) && p.bundleFiles.length) {
        const pluginBase = p.entryModule.replace(/\/[^/]+$/, '/');
        for (const rel of p.bundleFiles) {
          try {
            const resp = await fetch(`${pluginBase}${rel}`);
            if (resp.ok) extraFiles[rel] = new Uint8Array(await resp.arrayBuffer());
          } catch {}
        }
        try {
          const readmeResp = await fetch(`${pluginBase}README.md`);
          if (readmeResp.ok) extraFiles['README.md'] = new Uint8Array(await readmeResp.arrayBuffer());
        } catch {}
      }
      const bytes = await packPluginZip(p, extraFiles);
      downloadBlob(new Blob([bytes], { type: 'application/zip' }), `${p.id || p.name}-v${p.version}.zip`);
      toast(`已打包导出插件「${p.name}.zip」`);
      return;
    }
    if (action === 'delete-plugin') {
      const removed = S.plugins.splice(index, 1)[0];
      markPluginUninstalled(removed);
      if (removed?.id === 'galgame-mcp-manager') mcpBridgeStatus = null;
      await save();
      render();
      toast(`已卸载插件「${removed?.name || ''}」`);
      return;
    }
    if (action === 'toggle-plugin-enabled') {
      const p = S.plugins[index];
      if (!p) return;
      const nextEnabled = p.enabled === false;
      p.enabled = nextEnabled;
      if (!nextEnabled) {
        pluginRuntimes.delete(p.id);
        if (p.id === 'galgame-mcp-manager') mcpBridgeStatus = null;
      } else if (p.id === 'galgame-mcp-manager') {
        await syncMcpBridgeConfig();
      }
      await save();
      render();
      toast(nextEnabled ? `已启用插件「${p.name}」` : `已临时停用插件「${p.name}」`);
      return;
    }
    if (action === 'clear-plugins') {
      return confirmAction({
        secondConfirm: true,
        title: '卸载全部插件',
        message: `确定卸载全部 ${S.plugins.length} 个已安装插件吗？`,
        confirmLabel: '确认卸载',
        onConfirm: async () => {
          for (const p of S.plugins) markPluginUninstalled(p);
          S.plugins = [];
          mcpBridgeStatus = null;
          await save();
          render();
          toast('已卸载全部插件');
        }
      });
    }
    if (action === 'run-plugin-action') {
      const prompt = el.dataset.prompt || '';
      if (prompt && isStoryActive() && !busy) {
        stopAuto();
        return advance(prompt);
      }
      return;
    }
    if (action === 'upload-portrait-crop') {
      const img = await imageFile();
      if (!img) return;
      const form = modal.querySelector('#character-form');
      const body = modal.querySelector('.modal-body');
      if (!form || !body) return;
      form.hidden = true;
      mountPortraitCropper(body, img.data, {
        syncRefOption: true,
        onCancel: () => { form.hidden = false; },
        onConfirm: (cropped, syncRef) => {
          form.hidden = false;
          form.elements.portrait.value = cropped;
          if (syncRef) form.elements.reference.value = cropped;
          syncCharMediaPreview(form);
          toast(isAnimatedPortrait(cropped) ? '已保留动画，点击「保存角色」后生效' : '已完成 2:3 裁剪，点击「保存角色」后生效');
        }
      });
      return;
    }
    if (action === 'clear-portrait') {
      const form = modal.querySelector('#character-form');
      if (form) {
        form.elements.portrait.value = '';
        syncCharMediaPreview(form);
        toast('已解除立绘绑定，点击「保存角色」后生效');
      }
      return;
    }
    if (action === 'copy-portrait-to-ref') {
      const form = modal.querySelector('#character-form');
      if (form && form.elements.portrait.value) {
        form.elements.reference.value = form.elements.portrait.value;
        syncCharMediaPreview(form);
        toast('已将当前立绘设为参考图');
      }
      return;
    }
    if (action === 'upload-reference') {
      const img = await imageFile();
      if (!img) return;
      const form = modal.querySelector('#character-form');
      if (form) {
        form.elements.reference.value = img.data;
        syncCharMediaPreview(form);
        toast('已上传参考图，点击「保存角色」后生效');
      }
      return;
    }
    if (action === 'clear-reference') {
      const form = modal.querySelector('#character-form');
      if (form) {
        form.elements.reference.value = '';
        syncCharMediaPreview(form);
        toast('已解除参考图绑定，点击「保存角色」后生效');
      }
      return;
    }
    if (action === 'upload-char-cover') {
      const img = await imageFile();
      if (!img) return;
      const form = modal.querySelector('#character-form');
      if (form) {
        form.elements.cover.value = img.data;
        syncCharMediaPreview(form);
        toast('已上传独立卡片封面，点击「保存角色」后生效');
      }
      return;
    }
    if (action === 'clear-char-cover') {
      const form = modal.querySelector('#character-form');
      if (form) {
        form.elements.cover.value = '';
        syncCharMediaPreview(form);
        toast('已清除独立封面，将跟随默认立绘展示（保存后生效）');
      }
      return;
    }
    if (action === 'pick-char-cover') {
      const form = modal.querySelector('#character-form');
      const body = modal.querySelector('.modal-body');
      if (!form || !body) return;
      const allCandidates = collectCoverPickerCandidates(S, libraryRows());
      if (!allCandidates.length) {
        toast('素材库暂无可用图片，请先上传或导入素材', true);
        return;
      }
      body.querySelector('#char-cover-picker-inline')?.remove();
      const host = document.createElement('div');
      host.id = 'char-cover-picker-inline';
      form.hidden = true;
      body.appendChild(host);
      mountCoverPickerPanel(host, {
        allCandidates,
        clearOnRender: false,
        onCancel: () => {
          host.remove();
          form.hidden = false;
          syncCharMediaPreview(form);
        },
        onPick: val => {
          form.elements.cover.value = val;
          host.remove();
          form.hidden = false;
          syncCharMediaPreview(form);
          toast('已选取卡片封面，点击「保存角色」后生效');
        }
      });
      return;
    }
    if (action === 'char-add-extended-lore') {
      const scope = el.dataset.scope || 'library';
      const list = cardListForScope(scope);
      const c = list?.[index];
      if (!c) return;
      pendingSubWorldCharRef = { index, scope, charId: c.id };
      subWorldModal(-1);
      const swForm = modal.querySelector('#subworld-form');
      if (swForm) {
        for (const box of swForm.querySelectorAll('input[name="boundChar"]')) {
          if (box.value === c.id || box.value === c.name) box.checked = true;
        }
      }
      return;
    }
    if (action === 'char-edit-ext') {
      const subIdx = Number(el.dataset.sub);
      pendingSubWorldCharRef = { index: Number(el.dataset.charIndex ?? 0), scope: el.dataset.charScope || 'library' };
      subWorldModal(subIdx);
      return;
    }
    if (action === 'char-delete-ext') {
      const subIdx = Number(el.dataset.sub);
      const charIndex = Number(el.dataset.charIndex ?? 0);
      const charScope = el.dataset.charScope || 'library';
      const sw = S.subWorlds[subIdx];
      if (!sw) return;
      S.subWorlds.splice(subIdx, 1);
      updateGameSubWorld(sw, true);
      await save();
      characterModal(charIndex, charScope);
      toast(`已删除扩展设定「${sw.name}」`);
      return;
    }
    if (action === 'char-add-ext-entry' || action === 'char-edit-ext-entry') {
      const subIdx = Number(el.dataset.sub);
      const entryIdx = action === 'char-add-ext-entry' ? -1 : Number(el.dataset.entry);
      pendingSubWorldCharRef = { index: Number(el.dataset.charIndex ?? 0), scope: el.dataset.charScope || 'library' };
      subWorldEntryModal(subIdx, entryIdx);
      return;
    }
    if (action === 'char-delete-ext-entry') {
      const subIdx = Number(el.dataset.sub);
      const entryIdx = Number(el.dataset.entry);
      const charIndex = Number(el.dataset.charIndex ?? 0);
      const charScope = el.dataset.charScope || 'library';
      const sw = S.subWorlds[subIdx];
      if (!sw?.entries?.[entryIdx]) return;
      sw.entries.splice(entryIdx, 1);
      updateGameSubWorld(sw);
      await save();
      characterModal(charIndex, charScope);
      toast('已移除扩展设定条目');
      return;
    }
    if (action === 'toggle-widget-collapse') {
      const shell = root.querySelector(`.tavo-widget-shell[data-widget-shell="${CSS.escape(el.dataset.widget || '')}"]`);
      if (shell) {
        const collapsed = shell.classList.toggle('is-collapsed');
        el.textContent = collapsed ? '展开' : '收起';
      }
      return;
    }
    if (action === 'add-regex-script') return regexScriptModal(-1);
    if (action === 'edit-regex-script') return regexScriptModal(index);
    if (action === 'toggle-regex-script') {
      const target = S.regexScripts[index];
      if (target) {
        target.disabled = !target.disabled;
        await save();
        if (view === 'play') updatePlayStageInPlace();
        else render();
        toast(target.disabled ? `已停用「${target.scriptName}」` : `已启用「${target.scriptName}」`);
      }
      return;
    }
    if (action === 'delete-regex-script') {
      const removed = S.regexScripts.splice(index, 1)[0];
      await save();
      if (view === 'play') updatePlayStageInPlace();
      else render();
      toast(`已删除正则脚本「${removed?.scriptName || ''}」`);
      return;
    }
    if (action === 'import-regex-scripts') {
      const data = await readJson();
      if (!data) return;
      const arr = Array.isArray(data) ? data : (Array.isArray(data.regex_scripts) ? data.regex_scripts : [data]);
      const valid = arr.map(r => normalizeRegexScript(r, 'global')).filter(Boolean);
      if (!valid.length) throw new Error('文件中未找到有效的正则渲染脚本');
      S.regexScripts.push(...valid);
      await save();
      if (view === 'play') updatePlayStageInPlace();
      else render();
      toast(`已导入 ${valid.length} 条正则渲染脚本`);
      return;
    }
    if (action === 'export-regex-scripts') {
      return downloadJson(S.regexScripts, 'galgame-regex-scripts.json');
    }
    if (action === 'export-library-world') return exportWorldModal(index);
    if (action === 'do-export-world') {
      const fmt = el.dataset.format;
      const libIndex = Number(el.dataset.libIndex ?? -1);
      const target = libIndex >= 0 ? S.worldLibrary[libIndex] : S.world;
      modal.close();
      if (!target) return;
      if (fmt === 'tavern-lorebook') {
        downloadJson(exportTavernWorldInfo(target), `${target.name || 'world'}-lorebook.json`);
        toast('已导出通用 World Info / Lorebook JSON');
      } else {
        downloadJson(target, `${target.name || 'world'}-世界书.json`);
        toast('已导出 gAlgame 世界书 JSON');
      }
      return;
    }
    if (action === 'add-library-world') return libraryWorldModal(-1);
    if (action === 'open-world-editor') {
      if (modal.open) modal.close();
      editingWorldId = el.dataset.id || S.worldLibrary?.[index]?.id || null;
      view = 'world';
      render(true);
      window.scrollTo({ top: 0, behavior: 'instant' });
      return;
    }
    if (action === 'world-editor-back') {
      editingWorldId = null;
      render(true);
      return;
    }
    if (action === 'toggle-world-manage') {
      worldManageMode = !worldManageMode;
      if (!worldManageMode) selectedWorldIds.clear();
      render();
      return;
    }
    if (action === 'select-all-worlds') {
      const allIds = (S.worldLibrary || []).map(w => w.id);
      if (allIds.length && allIds.every(id => selectedWorldIds.has(id))) selectedWorldIds.clear();
      else allIds.forEach(id => selectedWorldIds.add(id));
      render();
      return;
    }
    if (action === 'delete-selected-worlds') {
      if (!selectedWorldIds.size) return;
      return confirmAction({
        secondConfirm: true,
        title: '删除所选世界书',
        message: `确定删除所选 ${selectedWorldIds.size} 本世界书吗？`,
        confirmLabel: '确认删除',
        onConfirm: async () => {
          S.worldLibrary = (S.worldLibrary || []).filter(w => !selectedWorldIds.has(w.id));
          if (editingWorldId && selectedWorldIds.has(editingWorldId)) editingWorldId = null;
          selectedWorldIds.clear();
          worldManageMode = false;
          await save();
          render();
          toast('已删除所选世界书');
        }
      });
    }
    if (action === 'upload-world-cover' || action === 'pick-world-cover' || action === 'clear-world-cover') {
      const form = root.querySelector('#world-book-editor-form');
      if (!form) return;
      const libWorld = (S.worldLibrary || [])[Number(form.dataset.index)];
      if (!libWorld) return;
      if (action === 'clear-world-cover') {
        libWorld.cover = '';
        await save();
        render();
        return;
      }
      if (action === 'upload-world-cover') {
        const img = await imageFile();
        if (!img) return;
        libWorld.cover = img.data;
        await save();
        render();
        toast('已更新世界书封面');
        return;
      }
      return pickCoverFromAssetsModal(async val => {
        libWorld.cover = val;
        await save();
        render();
        toast('已从素材库应用世界书封面');
      });
    }
    if (action === 'apply-library-world') {
      const target = S.worldLibrary[index];
      if (!target) return;
      S.world = clone(target);
      S.worldUnits = clone(target.factions || []);
      const stage = activeStageSnapshot(S);
      if (stage) {
        stage.subWorlds = clone(S.subWorlds.filter(book => subWorldMatchesMainWorld(book, S.world)));
        stage.pluginSubWorlds = clone(activePluginCaps().subWorlds.filter(book => subWorldMatchesMainWorld(book, S.world)));
      }
      syncFlagsWithWorld();
      await save();
      if (el.dataset.closeModal) modal.close();
      render();
      toast(`已将《${target.name}》应用为当前世界书`);
      return;
    }
    if (action === 'delete-library-world') {
      const removed = S.worldLibrary.splice(index, 1)[0];
      if (removed && editingWorldId === removed.id) editingWorldId = null;
      await save();
      render();
      toast(`已删除《${removed?.name || '世界书'}》`);
      return;
    }
    if (action === 'import-library-world') {
      const data = await readJson();
      if (!data) return;
      const { world } = parseWorldImport(data);
      const entry = { ...world, id: uid(), group: '已导入' };
      S.worldLibrary.unshift(entry);
      await save();
      render();
      toast(`已导入《${entry.name}》到主世界书库`);
      return;
    }
    if (action === 'clear-world-library') {
      return confirmAction({
        secondConfirm: true,
        title: '清空主世界书库',
        message: `确定清空主世界书库中的全部 ${S.worldLibrary.length} 本主世界书吗？（不会删除当前故事正在使用的世界书）`,
        onConfirm: async () => { S.worldLibrary = []; await save(); render(); toast('主世界书库已清空'); }
      });
    }
    if (action === 'add-world-entry') return worldEntryModal(-1, el.dataset.worldId || '');
    if (action === 'edit-world-entry') return worldEntryModal(index, el.dataset.worldId || '');
    if (action === 'toggle-entry-mode') {
      const worldId = el.dataset.worldId || '';
      const libWorld = worldId ? S.worldLibrary?.find(w => w.id === worldId) : null;
      const entries = libWorld ? (libWorld.entries ||= []) : S.world.entries;
      if (!entries[index]) return;
      entries[index].alwaysOn = !entries[index].alwaysOn;
      if (libWorld && ((S.world.id && S.world.id === libWorld.id) || S.world.name === libWorld.name)) {
        S.world.entries = clone(libWorld.entries);
      }
      await save();
      render();
      toast(entries[index].alwaysOn ? '已设为始终生效' : '已设为关键词触发');
      return;
    }
    if (action === 'delete-world-entry') {
      const worldId = el.dataset.worldId || '';
      const libWorld = worldId ? S.worldLibrary?.find(w => w.id === worldId) : null;
      const entries = libWorld ? (libWorld.entries ||= []) : S.world.entries;
      entries.splice(index, 1);
      if (libWorld && ((S.world.id && S.world.id === libWorld.id) || S.world.name === libWorld.name)) {
        S.world.entries = clone(libWorld.entries);
      }
      await save();
      render();
      toast('世界条目已删除');
      return;
    }
    if (action === 'clear-world-entries') {
      const worldId = el.dataset.worldId || '';
      const libWorld = worldId ? S.worldLibrary?.find(w => w.id === worldId) : null;
      const entries = libWorld ? (libWorld.entries ||= []) : S.world.entries;
      return confirmAction({
        secondConfirm: true,
        title: '清空世界条目',
        message: `确定删除当前全部 ${entries.length} 条世界设定吗？`,
        onConfirm: async () => {
          if (libWorld) {
            libWorld.entries = [];
            if ((S.world.id && S.world.id === libWorld.id) || S.world.name === libWorld.name) S.world.entries = [];
          } else S.world.entries = [];
          await save();
          render();
          toast('世界条目已清空');
        }
      });
    }
    if (action === 'add-condition-row') {
      const list = modal.querySelector('#ending-conditions-list');
      if (list) list.insertAdjacentHTML('beforeend', endingConditionRowHtml());
      return;
    }
    if (action === 'remove-condition-row') {
      const list = modal.querySelector('#ending-conditions-list');
      if (!list || list.children.length <= 1) throw new Error('至少保留一条判定条件');
      el.closest('.condition-editor-row')?.remove();
      return;
    }
    if (action === 'game-media-page') { gameMediaPages[el.dataset.group] = index; render(); return; }
    if (action === 'game-media-review') return gameBindingReview(S.games[el.dataset.id]);
    if (action === 'game-asset-classify') return gameAssetClassification(libraryAsset(el.dataset.ref));
    if (action === 'game-asset-use') return showGameImageUse(libraryAsset(el.dataset.ref));
    if (action === 'game-asset-background') {
      if (!isStoryActive()) throw new Error('请先开启故事再使用背景');
      if (S.story.mode === 'script') throw new Error('原作回放遵循原作背景，可在分叉或自建故事中使用这张图');
      S.story.background = el.dataset.ref;
      await syncLibraryStage();
      await save();
      modal.close();
      render();
      return;
    }
    if (action === 'game-asset-download') {
      const row = libraryAsset(el.dataset.ref);
      const blob = row && await getGameMedia(row.game.id, row.path);
      if (!blob) throw new Error('本地媒体文件缺失');
      return downloadBlob(blob, row.name);
    }
    if (action === 'game-audio-preview') {
      const ref = el.dataset.ref;
      const same = previewAudio?.ref === ref;
      stopGameAudioPreview();
      if (same) { render(); return; }
      const url = await loadLibraryUrl(ref);
      if (!url) throw new Error('本地音频文件缺失');
      const audio = new Audio(url);
      previewAudio = { audio, url, ref };
      audio.onended = () => { stopGameAudioPreview(); if (view === 'assets') render(); };
      try { await audio.play(); } catch { stopGameAudioPreview(); throw new Error('当前设备无法播放此音频'); }
      render();
      return;
    }
    if (action === 'upload-background') {
      return showModal('更换背景', `<div class="inline-actions">
        ${button('background-library', '从素材库选择', 'folder', 'primary')}
        ${button('background-local', '从本地上传', 'upload', 'quiet')}
      </div>`);
    }
    if (action === 'background-library') {
      const ref = await pickWorkspaceImageForWorkflowModal(true);
      if (!ref) return;
      const previous = S.story.background;
      S.story.background = ref;
      try {
        await syncLibraryStage();
        if (!safeImage(ref)) throw new Error('背景图片已丢失，请重新选择');
        await save();
      } catch (error) {
        S.story.background = previous;
        throw error;
      }
      if (view === 'play') updatePlayStageInPlace();
      else render();
      return;
    }
    if (action === 'background-local') {
      modal.close();
      const img = await imageFile();
      if (!img) return;
      S.assets.push(img);
      assignNewAsset('asset', img);
      S.story.background = img.data;
      await save();
      if (view === 'play') updatePlayStageInPlace();
      else render();
      toast('图片已保存到素材库');
      return;
    }
    if (action === 'assign-live') {
      const [scope,id] = modal.querySelector('[data-live-target]').value.split(':');
      if (!cardListForScope(scope)[Number(id)] || !S.assets[index]?.live2d) throw new Error('请重新选择角色和模型');
      return characterModal(Number(id),scope,S.assets[index].live2d);
    }
    if (action === 'use-asset') {
      const bindTargets = collectSelectableCharacters(S.characters, S.characterLibrary);
      const storyTargets = bindTargets.filter(t => t.scope === 'story');
      const libraryTargets = bindTargets.filter(t => t.scope === 'library').slice(0, 6);
      showModal('将素材用于故事或角色', `
        <div class="use-asset-preview"><img src="${E(safeImage(S.assets[index].data))}" alt="${E(S.assets[index].name)}" /></div>
        ${S.assets[index].live2d ? liveAssetTargets(bindTargets, index) + '<small>也可只使用本次预览的动画</small>' : ''}
        <div class="inline-actions">
          ${button('asset-background', '设为场景背景', 'image', 'primary', `data-index="${index}"`)}
          ${storyTargets.map(item => button('asset-portrait', `设为 ${E(item.character.name)} 立绘`, 'users', 'quiet', `data-index="${index}" data-scope="story" data-character="${item.index}"`)).join('')}
          ${libraryTargets.map(item => button('asset-portrait', `角色库 · ${E(item.character.name)}`, 'bookmark', 'quiet', `data-index="${index}" data-scope="library" data-character="${item.index}"`)).join('')}
        </div>
      `);
      return;
    }
    if (action === 'asset-background' || action === 'asset-portrait') {
      const img = S.assets[index];
      if (action === 'asset-background') {
        if (!isStoryActive()) throw new Error('当前舞台未载入剧本，请先开启一个故事后再应用背景');
        S.story.background = img.data;
        await save();
        modal.close();
        render();
        toast('已应用为舞台背景');
        return;
      }
      const scope = el.dataset.scope === 'library' ? 'library' : 'story';
      const list = scope === 'library' ? S.characterLibrary : S.characters;
      const targetChar = list[Number(el.dataset.character)];
      if (!targetChar) return;
      const dynamic = isAnimatedPortrait(img.data);
      showModal(`设置「${E(targetChar.name)}」${dynamic ? '动态立绘' : '立绘裁剪'}`, '<div id="asset-crop-host"></div>', true);
      mountPortraitCropper(modal.querySelector('#asset-crop-host'), img.data, {
        syncRefOption: true,
        onCancel: () => modal.close(),
        onConfirm: async (cropped, syncRef) => {
          const otherList = scope === 'library' ? S.characters : S.characterLibrary;
          const paired = otherList.find(item => sameCharacter(item, targetChar));
          const previous = [targetChar, paired].filter(Boolean).map(char => ({
            char, portrait:char.portrait, reference:char.reference
          }));
          for (const {char} of previous) {
            char.portrait = cropped;
            if (syncRef) char.reference = cropped;
          }
          const created = syncPortraitAsset(targetChar.name, cropped);
          if (!await save()) {
            for (const {char, portrait, reference} of previous) {
              if (char.portrait === cropped) char.portrait = portrait;
              if (syncRef && char.reference === cropped) char.reference = reference;
            }
            const at = created ? S.assets.indexOf(created) : -1;
            if (at >= 0) S.assets.splice(at, 1);
            return;
          }
          modal.close();
          render();
          toast(`已将${dynamic ? '动态立绘' : '裁剪后的 2:3 立绘'}绑定至「${targetChar.name}」`);
        }
      });
      return;
    }
    if (action === 'delete-asset') { S.assets.splice(index, 1); await save(); render(); toast('素材已删除'); return; }
    if (action === 'delete-cg') {
      const [removed] = S.gallery.splice(index, 1);
      if (!removed) return;
      delete S.libraryLocations.assets[assetItemKey('cg', removed)];
      await save();
      if (modal.open) modal.close();
      render();
      toast('已从相册删除该 CG');
      return;
    }
    if (action === 'preset') {
      const list = allPresets();
      if (!list[index]) return;
      S.theme = { ...clone(list[index]), fontFamily: S.theme.fontFamily, fontScope: S.theme.fontScope };
      applyTheme();
      await save();
      if (view === 'play') {
        syncChrome();
        updateInspectorInPlace(root.querySelector('.inspector'));
      } else {
        render();
      }
      return;
    }
    if (action === 'import-font') {
      const [file] = await chooseFile(FONT_ACCEPT);
      if (!file) return;
      const face = await loadCustomFace(file);
      const record = { name: file.name, blob: file };
      await setCustomFont(record);
      if (customFace) document.fonts.delete(customFace);
      customFace = face;
      document.fonts.add(face);
      customFont = record;
      S.theme.fontFamily = 'custom';
      S.theme.name = '自定义';
      await save();
      if (modal.querySelector('#preset-font-import')) modal.close();
      render();
      toast('自定义字体已应用');
      return;
    }
    if (action === 'remove-font') {
      await setCustomFont(null);
      if (customFace) document.fonts.delete(customFace);
      customFace = null;
      customFont = null;
      if (S.theme.fontFamily === 'custom') S.theme.fontFamily = 'serif';
      await save();
      render();
      return;
    }
    if (action === 'reset-theme') {
      S.theme = clone(defaultTheme);
      applyTheme();
      await save();
      render();
      return;
    }
    if (action === 'export-theme') return downloadJson({ schema: SCHEMA, type: 'theme', theme: S.theme }, `${S.theme.name}-主题.json`);
    if (action === 'import-theme') {
      const data = await readJson();
      if (!data) return;
      const t = data.theme;
      if (!t || ['accent', 'ground', 'surface', 'ink', 'dialogue', 'dialogueInk'].some(k => !/^#[0-9a-f]{6}$/i.test(t[k]))) {
        throw new Error('主题颜色必须为六位十六进制值');
      }
      S.theme = {
        ...defaultTheme, ...t,
        opacity: Math.max(0, Math.min(100, Number.isFinite(Number(t.opacity)) ? Number(t.opacity) : 92)),
        radius: normalizedRadius(t.radius),
        fontSize: Math.max(14, Math.min(28, Number(t.fontSize) || 17)),
        textSpeed: Math.max(0, Math.min(80, Number(t.textSpeed) || 0)),
        fontFamily: normalizeFontChoice(t.fontFamily, Boolean(customFont)),
        fontScope: t.fontScope === 'dialogue' ? 'dialogue' : 'all',
        dark: !!t.dark
      };
      if (S.theme.fontFamily === 'custom' && !customFace) {
        try { await ensureCustomFace(); } catch { S.theme.fontFamily = 'serif'; }
      }
      if (S.theme.fontFamily === 'loli' && !await hasPresetFont()) S.theme.fontFamily = 'serif';
      await save();
      render();
      return;
    }
    if (action === 'connection-tab') return switchConnectionTab(el.dataset.tab);
    if (action === 'memory-settings') { view = 'connections'; connectionTab = 'llm'; render(true); return; }
    if (action === 'new-dialogue-preset' || action === 'import-dialogue-preset') {
      let raw, name;
      if (action === 'import-dialogue-preset') {
        const [file] = await chooseFile('.json,application/json');
        if (!file) return;
        if (file.size > 8 * 1024 * 1024) throw new Error('对话预设须小于 8 MB');
        raw = JSON.parse((await file.text()).replace(/^\uFEFF/, ''));
        name = file.name.replace(/\.json$/i, '');
      } else {
        raw = { prompts: [{ identifier: 'main', name: '主提示词', role: 'system', system_prompt: true, content: '' },
          { identifier: 'chatHistory', name: '聊天记录', marker: true },
          { identifier: 'jailbreak', name: '历史后置指令', role: 'system', system_prompt: true, content: '' }] };
        name = '新建预设';
      }
      const preset = { ...parseDialoguePreset(raw, name), id: uid() };
      (S.settings.dialoguePresets ||= []).push(preset);
      S.settings.activeDialoguePresetId = preset.id;
      await save();
      render();
      if (action === 'new-dialogue-preset') editDialoguePresetModal(preset);
      else toast(`已导入「${preset.name}」`);
      return;
    }
    if (action === 'reset-default-dialogue-preset') {
      return confirmAction({
        title: '恢复默认预设',
        message: '将恢复默认叙事的规则、顺序、启用状态和采样参数。',
        confirmLabel: '恢复默认预设',
        onConfirm: async () => {
          const previous = S.settings.defaultDialoguePreset;
          S.settings.defaultDialoguePreset = createDefaultDialoguePreset();
          if (!await save()) {
            S.settings.defaultDialoguePreset = previous;
            throw new Error('默认预设恢复失败');
          }
          render();
          toast('已恢复默认预设');
        }
      });
    }
    if (['edit-dialogue-preset', 'export-dialogue-preset', 'delete-dialogue-preset', 'edit-dialogue-rule', 'move-dialogue-rule', 'remove-dialogue-rule'].includes(action)) {
      const preset = activeDialoguePreset(S.settings, { edit: action !== 'export-dialogue-preset' });
      if (action === 'edit-dialogue-preset') return editDialoguePresetModal(preset);
      if (action === 'edit-dialogue-rule') return dialogueRuleModal(preset, el.dataset.id);
      if (action === 'export-dialogue-preset') {
        const { id, defaultVersion, topP, topK, maxTokens, ...exported } = preset;
        return downloadJson({ ...exported, ...(topP != null && { top_p: topP }), ...(topK != null && { top_k: topK }),
          ...(maxTokens != null && { openai_max_tokens: maxTokens }) }, `${preset.name}.json`);
      }
      if (action === 'delete-dialogue-preset' && preset.id === DEFAULT_DIALOGUE_PRESET_ID) return;
      if (action === 'delete-dialogue-preset') return confirmAction({
        title: '删除对话预设', message: `确定删除「${preset.name}」吗？`, confirmLabel: '删除预设',
        onConfirm: async () => {
          S.settings.dialoguePresets = S.settings.dialoguePresets.filter(item => item !== preset);
          S.settings.activeDialoguePresetId = DEFAULT_DIALOGUE_PRESET_ID;
          await save();
          render();
        }
      });
      const order = ruleOrder(preset);
      const index = order.findIndex(rule => rule.identifier === el.dataset.id);
      if (index < 0) return;
      if (action === 'move-dialogue-rule') {
        const target = index + Number(el.dataset.step);
        if (target < 0 || target >= order.length) return;
        [order[index], order[target]] = [order[target], order[index]];
      } else {
        if (preset.prompts.length < 2) throw new Error('预设至少需要一条规则');
        preset.prompts = preset.prompts.filter(rule => rule.identifier !== el.dataset.id);
        for (const profile of preset.prompt_order) profile.order = profile.order.filter(rule => rule.identifier !== el.dataset.id);
        modal.close();
      }
      await save();
      render();
      return;
    }
    if (action === 'open-mcp-manager') {
      const runtime = await getPluginRuntime('galgame-mcp-manager');
      if (typeof runtime.runTool === 'function') await runtime.runTool('open-mcp-server', el);
      return;
    }
    if (action === 'test-connection') {
      const form = document.querySelector('#connection-form');
      if (!await storeConnection(form)) return;
      const kind = el.dataset.kind;
      el.disabled = true;
      const original = el.innerHTML;
      el.textContent = '连接中…';
      try {
        if (kind === 'llm') {
          const r = await api('chat', { config: S.settings.llm, messages: [{ role: 'user', content: '请只回复：连接成功' }],
            options: { ...samplingOptions(S.settings), maxTokens: 256 }, useExternalMcp: false });
          toast(r.text.slice(0, 120));
        } else if (kind === 'tts') {
          await speak('你好，欢迎来到gAlgame。我们的故事，从这里开始。', { preview: true });
        } else {
          imageModal('background');
        }
      } finally {
        if (el.isConnected) {
          el.disabled = false;
          el.innerHTML = original;
        }
      }
      return;
    }
    if (action === 'cg') return imageModal('cg');
    if (action === 'cg-history') return cgHistoryModal(index || 0);
    if (['preview-generated-cg', 'save-generated-cg', 'regenerate-cg', 'delete-generated-cg', 'download-generated-cg'].includes(action)) {
      const record = S.cgHistory.find(item => item.id === el.dataset.id);
      if (!record) throw new Error('找不到这条 CG 记录');
      if (action === 'preview-generated-cg') return cgRecordModal(record);
      if (action === 'save-generated-cg') return saveCgModal(record);
      if (action === 'regenerate-cg') return imageModal('cg', 0, { record });
      if (action === 'download-generated-cg') {
        const dataUrl = cgRecordImage(record);
        if (!dataUrl) throw new Error('该图片已删除');
        const blob = await (await fetch(dataUrl)).blob();
        return downloadBlob(blob, `gAlgame-CG-${record.id}.${blob.type.split('/')[1] || 'png'}`);
      }
      return confirmAction({
        title: '删除 CG 记录',
        message: record.assetId ? '将删除这条生成记录。已保存的图片可在素材库中继续使用。' : '将删除这条生成记录及其未入库图片。',
        confirmLabel: '删除记录',
        onConfirm: async () => {
          const cgHistory = S.cgHistory.filter(item => item.id !== record.id);
          await persist({ ...S, cgHistory });
          S.cgHistory = cgHistory;
          cgHistoryModal();
          render();
          toast('CG 记录已删除');
        }
      });
    }
    if (action === 'generate-portrait') return imageModal('portrait', index, { scope: el.dataset.scope || 'story' });
    if (action === 'jump-workflow-from-image-modal') {
      const form = modal.querySelector('#image-form');
      const wfId = form?.elements?.workflowId?.value || DEFAULT_IMAGE_WORKFLOW_ID;
      workflowReturnContext = { view, label: view === 'play' ? '返回舞台' : view === 'assets' ? '返回素材库' : '返回' };
      S.settings.activeImageWorkflowId = wfId;
      await save();
      modal.close();
      view = 'connections';
      connectionTab = 'image';
      render(true);
      return;
    }
    if (action === 'open-char-image-workflow' || action === 'open-char-tts-workflow') {
      const isTts = action === 'open-char-tts-workflow';
      const form = modal.querySelector('#character-form');
      const scope = el.dataset.scope || form?.dataset.scope || 'story';
      const idx = Number(el.dataset.index ?? form?.dataset.index ?? -1);
      const list = cardListForScope(scope);
      let target = idx >= 0 ? list[idx] : null;
      const charName = (form?.elements?.name?.value || target?.name || '').trim();
      if (!charName) {
        const errEl = form?.querySelector('.form-error');
        if (errEl) errEl.textContent = `请先填写角色姓名，再为其创建专属${isTts ? '语音' : '图片'}工作流`;
        form?.elements?.name?.focus();
        return;
      }
      if (!target) {
        target = validateCharacter({
          ...defaultCharacter,
          id: form?.dataset.charId || uid(),
          name: charName,
          age: Number(form?.elements?.age?.value || 21),
          subtitle: (form?.elements?.subtitle?.value || '').trim(),
          personality: (form?.elements?.personality?.value || '').trim(),
          appearance: (form?.elements?.appearance?.value || '').trim(),
          tags: (form?.elements?.tags?.value || '').trim(),
          voice: (form?.elements?.voice?.value || 'alloy').trim()
        });
        list.push(target);
        if (scope === 'library') {
          const current = openFolders.characters;
          if (current && S.libraryFolders.characters.some(f => f.id === current)) S.libraryLocations.characters[characterItemKey(target)] = current;
          else if (current?.startsWith('group:')) target.group = current.slice(6);
          else setLibraryFolder('characters', characterFolderKey(target));
        }
      }
      const prop = isTts ? 'ttsWorkflowId' : 'imageWorkflowId';
      const bindCallback = wfId => {
        setCardWorkflow(S, target, isTts ? 'tts' : 'image', wfId, scope === 'persona');
        if (form?.elements?.[prop]) form.elements[prop].value = wfId;
      };
      if (isTts) {
        await openDedicatedTtsWorkflow({
          targetId: target.id, gameMediaId: target.gameMediaId,
          targetName: charName,
          existingWorkflowId: form?.elements?.ttsWorkflowId?.value || target.ttsWorkflowId || '',
          legacyOverride: target.modelOverrides?.tts,
          defaultVoice: (form?.elements?.voice?.value || target.voice || '').trim(),
          returnView: view,
          returnLabel: view === 'characters' ? '返回角色库' : '返回角色',
          bindCallback
        });
      } else {
        await openDedicatedImageWorkflow({
          kind: 'character',
          targetId: target.id, gameMediaId: target.gameMediaId,
          targetName: charName,
          existingWorkflowId: form?.elements?.imageWorkflowId?.value || target.imageWorkflowId || '',
          legacyOverride: target.modelOverrides?.image,
          returnView: view,
          returnLabel: view === 'characters' ? '返回角色库' : '返回角色',
          bindCallback
        });
      }
      return;
    }
    if (action === 'unbind-char-image-workflow' || action === 'unbind-char-tts-workflow') {
      const isTts = action === 'unbind-char-tts-workflow';
      const prop = isTts ? 'ttsWorkflowId' : 'imageWorkflowId';
      const form = modal.querySelector('#character-form');
      const scope = form?.dataset.scope || 'story';
      const idx = Number(form?.dataset.index ?? -1);
      const list = cardListForScope(scope);
      const target = idx >= 0 ? list[idx] : null;
      if (form?.elements?.[prop]) form.elements[prop].value = '';
      if (target) setCardWorkflow(S, target, isTts ? 'tts' : 'image', null, scope === 'persona');
      const lbl = form?.querySelector(isTts ? '#char-tts-wf-status-label' : '#char-wf-status-label');
      if (lbl) lbl.textContent = isTts
        ? '当前跟随默认全局语音工作流；点击右侧按钮将在语音合成画布保存一条以该角色命名的专属语音流。'
        : '当前跟随全局默认图片工作流；点击右侧按钮将在图片工作流画布保存一条以该角色命名的专属工作流。';
      el.hidden = true;
      if (await save()) toast(`已恢复跟随默认全局${isTts ? '语音' : '图片'}工作流`);
      return;
    }
    if (action === 'refine-prompt') {
      const effectivePromptLlm = await resolveTurnLlm(null, { refreshStatus: true });
      if (!isLlmConfigured(effectivePromptLlm.config)) throw new Error('请先在模型与连接中配置叙事 AI，或启用 MCP 服务管理接手');
      const form = document.querySelector('#image-form');
      el.disabled = true;
      el.textContent = '正在整理剧情…';
      try {
        const r = await api('prompt', {
          config: effectivePromptLlm.config,
          useExternalMcp: false,
          messages: [
            {
              role: 'system',
              content: el.dataset.tags
                ? 'You write image generation prompts for SDXL. Output ONLY English comma-separated Danbooru-style tags, no prose or JSON. Retain every character identity tag exactly, add action, pose, emotion, setting, composition, lighting from the current story. No unsupported new characters. Avoid contradictory tags.'
                : 'Write ONLY an English visual novel CG prompt for the exact current narrative, preserving character reference identity. Describe the actual scene, actions, emotions and composition, not a generic portrait.'
            },
            {
              role: 'user',
              content: `${cgPrompt(S)}\nIDENTITY TAGS: ${S.characters.map(c => c.tags).join('; ')}\nRECENT: ${S.story.history.slice(-6).map(m => m.content).join('\n')}`
            }
          ],
          options: { maxTokens: 1000, temperature: 0.5 }
        });
        form.elements.prompt.value = r.text;
      } finally {
        el.disabled = false;
        el.innerHTML = `${I('edit')}<span>重新整理提示词</span>`;
      }
      return;
    }
    if (action === 'view-cg') {
      const g = S.gallery[index];
      if (!g) return;
      showModal(E(g.name || g.scene), `
        <img class="full-cg" src="${E(safeImage(g.data))}" alt="${E(g.name || g.scene)}" />
        <p>${E(g.scene)} · ${formatTime(g.at)}</p>
        <details><summary>查看生成提示词</summary><pre>${E(g.prompt)}</pre></details>
        <div class="inline-actions">
          ${button('download-cg', '下载 CG', 'download', 'quiet', `data-index="${index}"`)}
          ${button('delete-cg', '删除 CG', 'trash', 'quiet danger-text', `data-index="${index}"`)}
          ${button('cg-background', '设为场景背景', 'image', 'primary', `data-index="${index}"`)}
        </div>
      `, true);
      return;
    }
    if (action === 'download-cg') {
      const g = S.gallery[index];
      return downloadBlob(await (await fetch(g.data)).blob(), `gAlgame-CG-${g.id}.png`);
    }
    if (action === 'cg-background') {
      if (!isStoryActive()) throw new Error('当前舞台未载入剧本，请先开启一个故事后再应用背景');
      S.story.background = S.gallery[index].data;
      await save();
      view = 'play';
      modal.close();
      render(true);
      return;
    }
    if (action === 'toggle-stories-manage') {
      storiesManageMode = !storiesManageMode;
      if (!storiesManageMode) selectedStories.clear();
      render();
      return;
    }
    if (action === 'select-all-stories') {
      const keys = [
        ...(S.stories || []).map(s => `story:${s.id}`),
        ...Object.values(S.games || {}).filter(g => !g.manifest?.assetOnly && !g.storyRemoved).map(g => `game:${g.id}`)
      ];
      if (keys.length && keys.every(k => selectedStories.has(k))) selectedStories.clear();
      else keys.forEach(k => selectedStories.add(k));
      render();
      return;
    }
    if (action === 'delete-selected-stories') {
      if (!selectedStories.size) return;
      return confirmAction({
        secondConfirm: true,
        title: '删除所选故事',
        message: `确定将所选 ${selectedStories.size} 部故事从故事库删除吗？`,
        confirmLabel: '确认删除',
        onConfirm: async () => {
          for (const key of selectedStories) {
            if (key.startsWith('story:')) {
              const sid = key.slice(6);
              S.stories = (S.stories || []).filter(s => s.id !== sid);
              if (S.story.storyProjectId === sid) {
                stopAuto(); stopSpeech(); audioEngine.stopAll();
                S.story = emptyStory(activePlayerInfo());
              }
              if (editingStoryTarget?.kind === 'story' && editingStoryTarget.id === sid) editingStoryTarget = null;
            } else if (key.startsWith('game:')) {
              const gid = key.slice(5);
              const game = S.games?.[gid];
              if (game) {
                game.storyRemoved = true;
                if (S.story.gameId === gid) {
                  stopAuto(); stopSpeech(); sourceEffects?.pause(); audioEngine.stopAll();
                  S.story = emptyStory(activePlayerInfo());
                }
                if (editingStoryTarget?.kind === 'game' && editingStoryTarget.id === gid) editingStoryTarget = null;
              }
            }
          }
          selectedStories.clear();
          storiesManageMode = false;
          await save();
          render();
          toast('已删除所选故事');
        }
      });
    }
    if (action === 'story-start-fresh' || action === 'story-continue') {
      const kind = el.dataset.kind;
      const id = el.dataset.id;
      const fresh = action === 'story-start-fresh';
      if (!fresh) {
        const target = kind === 'story' ? { storyProjectId: id } : { gameId: id };
        const current = kind === 'story' ? S.story.storyProjectId === id : S.story.gameId === id;
        const latest = (!current || !isStoryActive()) && S.saves.find(slot => isResumeSlot(slot, target));
        if (latest) return await loadSaveRecord(latest.id);
      }
      const fromTree = fresh && editingStoryTarget?.tab === 'tree'
        && editingStoryTarget.id === id && editingStoryTarget.kind === kind;
      if (fromTree) {
        const source = kind === 'story' ? S.stories.find(item => item.id === id) : S.games?.[id];
        if (!source) throw new Error('找不到这条时间轴的故事');
        const target = stageTimelineSource(S, source, kind);
        const workflow = getActiveTimelineWorkflow(target, { kind, playerName: S.story.player?.name || '' });
        if (kind === 'story') return await launchCustomStory(target, { workflow });
        return await launchGameWorkflow(target, workflow);
      }
      if (kind === 'story') {
        const proj = (S.stories || []).find(s => s.id === id);
        if (!proj) throw new Error('找不到该故事');
        return await launchCustomStory(proj, { fresh });
      }
      const game = S.games?.[id];
      if (!game) throw new Error('找不到该作品包');
      if (fresh) {
        const workflow = game.timelineWorkflows?.find(item => item.id === game.activeTimelineWorkflowId);
        if (workflow && !workflow.isDefault && workflow.id !== DEFAULT_TIMELINE_WORKFLOW_ID) {
          return await launchGameWorkflow(game, workflow);
        }
        game.replay = startReplay(game);
        game.replayHistory = [];
        game.exploredNodeIds = [];
      }
      if (!fresh && S.story.gameId === game.id && isStoryActive()) {
        view = 'play';
        render(true);
        return;
      }
      return await displayGame(game);
    }

    if (action === 'story-edit') {
      editingStoryTarget = { kind: el.dataset.kind, id: el.dataset.id, tab: 'config', selectedNodeId: null, selectedEdge: null };
      view = 'stories';
      render(true);
      window.scrollTo({ top: 0, behavior: 'instant' });
      return;
    }
    if (action === 'story-editor-back') {
      editingStoryTarget = null;
      render(true);
      return;
    }
    if (action === 'story-editor-tab') {
      if (editingStoryTarget) {
        editingStoryTarget.tab = el.dataset.tab || 'config';
        editingStoryTarget.selectedEdge = null;
        render();
      }
      return;
    }
    if (action === 'story-tl-clear-selection') {
      activeTimelineCanvas?.setSelected?.('');
      activeTimelineCanvas?.setSelectedEdge?.('');
      selectTimelineItem();
      return;
    }
    if (action === 'story-tl-disconnect-edge') return await disconnectTimelineEdge(editingStoryTarget?.selectedEdge);
    if (action === 'timeline-directory') {
      const info = resolveCurrentTimelineData();
      if (info) timelineNodeDirectory(info.layout);
      return;
    }
    if (action === 'timeline-focus-node') {
      const info = resolveCurrentTimelineData();
      if (!info) return;
      const id = el.dataset.nodeId;
      if (!info.layout.items.some(item => item.id === id)) return;
      modal.close();
      editingStoryTarget.selectedNodeId = id;
      editingStoryTarget.selectedEdge = null;
      render();
      activeTimelineCanvas?.focusNode(id);
      return;
    }
    if (action === 'story-tl-new' || action === 'story-tl-duplicate') {
      const info = resolveCurrentTimelineData();
      if (!info) return;
      const baseTitle = info.isCustom ? info.obj.title : (info.obj.manifest?.title || '故事时间轴');
      const name = await promptTextModal({
        title: action === 'story-tl-duplicate' ? '复制当前时间轴工作流' : '新建时间轴工作流',
        label: '工作流名称',
        value: action === 'story-tl-duplicate' ? `${info.activeWf.name} 副本` : `${baseTitle} 分支方案`,
        confirmLabel: '创建'
      });
      if (!name) return;
      createTimelineWorkflow(info.obj, {
        kind: info.target.kind,
        name,
        fromWorkflow: action === 'story-tl-duplicate' ? info.activeWf : null,
        playerName: S.story.player?.name || ''
      });
      editingStoryTarget.selectedNodeId = null;
      editingStoryTarget.selectedEdge = null;
      await save();
      render();
      toast(`已切换到「${name}」`);
      return;
    }
    if (action === 'story-tl-rename') {
      const info = resolveCurrentTimelineData();
      if (!info) return;
      const name = await promptTextModal({
        title: '重命名时间轴工作流',
        label: '工作流名称',
        value: info.activeWf.name,
        confirmLabel: '保存'
      });
      if (!name) return;
      info.activeWf.name = name;
      await save();
      render();
      toast(`已重命名为「${name}」`);
      return;
    }
    if (action === 'story-tl-delete') {
      const info = resolveCurrentTimelineData();
      if (!info || info.activeWf.isDefault) return;
      return confirmAction({
        title: '删除时间轴',
        message: `确定删除「${info.activeWf.name}」并切回默认流程？当前游玩进度和存档会保留。`,
        confirmLabel: '删除时间轴',
        onConfirm: async () => {
          const data = resolveCurrentTimelineData();
          if (!data || data.obj.id !== info.obj.id || data.activeWf.id !== info.activeWf.id || data.activeWf.isDefault) {
            return toast('时间轴已变化，请重新选择', true);
          }
          retainPlayingWorkflow(S, data.obj, data.activeWf, data.target.kind);
          if (!deleteTimelineWorkflow(data.obj, data.activeWf.id, { kind: data.target.kind, playerName: S.story.player?.name || '' })) return;
          editingStoryTarget.selectedNodeId = null;
          editingStoryTarget.selectedEdge = null;
          const saved = await save();
          render();
          if (saved) toast('已删除自定义时间轴工作流并切回默认流程');
        }
      });
    }
    if (action === 'story-timeline-reset-default') {
      timelinePresetMenuOpen = false;
      const info = resolveCurrentTimelineData();
      if (!info) return;
      retainPlayingWorkflow(S, info.obj, info.activeWf, info.target.kind);
      resetTimelineWorkflowToDefault(info.obj, info.activeWf, { kind: info.target.kind, playerName: S.story.player?.name || '' });
      editingStoryTarget.selectedNodeId = info.activeWf.entryNodeId;
      editingStoryTarget.selectedEdge = null;
      await save();
      render();
      toast('已恢复默认流程预设');
      return;
    }
    if (action === 'story-tree-select') {
      if (editingStoryTarget) {
        editingStoryTarget.selectedNodeId = el.dataset.nodeId || '';
        render();
      }
      return;
    }
    if (action === 'download-workflow-error-zip') {
      const payload = pendingConflictReportPayload;
      if (!payload) return;
      const pkg = await buildWorkflowErrorLogZip(payload);
      const res = await saveBlobWithLocationPicker(pkg.blob, pkg.filename, {
        description: 'ZIP 报错日志包',
        mime: 'application/zip',
        extensions: ['.zip'],
        fallbackDownload: downloadBlob
      });
      if (res.saved) {
        toast(`已保存报错日志包「${res.name}」`);
        if (modal.open) modal.close();
      } else if (res.cancelled) {
        toast('已取消保存');
      }
      return;
    }
    if (action === 'story-timeline-toggle-presets') {
      timelinePresetMenuOpen = !timelinePresetMenuOpen;
      render();
      return;
    }
    if (action === 'story-timeline-save-preset') {
      timelinePresetMenuOpen = false;
      const info = resolveCurrentTimelineData();
      if (!info) return;
      const baseTitle = info.isCustom ? info.obj.title : (info.obj.manifest?.title || '故事时间轴');
      const name = await promptTextModal({
        title: '保存时间轴预设',
        label: '自定义预设名称',
        value: `${baseTitle} 预设`,
        confirmLabel: '保存预设'
      });
      if (!name) return;
      S.settings.timelinePresets = Array.isArray(S.settings.timelinePresets) ? S.settings.timelinePresets : [];
      S.settings.timelinePresets.unshift(createCustomTimelinePreset({
        name,
        kind: info.target.kind,
        defaultBadgeColor: info.activeWf.defaultBadgeColor || '',
        removedCanonNodeIds: info.activeWf.removedCanonNodeIds,
        nodes: info.activeWf.nodes || [],
        entryNodeId: info.activeWf.entryNodeId || '',
        timelineLayout: info.activeWf.timelineLayout || info.obj.timelineLayout || null
      }));
      await save();
      render();
      toast(`已保存时间轴预设「${name}」`);
      return;
    }
    if (action === 'story-timeline-apply-preset') {
      timelinePresetMenuOpen = false;
      const info = resolveCurrentTimelineData();
      const preset = (S.settings.timelinePresets || []).find(p => p.id === el.dataset.presetId);
      if (!info || !preset) return;
      retainPlayingWorkflow(S, info.obj, info.activeWf, info.target.kind);
      applyCustomTimelinePresetToWorkflow(info.activeWf, preset);
      if (info.isCustom) syncActiveTimelineToStoryProject(info.obj, info.activeWf);
      else if (preset.timelineLayout) info.obj.timelineLayout = clone(preset.timelineLayout);
      editingStoryTarget.selectedNodeId = info.activeWf.entryNodeId;
      editingStoryTarget.selectedEdge = null;
      await save();
      render();
      toast(`已应用时间轴预设「${preset.name}」`);
      return;
    }
    if (action === 'story-timeline-delete-preset') {
      event.stopPropagation();
      S.settings.timelinePresets = (S.settings.timelinePresets || []).filter(p => p.id !== el.dataset.presetId);
      await save();
      render();
      toast('已删除时间轴预设');
      return;
    }
    if (action === 'story-tree-quick-add' || action === 'story-add-node' || action === 'story-add-branch') {
      event.stopPropagation();
      const info = resolveCurrentTimelineData();
      if (!info) return;
      const parentId = el.dataset.nodeId || info.selectedId || info.activeWf.entryNodeId;
      const asChoice = action === 'story-add-branch';
      const parentNode = (info.activeWf.nodes || []).find(n => n.id === parentId);
      const added = addStoryChildNode(info.activeWf, parentId, {
        asChoice: asChoice || Boolean(parentNode?.choices?.length),
        choiceText: asChoice ? `分支 ${(parentNode?.choices?.length || 0) + 1}` : ''
      });
      if (added) {
        if (info.isCustom) syncActiveTimelineToStoryProject(info.obj, info.activeWf);
        editingStoryTarget.selectedNodeId = added.id;
        editingStoryTarget.selectedEdge = null;
        await save();
        render();
        toast(asChoice ? '已新增分支选项与目标节点' : '已添加后续剧情节点');
      }
      return;
    }
    if (action === 'play-timeline-node') {
      const info = resolveCurrentTimelineData();
      if (!info) return;
      if (info.isCustom) return await launchCustomStory(info.obj, { workflow: info.activeWf, startNodeId: el.dataset.nodeId });
      return await launchGameWorkflow(info.obj, info.activeWf, el.dataset.nodeId);
    }
    if (action === 'story-delete-node') return await deleteTimelineNode(el.dataset.nodeId);
    if (action === 'story-delete-choice') {
      const info = resolveCurrentTimelineData();
      if (!info) return;
      const node = (info.activeWf.nodes || []).find(n => n.id === el.dataset.nodeId);
      const ci = Number(el.dataset.choiceIndex);
      if (node?.choices?.[ci]) {
        node.choices.splice(ci, 1);
        if (info.isCustom) syncActiveTimelineToStoryProject(info.obj, info.activeWf);
        await save();
        render();
        toast('已移除分支选项');
      }
      return;
    }
    if (action === 'upload-story-cover' || action === 'pick-story-cover' || action === 'clear-story-cover') {
      const target = findEditingStoryObj();
      if (!target) return;
      const setCover = async (val) => {
        if (target.kind === 'story') target.proj.cover = val;
        else target.game.manifest = { ...target.game.manifest, cover: val };
        await save();
        render();
      };
      if (action === 'clear-story-cover') return await setCover('');
      if (action === 'upload-story-cover') {
        const img = await imageFile();
        if (!img) return;
        await setCover(img.data);
        toast('已更新故事封面');
        return;
      }
      return pickCoverFromAssetsModal(async val => {
        await setCover(val);
        toast('已从素材库应用故事封面');
      });
    }
    if (action === 'upload-modal-story-cover' || action === 'clear-modal-story-cover') {
      const form = modal.querySelector('#new-story-form');
      if (!form) return;
      const val = action === 'upload-modal-story-cover' ? (await imageFile())?.data : '';
      if (action === 'upload-modal-story-cover' && !val) return;
      form.elements.cover.value = val;
      const preview = form.querySelector('.story-cover-preview');
      if (preview) preview.innerHTML = renderCoverBox(val, form.elements.title?.value || '新故事');
      const clr = form.querySelector('[data-action="clear-modal-story-cover"]');
      if (clr) clr.hidden = !val;
      return;
    }
    if (action === 'add-story-ending') return worldEndingModal(-1);
    if (action === 'edit-story-ending') return worldEndingModal(index);
    if (action === 'delete-story-ending') {
      const { endings } = getEditingStoryFlagsAndEndings();
      endings.splice(index, 1);
      syncEditedStoryRulesToActiveWorld();
      await save();
      render();
      toast('结局规则已删除');
      return;
    }
    if (action === 'delete-story-flag') {
      const flag = el.dataset.flag;
      const label = storyFlagLabel(flag);
      const { flags, aiFlags, endings } = getEditingStoryFlagsAndEndings();
      const usedBy = endings.find(e => (e.conditions || []).some(c => c.flag === flag));
      if (usedBy) throw new Error(`数值「${label}」正被结局「${usedBy.title}」使用`);
      delete flags[flag];
      if (aiFlags) delete aiFlags[flag];
      syncEditedStoryRulesToActiveWorld();
      await save();
      render();
      toast(`已删除数值「${label}」`);
      return;
    }

    if (action === 'toggle-characters-manage') {
      charactersManageMode = !charactersManageMode;
      if (!charactersManageMode) {
        selectedCharacterIds.clear();
        selectedCharPackIds.clear();
      }
      render();
      return;
    }
    if (action === 'character-filter-scope') {
      characterPanel = el.dataset.panel === 'stage' ? 'stage' : 'library';
      openFolders.characters = el.dataset.folder || null;
      selectedCharacterIds.clear();
      selectedCharPackIds.clear();
      render();
      return;
    }
    if (action === 'select-all-char-packs') {
      const ids = libraryFolders('characters').map(f => f.id);
      if (ids.length && ids.every(id => selectedCharPackIds.has(id))) selectedCharPackIds.clear();
      else ids.forEach(id => selectedCharPackIds.add(id));
      render();
      return;
    }
    if (action === 'delete-selected-char-packs') {
      if (!selectedCharPackIds.size) return;
      return confirmAction({
        secondConfirm: true,
        title: '删除所选角色包',
        message: `确定删除所选 ${selectedCharPackIds.size} 个角色包及其中包含的所有角色库卡片吗？舞台与已导入作品包不受影响。`,
        confirmLabel: '确认删除',
        onConfirm: async () => {
          const targets = new Set(selectedCharPackIds);
          const removeKeys = new Set(
            S.characterLibrary.filter(c => targets.has(characterFolderId(c))).map(characterItemKey)
          );
          for (const k of removeKeys) delete S.libraryLocations.characters[k];
          S.characterLibrary = S.characterLibrary.filter(c => !targets.has(characterFolderId(c)));
          S.libraryFolders.characters = S.libraryFolders.characters.filter(f => !targets.has(f.id));
          if (openFolders.characters && targets.has(openFolders.characters)) setLibraryFolder('characters');
          selectedCharPackIds.clear();
          charactersManageMode = false;
          await save();
          render();
          toast('已删除所选角色包');
        }
      });
    }
    if (action === 'select-all-characters') {
      const isStage = characterPanel === 'stage';
      const activeList = isStage ? S.characters : S.characterLibrary;
      const filterId = openFolders.characters;
      const keys = activeList
        .filter(c => isStage || !filterId || characterFolderId(c) === filterId)
        .map(characterItemKey);
      if (keys.length && keys.every(k => selectedCharacterIds.has(k))) selectedCharacterIds.clear();
      else keys.forEach(k => selectedCharacterIds.add(k));
      render();
      return;
    }
    if (action === 'move-selected-characters') {
      if (!selectedCharacterIds.size) return;
      return libraryMoveModal('characters', [...selectedCharacterIds]);
    }
    if (action === 'delete-selected-characters') {
      if (!selectedCharacterIds.size) return;
      const isStage = characterPanel === 'stage';
      return confirmAction({
        secondConfirm: true,
        title: '删除所选角色',
        message: `确定删除所选 ${selectedCharacterIds.size} 位角色吗？`,
        confirmLabel: '确认删除',
        onConfirm: async () => {
          if (isStage) {
            const kept = S.characters.filter(c => !selectedCharacterIds.has(characterItemKey(c)));
            S.characters = kept;
            await syncLibraryStage();
          } else {
            for (const key of selectedCharacterIds) delete S.libraryLocations.characters[key];
            S.characterLibrary = S.characterLibrary.filter(c => !selectedCharacterIds.has(characterItemKey(c)));
          }
          selectedCharacterIds.clear();
          charactersManageMode = false;
          await save();
          render();
          toast('已删除所选角色');
        }
      });
    }
    if (action === 'open-char-direct-chat') {
      const scope = el.dataset.scope || 'library';
      if ((speechPlayback || voiceSettings(resolveChattingCharacter()?.char)).stopOnChatChange) stopSpeech();
      chattingCharRef = { scope, index };
      view = 'characters';
      render(true);
      window.scrollTo({ top: 0, behavior: 'instant' });
      const box = root.querySelector('#char-chat-messages');
      if (box) box.scrollTop = box.scrollHeight;
      return;
    }
    if (action === 'close-char-direct-chat') {
      directChatController?.abort();
      directChatBusy = false;
      if ((speechPlayback || voiceSettings(resolveChattingCharacter()?.char)).stopOnChatChange) stopSpeech();
      chattingCharRef = null;
      render(true);
      return;
    }
    if (action === 'cycle-char-direct-greeting') {
      const resolved = resolveChattingCharacter();
      if (!resolved) return;
      const { char: c } = resolved;
      const greetings = [c.first_mes, ...(c.alternate_greetings || [])].filter(g => typeof g === 'string' && g.trim());
      if (greetings.length < 2) return;
      const nextIdx = ((c.directChat?.greetingIndex || 0) + 1) % greetings.length;
      const fakeState = { story: { player: activePlayerInfo(), line: { speaker: c.name, mood: '' } }, characters: [c] };
      c.directChat = {
        greetingIndex: nextIdx,
        messages: [{ role: 'assistant', text: renderAuthoredDialogue(greetings[nextIdx], fakeState, c), mood: '初见', at: new Date().toISOString() }]
      };
      await save();
      render();
      return;
    }
    if (action === 'clear-char-direct-chat') {
      const resolved = resolveChattingCharacter();
      if (!resolved) return;
      resolved.char.directChat = { messages: [], greetingIndex: resolved.char.directChat?.greetingIndex || 0 };
      await save();
      render();
      toast('已清空对话记录');
      return;
    }
    if (action === 'speak-direct-chat') {
      const resolved = resolveChattingCharacter();
      if (!resolved) return;
      return await speak(el.dataset.text || '', { character: resolved.char });
    }

    if (action === 'assets-new') return customAssetPackModal();
    if (action === 'assets-import') return openAssetImportChooserModal();
    if (action === 'assets-import-portrait') return importPortrait();
    if (action === 'assets-import-image') {
      modal.close();
      const img = await imageFile();
      if (!img) return;
      S.assets.push(img);
      assignNewAsset('asset', img);
      await save();
      render();
      toast(`已导入图片「${img.name}」`);
      return;
    }
    if (action === 'assets-import-audio') {
      modal.close();
      const a = await audioFile();
      if (!a) return;
      S.audioAssets ||= [];
      S.audioAssets.unshift(a);
      assignNewAsset('audio', a);
      await save();
      render();
      toast(`已导入音频「${a.name}」`);
      return;
    }
    if (action === 'toggle-assets-manage') {
      assetsManageMode = !assetsManageMode;
      if (!assetsManageMode) {
        librarySelection.clear();
        selectedAssetPackIds.clear();
      }
      render();
      return;
    }
    if (action === 'select-all-asset-packs') {
      const entries = collectNormalizedAssets(S, libraryRows());
      const packIds = listAssetPacks(S, entries).map(p => p.id);
      if (packIds.length && packIds.every(id => selectedAssetPackIds.has(id))) selectedAssetPackIds.clear();
      else packIds.forEach(id => selectedAssetPackIds.add(id));
      render();
      return;
    }
    if (action === 'delete-selected-assets') {
      if (!librarySelection.size) return;
      const customKeys = [...librarySelection].filter(k => /^(?:asset|cg|audio):/.test(k));
      const gameOnlyCount = librarySelection.size - customKeys.length;
      if (!customKeys.length) {
        throw new Error('作品包内嵌原始素材不支持单项删除；若需清理整个作品请回到「素材库」顶层删除该素材包，或使用「移动到分类」进行整理');
      }
      return confirmAction({
        secondConfirm: true,
        title: '删除所选素材',
        message: `确定删除所选 ${customKeys.length} 项自定义素材吗？${gameOnlyCount ? `（其余 ${gameOnlyCount} 项作品内嵌资源将被保留）` : ''}`,
        confirmLabel: '确认删除',
        onConfirm: async () => {
          const rmSet = new Set(customKeys);
          S.assets = (S.assets || []).filter(a => !rmSet.has(`asset:${a.id}`));
          S.gallery = (S.gallery || []).filter(g => !rmSet.has(`cg:${g.id}`));
          S.audioAssets = (S.audioAssets || []).filter(au => {
            if (rmSet.has(`audio:${au.id}`)) {
              if (S.settings.audio?.bgmId === au.id) S.settings.audio.bgmId = '';
              return false;
            }
            return true;
          });
          for (const k of rmSet) {
            delete S.libraryLocations.assets[k];
            librarySelection.delete(k);
          }
          await save();
          render();
          toast(`已删除 ${customKeys.length} 项素材`);
        }
      });
    }
    if (action === 'asset-open-pack') {
      assetNav = { packId: el.dataset.packId || '', category: '', folderId: '' };
      librarySelection.clear();
      gameMediaPages = { image: 0, audio: 0, cg: 0, other: 0 };
      render();
      window.scrollTo({ top: 0, behavior: 'instant' });
      return;
    }
    if (action === 'edit-asset-pack') return assetPackEditModal(el.dataset.packId);
    if (action === 'asset-crumb') {
      if (assetNav.packId !== el.dataset.packId) librarySelection.clear();
      assetNav = { packId: el.dataset.packId || '', category: el.dataset.category || '', folderId: el.dataset.folderId || '' };
      gameMediaPages = { image: 0, audio: 0, cg: 0, other: 0 };
      render();
      return;
    }
    if (action === 'asset-open-category') {
      assetNav = { packId: assetNav.packId, category: el.dataset.category || 'custom', folderId: '' };
      gameMediaPages = { image: 0, audio: 0, cg: 0, other: 0 };
      render();
      return;
    }
    if (action === 'asset-open-folder') {
      assetNav = { ...assetNav, folderId: el.dataset.folderId || '' };
      gameMediaPages = { image: 0, audio: 0, cg: 0, other: 0 };
      render();
      return;
    }
    if (action === 'create-asset-subfolder') return assetSubfolderModal();
    if (action === 'rename-asset-category') return assetCategoryRenameModal(el.dataset.category);
    if (action === 'rename-asset-subfolder') return assetSubfolderModal(el.dataset.folderId);
    if (action === 'delete-asset-subfolder') {
      const folderId = el.dataset.folderId;
      if (!folderId) return;
      return confirmAction({
        title: '删除子分类',
        message: '将移除该分类及其下属空子目录，分类内的素材保留并回到所属大类。',
        confirmLabel: '确认删除',
        onConfirm: async () => {
          deleteAssetTreeFolder(S, folderId);
          const entries = collectNormalizedAssets(S, libraryRows());
          if (assetNav.folderId && !getAllFoldersInPack(S, entries, assetNav.packId, assetNav.category).some(f => f.id === assetNav.folderId)) {
            assetNav.folderId = '';
          }
          await save();
          render();
          toast('已删除子分类');
        }
      });
    }
    if (action === 'move-asset-tree-items') return moveAssetTreeModal();
    if (action === 'upload-pack-cover' || action === 'clear-pack-cover') {
      const form = modal.querySelector('#asset-pack-edit-form');
      if (!form) return;
      const val = action === 'upload-pack-cover' ? (await imageFile())?.data : '';
      if (action === 'upload-pack-cover' && !val) return;
      form.elements.cover.value = val;
      if (form.elements.coverCleared) form.elements.coverCleared.value = action === 'clear-pack-cover' ? '1' : '0';
      const preview = form.querySelector('.story-cover-preview');
      if (preview) preview.innerHTML = renderCoverBox(val, form.elements.name?.value || '素材包');
      const clearBtn = form.querySelector('[data-action="clear-pack-cover"]');
      if (clearBtn) clearBtn.hidden = !val;
      return;
    }
    if (action === 'import-plugin-direct') {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.zip,.json';
      input.onchange = async () => {
        const file = input.files?.[0];
        if (!file) return;
        try {
          const result = await importStoryFiles([file], { log: () => {} });
          if (result?.type !== 'plugin') throw new Error('请选择有效的 gAlgame 插件包 (.zip / .json)');
          await installPlugin(result.plugin, 'plugins');
        } catch (err) {
          toast(err.message || '导入插件失败', true);
        } finally {
          releaseImportZip(file);
        }
      };
      input.click();
      return;
    }
    if (action === 'toggle-plugins-manage') {
      pluginsManageMode = !pluginsManageMode;
      if (!pluginsManageMode) selectedPluginIds.clear();
      render();
      return;
    }
    if (action === 'select-all-plugins') {
      const ids = (S.plugins || []).map(p => p.id);
      if (ids.length && ids.every(id => selectedPluginIds.has(id))) selectedPluginIds.clear();
      else ids.forEach(id => selectedPluginIds.add(id));
      render();
      return;
    }
    if (action === 'delete-selected-plugins') {
      if (!selectedPluginIds.size) return;
      for (const p of S.plugins || []) {
        if (selectedPluginIds.has(p.id)) markPluginUninstalled(p);
      }
      S.plugins = (S.plugins || []).filter(p => !selectedPluginIds.has(p.id));
      selectedPluginIds.clear();
      pluginsManageMode = false;
      await save();
      render();
      toast('已卸载所选插件');
      return;
    }
    if (action === 'import-save-direct') {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.json';
      input.onchange = async () => {
        const file = input.files?.[0];
        if (!file) return;
        try {
          const result = await importStoryFiles([file], { log: () => {} });
          if (result?.type !== 'save') throw new Error('请选择有效的 gAlgame 存档文件 (.json)');
          const rawSnapshot = { ...result.save, id: uid(), kind: 'import', label: result.save.label || '导入存档' };
          const snapshot = prepareImportedSave(rawSnapshot);
          await replaceSaves(saves => addSave(saves, snapshot));
          saveFilter = 'all';
          savePackageFilter = '';
          render();
          toast('存档已导入至存档库');
        } catch (err) {
          toast(err.message || '导入存档失败', true);
        }
      };
      input.click();
      return;
    }
    if (action === 'toggle-personas-manage') {
      personasManageMode = !personasManageMode;
      if (!personasManageMode) selectedPersonaIds.clear();
      render();
      return;
    }
    if (action === 'select-all-personas') {
      const ids = (S.userCards || []).map(u => u.id);
      if (ids.length && ids.every(id => selectedPersonaIds.has(id))) selectedPersonaIds.clear();
      else ids.forEach(id => selectedPersonaIds.add(id));
      render();
      return;
    }
    if (action === 'delete-selected-personas') {
      if (!selectedPersonaIds.size) return;
      return confirmAction({
        secondConfirm: true,
        title: '删除所选用户卡',
        message: `确定删除所选 ${selectedPersonaIds.size} 张用户卡吗？`,
        confirmLabel: '确认删除',
        onConfirm: async () => {
          S.userCards = (S.userCards || []).filter(u => !selectedPersonaIds.has(u.id));
          if (selectedPersonaIds.has(S.activeUserCardId)) S.activeUserCardId = S.userCards[0]?.id || '';
          selectedPersonaIds.clear();
          personasManageMode = false;
          await save();
          render();
          toast('已删除所选用户卡');
        }
      });
    }

    if (action === 'help') {
      const localAddress = localWebAddress();
      return showModal('欢迎来到 gAlgame', `
        <div class="help-content">
          ${localAddress ? `<p>本机地址 <code>${E(localAddress)}</code></p>` : ''}
          <h3>从相遇开始</h3>
          <p>直接点击分支选项、点按对话框，或输入你的行动即可推进当前故事。开启自动模式后系统会定时继续推进，抵达结局后自动停止。</p>
          <h3>编织自己的世界</h3>
          <p>在「角色库」「世界书」与「故事库」中按条目自由编写人物、世界观势力、故事数值、可视化时间轴与结局条件，均支持文件备份导出与导入。</p>
          <h3>让 AI 接过画笔与声音</h3>
          <p>在「模型与连接」填写服务地址、模型 ID 与密钥，保存后切至「真实 API」模式。对话、图像（OpenAI / Gemini / SD WebUI）与语音（本地语音 / OpenAI / ElevenLabs / GPT-SoVITS）彼此独立配置。</p>
          <h3>本地数据与隐私</h3>
          ${isDesktop ? `<p>个人资料与存档位于安装目录的 data 文件夹，AI 连接位于 config/config.json。请退出后备份。加密密钥仅当前 Windows 账户可用。</p>
          <div class="inline-actions"><button type="button" class="btn quiet compact" data-folder="data">打开数据目录</button><button type="button" class="btn quiet compact" data-folder="config">打开配置目录</button></div>` : '<p>故事、素材与存档保存在当前设备。导出作品时不包含模型密钥。</p>'}
          <h3>快捷操作</h3>
          <p><code>Enter</code> 发送回应；<code>Space</code> / <code>→</code> 完成打字或推进剧情；数字键 <code>1–4</code> 快速选择分支；<code>F</code> 切换全屏舞台；<code>H</code> 打开回看；<code>Ctrl/Cmd + S</code> 快速存档；<code>Esc</code> 关闭弹窗或退出全屏。</p>
        </div>
      `, true);
    }
    for (const p of (S.plugins || [])) {
      if (p.enabled === false || !p.entryModule) continue;
      const runtime = pluginRuntimes.get(p.id) || await getPluginRuntime(p.id);
      if (await runtime.handleAction?.(action, el)) return;
    }
  } catch (error) {
    toast(error.message || '操作失败，请重试', true);
  }
});

// Android can emit input at touchstart, before deciding that the gesture
// scrolls the editor. Commit a tap on release or follow a horizontal drag.
let themeTouch;
document.addEventListener('pointerdown', event => {
  if (event.pointerType !== 'touch' || !event.isPrimary) return;
  const slider = event.target.closest('input[type="range"][data-theme]');
  themeTouch = slider && {
    slider, id: event.pointerId, x: event.clientX, y: event.clientY,
    original: slider.value, pending: null, axis: ''
  };
}, { passive: true });

document.addEventListener('pointermove', event => {
  if (!themeTouch || themeTouch.id !== event.pointerId || themeTouch.axis) return;
  const dx = Math.abs(event.clientX - themeTouch.x);
  const dy = Math.abs(event.clientY - themeTouch.y);
  if (Math.max(dx, dy) >= 6) themeTouch.axis = dx > dy ? 'x' : 'y';
}, { passive: true });

function finishThemeTouch(event) {
  if (themeTouch?.id !== event.pointerId) return;
  const { slider, original, pending, axis } = themeTouch;
  themeTouch = null;
  if (!slider.isConnected) return;
  const next = event.type === 'pointercancel' || axis === 'y' ? original : pending;
  if (next !== null && next !== slider.value) {
    slider.value = next;
    slider.dispatchEvent(new Event('input', { bubbles: true }));
  }
}
document.addEventListener('pointerup', finishThemeTouch);
document.addEventListener('pointercancel', finishThemeTouch);

document.addEventListener('input', event => {
  const el = event.target;
  if (el.dataset.theme) {
    if (themeTouch?.slider === el) {
      if (themeTouch.axis !== 'x') {
        themeTouch.pending = el.value;
        el.value = themeTouch.original;
        return;
      }
      themeTouch.pending = null;
    }
    const k = el.dataset.theme;
    S.theme[k] = el.type === 'range' ? Number(el.value) : el.value;
    S.theme.name = '自定义';
    applyTheme();
    const out = document.querySelector(`#theme-${k}`);
    if (out) out.textContent = `${el.value} ${el.dataset.unit}`;
    if (k === 'opacity') {
      document.querySelectorAll('[data-theme="opacity"]').forEach(inp => { if (inp !== el) inp.value = String(el.value); });
      document.querySelectorAll('.dialogue-opacity-val').forEach(o => { o.textContent = `${el.value}%`; });
    }
    if (el.type === 'color') {
      const code = el.closest('.color-input')?.querySelector('code');
      if (code) code.textContent = el.value;
    }
    const labelSpan = document.querySelector('.theme-editor .section-label span');
    if (labelSpan) labelSpan.textContent = S.theme.name;
    document.querySelectorAll('.preset-dot.selected').forEach(d => { d.classList.remove('selected'); d.innerHTML = ''; });
  }
  if (el.hasAttribute('data-stage-auto-voice')) {
    const { workflow } = resolveTtsWorkflowForTask(S.settings, { character: stageVoiceCharacter() });
    const output = ttsPlaybackOutput(workflow) || ttsPlaybackOutput(resolveTtsWorkflowForTask(S.settings).workflow);
    if (output) {
      output.data.playback = { ...structuredClone(ttsPlaybackForWorkflow(S.settings, workflow)), autoVoice: el.checked };
      void save();
    }
    return;
  }
  if (el.dataset.setting) {
    const k = el.dataset.setting;
    S.settings[k] = el.type === 'checkbox' ? el.checked : Number(el.value);
    if (k === 'allowAiDynamicRules') {
      toast(S.settings[k] ? '已开启 AI 动态新增数值与结局条件' : '已关闭 AI 动态新增数值与结局条件');
    }
    save();
  }
  if (el.dataset.renderSetting) {
    const k = el.dataset.renderSetting;
    S.settings.render = { ...DEFAULT_RENDER_SETTINGS, ...(S.settings.render || {}), [k]: el.checked };
    save();
    if (view === 'play') updatePlayStageInPlace();
  }
  if (el.hasAttribute('data-char-color-native')) {
    const form = el.closest('#character-form');
    const clean = sanitizeNameColor(el.value);
    if (form) {
      if (form.elements.nameColor) form.elements.nameColor.value = clean;
      const dot = form.querySelector('.char-color-dot-btn');
      if (dot) dot.style.setProperty('--char-dot-color', clean || 'var(--accent)');
      for (const sw of form.querySelectorAll('.char-color-swatch')) {
        sw.classList.toggle('is-selected', Boolean(clean) && sw.dataset.color === clean);
      }
    }
    return;
  }
  if (el.dataset.audioSetting && el.type === 'range') {
    const k = el.dataset.audioSetting;
    S.settings.audio = { ...DEFAULT_AUDIO_SETTINGS, ...(S.settings.audio || {}) };
    S.settings.audio[k] = Number(el.value);
    const out = k === 'bgmVolume' ? document.querySelector('#bgm-vol-output') : null;
    if (out) out.textContent = `${Math.round(Number(el.value) * 100)}%`;
    syncStageAudio();
    save();
  }
});

async function ensureCustomFace() {
  if (customFace) return;
  const record = customFont;
  if (!record) throw new Error('请先导入字体文件');
  const face = await loadCustomFace(record.blob);
  if (record !== customFont) throw new Error('自定义字体已更改，请重新选择');
  if (!customFace) {
    customFace = face;
    document.fonts.add(face);
  }
}

document.addEventListener('change', async event => {
  const el = event.target;
  if (el.dataset.theme) {
    if (el.dataset.theme === 'textSpeed') previewThemeTyping(root, S.theme);
    await saveAfterStagePaint();
    return;
  }
  if (el.name === 'activeDialoguePreset' && view === 'connections') {
    S.settings.activeDialoguePresetId = el.value;
    await save();
    render();
    return;
  }
  if (el.dataset.dialogueRule) {
    const preset = activeDialoguePreset(S.settings, { edit: true });
    const rule = ruleOrder(preset).find(item => item.identifier === el.dataset.dialogueRule);
    if (rule) { rule.enabled = el.checked; await save(); }
    return;
  }
  if (el.form?.id === 'cg-save-form' && el.name === 'packId') {
    const destination = el.form.elements.destination;
    const entries = collectNormalizedAssets(S, libraryRows());
    destination.replaceChildren(...cgDestinations(el.value, entries).map(([id, name]) => new Option(name, id)));
    return;
  }
  if (el.dataset.badgeColorInput?.startsWith('timeline-') && editingStoryTarget?.tab === 'tree') {
    await applyTimelineBadgeColor(el.dataset.badgeColorInput, sanitizeHexColor(el.value), el.closest('.rf-color-picker-row'));
    return;
  }
  if (el.dataset.saveChoice) {
    if (el.checked) selectedSaves.add(el.dataset.saveChoice);
    else selectedSaves.delete(el.dataset.saveChoice);
    const remove = root.querySelector('[data-action="delete-selected-saves"]');
    if (remove) {
      remove.disabled = !selectedSaves.size;
      remove.querySelector('span').textContent = `删除所选 (${selectedSaves.size})`;
    }
    return;
  }
  if (el.dataset.selectStory) {
    if (el.checked) selectedStories.add(el.dataset.selectStory);
    else selectedStories.delete(el.dataset.selectStory);
    const btn = root.querySelector('[data-action="delete-selected-stories"]');
    if (btn) btn.disabled = !selectedStories.size;
    const cnt = root.querySelector('.manage-toolbar > span');
    if (cnt) cnt.textContent = `已选择 ${selectedStories.size} 项`;
    return;
  }
  if (el.dataset.selectCharPack) {
    if (el.checked) selectedCharPackIds.add(el.dataset.selectCharPack);
    else selectedCharPackIds.delete(el.dataset.selectCharPack);
    el.closest('.char-pack-card')?.classList.toggle('is-active', el.checked);
    const delBtn = root.querySelector('[data-action="delete-selected-char-packs"]');
    if (delBtn) delBtn.disabled = !selectedCharPackIds.size;
    const cnt = root.querySelector('.manage-toolbar > span');
    if (cnt) cnt.textContent = `已选择 ${selectedCharPackIds.size} 个角色包`;
    return;
  }
  if (el.dataset.selectCharacter) {
    if (el.checked) selectedCharacterIds.add(el.dataset.selectCharacter);
    else selectedCharacterIds.delete(el.dataset.selectCharacter);
    const moveBtn = root.querySelector('[data-action="move-selected-characters"]');
    const delBtn = root.querySelector('[data-action="delete-selected-characters"]');
    if (moveBtn) moveBtn.disabled = !selectedCharacterIds.size;
    if (delBtn) delBtn.disabled = !selectedCharacterIds.size;
    const cnt = root.querySelector('.manage-toolbar > span');
    if (cnt) cnt.textContent = `已选择 ${selectedCharacterIds.size} 位角色`;
    return;
  }
  if (el.dataset.selectWorld) {
    if (el.checked) selectedWorldIds.add(el.dataset.selectWorld);
    else selectedWorldIds.delete(el.dataset.selectWorld);
    const delBtn = root.querySelector('[data-action="delete-selected-worlds"]');
    if (delBtn) delBtn.disabled = !selectedWorldIds.size;
    const cnt = root.querySelector('.manage-toolbar > span');
    if (cnt) cnt.textContent = `已选择 ${selectedWorldIds.size} 本世界书`;
    return;
  }
  if (el.dataset.selectPlugin) {
    if (el.checked) selectedPluginIds.add(el.dataset.selectPlugin);
    else selectedPluginIds.delete(el.dataset.selectPlugin);
    el.closest('.plugin-card')?.classList.toggle('is-selected', el.checked);
    const delBtn = root.querySelector('[data-action="delete-selected-plugins"]');
    if (delBtn) delBtn.disabled = !selectedPluginIds.size;
    const cnt = root.querySelector('.manage-toolbar > span');
    if (cnt) cnt.textContent = `已选择 ${selectedPluginIds.size} 项`;
    return;
  }
  if (el.dataset.selectPersona) {
    if (el.checked) selectedPersonaIds.add(el.dataset.selectPersona);
    else selectedPersonaIds.delete(el.dataset.selectPersona);
    const delBtn = root.querySelector('[data-action="delete-selected-personas"]');
    if (delBtn) delBtn.disabled = !selectedPersonaIds.size;
    const cnt = root.querySelector('.manage-toolbar > span');
    if (cnt) cnt.textContent = `已选择 ${selectedPersonaIds.size} 张用户卡`;
    return;
  }
  if (el.name === 'savePackageFilter') {
    savePackageFilter = el.value;
    selectedSaves.clear();
    render();
    root.querySelector('[name="savePackageFilter"]')?.focus({ preventScroll: true });
    return;
  }
  if (el.dataset.selectAssetPack) {
    if (el.checked) selectedAssetPackIds.add(el.dataset.selectAssetPack);
    else selectedAssetPackIds.delete(el.dataset.selectAssetPack);
    const delBtn = root.querySelector('[data-action="delete-selected-asset-packs"]');
    if (delBtn) {
      delBtn.disabled = !selectedAssetPackIds.size;
      delBtn.textContent = `删除所选 (${selectedAssetPackIds.size})`;
    }
    const selAllBtn = root.querySelector('[data-action="select-all-asset-packs"]');
    if (selAllBtn) {
      const total = root.querySelectorAll('[data-select-asset-pack]').length;
      selAllBtn.textContent = (total > 0 && selectedAssetPackIds.size >= total) ? '取消全选' : '全选';
    }
    const cnt = root.querySelector('.manage-toolbar > span');
    if (cnt) cnt.textContent = `已选择 ${selectedAssetPackIds.size} 个素材包`;
    const card = el.closest('.cover-card');
    if (card) card.classList.toggle('is-active', el.checked);
    return;
  }
  if (el.dataset.libraryKey || el.dataset.assetGroup) {
    const keys = el.dataset.libraryKey ? [el.dataset.libraryKey] : assetGroupSelectionKeys.get(el.dataset.assetGroup) || [];
    for (const key of keys) {
      if (el.checked) librarySelection.add(key);
      else librarySelection.delete(key);
    }
    syncAssetSelection();
    return;
  }
  if (el.dataset.fontSetting) {
    if (el.dataset.fontSetting === 'family') {
      const choice = normalizeFontChoice(el.value, Boolean(customFont));
      try {
        if (choice === 'loli') {
          const available = await hasPresetFont();
          if (!el.isConnected || el.value !== choice) return;
          if (!available) {
            el.value = S.theme.fontFamily;
            showModal('导入萝莉体', `
              <p id="preset-font-import">请选择你本地的萝莉体字体文件，导入后可在字体菜单中切换。</p>
              <div class="modal-actions">
                ${button('close-modal', '取消', null, 'quiet')}
                ${button('import-font', '选择字体文件', 'upload', 'primary')}
              </div>
            `);
            return;
          }
        }
        if (choice === 'custom' && !customFace) {
          await ensureCustomFace();
          if (!el.isConnected || el.value !== choice) return;
        }
        S.theme.fontFamily = choice;
      } catch (error) {
        el.value = S.theme.fontFamily;
        toast(error.message, true);
        return;
      }
    } else {
      S.theme.fontScope = el.value === 'dialogue' ? 'dialogue' : 'all';
    }
    S.theme.name = '自定义';
    applyTheme();
    await save();
    render();
    const selector = `[data-font-setting="${el.dataset.fontSetting}"]`;
    root.querySelector(selector)?.focus({ preventScroll: true });
    return;
  }
  if (el.matches('.file-picker-input') && !el.closest('#psb-import')) updateFilePickerStatus(el);
  if (el.matches('[data-game-binding-choice]')) {
    gameBindingReview(S.games[el.dataset.gameId], el.value);
    return;
  }
  if (el.matches('select[data-audio-setting="bgmId"]')) {
    await selectStageBgm(el.value);
    if (view === 'play') updatePlayStageInPlace();
    return;
  }
  if (el.name === 'workflowId' && el.closest('#image-form')) {
    const wf = ensureImageWorkflowsState(S.settings).find(w => w.id === el.value);
    const ctx = el.closest('#image-form').querySelector('.generation-context');
    if (wf && ctx) {
      const spans = ctx.querySelectorAll('span');
      const primaryGen = wf.nodes?.find(n => n.type === 'image-generate')?.data || {};
      const tags = primaryGen.gatewayHint === 'sdwebui' || /7860|sdapi/i.test(primaryGen.endpointUrl || primaryGen.baseUrl || '');
      if (spans[0]) spans[0].innerHTML = `${I('image')} ${E(wf.name)}（${E(summarizeWorkflow(wf))}）`;
      if (spans[1]) spans[1].textContent = tags ? 'Tags 提示词' : '自然语言提示词';
    }
    return;
  }
  if (el.name === 'protocol' && el.closest('#connection-form')) {
    const form = el.closest('form');
    const kind = form.dataset.kind;
    const roots = {
      openai: 'https://api.openai.com/v1',
      'openai-responses': 'https://api.openai.com/v1',
      anthropic: 'https://api.anthropic.com/v1',
      gemini: 'https://generativelanguage.googleapis.com/v1beta',
      elevenlabs: 'https://api.elevenlabs.io/v1',
      'custom-http': ''
    };
    S.settings[kind].protocol = el.value;
    S.settings[kind].baseUrl = roots[el.value] ?? '';
    S.settings[kind].model = kind === 'image'
      ? el.value === 'gemini' ? 'gemini-2.5-flash-image' : el.value === 'openai' ? 'gpt-image-2.5-sunburst' : ''
      : kind === 'tts'
        ? el.value === 'elevenlabs' ? 'eleven_multilingual_v2' : 'tts-1'
        : '';
    render();
    return;
  }
  if (el.dataset.tlControl === 'select-workflow') {
    const target = findEditingStoryObj();
    if (!target) return;
    const obj = stageTimelineSource(S, target.kind === 'story' ? target.proj : target.game, target.kind);
    obj.activeTimelineWorkflowId = el.value;
    const active = getActiveTimelineWorkflow(obj, { kind: target.kind, playerName: S.story.player?.name || '' });
    if (target.kind === 'story' && active) syncActiveTimelineToStoryProject(obj, active);
    editingStoryTarget.selectedNodeId = null;
    editingStoryTarget.selectedEdge = null;
    save().then(() => render());
    return;
  }
  if (el.dataset.tlControl === 'select-save-timeline') {
    try { await loadSaveRecord(el.value, { stayOnTimeline: true }); }
    catch (error) { toast(error.message, true); render(); }
    return;
  }
  if (el.name === 'nodeKind' && el.closest('#story-node-form')) {
    const info = resolveCurrentTimelineData();
    const form = el.closest('#story-node-form');
    const node = info?.activeWf?.nodes?.find(n => n.id === form.dataset.nodeId);
    if (node && STORY_NODE_KINDS.includes(el.value)) {
      node.nodeKind = el.value;
      node.isEnding = el.value === 'ending';
      if (info.isCustom) syncActiveTimelineToStoryProject(info.obj, info.activeWf);
      const updated = resolveCurrentTimelineData();
      const inspWrap = root.querySelector('#story-timeline-inspector');
      if (inspWrap && updated) inspWrap.innerHTML = storyTimelineInspectorHtml(updated);
    }
    return;
  }
  if (el.name === 'personaId' && el.closest('#new-story-form')) {
    const form = el.closest('form');
    const u = S.userCards?.find(item => item.id === el.value);
    if (u) {
      form.elements.playerName.value = u.name;
      form.elements.identity.value = u.identity;
    }
  }
  if (el.name === 'source' && el.closest('#new-story-form')) {
    const form = el.closest('form');
    if (el.value === 'blank') {
      const p = activePlayerInfo();
      form.elements.title.value = '';
      form.elements.background.value = '';
      form.elements.playerName.value = p.name;
      form.elements.scene.value = '';
      form.elements.identity.value = p.identity;
      form.elements.backgroundId.value = 'none';
    }
    const summaryEl = form.querySelector('#new-story-summary');
    if (summaryEl) summaryEl.textContent = storySourceSummary(el.value);
  }
  if (el.dataset.storyFlag) {
    const key = el.dataset.storyFlag;
    const val = Number(el.value);
    const { flags } = getEditingStoryFlagsAndEndings();
    if (!Number.isFinite(val)) {
      el.value = String(flags[key] ?? 0);
      return;
    }
    flags[key] = val;
    const sub = el.closest('.flag-edit-row')?.querySelector('.flag-edit-name small');
    if (sub) sub.textContent = `初始值：${val}`;
    save().then(() => toast(`数值「${storyFlagLabel(key)}」初始值已更新为 ${val}`));
    return;
  }
  if (el.dataset.worldFlag) {
    const key = el.dataset.worldFlag;
    const val = Number(el.value);
    if (!Number.isFinite(val)) {
      el.value = String(S.world.initialFlags[key] ?? 0);
      return;
    }
    try {
      S.world.initialFlags[key] = val;
      validateWorld(S.world);
      save().then(() => toast(`数值「${storyFlagLabel(key)}」初始值已更新为 ${val}`));
    } catch (error) {
      toast(error.message || '数值输入无效', true);
    }
    return;
  }
  for (const p of (S.plugins || [])) {
    if (p.enabled === false || !p.entryModule) continue;
    const runtime = pluginRuntimes.get(p.id) || await getPluginRuntime(p.id).catch(() => null);
    if (await runtime?.handleChange?.(el)) return;
  }
});

document.addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.target;
  const data = Object.fromEntries(new FormData(form));
  try {
    if (form.matches('#story-timeline-inspector [data-workflow-edge-name]')) {
      if (busy) return;
      const info = resolveCurrentTimelineData();
      const edge = info?.selectedEdge;
      if (!edge || edge.id !== form.dataset.edgeId || !renameStoryEdge(info.activeWf, edge, data.edgeLabel)) return;
      preserveTimelineLayout(info);
      if (info.isCustom) syncActiveTimelineToStoryProject(info.obj, info.activeWf);
      const saved = await save();
      render();
      root.querySelector('#story-timeline-host .rf-canvas-shell')?.focus({ preventScroll: true });
      if (saved) toast('连线名称已保存');
      return;
    }
    if (form.id === 'char-pack-edit-form') {
      const folderId = form.dataset.folderId || '';
      const name = (data.name || '').trim();
      const cover = data.cover ?? '';
      const coverCleared = data.coverCleared === '1' && !cover;
      if (!name) throw new Error('请输入角色包名称');
      if (libraryFolders('characters').some(folder => folder.id !== folderId && folder.name === name)) {
        throw new Error('已有同名的角色包名称');
      }
      const existing = folderId ? S.libraryFolders.characters.find(folder => folder.id === folderId) : null;
      if (existing) {
        existing.name = name;
        existing.cover = cover;
        if (coverCleared) existing.coverCleared = true;
        else delete existing.coverCleared;
      } else if (folderId) {
        S.libraryFolders.characters.push({
          id: folderId,
          name,
          cover,
          ...(coverCleared ? { coverCleared: true } : {})
        });
      } else {
        S.libraryFolders.characters.unshift({
          id: 'custom:' + uid(),
          name,
          cover,
          ...(coverCleared ? { coverCleared: true } : {})
        });
      }
      await save();
      modal.close();
      render();
      toast(folderId ? `已保存角色包「${name}」` : `已新建角色包「${name}」`);
      return;
    }
    if (form.id === 'library-folder-form') {
      const { kind, id } = form.dataset;
      const isChar = kind === 'characters';
      const label = isChar ? '文件夹' : '分类';
      const name = data.name.trim();
      if (!name || libraryFolders(kind).some(folder => folder.id !== id && folder.name === name)) throw new Error(`请输入未使用的${label}名称`);
      const existing = S.libraryFolders[kind].find(folder => folder.id === id);
      if (existing) existing.name = name;
      else S.libraryFolders[kind].push({ id: id || 'custom:' + uid(), name });
      await save();
      modal.close();
      render();
      toast(id ? `已重命名${label}「${name}」` : `已新建${label}「${name}」`);
      return;
    }
    if (form.id === 'library-move-form') {
      const { kind } = form.dataset;
      const keys = JSON.parse(form.dataset.keys);
      const folders = kind === 'characters' ? characterMoveFolders() : S.libraryFolders[kind];
      const destination = folders.find(folder => folder.id === data.folder);
      if (kind === 'characters' && !data.folder) throw new Error('请选择目标文件夹');
      if (data.folder && !destination) throw new Error('目标分类已不存在');
      if (destination && !S.libraryFolders[kind].some(folder => folder.id === destination.id)) S.libraryFolders[kind].push({ ...destination });
      for (const key of keys) {
        if (data.folder) S.libraryLocations[kind][key] = data.folder;
        else delete S.libraryLocations[kind][key];
      }
      setLibraryFolder(kind, openFolders[kind]);
      if (kind === 'characters') selectedCharacterIds.clear();
      await save();
      modal.close();
      render();
      if (kind === 'characters') toast(`已将 ${keys.length} 张角色卡移动到「${destination.name}」`);
      return;
    }
    if (form.id === 'world-unit-form') {
      const name = data.name.trim();
      const description = (data.description || '').trim();
      const id = form.dataset.id || uid();
      const worldId = form.dataset.worldId || '';
      if (!name) throw new Error('请填写势力名称');
      const libWorld = worldId ? S.worldLibrary?.find(w => w.id === worldId) : null;
      const pool = libWorld ? (libWorld.factions ||= []) : resolveUnitPool();
      if (pool.some(unit => unit.id !== id && unit.name.trim() === name)) throw new Error('已有同名势力');
      const idx = pool.findIndex(unit => unit.id === id);
      const entry = { id, name, description };
      if (idx >= 0) pool[idx] = entry;
      else pool.push(entry);
      if (libWorld) {
        if ((S.world.id && S.world.id === libWorld.id) || (S.world.name && S.world.name === libWorld.name)) {
          S.world.factions = clone(libWorld.factions);
          S.worldUnits = clone(libWorld.factions);
        }
      } else {
        S.worldUnits = clone(pool);
        if (Array.isArray(S.world.factions)) S.world.factions = clone(pool);
      }
      await save();
      modal.close();
      render();
      toast('势力设定已保存');
      return;
    }
    if (busy && form.id !== 'composer') throw new Error('请先完成或取消剧情生成，再保存修改');
    if (form.id === 'game-media-search') {
      gameMediaQuery = data.query.trim();
      gameMediaPages = { image: 0, audio: 0, cg: 0, other: 0 };
      render();
      return;
    }
    if (form.id === 'game-asset-classification') {
      const row = libraryAsset(data.ref);
      row.game.manifest = classifyMedia(row.game.manifest, row.path, data.role);
      row.game.lore.characters = attachGameVariants(row.game, row.game.lore.characters);
      syncGameLibraryCards(row.game);
      if (sourceGame()?.id === row.game.id) S.characters = attachGameVariants(row.game, S.characters);
      await save();
      modal.close();
      render();
      return;
    }
    if (form.id === 'game-image-bind-form') {
      const [scope, index] = data.target.split(':');
      const list = scope === 'library' ? S.characterLibrary : S.characters;
      const character = list[Number(index)];
      if (!data.target || !character || !libraryAsset(data.ref)) throw new Error('请选择角色和素材');
      const label = data.label.trim();
      const applyBind = target => {
        if (!target) return;
        target.expressions ||= [];
        if (label) target.expressions.push({ id: uid(), name: label, tags: [label], image: data.ref });
        else target.portrait = data.ref;
      };
      applyBind(character);
      const otherList = scope === 'library' ? S.characters : S.characterLibrary;
      const related = otherList.find(item => sameCharacter(item, character));
      applyBind(related);
      const pairedGame = character.gameMediaId ? S.games?.[character.gameMediaId] : null;
      const gameChar = pairedGame?.lore?.characters?.find(item => item.id === character.id && item.name === character.name);
      applyBind(gameChar);
      await save();
      modal.close();
      render();
      toast('已绑定角色立绘');
      return;
    }
    if (form.matches('[data-game-binding]')) {
      const submit = form.querySelector('[type="submit"]');
      if (submit.disabled) return;
      submit.disabled = true;
      try {
        const game = S.games[data.gameId];
        let manifest = game.manifest;
        const issue = manifest.mediaIssues[data.issueId];
        if (!issue) throw new Error('此引用已处理，请重新核对素材');
        let path = data.path;
        let addMedia;
        if (data.replacement?.size) {
          const name = data.replacement.name.replace(/[^\p{L}\p{N}._ -]/gu, '_');
          path = `media/other/补传/${uid()}/${name}`;
          if (!supportsMediaRole(path, issue.role)) throw new Error('补传素材的类型与剧本引用不匹配');
          // Detach the Android file-picker URI before starting the transaction.
          const blob = await copyMediaBlob(data.replacement, mediaType(path));
          addMedia = { gameId: game.id, path, blob };
          manifest = { ...manifest, assets: { ...manifest.assets, [path]: path }, mediaCatalog: { ...manifest.mediaCatalog, [path]: { source: name, roles: [] } } };
        }
        if (!path) throw new Error('请选择要绑定的素材');
        if (!form.isConnected || !modal.open) return;
        const repaired = { ...game, manifest: resolveMediaIssue(manifest, data.issueId, path), lore: { ...game.lore } };
        await commitWorkspaceChange(state => {
          if (state.games[game.id] !== game || busy) throw new Error('作品已变更，请重新核对素材');
          const draft = stageGameInstall(state, repaired);
          const rows = rowsForGame(repaired);
          repaired.lore.characters = attachGameVariants(repaired, game.lore.characters, rows);
          syncGameLibraryCards(repaired, { state: draft });
          if (draft.story.gameId === game.id) draft.characters = attachGameVariants(repaired, draft.characters, rows);
          archiveTimeline(draft, draft.games);
          return draft;
        }, { addMedia });
        if (sourceGame()?.id === game.id) await refreshGameMedia();
        render();
        if (form.isConnected && modal.open) gameBindingReview(repaired);
      } finally {
        submit.disabled = false;
      }
      return;
    }
    if (form.id === 'game-import-form') {
      return await doGameImport([...form.elements.files.files], form);
    }
    if (form.id === 'game-fork-form') {
      if (busy) return;
      const game = stageGame(data.gameId) || sourceGame();
      if (!game) throw new Error('找不到对应的原作剧本');
      const utterance = (data.instruction || '').trim();
      if (!utterance) throw new Error('请填写主角的对话或行动');
      const branchName = (data.name || '').trim() || `对话「${utterance.slice(0, 12)}${utterance.length > 12 ? '…' : ''}」`;
      if (S.settings.mode === 'live' && !isMcpTakeoverActive() && !isLlmConfigured(S.settings.llm)) throw new Error('请设置叙事模型、启用 MCP 服务管理接手，或切换本地演示');
      const cursor = resolveForkCursor(S, game, data.nodeId);
      if (S.story.gameId !== game.id) {
        const saves = savesOnStorySwitch(S, { gameId: game.id });
        openGameTimeline(S, game);
        S.saves = saves;
      }
      return startInsertion(game, branchName, utterance, cursor, true);
    }
    if (form.id === 'stage-inline-composer') {
      if (busy || advancingFrame || !isStoryActive()) return;
      const utterance = (data.utterance || '').trim();
      if (!utterance) return;
      stopAuto();
      stageReplyOpen = false;
      const stageEl = root.querySelector('.stage');
      if (S.story.mode === 'script' && sourceGame()) {
        const game = sourceGame();
        const autoName = `${(S.story.chapter || '插叙').slice(0, 8)} · 「${utterance.slice(0, 12)}${utterance.length > 12 ? '…' : ''}」`;
        return startInsertion(game, autoName, utterance);
      } else {
        const inlineComposer = stageEl?.querySelector('#stage-inline-composer');
        if (inlineComposer) inlineComposer.hidden = true;
        stageEl?.querySelector('[data-action="toggle-stage-reply"]')?.classList.remove('is-active');
      }
      return advance(utterance);
    }
    if (form.id === 'composer') {
      stopAuto();
      return advance(data.message.trim());
    }
    if (form.id === 'char-direct-chat-form') {
      return await sendDirectChatMessage(data.message || '');
    }
    if (form.id === 'story-config-form') {
      const target = findEditingStoryObj();
      if (!target) return;
      if (target.kind === 'story') {
        const proj = target.proj;
        const fd = new FormData(form);
        const charIds = fd.getAll('characterIds');
        const worldId = data.worldId || '';
        const libWorld = S.worldLibrary?.find(w => w.id === worldId);
        proj.title = (data.title || '').trim() || proj.title;
        proj.cover = data.cover ?? proj.cover;
        proj.mode = data.mode === 'live' ? 'live' : 'demo';
        proj.chapter = (data.chapter || '序章').trim();
        proj.scene = (data.scene || '').trim();
        proj.summary = (data.summary || '').trim();
        proj.worldId = worldId;
        proj.worldName = libWorld?.name || '';
        proj.userCardId = data.userCardId || '';
        proj.characterIds = charIds;
        if (S.story.storyProjectId === proj.id) S.story.title = proj.title;
      } else {
        const game = target.game;
        const nextTitle = (data.title || '').trim() || game.manifest.title;
        game.manifest = { ...game.manifest, title: nextTitle, cover: data.cover ?? game.manifest.cover };
        if (game.lore?.world) game.lore.world.name = nextTitle;
        if (S.story.gameId === game.id) S.story.title = nextTitle;
      }
      await save();
      render();
      toast('故事配置已保存');
      return;
    }
    if (form.id === 'story-node-form') {
      const info = resolveCurrentTimelineData();
      if (!info) return;
      const node = (info.activeWf.nodes || []).find(n => n.id === form.dataset.nodeId);
      if (!node) throw new Error('节点不存在');
      const kind = STORY_NODE_KINDS.includes(data.nodeKind) ? data.nodeKind : node.nodeKind;
      const flagsDelta = parseTimelineDeltas(data.flagsDelta);
      const choices = node.choices.map((choice, index) => ({
        ...choice,
        ...(Object.hasOwn(data, `choiceText_${index}`) && {
          text: data[`choiceText_${index}`].trim() || `分支 ${index + 1}`,
          targetNodeId: data[`choiceTarget_${index}`],
          effects: parseTimelineDeltas(data[`choiceEffects_${index}`])
        })
      })).filter(choice => choice.targetNodeId);
      if (data.conditionFlag?.trim() && !isValidStoryFlagKey(data.conditionFlag.trim())) throw new Error('判定数值名无效');
      if (kind === 'ending' && node.nodeKind !== 'ending') delete node.isCanonEnding;
      node.nodeKind = kind;
      node.title = (data.title || '').trim();
      node.chapter = (data.chapter || '').trim();
      node.scene = (data.scene || '').trim();
      node.speaker = (data.speaker || '旁白').trim();
      node.mood = (data.mood || '').trim();
      if ('badgeColor' in data) node.badgeColor = sanitizeTimelineBadgeColor(data.badgeColor);
      if ('bg' in data) node.bg = data.bg || '';
      node.text = (data.text || '').trim();
      node.isEnding = kind === 'ending';
      if (kind !== 'ending') delete node.isCanonEnding;
      if ('endingTitle' in data) node.endingTitle = data.endingTitle.trim();
      if (kind === 'condition' && 'conditionFlag' in data) {
        const targets = conditionTargets(node);
        if (targets.trueNodeId !== (data.trueNodeId || '')) delete node.trueEdgeLabel;
        if (targets.falseNodeId !== (data.falseNodeId || '')) delete node.falseEdgeLabel;
        node.condition = {
          flag: (data.conditionFlag || '').trim(),
          op: data.conditionOp || '>=',
          value: Number(data.conditionValue) || 0,
          trueNodeId: data.trueNodeId || '',
          falseNodeId: data.falseNodeId || ''
        };
      }
      if (kind === 'rejoin' && 'rejoinTargetId' in data) {
        if (node.rejoinTargetId !== (data.rejoinTargetId || '').trim()) delete node.rejoinEdgeLabel;
        node.rejoinTargetId = (data.rejoinTargetId || '').trim();
      }
      if ('nextNodeId' in data) {
        if (node.nextNodeId !== (data.nextNodeId || null)) delete node.nextEdgeLabel;
        node.nextNodeId = data.nextNodeId || null;
      }
      node.flagsDelta = flagsDelta;
      node.choices = choices;
      info.activeWf.updatedAt = new Date().toISOString();
      if (info.isCustom) syncActiveTimelineToStoryProject(info.obj, info.activeWf);
      await save();
      render();
      toast('剧情节点已更新');
      return;
    }
    if (form.id === 'story-add-flag-form') {
      const key = (data.flagKey || '').trim();
      const val = Number(data.flagValue);
      if (!isValidStoryFlagKey(key)) throw new Error('名称需以中文或字母开头，不能包含空格或特殊符号');
      const { flags } = getEditingStoryFlagsAndEndings();
      const label = storyFlagLabel(key);
      if (Object.keys(flags).some(k => k === key || storyFlagLabel(k) === label)) {
        throw new Error(`数值「${label}」已存在`);
      }
      if (!Number.isFinite(val)) throw new Error('初始值必须是有效数字');
      flags[key] = val;
      syncEditedStoryRulesToActiveWorld();
      await save();
      render();
      toast(`已添加故事数值「${label}」`);
      return;
    }
    if (form.id === 'new-story-form') {
      if (busy) throw new Error('请先停止当前生成');
      const worldId = data.worldId || '';
      const libWorld = worldId ? S.worldLibrary?.find(w => w.id === worldId) : null;
      const fd = new FormData(form);
      const characterIds = fd.getAll('characterIds');
      const proj = createStoryProject({
        title: (data.title || '').trim() || '未命名故事',
        cover: data.cover || '',
        summary: (data.summary || '').trim(),
        chapter: (data.chapter || '序章').trim(),
        scene: (data.scene || '').trim(),
        worldId,
        worldName: libWorld?.name || '',
        characterIds,
        userCardId: data.userCardId || '',
        mode: data.mode === 'live' ? 'live' : 'demo',
        openingText: (data.summary || '').trim(),
        speaker: '旁白'
      });
      S.stories ||= [];
      S.stories.unshift(proj);
      await save();
      modal.close();
      if (event.submitter?.dataset?.submitMode === 'edit') {
        editingStoryTarget = { kind: 'story', id: proj.id, tab: 'tree', selectedNodeId: proj.entryNodeId };
        view = 'stories';
        render(true);
        toast(`已创建《${proj.title}》，请编辑剧情时间轴`);
        return;
      }
      return await launchCustomStory(proj, { fresh: true });
    }
    if (form.id === 'stage-character-form') {
      const card = S.characterLibrary.find(item => characterItemKey(item) === data.card);
      if (!card || S.characters.some(item => sameCharacter(item, card))) return;
      const { directChat, ...profile } = card;
      S.characters.push(clone(profile));
      await syncLibraryStage();
      await save();
      modal.close();
      render();
      toast(`已加入舞台「${card.name}」`);
      return;
    }
    if (form.id === 'character-form') {
      const index = Number(form.dataset.index);
      const scope = ['library', 'persona'].includes(form.dataset.scope) ? form.dataset.scope : 'story';
      const isPersona = scope === 'persona';
      const list = cardListForScope(scope);
      const existing = index >= 0 ? (list[index] || {}) : {};
      const portrait = storedImage(data.portrait, existing);
      const reference = storedImage(data.reference, existing);
      const cover = storedImage(data.cover || '', existing);
      const nameColor = sanitizeNameColor(data.nameColor);
      const collectVariants = (selector) => [...form.querySelectorAll(`${selector} .variant-row`)].map(row => ({
        id: row.dataset.variantId || uid(),
        name: (row.querySelector('.variant-name-input')?.value || '').trim(),
        tags: (row.querySelector('.variant-tags-input')?.value || '').trim(),
        image: storedImage(row.querySelector('.variant-img-input')?.value, existing)
      })).filter(v => v.name);
      const expressions = collectVariants('#expressions-list');
      const actions = collectVariants('#actions-list');
      const altGreetings = (data.alternate_greetings_text || '')
        .split(/\r?\n---\r?\n/)
        .map(s => s.trim())
        .filter(Boolean);
      const modelOverrides = {
        llm: {
          enabled: Boolean(form.elements.llmOverrideEnabled?.checked),
          mode: data.llmOverrideMode || '',
          protocol: data.llmOverrideProtocol || '',
          baseUrl: (data.llmOverrideBaseUrl || '').trim(),
          model: (data.llmOverrideModel || '').trim(),
          apiKey: (data.llmOverrideApiKey || '').trim()
        }
      };
      const nextImageWorkflowId = (data.imageWorkflowId ?? existing.imageWorkflowId ?? '').trim();
      const nextTtsWorkflowId = (data.ttsWorkflowId ?? existing.ttsWorkflowId ?? '').trim();
      const {
        alternate_greetings_text, tavernTagsText, characterUnit, imageWorkflowId, ttsWorkflowId,
        llmOverrideEnabled, llmOverrideMode, llmOverrideProtocol, llmOverrideBaseUrl, llmOverrideModel, llmOverrideApiKey,
        ...fields
      } = data;
      const payload = {
        ...existing,
        ...fields,
        id: existing.id || form.dataset.charId || uid(),
        nameColor,
        portrait,
        reference,
        ...(cover && { cover }),
        ...(nextImageWorkflowId ? { imageWorkflowId: nextImageWorkflowId } : {}),
        ...(nextTtsWorkflowId ? { ttsWorkflowId: nextTtsWorkflowId } : {}),
        expressions,
        actions,
        age: Number(data.age),
        alternate_greetings: altGreetings,
        tavernTags: namesFromText(tavernTagsText),
        unitIds: new FormData(form).getAll('characterUnit'),
        modelOverrides
      };
      if (!isPersona) {
        const binding = readLiveCard(form);
        if (binding) payload.live2d = binding;
        else delete payload.live2d;
      }
      if (!nextImageWorkflowId && existing.imageWorkflowId !== null) delete payload.imageWorkflowId;
      if (!nextTtsWorkflowId && existing.ttsWorkflowId !== null) delete payload.ttsWorkflowId;
      if (!cover) delete payload.cover;
      const c = isPersona ? normalizeUnifiedCard(payload) : validateCharacter(payload);
      c.modelOverrides = modelOverrides;
      if (cover) c.cover = cover;
      if (existing.directChat) c.directChat = clone(existing.directChat);
      if (existing.group) c.group = existing.group;
      if (isPersona) {
        const prevName = existing.name || S.story?.player?.name || '';
        const wasActive = S.activeUserCardId === c.id
          || (!S.activeUserCardId && (!S.userCards.length || (existing.id && S.userCards[0]?.id === existing.id) || (prevName && S.story?.player?.name === prevName)));
        if (index >= 0) list[index] = c;
        else list.unshift(c);
        if (wasActive || !S.activeUserCardId) {
          S.activeUserCardId = c.id;
          syncActiveStoryPlayerName(prevName);
        }
        if (!parseMediaReference(portrait)) syncPortraitAsset(`${c.name} · 形象`, portrait);
      } else {
        if (index >= 0) list[index] = c;
        else {
          list.push(c);
          if (scope === 'library') {
            const current = openFolders.characters;
            if (current && S.libraryFolders.characters.some(folder => folder.id === current)) S.libraryLocations.characters[characterItemKey(c)] = current;
            else if (current?.startsWith('group:')) c.group = current.slice(6);
            else setLibraryFolder('characters', characterFolderKey(c));
          }
        }
        const syncPaired = target => {
          if (!target) return;
          const { group, directChat, ...profile } = c;
          Object.assign(target, clone(profile));
          for (const key of ['imageWorkflowId', 'ttsWorkflowId', 'cover', 'live2d']) if (!Object.hasOwn(c, key)) delete target[key];
        };
        if (scope === 'library') {
          for (const staged of S.characters) if (sameCharacter(staged, c)) syncPaired(staged);
        } else {
          const libraryCard = libraryCardFor(c);
          if (libraryCard) syncPaired(libraryCard);
          else {
            const { directChat, ...profile } = c;
            S.characterLibrary.push(clone(profile));
            setLibraryFolder('characters', characterFolderKey(c));
          }
        }
        const pairedGame = c.gameMediaId ? S.games?.[c.gameMediaId] : null;
        const gameChar = pairedGame?.lore?.characters?.find(item => item.id === c.id);
        syncPaired(gameChar);
        if (!parseMediaReference(portrait)) syncPortraitAsset(c.name, portrait);
      }
      for (const v of [...c.expressions, ...c.actions]) {
        if (v.image && !parseMediaReference(v.image)) syncPortraitAsset(`${c.name} · ${v.name}`, v.image);
      }
      await save();
      modal.close();
      render();
      toast(isPersona ? '用户卡已保存' : scope === 'library' ? '角色库已更新' : '角色卡已保存');
      return;
    }
    if (form.id === 'subworld-form') {
      const index = Number(form.dataset.index);
      const existing = index >= 0 ? S.subWorlds[index] : { id: uid(), entries: [], enabled: true };
      const boundCharacterIds = [...form.querySelectorAll('input[name="boundChar"]:checked')].map(i => i.value);
      const { parentWorldId, parentWorldName } = parseMainWorldOption(data.parentWorldRef);
      const sw = validateSubWorld({
        ...existing,
        name: data.name,
        description: data.description,
        parentWorldId,
        parentWorldName,
        boundCharacterIds,
        boundUnitIds: new FormData(form).getAll('boundUnit')
      });
      if (index >= 0) S.subWorlds[index] = sw;
      else S.subWorlds.unshift(sw);
      updateGameSubWorld(sw);
      await save();
      const returnChar = pendingSubWorldCharRef;
      pendingSubWorldCharRef = null;
      if (returnChar) {
        characterModal(returnChar.index, returnChar.scope);
        toast(`已保存角色扩展设定「${sw.name}」`);
        return;
      }
      modal.close();
      render();
      toast(`已保存扩展设定「${sw.name}」`);
      return;
    }
    if (form.id === 'subworld-entry-form') {
      const subIdx = Number(form.dataset.sub);
      const entryIdx = Number(form.dataset.entry);
      const sw = S.subWorlds[subIdx];
      if (!sw) return;
      const keys = (data.keysText || '').split(/[,，、\s]+/).map(s => s.trim()).filter(Boolean);
      const secondaryKeys = (data.secKeysText || '').split(/[,，、\s]+/).map(s => s.trim()).filter(Boolean);
      const alwaysOn = data.alwaysOn === 'true';
      if (!alwaysOn && !keys.length) throw new Error('关键词触发模式下，请至少填写 1 个主关键词，或设为始终生效');
      const nodeId = data.unlockNode.trim();
      const turn = data.unlockTurn === '' ? undefined : Number(data.unlockTurn);
      if (nodeId && turn !== undefined) throw new Error('请只设置一种解锁条件');
      if (turn !== undefined && (!data.unlockTimeline || !Number.isSafeInteger(turn) || turn < 0)) throw new Error('请在故事时间线上填写有效的解锁回合');
      const unlock = nodeId ? { nodeId } : turn === undefined ? undefined : { timelineId: data.unlockTimeline, turn };
      const next = {
        id: entryIdx >= 0 ? (sw.entries[entryIdx]?.id || uid()) : uid(),
        name: data.name.trim(),
        keys: [...new Set(keys)],
        secondaryKeys: [...new Set(secondaryKeys)],
        content: data.content.trim(),
        alwaysOn,
        ...(unlock && { unlock })
      };
      if (entryIdx >= 0) sw.entries[entryIdx] = next;
      else sw.entries.push(next);
      updateGameSubWorld(sw);
      await save();
      const returnChar = pendingSubWorldCharRef;
      pendingSubWorldCharRef = null;
      if (returnChar) {
        characterModal(returnChar.index, returnChar.scope);
        toast('扩展设定条目已保存');
        return;
      }
      modal.close();
      render();
      toast('扩展设定条目已保存');
      return;
    }
    if (form.id === 'regex-script-form') {
      const index = Number(form.dataset.index);
      const mode = data.mode || 'display';
      const script = normalizeRegexScript({
        id: index >= 0 ? S.regexScripts[index]?.id : uid(),
        scriptName: data.scriptName,
        findRegex: data.findRegex,
        replaceString: data.replaceString,
        placement: [2],
        disabled: index >= 0 ? Boolean(S.regexScripts[index]?.disabled) : false,
        markdownOnly: mode === 'display' || mode === 'both',
        promptOnly: mode === 'prompt' || mode === 'both',
        scope: 'global'
      });
      if (!script) throw new Error('请填写有效的查找正则表达式');
      if (index >= 0) S.regexScripts[index] = script;
      else S.regexScripts.push(script);
      await save();
      modal.close();
      if (view === 'play') updatePlayStageInPlace();
      else render();
      toast(`正则脚本「${script.scriptName}」已保存`);
      return;
    }
    if (form.id === 'library-world-form') {
      const index = Number(form.dataset.index);
      const existing = index >= 0 ? S.worldLibrary[index] : { ...clone(defaultWorld), id: uid(), factions: [] };
      const prevName = existing.name || '';
      const next = {
        ...validateWorld({
          ...existing,
          name: data.name.trim(),
          background: data.background.trim()
        }),
        id: existing.id || uid(),
        cover: existing.cover || '',
        factions: Array.isArray(existing.factions) ? existing.factions : [],
        group: (data.group || '').trim() || '主世界书'
      };
      if (index >= 0) S.worldLibrary[index] = next;
      else {
        S.worldLibrary.unshift(next);
        editingWorldId = next.id;
      }
      if (prevName && prevName !== next.name) {
        for (const sw of S.subWorlds) {
          if (sw.parentWorldId === next.id || sw.parentWorldName === prevName) {
            sw.parentWorldId = next.id;
            sw.parentWorldName = next.name;
          }
        }
      }
      await save();
      modal.close();
      render();
      toast(`世界书《${next.name}》已保存`);
      return;
    }
    if (form.id === 'world-book-editor-form') {
      const index = Number(form.dataset.index);
      const existing = S.worldLibrary?.[index];
      if (!existing) return;
      const prevName = existing.name || '';
      const next = {
        ...validateWorld({
          ...existing,
          name: data.name.trim(),
          background: data.background.trim()
        }),
        id: existing.id || uid(),
        cover: data.cover ?? existing.cover ?? '',
        factions: Array.isArray(existing.factions) ? existing.factions : [],
        group: (data.group || '').trim() || '主世界书'
      };
      S.worldLibrary[index] = next;
      if ((S.world.id && S.world.id === next.id) || S.world.name === prevName) {
        S.world.name = next.name;
        S.world.background = next.background;
      }
      await save();
      render();
      toast(`已保存世界书《${next.name}》`);
      return;
    }
    if (form.id === 'world-entry-form') {
      const index = Number(form.dataset.index);
      const worldId = form.dataset.worldId || '';
      const libWorld = worldId ? S.worldLibrary?.find(w => w.id === worldId) : null;
      const targetWorld = libWorld || S.world;
      const keys = (data.keysText || '').split(/[,，、\s]+/).map(s => s.trim()).filter(Boolean);
      const alwaysOn = data.alwaysOn === 'true';
      if (!alwaysOn && !keys.length) throw new Error('关键词触发模式下，请至少填写 1 个关键词，或改为「始终生效」');
      const next = {
        id: index >= 0 ? (targetWorld.entries?.[index]?.id || uid()) : uid(),
        name: data.name.trim(),
        keys: [...new Set(keys)],
        content: data.content.trim(),
        alwaysOn
      };
      const draft = clone(targetWorld);
      draft.entries ||= [];
      if (index >= 0) draft.entries[index] = next;
      else draft.entries.push(next);
      const validated = validateWorld(draft);
      if (libWorld) {
        libWorld.entries = validated.entries;
        if ((S.world.id && S.world.id === libWorld.id) || S.world.name === libWorld.name) {
          S.world.entries = clone(libWorld.entries);
        }
      } else {
        S.world = validated;
      }
      await save();
      modal.close();
      render();
      toast('世界条目已保存');
      return;
    }
    if (form.id === 'world-ending-form') {
      const index = Number(form.dataset.index);
      const rows = [...form.querySelectorAll('.condition-editor-row')];
      const conditions = rows.map(row => ({
        flag: row.querySelector('[name="condFlag"]').value,
        op: row.querySelector('[name="condOp"]').value,
        value: Number(row.querySelector('[name="condValue"]').value)
      }));
      const editingStory = findEditingStoryObj();
      if (editingStory) {
        const { endings } = getEditingStoryFlagsAndEndings();
        const prev = index >= 0 ? endings[index] : null;
        const next = {
          id: prev?.id || uid(),
          ...(prev?.nodeId && { nodeId: prev.nodeId }),
          title: data.title.trim(),
          description: (data.description || '').trim(),
          mode: data.mode,
          conditions,
          ...(prev?.source ? { source: prev.source } : {}),
          ...(prev?.createdAt ? { createdAt: prev.createdAt } : {})
        };
        if (index >= 0) endings[index] = next;
        else endings.push(next);
        syncEditedStoryRulesToActiveWorld(editingStory);
      } else {
        const next = {
          id: index >= 0 ? (S.world.endings[index]?.id || uid()) : uid(),
          ...(S.world.endings[index]?.nodeId && { nodeId: S.world.endings[index].nodeId }),
          title: data.title.trim(),
          description: (data.description || '').trim(),
          mode: data.mode,
          conditions
        };
        const draft = clone(S.world);
        if (index >= 0) draft.endings[index] = next;
        else draft.endings.push(next);
        S.world = validateWorld(draft);
        syncFlagsWithWorld();
      }
      await save();
      modal.close();
      render();
      toast('结局规则已保存');
      return;
    }
    if (form.id === 'custom-pack-create-form') {
      const name = (data.name || '').trim();
      if (!name) throw new Error('请输入素材包名称');
      S.assetPacks ||= [];
      const pack = { id: 'pack:' + uid(), name, cover: '', at: new Date().toISOString() };
      S.assetPacks.unshift(pack);
      assetNav = { packId: pack.id, category: '', folderId: '' };
      await save();
      modal.close();
      render();
      toast(`已创建素材包「${name}」`);
      return;
    }
    if (form.id === 'asset-pack-edit-form') {
      const packId = form.dataset.packId;
      const packKind = form.dataset.packKind;
      const name = (data.name || '').trim();
      const cover = data.cover ?? '';
      const coverCleared = data.coverCleared === '1' && !cover;
      if (!name) throw new Error('请输入素材包名称');
      if (packKind === 'game') {
        const gid = packId.startsWith('game:') ? packId.slice(5) : '';
        const g = S.games?.[gid];
        if (g) {
          const nextManifest = { ...g.manifest, assetName: name, assetCover: cover };
          if (coverCleared) nextManifest.assetCoverCleared = true;
          else delete nextManifest.assetCoverCleared;
          g.manifest = nextManifest;
        }
      } else if (packKind === 'custom-pack') {
        const p = (S.assetPacks || []).find(x => x.id === packId || `pack:${x.id}` === packId);
        if (p) {
          p.name = name;
          p.cover = cover;
          if (coverCleared) p.coverCleared = true;
          else delete p.coverCleared;
        }
      } else if (packKind === 'manual') {
        S.manualAssetPackName = name;
        S.manualAssetPackCover = cover;
        if (coverCleared) S.manualAssetPackCoverCleared = true;
        else delete S.manualAssetPackCoverCleared;
      }
      await save();
      modal.close();
      render();
      toast('素材包设置已保存');
      return;
    }
    if (form.id === 'asset-category-form') {
      renameAssetCategory(S, { packId: form.dataset.packId, category: form.dataset.category, name: data.name });
      await save();
      modal.close();
      render();
      toast('分类名称已更新');
      return;
    }
    if (form.id === 'asset-subfolder-form') {
      const folderId = form.dataset.folderId || '';
      const name = (data.name || '').trim();
      if (!name) throw new Error('请输入分类名称');
      if (folderId) {
        renameAssetTreeFolder(S, collectNormalizedAssets(S, libraryRows()), {
          id: folderId, packId: form.dataset.packId, category: form.dataset.category, name
        });
      } else {
        const category = data.category || form.dataset.category || 'custom';
        if (!ASSET_CATEGORIES.some(item => item.id === category)) throw new Error('请选择上级分类');
        const created = createAssetTreeFolder(S, {
          packId: form.dataset.packId,
          category,
          parentId: form.dataset.parentId || null,
          name
        }, collectNormalizedAssets(S, libraryRows()));
        assetNav = { packId: created.packId, category, folderId: created.id };
        gameMediaQuery = '';
        gameMediaPages = { image: 0, audio: 0, cg: 0, other: 0 };
      }
      await save();
      modal.close();
      render();
      toast(folderId ? '分类名称已更新' : `已创建子分类「${name}」`);
      return;
    }
    if (form.id === 'asset-tree-move-form') {
      const keys = JSON.parse(form.dataset.keys || '[]');
      const dest = data.destination || '';
      const destCat = dest.startsWith('cat:') ? dest.slice(4) : '';
      const destFolderId = dest.startsWith('folder:') ? dest.slice(7) : '';
      const targetFolder = (S.libraryFolders.assetTree || []).find(f => f.id === destFolderId && f.packId === form.dataset.packId);
      if (!targetFolder && !ASSET_CATEGORIES.some(c => c.id === destCat)) throw new Error('请选择目标分类');
      const finalCategory = targetFolder?.category || destCat;
      for (const k of keys) {
        if (targetFolder) S.libraryLocations.assets[k] = targetFolder.id;
        else if (parseMediaReference(k)) S.libraryLocations.assets[k] = `cat:${finalCategory}`;
        else delete S.libraryLocations.assets[k];
        if (k.startsWith('asset:')) {
          const item = (S.assets || []).find(a => a.id === k.slice(6));
          if (item) {
            item.category = finalCategory;
            if (form.dataset.packId?.startsWith('pack:')) item.packId = form.dataset.packId;
          }
        } else if (k.startsWith('cg:')) {
          const item = (S.gallery || []).find(g => g.id === k.slice(3));
          if (item) {
            item.category = finalCategory;
            if (form.dataset.packId?.startsWith('pack:')) item.packId = form.dataset.packId;
          }
        } else if (k.startsWith('audio:')) {
          const item = (S.audioAssets || []).find(au => au.id === k.slice(6));
          if (item) {
            item.category = finalCategory;
            if (form.dataset.packId?.startsWith('pack:')) item.packId = form.dataset.packId;
          }
        }
      }
      librarySelection.clear();
      await save();
      modal.close();
      render();
      toast(`已移动 ${keys.length} 项素材`);
      return;
    }
    if (form.id === 'rename-save-form') {
      const label = data.label.trim();
      if (!label) throw new Error('请输入存档名称');
      const id = form.dataset.saveId;
      const existing = S.saves.find(save => save.id === id);
      if (!existing) throw new Error('此存档已经移除');
      await replaceSaves(saves => saves.map(save => save.id === id
        ? { ...save, kind: saveKind(save), label }
        : save));
      if (S.story.loadedSaveId === id) {
        S.story.loadedSaveLabel = label;
        await save();
      }
      modal.close();
      render();
      toast('存档已重命名');
      return;
    }
    if (form.id === 'connection-form') {
      if (await storeConnection(form)) {
        syncChrome();
        toast('连接设置已保存');
      }
      return;
    }
    if (form.id === 'sampling-form') {
      const preset = activeDialoguePreset(S.settings, { edit: true });
      Object.assign(preset, { temperature: Number(data.temperature), maxTokens: data.maxTokens === "" ? null : Number(data.maxTokens),
        topP: data.topP === '' ? null : Number(data.topP), topK: Number(data.topK) });
      if (!await save()) return;
      toast('采样参数已保存到当前预设');
      return;
    }
    if (form.id === 'memory-form') {
      if (data.memoryProtocol && (!data.memoryModel.trim() || !/^https?:\/\//i.test(data.memoryUrl.trim()))) throw new Error('请填写长期记忆模型和 HTTP(S) 接口地址');
      S.settings.memoryLength = Number(data.memoryLength);
      S.settings.dialogueMemory = {
        enabled: data.memoryEnabled === 'on', strategy: data.strategy, position: data.position, role: data.memoryRole,
        depth: Number(data.memoryDepth), interval: Number(data.interval), limit: Number(data.limit), target: Number(data.target),
        injection: data.injection, summary: data.summary, compression: data.compression
      };
      S.settings.memoryLlm = data.memoryProtocol ? { protocol: data.memoryProtocol, baseUrl: data.memoryUrl.trim(),
        model: data.memoryModel.trim(), apiKey: data.memoryKey } : null;
      if (data.memory !== (S.story.memory || '')) {
        S.story.memory = data.memory.slice(0, 160000);
        S.story.memoryVisibility = 'shared';
      }
      if (!await save({ requireConfig:true })) return;
      toast('记忆设置已保存');
      return;
    }
    if (form.id === 'dialogue-rule-form' || form.id === 'dialogue-preset-form') {
      const id = form.dataset.presetId || form.dataset.id;
      const preset = id === DEFAULT_DIALOGUE_PRESET_ID ? S.settings.defaultDialoguePreset
        : (S.settings.dialoguePresets || []).find(item => item.id === id);
      if (!preset) throw new Error('找不到预设');
      const name = (data.name || '').trim();
      if (!name && (form.id === 'dialogue-rule-form' || preset.id !== DEFAULT_DIALOGUE_PRESET_ID)) throw new Error('请填写名称');
      if (form.id === 'dialogue-preset-form') Object.assign(preset, data, { name: name || preset.name });
      else {
        let rule = preset.prompts.find(item => item.identifier === form.dataset.id);
        if (!rule) {
          if (preset.prompts.length >= 256) throw new Error('预设最多包含 256 条规则');
          rule = { identifier: uid(), content: '', marker: false };
          preset.prompts.push(rule);
          ruleOrder(preset).push({ identifier: rule.identifier, enabled: true });
          form.dataset.id = rule.identifier;
        }
        const sceneIds = new Set(dialogueRuleScenes.map(([value]) => value));
        const triggers = [...(rule.injection_trigger || []).filter(value => !sceneIds.has(value)), ...new FormData(form).getAll('triggers')];
        Object.assign(rule, { name, role: data.role, injection_position: Number(data.position),
          injection_depth: Number(data.depth), injection_order: Number(data.order), forbid_overrides: Boolean(data.forbid),
          injection_trigger: triggers, content: data.content });
      }
      if (!await save()) return;
      modal.close();
      render();
      toast(preset.id === DEFAULT_DIALOGUE_PRESET_ID ? '默认预设已保存' : '预设已保存');
      return;
    }
    if (form.id === 'cg-save-form') {
      const record = S.cgHistory.find(item => item.id === form.dataset.id);
      if (!record?.data || record.assetId) throw new Error('该图片已保存或已删除');
      const name = data.name.trim();
      if (!name) throw new Error('请输入素材名称');
      const packId = data.packId;
      const entries = collectNormalizedAssets(S, libraryRows());
      if (packId !== 'manual' && !listAssetPacks(S, entries).some(pack => pack.id === packId)) throw new Error('找不到目标素材包');
      if (!cgDestinations(packId, entries).some(([id]) => id === data.destination)) throw new Error('找不到目标文件夹');
      const folderId = data.destination.startsWith('folder:') ? data.destination.slice(7) : '';
      const category = folderId
        ? getAllFoldersInPack(S, entries, packId).find(folder => folder.id === folderId).category
        : data.destination.slice(9);
      const image = { id: uid(), name, data: record.data, at: record.at, kind: 'cg', scene: record.scene, prompt: record.prompt, packId, category };
      const gallery = [image, ...S.gallery];
      const updated = { ...record, name, data: '', assetId: image.id };
      const cgHistory = S.cgHistory.map(item => item === record ? updated : item);
      const libraryLocations = { ...S.libraryLocations, assets: { ...S.libraryLocations.assets } };
      if (folderId) libraryLocations.assets[assetItemKey('cg', image)] = folderId;
      const submit = form.querySelector('[type="submit"]');
      submit.disabled = true;
      try {
        await persist({ ...S, gallery, cgHistory, libraryLocations });
        Object.assign(S, { gallery, cgHistory, libraryLocations });
        if (form.isConnected && modal.open) cgRecordModal(updated);
        toast(`已将「${name}」保存到素材库`);
      } finally {
        submit.disabled = false;
      }
      return;
    }
    if (form.id === 'image-form') {
      if (imageController) return;
      const submit = form.querySelector('[type="submit"]');
      const historyButton = form.querySelector('[data-action="cg-history"]');
      const kind = form.dataset.kind;
      const index = Number(form.dataset.index);
      const scope = ['library', 'persona'].includes(form.dataset.scope) ? form.dataset.scope : 'story';
      const packId = form.dataset.packId || '';
      const charList = cardListForScope(scope);
      const previous = S.cgHistory.find(item => item.id === form.dataset.cgRecord);
      const scene = previous?.scene || S.story.scene || '未命名场景';
      const storyTitle = previous ? previous.storyTitle : S.story.title;
      const storyPackId = previous ? previous.packId : S.story.gameId ? assetPackKeyForGame(S.story.gameId) : '';
      const cast = previous?.cast?.length ? previous.cast : kind === 'cg' && !previous
        ? S.characters.map(({ id, gameMediaId, name }) => ({ id, gameMediaId, name })) : [];
      const refChars = previous
        ? cast.map(card => S.characters.concat(S.characterLibrary, S.games?.[card.gameMediaId]?.lore?.characters || [])
          .find(c => c.id === card.id && c.gameMediaId === card.gameMediaId))
        : S.characters;
      const currentImageRun = new AbortController();
      imageController = currentImageRun;
      submit.disabled = true;
      if (historyButton) historyButton.disabled = true;
      submit.textContent = '正在执行工作流…';
      try {
        const chars = kind === 'portrait' ? [charList?.[index]].filter(Boolean) : kind === 'cg' ? refChars : [];
        const wfRes = resolveImageWorkflowForTask(S.settings, {
          kind,
          character: chars[0],
          packId,
          explicitWorkflowId: data.workflowId || ''
        });
        const wf = wfRes.workflow;
        const r = await executeImageWorkflow(wf, {
          prompt: data.prompt,
          loadReferences: () => workflowCharacterImages(wf, chars),
          kind,
          apiCall: api,
          refinePromptCall: refineWorkflowPromptWithLlm,
          adaptCustomApiCall: aiAdaptCustomApiCall,
          signal: currentImageRun.signal,
          onNodeStatus: (_id, state, detail) => {
            if (state === 'running' && submit.isConnected) submit.textContent = `执行：${detail}…`;
          }
        }).catch(err => {
          if (err?.isWorkflowConflict && form.isConnected && modal.open) {
            if (modal.open) modal.close();
            showWorkflowConflictModal(err, { workflow: wf, workflowKind: 'image' });
          }
          throw err;
        });
        currentImageRun.signal.throwIfAborted();
        const outputs = (r.images?.length ? r.images : [r.image]).filter(Boolean);
        if (!outputs.length) throw new Error('图像工作流没有返回图片');
        if (kind === 'cg') {
          const at = new Date().toISOString();
          const records = outputs.map((image, index) => ({
            id: uid(), name: `CG · ${scene}${outputs.length > 1 ? ` · ${index + 1}` : ''}`,
            scene, storyTitle, packId: storyPackId, at, prompt: data.prompt, workflowId: wf.id, cast, data: image
          }));
          const cgHistory = [...records, ...S.cgHistory];
          await persist({ ...S, cgHistory });
          S.cgHistory = cgHistory;
          if (form.isConnected && modal.open) {
            if (records.length === 1) cgRecordModal(records[0]);
            else cgHistoryModal();
          }
          toast(`已生成 ${records.length} 张 CG，可从生成记录挑选入库`);
          return;
        }
        outputs.forEach((imgData, outIdx) => {
          const suffix = outputs.length > 1 ? ` (${outIdx + 1})` : '';
          const image = {
            id: uid(),
            name: (kind === 'portrait' ? `${chars[0]?.name || '角色'}立绘` : 'AI 生成素材') + suffix,
            data: imgData,
            at: new Date().toISOString(),
            prompt: data.prompt,
            kind,
            scene,
            ...(packId && packId.startsWith('pack:') ? { packId } : {})
          };
          S.assets.push(image);
          assignNewAsset('asset', image);
        });
        if (kind === 'portrait' && chars[0]) {
          chars[0].portrait = outputs[0];
          if (scope === 'persona') chars[0].avatar = outputs[0];
          chars[0].reference = outputs[0];
          if (scope !== 'persona') {
            const otherList = scope === 'library' ? S.characters : S.characterLibrary;
            const related = otherList.find(item => sameCharacter(item, chars[0]));
            if (related) {
              related.portrait = outputs[0];
              related.reference = outputs[0];
            }
          }
        }
        await save();
        imageController = null;
        modal.close();
        view = 'assets';
        render(true);
        toast(`工作流执行完成，已生成 ${outputs.length} 张并保存到素材库`);
      } finally {
        imageController = null;
        if (submit.isConnected) {
          submit.disabled = false;
          submit.innerHTML = `${I('image')}<span>${previous ? '重新生成' : kind === 'cg' ? '生成 CG' : kind === 'portrait' ? '生成立绘' : '生成背景'}</span>`;
          if (historyButton) historyButton.disabled = false;
        }
      }
      return;
    }
    for (const p of (S.plugins || [])) {
      if (p.enabled === false || !p.entryModule) continue;
      const runtime = pluginRuntimes.get(p.id) || await getPluginRuntime(p.id);
      if (await runtime.handleSubmit?.(form, data)) return;
    }
  } catch (error) {
    const errorEl = form.querySelector('.form-error');
    if (errorEl) errorEl.textContent = error.message;
    else toast(error.message, true);
  }
});

// Keyboard shortcuts
document.addEventListener('keydown', event => {
  const active = document.activeElement;
  const inField = active && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName);

  if (event.key === 'Escape' && stageReplyOpen && active?.closest?.('#stage-inline-composer')) {
    event.preventDefault();
    event.stopPropagation();
    stageReplyOpen = false;
    const form = root.querySelector('#stage-inline-composer');
    if (form) form.hidden = true;
    root.querySelector('[data-action="toggle-stage-reply"]')?.classList.remove('is-active');
    return;
  }

  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'b') {
    event.preventDefault();
    if (matchMedia('(max-width: 840px)').matches || compactLandscape.matches) {
      menuOpen = !menuOpen;
      syncChrome();
    } else toggleSidebar();
    return;
  }

  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
    event.preventDefault();
    if (!modal.open) recordManualSave().catch(error => toast(error.message, true));
    return;
  }

  if (inField || modal.open || view !== 'play' || !isStoryActive()) return;

  if (/^[1-4]$/.test(event.key) && !busy && !S.story.endingId) {
    const choice = S.story.choices[Number(event.key) - 1];
    if (choice) {
      event.preventDefault();
      stopAuto();
      advance(choice.text, choice.delta, Number(event.key) - 1);
    }
    return;
  }

  if ((event.key === ' ' || event.key === 'ArrowRight') && !busy && !S.story.endingId) {
    event.preventDefault();
    if (isTyping) finishTyping();
    else advance();
    return;
  }

  if (event.key.toLowerCase() === 'f') {
    event.preventDefault();
    const stage = document.querySelector('.stage');
    if (stage) {
      if (!document.fullscreenElement) stage.requestFullscreen().catch(() => {});
      else document.exitFullscreen().catch(() => {});
    }
  } else if (event.key.toLowerCase() === 'h') {
    event.preventDefault();
    document.querySelector('[data-action="history"]')?.click();
  }
});

document.addEventListener('fullscreenchange', () => {
  const stage = root.querySelector('.stage');
  if (stage) syncStageBackgroundAspect(stage);
  if (!document.fullscreenElement && view === 'play' && S.story?.mode !== 'script' && !root.querySelector('#composer')) {
    render();
  }
});

// Tavo / TavernHelper isolated sandbox iframe bridge
window.addEventListener('message', async event => {
  const msg = event.data;
  if (!msg || msg.__galgameWidget !== true || typeof msg.widgetId !== 'string') return;
  const frames = [...document.querySelectorAll('iframe.tavo-widget-frame')];
  const targetFrame = frames.find(f => f.contentWindow === event.source && f.dataset.widgetId === msg.widgetId);
  if (!targetFrame) return;

  if (msg.type === 'resize') {
    const h = Number(msg.payload?.height);
    if (Number.isFinite(h)) targetFrame.style.height = `${Math.max(48, Math.min(540, Math.ceil(h) + 4))}px`;
    return;
  }
  if (msg.type === 'toast' && typeof msg.payload?.message === 'string') {
    toast(msg.payload.message.slice(0, 140));
    return;
  }
  if (msg.type === 'send' && typeof msg.payload?.text === 'string') {
    const text = msg.payload.text.trim().slice(0, 1200);
    if (!text) return;
    if (!isStoryActive()) {
      toast('当前舞台未载入剧本，无法发送前端组件行动', true);
      return;
    }
    if (modal.open) modal.close();
    stopAuto();
    advance(text);
    return;
  }
  if (msg.type === 'set-flag' && isStoryActive()) {
    const k = String(msg.payload?.key || '');
    const v = Number(msg.payload?.value);
    if (Object.hasOwn(S.story.flags, k) && Number.isFinite(v)) {
      S.story.flags[k] = Math.max(-999, Math.min(999, v));
      await save();
      if (view === 'play') updatePlayStageInPlace();
      toast(`数值「${storyFlagLabel(k)}」已更新为 ${S.story.flags[k]}`);
    }
  }
});

window.addEventListener('beforeunload', () => {
  stopSpeech();
  audioEngine.stopAll();
  controller?.abort();
});

document.addEventListener('visibilitychange', () => {
  setAppBackground(document.hidden);
});
window.addEventListener('pagehide', () => setAppBackground(true));
window.addEventListener('pageshow', () => setAppBackground(document.hidden));

let migratedGameMedia = false;
const savedCharacterLocations = S.libraryLocations.characters;
const standaloneCharacterKeys = new Set(S.characterLibrary.filter(card => !card.gameMediaId).map(legacyCharacterItemKey));
const migratedCharacterKeys = new Set();
for (const card of S.characterLibrary) {
  if (!card.gameMediaId) continue;
  const legacy = legacyCharacterItemKey(card);
  const location = savedCharacterLocations[legacy];
  if (!location) continue;
  savedCharacterLocations[characterItemKey(card)] ||= location;
  migratedCharacterKeys.add(legacy);
}
for (const key of migratedCharacterKeys) {
  if (!standaloneCharacterKeys.has(key)) delete savedCharacterLocations[key];
  migratedGameMedia = true;
}
for (const [gameId, game] of Object.entries(S.games || {})) {
  if (game.mediaRemoved) continue;
  const catalog = game.manifest?.mediaCatalog || {};
  const assets = game.manifest?.assets || {};
  const badPaths = [];
  for (const [assetPath, info] of Object.entries(catalog)) {
    const validRoles = (info.roles || []).filter(r => isImageRole(r) || isAudioRole(r));
    if (!validRoles.length || !mediaType(assetPath)) {
      badPaths.push(assetPath);
      delete catalog[assetPath];
    } else if (validRoles.length !== (info.roles || []).length) {
      info.roles = validRoles;
      migratedGameMedia = true;
    }
  }
  for (const [key, targetPath] of Object.entries(assets)) {
    if (!mediaType(targetPath) || badPaths.includes(targetPath)) {
      delete assets[key];
      migratedGameMedia = true;
    }
  }
  if (badPaths.length) {
    await deleteGameMedia(gameId, badPaths).catch(() => {});
    catalogRows.delete(game.manifest);
    migratedGameMedia = true;
  }
  const rows = rowsForGame(game);
  if (game.manifest?.assetOnly && rows.length === 0) {
    delete S.games[gameId];
    await deleteGameMedia(gameId).catch(() => {});
    if (gameMediaQuery === game.manifest.title) gameMediaQuery = '';
    migratedGameMedia = true;
    continue;
  }
  if (game.mediaLibraryVersion === GAME_MEDIA_LIBRARY_VERSION && game.lore?.characters) continue;
  if (game.lore?.characters) {
    game.lore.characters = attachGameVariants(game, game.lore.characters, rows);
    if (sourceGame()?.id === game.id) S.characters = attachGameVariants(game, S.characters, rows);
    syncGameLibraryCards(game);
  }
  game.mediaLibraryVersion = GAME_MEDIA_LIBRARY_VERSION;
  migratedGameMedia = true;
}
if (isStoryActive() && !S.story.loadedSaveId) {
  if (!S.story.roleLongMemories) scopeLegacyStageMemory(S.story, S.characters);
  syncActiveStoryPlayerName(S.story.player?.name || '');
}
const migratedWorkflowImages = await migrateWorkflowReferenceImages();
if (migratedGameMedia || migratedWorkflowImages) await save();
await ensureBuiltinPlugins();
if (isMcpManagerEnabled()) {
  await syncMcpBridgeConfig();
  await refreshMcpBridgeStatus(true);
}

render();

// Android may destroy WebView immediately after the last Back press. Wait for
// a committed snapshot, including layout edits which still have a debounce timer.
if (runningOnAndroid) window.__galgamePrepareExit = id => {
  stopAuto();
  const finish = saved => window.AndroidBridge.exitReady(id, saved);
  if (gameImportBusy || busy) {
    finish(false);
  } else {
    (flushStagePaint() || save()).then(async saved => {
      await flushDesktop();
      finish(saved);
    }).catch(() => finish(false));
  }
  return true;
};

if (isDesktop) window.__finishDesktopWrites = async () => {
  window.__writingDesktop = true;
  window.__desktopExitIssue = '';
  try {
    stopAuto();
    if (gameImportBusy || busy) {
      window.__desktopExitIssue = 'busy';
      return;
    }
    await flushStagePaint();
    if (pendingEdits() || advancingFrame) await save();
    await saveWrite;
    await flushDesktop();
    // An earlier write may have aborted (e.g. disk full). Retry the whole
    // snapshot once, and let the shell offer to stay open if it still fails.
    if (workspaceWriteFailed && !await save()) window.__desktopExitIssue = 'failed';
  } catch {
    window.__desktopExitIssue = 'failed';
  } finally { window.__writingDesktop = false; }
};
