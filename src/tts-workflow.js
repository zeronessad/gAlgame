import { matchesWorkflowTarget } from './card-identity.js';
import { updateInheritedConnections } from './local-config.js';
import { normalizeWorkflowViewport, arrangeWorkflowNodes, normalizeWorkflowEdgeLabel } from './workflow-layout.js';
import {
  WorkflowConflictError,
  detectTtsWorkflowConflicts,
  sanitizeForDiagnosticLog
} from './workflow-diagnostics.js';
import { voiceDefaults, voiceRoles } from './voice-rules.js';

const cloneValue = value => structuredClone(value);
const genId = prefix => `${prefix}-${globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`}`;
export const sanitizeBadgeColor = v => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v.trim()) ? v.trim().toLowerCase() : '');

export const DEFAULT_TTS_WORKFLOW_ID = 'default-tts-workflow';

export const TTS_PROTOCOLS = [
  ['openai', 'OpenAI（可自定义）'],
  ['elevenlabs', 'ElevenLabs'],
  ['custom-http', '自定义 API']
];

export const AUDIO_PROCESS_MODES = [
  ['none', '不处理'],
  ['playback', '音量与倍速调节'],
  ['trim-silence', '裁剪首尾静音'],
  ['normalize', '响度归一化'],
  ['custom-http', '自定义音频后处理 API（RVC / 降噪等）']
];

export const TEXT_PROCESS_MODES = [
  ['passthrough', '直通'],
  ['clean-stage', '去除动作旁白括号与清洗'],
  ['pronunciation', '发音词典替换（正则/文本）'],
  ['llm-rewrite', '叙事 AI 口语润色 / 翻译']
];

export const TTS_NODE_TYPES = [
  'reference-audio',
  'text-process',
  'tts-params',
  'tts-synthesize',
  'audio-process',
  'audio-output'
];

export function defaultReferenceAudioNodeData(overrides = {}) {
  return {
    audioDataUrl: typeof overrides.audioDataUrl === 'string' ? overrides.audioDataUrl : '',
    audioName: typeof overrides.audioName === 'string' ? overrides.audioName : '',
    serverPath: typeof overrides.serverPath === 'string' ? overrides.serverPath : '',
    promptText: typeof overrides.promptText === 'string' ? overrides.promptText : '',
    promptLang: ['zh', 'ja', 'en'].includes(overrides.promptLang) ? overrides.promptLang : 'zh'
  };
}

export function defaultTtsParamsNodeData(overrides = {}) {
  return {
    voiceOverride: typeof overrides.voiceOverride === 'string' ? overrides.voiceOverride : '',
    modelOverride: typeof overrides.modelOverride === 'string' ? overrides.modelOverride : '',
    language: ['zh', 'ja', 'en'].includes(overrides.language) ? overrides.language : 'zh',
    speed: Number.isFinite(Number(overrides.speed)) ? Math.min(4, Math.max(0.25, Number(overrides.speed))) : 1,
    pitch: Number.isFinite(Number(overrides.pitch)) ? Math.min(2, Math.max(0.5, Number(overrides.pitch))) : 1,
    emotion: typeof overrides.emotion === 'string' && overrides.emotion ? overrides.emotion : '自然',
    format: ['wav', 'mp3', 'opus'].includes(overrides.format) ? overrides.format : 'wav',
    stability: Number.isFinite(Number(overrides.stability)) ? Math.min(1, Math.max(0, Number(overrides.stability))) : 0.5,
    similarityBoost: Number.isFinite(Number(overrides.similarityBoost)) ? Math.min(1, Math.max(0, Number(overrides.similarityBoost))) : 0.8,
    temperature: Number.isFinite(Number(overrides.temperature)) ? Math.min(2, Math.max(0.1, Number(overrides.temperature))) : 1,
    topK: Number.isFinite(Number(overrides.topK)) ? Math.min(100, Math.max(1, Math.round(Number(overrides.topK)))) : 15,
    topP: Number.isFinite(Number(overrides.topP)) ? Math.min(1, Math.max(0.1, Number(overrides.topP))) : 1
  };
}

export function defaultTtsSynthesizeNodeData(legacy = {}) {
  const wasGptSovits = legacy.protocol === 'gptsovits';
  const wasBrowser = legacy.protocol === 'browser';
  const proto = (wasGptSovits || wasBrowser)
    ? 'custom-http'
    : (['openai', 'elevenlabs', 'custom-http'].includes(legacy.protocol) ? legacy.protocol : 'custom-http');
  const resolvedBaseUrl = wasGptSovits
    ? (typeof legacy.endpointUrl === 'string' && legacy.endpointUrl.trim()
      ? legacy.endpointUrl.trim()
      : (typeof legacy.baseUrl === 'string' && legacy.baseUrl.trim() ? legacy.baseUrl.trim() : 'http://127.0.0.1:9880'))
    : wasBrowser
      ? ''
      : (typeof legacy.baseUrl === 'string' && legacy.baseUrl.trim()
        ? legacy.baseUrl.trim()
        : (proto === 'openai' ? 'https://api.openai.com/v1' : proto === 'elevenlabs' ? 'https://api.elevenlabs.io/v1' : ''));
  const resolvedEndpointUrl = wasGptSovits
    ? resolvedBaseUrl
    : wasBrowser
      ? ''
      : (typeof legacy.endpointUrl === 'string' ? legacy.endpointUrl : '');

  return {
    protocol: proto,
    gatewayHint: wasGptSovits
      ? 'gptsovits'
      : wasBrowser
        ? 'browser-fallback'
        : (typeof legacy.gatewayHint === 'string' ? legacy.gatewayHint : ''),
    executionMode: legacy.executionMode === 'external-workflow' ? 'external-workflow' : 'smart-gateway',
    aiAutoAdapt: legacy.aiAutoAdapt !== false,
    localFallback: wasBrowser ? true : (wasGptSovits ? false : (legacy.localFallback !== false)),
    externalWorkflowName: typeof legacy.externalWorkflowName === 'string' ? legacy.externalWorkflowName : '',
    externalWorkflowJson: typeof legacy.externalWorkflowJson === 'string' ? legacy.externalWorkflowJson : '',
    aiAdaptedSpec: legacy.aiAdaptedSpec && typeof legacy.aiAdaptedSpec === 'object' ? cloneValue(legacy.aiAdaptedSpec) : null,
    baseUrl: resolvedBaseUrl,
    endpointUrl: resolvedEndpointUrl,
    method: typeof legacy.method === 'string' && legacy.method ? legacy.method : 'POST',
    apiKey: typeof legacy.apiKey === 'string' ? legacy.apiKey : '',
    model: typeof legacy.model === 'string' && legacy.model.trim()
      ? legacy.model.trim()
      : (proto === 'elevenlabs' ? 'eleven_multilingual_v2' : 'tts-1'),
    voice: typeof legacy.voice === 'string' && legacy.voice.trim() ? legacy.voice.trim() : 'alloy',
    speed: Number.isFinite(Number(legacy.speed)) ? Math.min(4, Math.max(0.25, Number(legacy.speed))) : 1,
    pitch: Number.isFinite(Number(legacy.pitch)) ? Math.min(2, Math.max(0.5, Number(legacy.pitch))) : 1,
    lang: typeof legacy.lang === 'string' && legacy.lang ? legacy.lang : 'zh-CN',
    voiceId: typeof legacy.voiceId === 'string' ? legacy.voiceId : '',
    stability: Number.isFinite(Number(legacy.stability)) ? Number(legacy.stability) : 0.5,
    similarityBoost: Number.isFinite(Number(legacy.similarityBoost)) ? Number(legacy.similarityBoost) : 0.8,
    referenceAudio: typeof legacy.referenceAudio === 'string' ? legacy.referenceAudio : '',
    promptText: typeof legacy.promptText === 'string' ? legacy.promptText : '',
    language: ['zh', 'ja', 'en'].includes(legacy.language) ? legacy.language : 'zh',
    format: ['mp3', 'wav', 'opus'].includes(legacy.format) ? legacy.format : 'mp3',
    headersJson: typeof legacy.headersJson === 'string' ? legacy.headersJson : '',
    bodyTemplate: typeof legacy.bodyTemplate === 'string' ? legacy.bodyTemplate : '',
    responsePath: typeof legacy.responsePath === 'string' ? legacy.responsePath : '',
    outputMime: typeof legacy.outputMime === 'string' && legacy.outputMime ? legacy.outputMime : 'audio/wav'
  };
}

export function defaultAudioProcessNodeData(overrides = {}) {
  return {
    mode: AUDIO_PROCESS_MODES.some(m => m[0] === overrides.mode) ? overrides.mode : 'none',
    volume: Number.isFinite(Number(overrides.volume)) ? Number(overrides.volume) : 1,
    playbackRate: Number.isFinite(Number(overrides.playbackRate)) ? Number(overrides.playbackRate) : 1,
    threshold: Number.isFinite(Number(overrides.threshold)) ? Number(overrides.threshold) : 0.015,
    targetPeak: Number.isFinite(Number(overrides.targetPeak)) ? Number(overrides.targetPeak) : 0.92,
    endpointUrl: typeof overrides.endpointUrl === 'string' ? overrides.endpointUrl : '',
    model: typeof overrides.model === 'string' ? overrides.model : '',
    strength: Number.isFinite(Number(overrides.strength)) ? Number(overrides.strength) : 0.75,
    method: typeof overrides.method === 'string' && overrides.method ? overrides.method : 'POST',
    apiKey: typeof overrides.apiKey === 'string' ? overrides.apiKey : '',
    headersJson: typeof overrides.headersJson === 'string' ? overrides.headersJson : '',
    bodyTemplate: typeof overrides.bodyTemplate === 'string' ? overrides.bodyTemplate : '',
    responsePath: typeof overrides.responsePath === 'string' ? overrides.responsePath : ''
  };
}

export function defaultTextProcessNodeData(overrides = {}) {
  return {
    mode: TEXT_PROCESS_MODES.some(m => m[0] === overrides.mode) ? overrides.mode : 'clean-stage',
    stripBrackets: overrides.stripBrackets !== false,
    stripMarkdown: overrides.stripMarkdown !== false,
    replacements: typeof overrides.replacements === 'string' ? overrides.replacements : '',
    llmInstruction: typeof overrides.llmInstruction === 'string' && overrides.llmInstruction.trim()
      ? overrides.llmInstruction
      : '将以下台词润色为自然口语，仅输出朗读文本'
  };
}

export function defaultAudioOutputNodeData(overrides = {}) {
  return {
    autoSaveMode: overrides.autoSaveMode === 'auto-library' ? 'auto-library' : 'ask',
    format: ['wav', 'mp3', 'opus'].includes(overrides.format) ? overrides.format : 'wav',
    ...(overrides.playback && { playback: normalizeTtsPlayback(overrides.playback) })
  };
}

export function normalizeTtsPlayback(source = {}) {
  return {
    autoVoice: source.autoVoice === true,
    autoUser: source.autoUser === true,
    autoOriginalVoice: source.autoOriginalVoice !== false,
    background: source.background === true,
    stopOnChatChange: source.stopOnChatChange !== false,
    rules: (Array.isArray(source.rules) ? source.rules : []).filter(rule => rule && typeof rule === 'object').map(rule => ({
      id: typeof rule.id === 'string' && rule.id ? rule.id : genId('voice-rule'),
      enabled: rule.enabled !== false,
      name: typeof rule.name === 'string' ? rule.name.slice(0, 100) : '',
      action: rule.action === 'include' ? 'include' : 'exclude',
      role: voiceRoles.some(([role]) => role === rule.role) ? rule.role : 'all',
      pattern: typeof rule.pattern === 'string' ? rule.pattern.slice(0, 310) : ''
    }))
  };
}

export function ttsPlaybackOutput(workflow) {
  return workflow?.nodes?.find(node => node.type === 'audio-output');
}

export function ttsPlaybackForWorkflow(settings, workflow) {
  const global = settings?.ttsWorkflows?.find(wf => wf.id === DEFAULT_TTS_WORKFLOW_ID);
  return ttsPlaybackOutput(workflow)?.data?.playback || ttsPlaybackOutput(global)?.data?.playback || voiceDefaults;
}

export function createTtsWorkflowNode(type, overrides = {}) {
  const normalizedType = TTS_NODE_TYPES.includes(type) ? type : 'tts-synthesize';
  const defaultLabels = {
    'reference-audio': '参考音频',
    'text-process': '文本预处理',
    'tts-params': '语音参数',
    'tts-synthesize': '语音合成',
    'audio-process': '音频处理',
    'audio-output': '试听与保存'
  };
  let baseData;
  if (normalizedType === 'reference-audio') baseData = defaultReferenceAudioNodeData(overrides.data);
  else if (normalizedType === 'text-process') baseData = defaultTextProcessNodeData(overrides.data);
  else if (normalizedType === 'tts-params') baseData = defaultTtsParamsNodeData(overrides.data);
  else if (normalizedType === 'audio-process') baseData = defaultAudioProcessNodeData(overrides.data);
  else if (normalizedType === 'audio-output') baseData = defaultAudioOutputNodeData(overrides.data);
  else baseData = defaultTtsSynthesizeNodeData(overrides.data);

  return {
    id: typeof overrides.id === 'string' && overrides.id ? overrides.id : genId('ttsnode'),
    type: normalizedType,
    label: typeof overrides.label === 'string' && overrides.label.trim() ? overrides.label.trim() : defaultLabels[normalizedType],
    badgeColor: sanitizeBadgeColor(overrides.badgeColor),
    x: Number.isFinite(Number(overrides.x)) ? Math.round(Number(overrides.x)) : 220,
    y: Number.isFinite(Number(overrides.y)) ? Math.round(Number(overrides.y)) : 160,
    data: baseData
  };
}

export function createDefaultTtsWorkflow(legacyTtsCfg = {}) {
  const synth = createTtsWorkflowNode('tts-synthesize', {
    id: 'tts-1',
    label: '语音合成',
    x: 80,
    y: 165,
    data: defaultTtsSynthesizeNodeData(legacyTtsCfg)
  });
  const proc = createTtsWorkflowNode('audio-process', {
    id: 'audio-1',
    label: '音频处理',
    x: 370,
    y: 165,
    data: defaultAudioProcessNodeData({ mode: 'none' })
  });
  const out = createTtsWorkflowNode('audio-output', {
    id: 'out-1',
    label: '试听与保存',
    x: 660,
    y: 165,
    data: defaultAudioOutputNodeData()
  });
  return {
    id: DEFAULT_TTS_WORKFLOW_ID,
    name: '默认全局语音流',
    binding: { kind: 'global', targetId: 'global', targetName: '默认全局语音流' },
    defaultBadgeColor: sanitizeBadgeColor(legacyTtsCfg.defaultBadgeColor),
    viewport: { x: 0, y: 0, zoom: 1 },
    nodes: [synth, proc, out],
    edges: [
      { id: 'e-tts-1-audio-1', source: 'tts-1', target: 'audio-1' },
      { id: 'e-audio-1-out-1', source: 'audio-1', target: 'out-1' }
    ]
  };
}

export function normalizeTtsWorkflow(raw, legacyTtsCfg = {}) {
  const base = createDefaultTtsWorkflow(legacyTtsCfg);
  if (!raw || typeof raw !== 'object') return base;
  const nodes = Array.isArray(raw.nodes) && raw.nodes.length
    ? raw.nodes.map(n => createTtsWorkflowNode(n?.type, n || {}))
    : base.nodes;
  const nodeIds = new Set(nodes.map(n => n.id));
  const seenEdges = new Set();
  const edges = Array.isArray(raw.edges)
    ? raw.edges
        .filter(e => e && typeof e.source === 'string' && typeof e.target === 'string' && e.source !== e.target && nodeIds.has(e.source) && nodeIds.has(e.target))
        .filter(e => {
          const pair = `${e.source}->${e.target}`;
          if (seenEdges.has(pair)) return false;
          seenEdges.add(pair);
          return true;
        })
        .map(e => {
          const label = normalizeWorkflowEdgeLabel(e.label);
          return { id: typeof e.id === 'string' && e.id ? e.id : `e-${e.source}-${e.target}`,
            source: e.source, target: e.target, ...(label && { label }) };
        })
    : (Array.isArray(raw.nodes) && raw.nodes.length ? [] : base.edges);
  const vp = raw.viewport && typeof raw.viewport === 'object' ? raw.viewport : {};
  const binding = raw.binding && typeof raw.binding === 'object'
    ? {
        kind: ['global', 'character', 'custom'].includes(raw.binding.kind) ? raw.binding.kind : 'custom',
        targetId: typeof raw.binding.targetId === 'string' ? raw.binding.targetId : '',
        ...(typeof raw.binding.gameMediaId === 'string' && raw.binding.gameMediaId && { gameMediaId: raw.binding.gameMediaId }),
        targetName: typeof raw.binding.targetName === 'string' ? raw.binding.targetName : ''
      }
    : { kind: raw.id === DEFAULT_TTS_WORKFLOW_ID ? 'global' : 'custom', targetId: raw.id === DEFAULT_TTS_WORKFLOW_ID ? 'global' : '', targetName: '' };

  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : genId('ttswf'),
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : '未命名语音工作流',
    binding,
    defaultBadgeColor: sanitizeBadgeColor(raw.defaultBadgeColor),
    viewport: normalizeWorkflowViewport(vp),
    nodes,
    edges
  };
}

function scrubTtsNodeListSecrets(nodes = []) {
  return cloneValue(nodes).map(node => {
    if (!node?.data) return node;
    if ('apiKey' in node.data) node.data.apiKey = '';
    if (typeof node.data.headersJson === 'string' && node.data.headersJson.trim()) {
      try {
        const parsed = JSON.parse(node.data.headersJson);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          let changed = false;
          for (const [k, v] of Object.entries(parsed)) {
            if (/authorization|api[-_]?key|token|secret/i.test(k) && typeof v === 'string' && !v.includes('{{apiKey}}')) {
              parsed[k] = '';
              changed = true;
            }
          }
          if (changed) node.data.headersJson = JSON.stringify(parsed, null, 2);
        }
      } catch {}
    }
    return node;
  });
}

export function normalizeTtsPreset(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const normalized = normalizeTtsWorkflow({
    id: raw.id || genId('ttspreset'),
    name: raw.name || '自定义语音预设',
    defaultBadgeColor: raw.defaultBadgeColor,
    nodes: raw.nodes,
    edges: raw.edges,
    viewport: raw.viewport
  });
  return {
    id: normalized.id,
    name: String(raw.name || normalized.name || '自定义语音预设').trim().slice(0, 60) || '自定义语音预设',
    createdAt: typeof raw.createdAt === 'string' && raw.createdAt ? raw.createdAt : new Date().toISOString(),
    defaultBadgeColor: normalized.defaultBadgeColor || '',
    nodes: scrubTtsNodeListSecrets(normalized.nodes),
    edges: cloneValue(normalized.edges)
  };
}

export function createCustomTtsPreset(workflow, name = '') {
  const cleanName = String(name || workflow?.name || '自定义语音预设').trim().slice(0, 60) || '自定义语音预设';
  const normalized = normalizeTtsWorkflow(workflow || createDefaultTtsWorkflow());
  return {
    id: genId('ttspreset'),
    name: cleanName,
    createdAt: new Date().toISOString(),
    defaultBadgeColor: normalized.defaultBadgeColor || '',
    nodes: scrubTtsNodeListSecrets(normalized.nodes),
    edges: cloneValue(normalized.edges)
  };
}

export function applyCustomTtsPreset(targetWorkflow, preset) {
  if (!targetWorkflow || !preset) return targetWorkflow;
  const norm = normalizeTtsPreset(preset);
  if (!norm) return targetWorkflow;
  const playback = ttsPlaybackOutput(targetWorkflow)?.data.playback;
  targetWorkflow.defaultBadgeColor = norm.defaultBadgeColor || '';
  targetWorkflow.nodes = cloneValue(norm.nodes);
  targetWorkflow.edges = cloneValue(norm.edges);
  if (playback && !ttsPlaybackOutput(targetWorkflow)?.data.playback) {
    const output = ttsPlaybackOutput(targetWorkflow) || appendPlaybackOutput(targetWorkflow);
    output.data.playback = playback;
  }
  targetWorkflow.viewport = { x: 0, y: 0, zoom: 1 };
  return targetWorkflow;
}

function appendPlaybackOutput(workflow) {
  const x = workflow.nodes.reduce((right, node) => Math.max(right, node.x), 0) + 290;
  const node = createTtsWorkflowNode('audio-output', { x, y: 165 });
  workflow.nodes.push(node);
  return node;
}

export function ensureTtsWorkflowsState(settings) {
  if (!settings || typeof settings !== 'object') return [];
  const legacyCfg = settings.tts || {};
  const list = Array.isArray(settings.ttsWorkflows)
    ? settings.ttsWorkflows.map(wf => normalizeTtsWorkflow(wf, legacyCfg))
    : [];
  let existingDefault = list.find(w => w.id === DEFAULT_TTS_WORKFLOW_ID || w.binding?.kind === 'global');
  if (!existingDefault) {
    existingDefault = createDefaultTtsWorkflow(legacyCfg);
    list.unshift(existingDefault);
  } else if (existingDefault.id !== DEFAULT_TTS_WORKFLOW_ID) {
    existingDefault.id = DEFAULT_TTS_WORKFLOW_ID;
  }
  const output = ttsPlaybackOutput(existingDefault) || appendPlaybackOutput(existingDefault);
  if (settings.voicePlayback || settings.autoVoice === true) {
    output.data.playback ||= normalizeTtsPlayback({ ...settings.voicePlayback, autoVoice: settings.autoVoice === true });
  }
  delete settings.voicePlayback;
  delete settings.autoVoice;
  settings.ttsWorkflows = list;
  if (!settings.activeTtsWorkflowId || !list.some(w => w.id === settings.activeTtsWorkflowId)) {
    settings.activeTtsWorkflowId = DEFAULT_TTS_WORKFLOW_ID;
  }
  settings.ttsWorkflowPresets = Array.isArray(settings.ttsWorkflowPresets)
    ? settings.ttsWorkflowPresets.map(normalizeTtsPreset).filter(Boolean)
    : [];
  return list;
}

export function syncLegacyTtsFromDefaultWorkflow(settings) {
  if (!settings || typeof settings !== 'object') return;
  const workflows = ensureTtsWorkflowsState(settings);
  const def = workflows.find(w => w.id === DEFAULT_TTS_WORKFLOW_ID) || workflows[0];
  const synthNode = def?.nodes?.find(n => n.type === 'tts-synthesize');
  const paramNode = def?.nodes?.find(n => n.type === 'tts-params');
  if (!synthNode) return;
  const d = synthNode.data || {};
  const p = paramNode?.data || {};
  const previousConnection = settings.tts;
  settings.tts = {
    ...(settings.tts || {}),
    protocol: d.protocol || 'custom-http',
    gatewayHint: d.gatewayHint || '',
    baseUrl: d.baseUrl || d.endpointUrl || '',
    endpointUrl: d.endpointUrl || '',
    localFallback: d.localFallback !== false,
    model: p.modelOverride || d.model || 'tts-1',
    apiKey: d.apiKey ?? '',
    voice: p.voiceOverride || d.voice || 'alloy',
    speed: Number(p.speed || d.speed) || 1,
    voiceId: d.voiceId ?? '',
    referenceAudio: d.referenceAudio ?? '',
    promptText: d.promptText ?? '',
    language: p.language || d.language || 'zh'
  };
  updateInheritedConnections(settings,'tts',previousConnection);
}

export function createDedicatedTtsWorkflow({ name, binding, baseWorkflow = null, legacyOverride = null, defaultVoice = '', legacyTtsCfg = {} }) {
  const source = baseWorkflow ? normalizeTtsWorkflow(cloneValue(baseWorkflow), legacyTtsCfg) : createDefaultTtsWorkflow(legacyTtsCfg);
  const idMap = new Map();
  const nodes = source.nodes.map((node, idx) => {
    const newId = `${node.type.split('-')[0]}-${idx + 1}-${Math.random().toString(36).slice(2, 6)}`;
    idMap.set(node.id, newId);
    return { ...cloneValue(node), id: newId };
  });
  const edges = source.edges
    .map(e => ({
      id: `e-${idMap.get(e.source)}-${idMap.get(e.target)}`,
      source: idMap.get(e.source),
      target: idMap.get(e.target)
    }))
    .filter(e => e.source && e.target);

  const primarySynth = nodes.find(n => n.type === 'tts-synthesize');
  if (primarySynth) {
    if (defaultVoice && typeof defaultVoice === 'string' && defaultVoice.trim()) {
      primarySynth.data.voice = defaultVoice.trim();
    }
    if (legacyOverride && legacyOverride.enabled) {
      primarySynth.data = defaultTtsSynthesizeNodeData({ ...primarySynth.data, ...legacyOverride });
    }
  }

  return {
    id: genId('ttswf'),
    name: String(name || '').trim() || '专属语音工作流',
    binding: {
      kind: binding?.kind || 'custom',
      targetId: binding?.targetId || '',
      ...(binding?.gameMediaId && { gameMediaId: binding.gameMediaId }),
      targetName: binding?.targetName || String(name || '').trim()
    },
    viewport: { x: 0, y: 0, zoom: 1 },
    nodes,
    edges
  };
}

export function findBoundTtsWorkflow(workflows = [], kind, targetId, gameMediaId) {
  if (!Array.isArray(workflows) || !targetId) return null;
  return workflows.find(wf => matchesWorkflowTarget(wf, kind, targetId, gameMediaId)) || null;
}

export function resolveTtsWorkflowForTask(settings, { character = null, explicitWorkflowId = '' } = {}) {
  const workflows = Array.isArray(settings?.ttsWorkflows) && settings.ttsWorkflows.some(wf => wf?.id === DEFAULT_TTS_WORKFLOW_ID)
    ? settings.ttsWorkflows : ensureTtsWorkflowsState(settings);
  const byId = id => workflows.find(w => w.id === id) || null;
  if (explicitWorkflowId) {
    const explicit = byId(explicitWorkflowId);
    if (explicit) return { workflow: explicit, source: 'explicit' };
  }
  if (character && character.ttsWorkflowId !== null) {
    const charById = character.ttsWorkflowId ? byId(character.ttsWorkflowId) : null;
    if (charById) return { workflow: charById, source: 'character' };
    const charByBinding = findBoundTtsWorkflow(workflows, 'character', character.id, character.gameMediaId);
    if (charByBinding) return { workflow: charByBinding, source: 'character' };
  }
  const def = byId(DEFAULT_TTS_WORKFLOW_ID) || workflows[0];
  return { workflow: def, source: 'global' };
}

export function getTtsNodeSubtitle(node) {
  if (!node) return '';
  const d = node.data || {};
  if (node.type === 'reference-audio') {
    if (d.audioDataUrl) return d.audioName ? d.audioName.slice(0, 14) : '已载入参考音频';
    if (d.serverPath) return d.serverPath.slice(0, 18);
    return '未选择参考音频';
  }
  if (node.type === 'tts-params') {
    const langLabel = d.language === 'ja' ? '日语' : d.language === 'en' ? '英语' : '中文';
    return `${langLabel} · ${Number(d.speed) || 1}× · ${d.emotion || '自然'}`;
  }
  if (node.type === 'tts-synthesize') {
    const p = d.protocol || 'custom-http';
    const spd = Number(d.speed) || 1;
    if (p === 'openai') return `OpenAI · ${d.voice || 'alloy'}`;
    if (p === 'elevenlabs') return 'ElevenLabs';
    if (d.executionMode === 'external-workflow') return '外部工作流';
    if (d.gatewayHint === 'gptsovits') return `GPT-SoVITS · ${d.language || 'zh'}`;
    if (!String(d.endpointUrl || d.baseUrl || '').trim() && d.localFallback !== false) return `自定义 API · 本地语音 (${spd}×)`;
    return '自定义 API';
  }
  if (node.type === 'audio-process') {
    const mode = d.mode || 'none';
    if (mode === 'none') return '不处理';
    if (mode === 'playback') return `音量 ${Math.round((Number(d.volume) || 1) * 100)}% · ${Number(d.playbackRate) || 1}×`;
    if (mode === 'trim-silence') return '裁剪静音';
    if (mode === 'normalize') return '响度归一';
    if (mode === 'custom-http') return '自定义 API';
    return '不处理';
  }
  if (node.type === 'text-process') {
    const m = d.mode || 'passthrough';
    if (m === 'clean-stage') return '去旁白清洗';
    if (m === 'pronunciation') return '词典替换';
    if (m === 'llm-rewrite') return 'AI 润色';
    return '直通';
  }
  if (node.type === 'audio-output') {
    return `试听 · 可保留/下载 (${String(d.format || 'wav').toUpperCase()})`;
  }
  return '';
}

export function canConnectTtsNodes(workflow, sourceId, targetId) {
  if (!workflow || !sourceId || !targetId) return { ok: false, reason: '连接端点无效' };
  if (sourceId === targetId) return { ok: false, reason: '节点不能连接到自身' };
  const nodeIds = new Set((workflow.nodes || []).map(n => n.id));
  if (!nodeIds.has(sourceId) || !nodeIds.has(targetId)) return { ok: false, reason: '节点不存在' };
  if ((workflow.edges || []).some(e => e.source === sourceId && e.target === targetId)) {
    return { ok: false, reason: '这两个节点之间已存在连线' };
  }
  const adj = new Map();
  for (const n of workflow.nodes) adj.set(n.id, []);
  for (const e of workflow.edges) {
    if (adj.has(e.source)) adj.get(e.source).push(e.target);
  }
  const stack = [targetId];
  const visited = new Set();
  while (stack.length) {
    const cur = stack.pop();
    if (cur === sourceId) return { ok: false, reason: '连线会造成语音工作流循环，已阻止' };
    if (visited.has(cur)) continue;
    visited.add(cur);
    for (const nxt of adj.get(cur) || []) stack.push(nxt);
  }
  return { ok: true, reason: '' };
}

export function topologicalSortTtsWorkflow(workflow) {
  const nodes = workflow?.nodes || [];
  const edges = workflow?.edges || [];
  const nodeMap = new Map(nodes.map(n => [n.id, n]));
  const inDegree = new Map(nodes.map(n => [n.id, 0]));
  const adj = new Map(nodes.map(n => [n.id, []]));

  for (const e of edges) {
    if (!nodeMap.has(e.source) || !nodeMap.has(e.target)) continue;
    adj.get(e.source).push(e.target);
    inDegree.set(e.target, (inDegree.get(e.target) || 0) + 1);
  }

  const queue = nodes
    .filter(n => inDegree.get(n.id) === 0)
    .sort((a, b) => (a.x - b.x) || (a.y - b.y));
  const ordered = [];

  while (queue.length) {
    const current = queue.shift();
    ordered.push(current);
    for (const nextId of adj.get(current.id) || []) {
      const rem = inDegree.get(nextId) - 1;
      inDegree.set(nextId, rem);
      if (rem === 0) {
        queue.push(nodeMap.get(nextId));
        queue.sort((a, b) => (a.x - b.x) || (a.y - b.y));
      }
    }
  }

  if (ordered.length !== nodes.length) {
    throw new Error('语音工作流存在循环连接，请先断开回环连线');
  }
  return ordered;
}

export const autoLayoutTtsWorkflow = arrangeWorkflowNodes;

export function summarizeTtsWorkflow(workflow) {
  if (!workflow?.nodes?.length) return '空语音工作流';
  let ordered;
  try { ordered = topologicalSortTtsWorkflow(workflow); } catch { ordered = workflow.nodes; }
  return ordered.map(n => `${n.label} (${getTtsNodeSubtitle(n)})`).join(' → ');
}

export function scrubTtsWorkflowSecrets(workflows) {
  if (!Array.isArray(workflows)) return [];
  return cloneValue(workflows).map(wf => ({
    ...wf,
    nodes: scrubTtsNodeListSecrets(wf?.nodes || [])
  }));
}

export function scrubTtsPresetSecrets(presets) {
  if (!Array.isArray(presets)) return [];
  return cloneValue(presets).map(p => ({
    ...p,
    nodes: scrubTtsNodeListSecrets(p?.nodes || [])
  }));
}

export function applyTextProcess(rawText, cfg = {}) {
  let out = String(rawText || '');
  const mode = cfg.mode || 'passthrough';
  if (mode === 'clean-stage') {
    if (cfg.stripBrackets !== false) {
      out = out
        .replace(/（[^（）\r\n]{1,60}）/g, ' ')
        .replace(/\([^()\r\n]{1,60}\)/g, ' ')
        .replace(/【[^【】\r\n]{1,60}】/g, ' ')
        .replace(/\*[^*\r\n]{1,60}\*/g, ' ');
    }
    if (cfg.stripMarkdown !== false) {
      out = out.replace(/[`*_~>#]+/g, '');
    }
    out = out.replace(/\s+/g, ' ').replace(/\s+([，。！？、,.!?])/g, '$1').replace(/([，。！？、])\s+/g, '$1').trim();
  } else if (mode === 'pronunciation') {
    const lines = String(cfg.replacements || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    for (const line of lines) {
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const from = line.slice(0, eq).trim();
      const to = line.slice(eq + 1).trim();
      const regexMatch = /^\/(.+)\/([gimuy]*)$/.exec(from);
      if (regexMatch) {
        try { out = out.replace(new RegExp(regexMatch[1], regexMatch[2] || 'g'), to); } catch {}
      } else {
        out = out.split(from).join(to);
      }
    }
  }
  return out.trim() || String(rawText || '').trim();
}

export function encodeWavFromAudioBuffer(audioBuffer, startFrame = 0, endFrame = null, gain = 1) {
  const numCh = Math.max(1, audioBuffer.numberOfChannels || 1);
  const sr = audioBuffer.sampleRate || 24000;
  const total = audioBuffer.length;
  const s = Math.max(0, Math.min(total - 1, Math.floor(startFrame)));
  const e = endFrame == null ? total : Math.max(s + 1, Math.min(total, Math.ceil(endFrame)));
  const frames = e - s;
  const bytesPerSample = 2;
  const blockAlign = numCh * bytesPerSample;
  const dataSize = frames * blockAlign;
  const buf = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buf);

  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numCh, true);
  view.setUint32(24, sr, true);
  view.setUint32(28, sr * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  const channels = [];
  for (let ch = 0; ch < numCh; ch++) channels.push(audioBuffer.getChannelData(ch));

  let offset = 44;
  for (let i = s; i < e; i++) {
    for (let ch = 0; ch < numCh; ch++) {
      const sample = Math.max(-1, Math.min(1, (channels[ch][i] || 0) * gain));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7FFF, true);
      offset += 2;
    }
  }
  return new Blob([buf], { type: 'audio/wav' });
}

export async function processAudioInBrowser(blob, cfg = {}) {
  const mode = cfg.mode || 'none';
  if (!blob || mode === 'none') {
    return { blob, volume: 1, playbackRate: 1 };
  }
  if (mode === 'playback') {
    return {
      blob,
      volume: Math.min(1, Math.max(0, Number(cfg.volume) || 1)),
      playbackRate: Math.min(2.5, Math.max(0.5, Number(cfg.playbackRate) || 1))
    };
  }
  const AudioCtx = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!AudioCtx || (mode !== 'trim-silence' && mode !== 'normalize')) {
    return { blob, volume: 1, playbackRate: 1 };
  }
  let ctx;
  try {
    ctx = new AudioCtx();
    const arr = await blob.arrayBuffer();
    const decoded = await ctx.decodeAudioData(arr);
    if (mode === 'trim-silence') {
      const thresh = Math.min(0.2, Math.max(0.002, Number(cfg.threshold) || 0.015));
      const pad = Math.round((decoded.sampleRate || 24000) * 0.025);
      const ch0 = decoded.getChannelData(0);
      let start = 0;
      let end = ch0.length;
      while (start < ch0.length && Math.abs(ch0[start]) < thresh) start++;
      while (end > start + 1 && Math.abs(ch0[end - 1]) < thresh) end--;
      if (start >= end - 1) return { blob, volume: 1, playbackRate: 1 };
      const wav = encodeWavFromAudioBuffer(decoded, Math.max(0, start - pad), Math.min(ch0.length, end + pad), 1);
      return { blob: wav, volume: 1, playbackRate: 1 };
    }
    if (mode === 'normalize') {
      let peak = 0;
      for (let ch = 0; ch < decoded.numberOfChannels; ch++) {
        const data = decoded.getChannelData(ch);
        for (let i = 0; i < data.length; i++) {
          const abs = Math.abs(data[i]);
          if (abs > peak) peak = abs;
        }
      }
      const targetPeak = Math.min(0.99, Math.max(0.2, Number(cfg.targetPeak) || 0.92));
      const gain = peak > 0.001 ? Math.min(6, targetPeak / peak) : 1;
      const wav = encodeWavFromAudioBuffer(decoded, 0, decoded.length, gain);
      return { blob: wav, volume: 1, playbackRate: 1 };
    }
    return { blob, volume: 1, playbackRate: 1 };
  } catch {
    return { blob, volume: 1, playbackRate: 1 };
  } finally {
    await ctx?.close?.().catch(() => {});
  }
}

async function blobToBase64(blob) {
  const buf = new Uint8Array(await blob.arrayBuffer());
  if (typeof Buffer !== 'undefined') return Buffer.from(buf).toString('base64');
  let bin = '';
  const step = 0x8000;
  for (let i = 0; i < buf.length; i += step) {
    bin += String.fromCharCode(...buf.subarray(i, i + step));
  }
  return btoa(bin);
}

export async function executeTtsWorkflow(workflow, {
  text = '',
  characterVoice = '',
  apiCall,
  rewriteTextCall = null,
  adaptCustomApiCall = null,
  processAudio = processAudioInBrowser,
  signal,
  onNodeStatus
} = {}) {
  if (!workflow?.nodes?.length) throw new Error('当前语音工作流为空，请至少添加一个「语音合成」节点');
  const conflicts = detectTtsWorkflowConflicts(workflow);
  if (conflicts.length) {
    for (const c of conflicts) {
      for (const nid of c.nodeIds || []) onNodeStatus?.(nid, 'error', c.title);
    }
    throw new WorkflowConflictError({
      workflowKind: 'tts',
      workflowId: workflow.id,
      workflowName: workflow.name,
      conflicts,
      logs: []
    });
  }

  const ordered = topologicalSortTtsWorkflow(workflow);
  if (!ordered.some(n => n.type === 'tts-synthesize')) {
    throw new Error('当前语音工作流中缺少「语音合成」节点，请先在画布添加');
  }

  const incoming = new Map(ordered.map(n => [n.id, []]));
  for (const e of workflow.edges || []) {
    if (incoming.has(e.target) && incoming.has(e.source)) incoming.get(e.target).push(e.source);
  }

  const outputs = new Map();
  const logs = [];
  let lastResult = null;
  const outputNodeIds = [];

  for (const node of ordered) {
    if (signal?.aborted) throw new Error('语音工作流执行已取消');
    const predIds = incoming.get(node.id) || [];
    const predOutputs = predIds.map(id => outputs.get(id)).filter(Boolean);
    const modifiedTexts = predOutputs.filter(o => o.textModified && o.text).map(o => o.text);
    const hasModText = modifiedTexts.length > 0;
    const inheritedText = (hasModText ? modifiedTexts.pop() : predOutputs.map(o => o.text).filter(Boolean).pop()) || String(text || '');
    const inheritedAudio = predOutputs.find(o => o.audio)?.audio || null;
    const inheritedRefAudio = predOutputs.reduce((acc, o) => (o.refAudio ? { ...acc, ...o.refAudio } : acc), null);
    const inheritedParams = predOutputs.reduce((acc, o) => (o.params ? { ...acc, ...o.params } : acc), null);

    onNodeStatus?.(node.id, 'running', node.label);
    try {
      if (node.type === 'reference-audio') {
        const d = node.data || {};
        const refAudio = (d.audioDataUrl || d.serverPath)
          ? {
              ...(d.serverPath ? { referenceAudio: d.serverPath } : {}),
              ...(d.audioDataUrl ? { referenceAudioDataUrl: d.audioDataUrl } : {}),
              ...(d.promptText ? { promptText: d.promptText } : {}),
              ...(d.promptLang ? { promptLang: d.promptLang } : {})
            }
          : inheritedRefAudio;
        outputs.set(node.id, {
          text: inheritedText,
          textModified: hasModText,
          audio: inheritedAudio,
          refAudio,
          params: inheritedParams
        });
        const detail = d.audioDataUrl ? `已注入参考音频（${d.audioName || '样本'}）` : (d.serverPath ? `服务端参考：${d.serverPath}` : '未指定参考音频');
        logs.push({ nodeId: node.id, label: node.label, type: node.type, detail });
        onNodeStatus?.(node.id, 'done', detail);
      } else if (node.type === 'text-process') {
        let nextText = applyTextProcess(inheritedText, node.data);
        if (node.data?.mode === 'llm-rewrite' && typeof rewriteTextCall === 'function') {
          const rewritten = await rewriteTextCall(nextText, node.data, signal);
          if (typeof rewritten === 'string' && rewritten.trim()) nextText = rewritten.trim();
        }
        outputs.set(node.id, { text: nextText, textModified: true, audio: inheritedAudio, refAudio: inheritedRefAudio, params: inheritedParams });
        logs.push({ nodeId: node.id, label: node.label, type: node.type, detail: `${getTtsNodeSubtitle(node)}（${nextText.slice(0, 18)}…）` });
        onNodeStatus?.(node.id, 'done', getTtsNodeSubtitle(node));
      } else if (node.type === 'tts-params') {
        const d = node.data || {};
        const params = {
          ...(d.voiceOverride?.trim() ? { voice: d.voiceOverride.trim() } : {}),
          ...(d.modelOverride?.trim() ? { model: d.modelOverride.trim() } : {}),
          language: d.language || 'zh',
          speed: Number(d.speed) || 1,
          pitch: Number(d.pitch) || 1,
          emotion: d.emotion || '自然',
          format: d.format || 'wav',
          stability: Number.isFinite(Number(d.stability)) ? Number(d.stability) : 0.5,
          similarityBoost: Number.isFinite(Number(d.similarityBoost)) ? Number(d.similarityBoost) : 0.8,
          temperature: Number(d.temperature) || 1,
          topK: Number(d.topK) || 15,
          topP: Number(d.topP) || 1
        };
        outputs.set(node.id, {
          text: inheritedText,
          textModified: hasModText,
          audio: inheritedAudio,
          refAudio: inheritedRefAudio,
          params: inheritedParams ? { ...inheritedParams, ...params } : params
        });
        const detail = `${params.language} · ${params.speed}× · ${params.emotion}`;
        logs.push({ nodeId: node.id, label: node.label, type: node.type, detail });
        onNodeStatus?.(node.id, 'done', detail);
      } else if (node.type === 'tts-synthesize') {
        const d = node.data || {};
        const applyParams = d.executionMode !== 'external-workflow' && inheritedParams;
        const adaptedSpec = d.aiAdaptedSpec && typeof d.aiAdaptedSpec === 'object' ? d.aiAdaptedSpec : {};
        const effectiveVoice = (applyParams && inheritedParams.voice)
          ? inheritedParams.voice
          : (workflow.binding?.kind === 'character'
            ? (d.voice || characterVoice || 'alloy')
            : (characterVoice || d.voice || 'alloy'));

        let effectiveConfig = {
          ...d,
          ...(inheritedRefAudio || {}),
          ...(applyParams ? inheritedParams : {}),
          ...(d.protocol === 'custom-http' && adaptedSpec.bodyTemplate && !d.bodyTemplate ? { bodyTemplate: adaptedSpec.bodyTemplate } : {}),
          ...(d.protocol === 'custom-http' && adaptedSpec.responsePath && !d.responsePath ? { responsePath: adaptedSpec.responsePath } : {}),
          voice: effectiveVoice,
          ...(d.protocol === 'elevenlabs' && effectiveVoice && effectiveVoice !== 'alloy' && !d.voiceId
            ? { voiceId: effectiveVoice }
            : {})
        };

        const useLocalBrowserFallback = effectiveConfig.protocol === 'browser' || (
          effectiveConfig.protocol === 'custom-http'
          && !String(effectiveConfig.endpointUrl || effectiveConfig.baseUrl || '').trim()
          && effectiveConfig.executionMode !== 'external-workflow'
          && effectiveConfig.localFallback !== false
        );

        if (useLocalBrowserFallback) {
          const out = {
            kind: 'browser',
            text: inheritedText,
            config: effectiveConfig,
            volume: 1,
            playbackRate: Number(effectiveConfig.speed) || 1
          };
          outputs.set(node.id, { text: inheritedText, audio: out, refAudio: inheritedRefAudio, params: inheritedParams });
          lastResult = out;
          logs.push({ nodeId: node.id, label: node.label, type: node.type, detail: '设备本地语音就绪' });
          onNodeStatus?.(node.id, 'done', '设备本地语音就绪');
        } else {
          let blob;
          try {
            blob = await apiCall('tts', { config: effectiveConfig, text: inheritedText }, signal);
          } catch (firstErr) {
            if (firstErr?.isWorkflowConflict) {
              throw new WorkflowConflictError({
                message: firstErr.message,
                code: firstErr.conflictCode || 'EXTERNAL_WORKFLOW_CONFLICT',
                workflowKind: 'tts',
                workflowId: workflow.id,
                workflowName: workflow.name,
                conflicts: [{
                  code: firstErr.conflictCode || 'EXTERNAL_WORKFLOW_CONFLICT',
                  severity: 'error',
                  title: '外部语音工作流冲突 / 报错',
                  message: firstErr.message,
                  nodeIds: [node.id],
                  nodeLabels: [node.label],
                  suggestion: '请检查外部语音服务地址与工作流配置，或下载报错日志包 (.zip) 排查。'
                }],
                logs: [...logs, { nodeId: node.id, label: node.label, type: node.type, detail: `报错：${firstErr.message}` }],
                externalDetail: firstErr.externalDetail || null,
                cause: firstErr
              });
            }
            if (
              d.protocol === 'custom-http'
              && d.executionMode !== 'external-workflow'
              && d.aiAutoAdapt !== false
              && typeof adaptCustomApiCall === 'function'
              && !signal?.aborted
            ) {
              const adapted = await adaptCustomApiCall({
                kind: 'tts',
                config: sanitizeForDiagnosticLog(effectiveConfig),
                errorMessage: firstErr.message,
                signal
              }).catch(() => null);
              if (adapted && (adapted.bodyTemplate || adapted.responsePath || adapted.endpointUrl)) {
                d.aiAdaptedSpec = adapted;
                effectiveConfig = {
                  ...effectiveConfig,
                  ...(adapted.endpointUrl ? { endpointUrl: adapted.endpointUrl } : {}),
                  ...(adapted.bodyTemplate ? { bodyTemplate: adapted.bodyTemplate } : {}),
                  ...(adapted.responsePath ? { responsePath: adapted.responsePath } : {})
                };
                blob = await apiCall('tts', { config: effectiveConfig, text: inheritedText }, signal);
              } else {
                throw firstErr;
              }
            } else {
              throw firstErr;
            }
          }
          if (!blob) throw new Error(`节点「${node.label}」未返回音频`);
          const out = { kind: 'blob', text: inheritedText, config: effectiveConfig, blob, volume: 1, playbackRate: Number(effectiveConfig.pitch) || 1 };
          outputs.set(node.id, { text: inheritedText, audio: out, refAudio: inheritedRefAudio, params: inheritedParams });
          lastResult = out;
          logs.push({ nodeId: node.id, label: node.label, type: node.type, detail: getTtsNodeSubtitle({ ...node, data: effectiveConfig }) });
          onNodeStatus?.(node.id, 'done', '合成音频完成');
        }
      } else if (node.type === 'audio-process') {
        const d = node.data || {};
        const srcAudio = inheritedAudio || lastResult;
        const mode = d.mode || 'none';
        let nextAudio = srcAudio;
        if (srcAudio && mode !== 'none') {
          if (srcAudio.kind === 'browser') {
            nextAudio = {
              ...srcAudio,
              volume: mode === 'playback' ? Math.min(1, Math.max(0, Number(d.volume) || 1)) : srcAudio.volume,
              playbackRate: mode === 'playback' ? Math.min(2.5, Math.max(0.5, Number(d.playbackRate) || 1)) : srcAudio.playbackRate
            };
          } else if (srcAudio.blob) {
            if (mode === 'custom-http') {
              const audioB64 = await blobToBase64(srcAudio.blob);
              const outBlob = await apiCall('tts-process', {
                config: d,
                audio: audioB64,
                mime: srcAudio.blob.type || 'audio/wav'
              }, signal);
              nextAudio = { ...srcAudio, blob: outBlob };
            } else {
              const processed = await processAudio(srcAudio.blob, d);
              nextAudio = {
                ...srcAudio,
                blob: processed.blob || srcAudio.blob,
                volume: processed.volume ?? 1,
                playbackRate: processed.playbackRate ?? 1
              };
            }
          }
        }
        outputs.set(node.id, { text: inheritedText, audio: nextAudio, refAudio: inheritedRefAudio, params: inheritedParams });
        if (nextAudio) lastResult = nextAudio;
        logs.push({ nodeId: node.id, label: node.label, type: node.type, detail: getTtsNodeSubtitle(node) });
        onNodeStatus?.(node.id, 'done', getTtsNodeSubtitle(node));
      } else if (node.type === 'audio-output') {
        const srcAudio = inheritedAudio || lastResult;
        outputs.set(node.id, { text: inheritedText, audio: srcAudio, refAudio: inheritedRefAudio, params: inheritedParams });
        if (srcAudio) lastResult = srcAudio;
        outputNodeIds.push(node.id);
        const detail = srcAudio ? '已就绪 · 可试听并决定保留或下载' : '无上游音频';
        logs.push({ nodeId: node.id, label: node.label, type: node.type, detail });
        onNodeStatus?.(node.id, 'done', detail);
      }
    } catch (error) {
      onNodeStatus?.(node.id, 'error', error.message);
      throw error;
    }
  }

  const sinkIds = ordered.filter(n => !(workflow.edges || []).some(e => e.source === n.id) && outputs.get(n.id)?.audio);
  const finalOut = sinkIds.length ? outputs.get(sinkIds[0].id).audio : lastResult;
  if (!finalOut) throw new Error('语音工作流未产出任何音频结果');
  return { ...finalOut, logs, outputNodeIds };
}
