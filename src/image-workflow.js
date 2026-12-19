import { matchesWorkflowTarget } from './card-identity.js';
import { updateInheritedConnections } from './local-config.js';
import { normalizeWorkflowViewport, arrangeWorkflowNodes, normalizeWorkflowEdgeLabel } from './workflow-layout.js';
import {
  WorkflowConflictError,
  detectImageWorkflowConflicts,
  sanitizeForDiagnosticLog
} from './workflow-diagnostics.js';

const cloneValue = value => structuredClone(value);
const genId = prefix => `${prefix}-${globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`}`;
export const sanitizeBadgeColor = v => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v.trim()) ? v.trim().toLowerCase() : '');

export const DEFAULT_IMAGE_WORKFLOW_ID = 'default-image-workflow';

export const IMAGE_PROTOCOLS = [
  ['openai', 'OpenAI（可自定义）'],
  ['gemini', 'Google Gemini'],
  ['custom-http', '自定义 API']
];

export const IMAGE_PROCESS_MODES = [
  ['none', '不处理'],
  ['resize', '尺寸缩放'],
  ['crop-ratio', '比例裁剪'],
  ['remove-bg', '智能抠图去背景'],
  ['enhance', '色彩微调'],
  ['compress', '格式与画质压缩'],
  ['custom-http', '自定义后处理 API']
];

export const PROMPT_PROCESS_MODES = [
  ['passthrough', '直通'],
  ['template', '模板前后缀拼接'],
  ['llm-enhance', '叙事 AI 润色']
];

export const IMAGE_ASPECT_RATIOS = [
  ['16:9', '16:9 横屏（1344×768）', 1344, 768],
  ['2:3', '2:3 竖屏立绘（896×1344）', 896, 1344],
  ['3:4', '3:4 半身人像（896×1152）', 896, 1152],
  ['1:1', '1:1 方形构图（1024×1024）', 1024, 1024],
  ['9:16', '9:16 全屏竖图（768×1344）', 768, 1344],
  ['custom', '自定义宽高', 1024, 1024]
];

export const IMAGE_SAMPLERS = [
  'DPM++ 2M',
  'DPM++ 2M Karras',
  'DPM++ SDE',
  'Euler a',
  'Euler',
  'UniPC',
  'DDIM'
];

export const IMAGE_SCHEDULERS = [
  'Automatic',
  'Karras',
  'Exponential',
  'Simple',
  'Normal'
];

export const IMAGE_NODE_TYPES = [
  'reference-image',
  'prompt-process',
  'image-params',
  'image-generate',
  'image-process',
  'image-output'
];

export const isWorkflowReferenceImage = value => /^data:image\/(?:png|jpeg|webp);base64,/.test(value || '');

export function defaultReferenceImageNodeData(overrides = {}) {
  return {
    imageDataUrl: typeof overrides.imageDataUrl === 'string' ? overrides.imageDataUrl : '',
    imageName: typeof overrides.imageName === 'string' ? overrides.imageName : '',
    librarySource: typeof overrides.librarySource === 'string' ? overrides.librarySource : '',
    referenceRole: ['auto', 'controlnet', 'img2img', 'ip-adapter'].includes(overrides.referenceRole)
      ? overrides.referenceRole
      : 'auto',
    sdMode: overrides.sdMode === 'img2img' ? 'img2img' : 'controlnet',
    referenceStrength: Number.isFinite(Number(overrides.referenceStrength))
      ? Math.min(1, Math.max(0.05, Number(overrides.referenceStrength)))
      : 0.75,
    controlnetModule: typeof overrides.controlnetModule === 'string' ? overrides.controlnetModule : 'ip-adapter_clip_sdxl',
    controlnetModel: typeof overrides.controlnetModel === 'string' ? overrides.controlnetModel : ''
  };
}

export function defaultImageParamsNodeData(overrides = {}) {
  const ratio = IMAGE_ASPECT_RATIOS.some(r => r[0] === overrides.aspectRatio) ? overrides.aspectRatio : '2:3';
  const rawLoras = Array.isArray(overrides.loras) ? overrides.loras : [];
  return {
    aspectRatio: ratio,
    width: Number.isFinite(Number(overrides.width)) ? Math.min(4096, Math.max(256, Number(overrides.width))) : 896,
    height: Number.isFinite(Number(overrides.height)) ? Math.min(4096, Math.max(256, Number(overrides.height))) : 1344,
    modelOverride: typeof overrides.modelOverride === 'string' ? overrides.modelOverride : '',
    sampler: typeof overrides.sampler === 'string' && overrides.sampler.trim() ? overrides.sampler.trim() : 'DPM++ 2M',
    scheduler: typeof overrides.scheduler === 'string' && overrides.scheduler.trim() ? overrides.scheduler.trim() : 'Automatic',
    steps: Number.isFinite(Number(overrides.steps)) ? Math.min(150, Math.max(1, Math.round(Number(overrides.steps)))) : 28,
    cfg: Number.isFinite(Number(overrides.cfg)) ? Math.min(30, Math.max(1, Number(overrides.cfg))) : 6,
    seed: Number.isFinite(Number(overrides.seed)) ? Math.round(Number(overrides.seed)) : -1,
    loras: rawLoras
      .filter(item => item && typeof item === 'object')
      .map(item => ({
        id: typeof item.id === 'string' && item.id ? item.id : genId('lora'),
        name: String(item.name || '').trim(),
        weight: Number.isFinite(Number(item.weight)) ? Math.min(2, Math.max(-2, Number(item.weight))) : 0.8,
        enabled: item.enabled !== false
      }))
  };
}

export function defaultGenerateNodeData(legacy = {}) {
  const wasSdWebui = legacy.protocol === 'sdwebui';
  const normalizedProto = wasSdWebui
    ? 'custom-http'
    : (['openai', 'gemini', 'custom-http'].includes(legacy.protocol) ? legacy.protocol : 'openai');
  const resolvedBaseUrl = wasSdWebui
    ? (typeof legacy.endpointUrl === 'string' && legacy.endpointUrl.trim()
      ? legacy.endpointUrl.trim()
      : (typeof legacy.baseUrl === 'string' && legacy.baseUrl.trim() ? legacy.baseUrl.trim() : 'http://127.0.0.1:7860'))
    : (typeof legacy.baseUrl === 'string' && legacy.baseUrl.trim() ? legacy.baseUrl.trim() : normalizedProto === 'custom-http' ? '' : 'https://api.openai.com/v1');
  const resolvedEndpointUrl = wasSdWebui
    ? resolvedBaseUrl
    : (typeof legacy.endpointUrl === 'string' ? legacy.endpointUrl : '');

  return {
    protocol: normalizedProto,
    gatewayHint: wasSdWebui
      ? 'sdwebui'
      : (typeof legacy.gatewayHint === 'string' ? legacy.gatewayHint : ''),
    executionMode: legacy.executionMode === 'external-workflow' ? 'external-workflow' : 'smart-gateway',
    aiAutoAdapt: legacy.aiAutoAdapt !== false,
    externalWorkflowName: typeof legacy.externalWorkflowName === 'string' ? legacy.externalWorkflowName : '',
    externalWorkflowJson: typeof legacy.externalWorkflowJson === 'string' ? legacy.externalWorkflowJson : '',
    aiAdaptedSpec: legacy.aiAdaptedSpec && typeof legacy.aiAdaptedSpec === 'object' ? cloneValue(legacy.aiAdaptedSpec) : null,
    baseUrl: resolvedBaseUrl,
    endpointUrl: resolvedEndpointUrl,
    method: typeof legacy.method === 'string' && legacy.method ? legacy.method : 'POST',
    apiKey: typeof legacy.apiKey === 'string' ? legacy.apiKey : '',
    model: typeof legacy.model === 'string'
      ? legacy.model
      : (normalizedProto === 'openai' ? 'gpt-image-2.5-sunburst' : normalizedProto === 'gemini' ? 'gemini-2.5-flash-image' : ''),
    count: Math.min(4, Math.max(1, Math.round(Number(legacy.count) || 1))),
    size: typeof legacy.size === 'string' && legacy.size.trim() ? legacy.size.trim() : '1536x1024',
    width: Number.isFinite(Number(legacy.width)) ? Number(legacy.width) : 1344,
    height: Number.isFinite(Number(legacy.height)) ? Number(legacy.height) : 768,
    steps: Number.isFinite(Number(legacy.steps)) ? Number(legacy.steps) : 28,
    cfg: Number.isFinite(Number(legacy.cfg)) ? Number(legacy.cfg) : 6,
    sampler: typeof legacy.sampler === 'string' && legacy.sampler ? legacy.sampler : 'DPM++ 2M',
    negative: typeof legacy.negative === 'string'
      ? legacy.negative
      : 'low quality, bad anatomy, extra fingers, text, watermark, different character',
    referenceMode: legacy.referenceMode === 'optional' ? 'optional' : 'required',
    sdMode: legacy.sdMode === 'img2img' ? 'img2img' : 'controlnet',
    controlnetModule: typeof legacy.controlnetModule === 'string' ? legacy.controlnetModule : 'ip-adapter_clip_sdxl',
    controlnetModel: typeof legacy.controlnetModel === 'string' ? legacy.controlnetModel : '',
    referenceStrength: Number.isFinite(Number(legacy.referenceStrength)) ? Number(legacy.referenceStrength) : 0.75,
    headersJson: typeof legacy.headersJson === 'string' ? legacy.headersJson : '',
    bodyTemplate: typeof legacy.bodyTemplate === 'string' ? legacy.bodyTemplate : '',
    responsePath: typeof legacy.responsePath === 'string' ? legacy.responsePath : ''
  };
}

export function defaultProcessNodeData(overrides = {}) {
  const wasSdUpscale = overrides.mode === 'sdwebui-upscale';
  const rawBase = typeof overrides.baseUrl === 'string' && overrides.baseUrl.trim() ? overrides.baseUrl.trim() : 'http://127.0.0.1:7860';
  const migratedEndpoint = wasSdUpscale && !overrides.endpointUrl
    ? `${rawBase.replace(/\/$/, '')}/sdapi/v1/extra-single-image`
    : (typeof overrides.endpointUrl === 'string' ? overrides.endpointUrl : '');

  return {
    mode: wasSdUpscale
      ? 'custom-http'
      : (IMAGE_PROCESS_MODES.some(m => m[0] === overrides.mode) ? overrides.mode : 'none'),
    width: Number.isFinite(Number(overrides.width)) ? Number(overrides.width) : 1024,
    height: Number.isFinite(Number(overrides.height)) ? Number(overrides.height) : 1536,
    fit: ['cover', 'contain', 'stretch'].includes(overrides.fit) ? overrides.fit : 'cover',
    ratio: typeof overrides.ratio === 'string' && overrides.ratio ? overrides.ratio : '2:3',
    tolerance: Number.isFinite(Number(overrides.tolerance)) ? Number(overrides.tolerance) : 36,
    feather: Number.isFinite(Number(overrides.feather)) ? Number(overrides.feather) : 1,
    brightness: Number.isFinite(Number(overrides.brightness)) ? Number(overrides.brightness) : 100,
    contrast: Number.isFinite(Number(overrides.contrast)) ? Number(overrides.contrast) : 100,
    saturation: Number.isFinite(Number(overrides.saturation)) ? Number(overrides.saturation) : 100,
    format: typeof overrides.format === 'string' && overrides.format ? overrides.format : 'image/webp',
    quality: Number.isFinite(Number(overrides.quality)) ? Number(overrides.quality) : 0.9,
    baseUrl: rawBase,
    apiKey: typeof overrides.apiKey === 'string' ? overrides.apiKey : '',
    upscaler: typeof overrides.upscaler === 'string' && overrides.upscaler ? overrides.upscaler : 'R-ESRGAN 4x+ Anime6B',
    scale: Number.isFinite(Number(overrides.scale)) ? Number(overrides.scale) : 2,
    endpointUrl: migratedEndpoint,
    method: typeof overrides.method === 'string' && overrides.method ? overrides.method : 'POST',
    headersJson: typeof overrides.headersJson === 'string' ? overrides.headersJson : '',
    bodyTemplate: typeof overrides.bodyTemplate === 'string' ? overrides.bodyTemplate : '',
    responsePath: typeof overrides.responsePath === 'string' ? overrides.responsePath : ''
  };
}

export function defaultPromptNodeData(overrides = {}) {
  return {
    mode: 'passthrough',
    styleMode: 'auto',
    prefix: '',
    suffix: '',
    negative: '',
    ...overrides
  };
}

export function defaultImageOutputNodeData(overrides = {}) {
  return {
    autoSaveMode: overrides.autoSaveMode === 'auto-library' ? 'auto-library' : 'ask',
    targetPackId: typeof overrides.targetPackId === 'string' ? overrides.targetPackId : '',
    targetDestination: typeof overrides.targetDestination === 'string' ? overrides.targetDestination : '',
    downloadFormat: ['png', 'webp', 'jpeg'].includes(overrides.downloadFormat) ? overrides.downloadFormat : 'png'
  };
}

export function createWorkflowNode(type, overrides = {}) {
  const normalizedType = IMAGE_NODE_TYPES.includes(type) ? type : 'image-generate';
  const defaultLabels = {
    'reference-image': '参考图输入',
    'prompt-process': '提示词整理',
    'image-params': '生图参数',
    'image-generate': '图像生成',
    'image-process': '图像处理',
    'image-output': '结果预览'
  };
  let baseData;
  if (normalizedType === 'reference-image') baseData = defaultReferenceImageNodeData(overrides.data);
  else if (normalizedType === 'prompt-process') baseData = defaultPromptNodeData(overrides.data);
  else if (normalizedType === 'image-params') baseData = defaultImageParamsNodeData(overrides.data);
  else if (normalizedType === 'image-process') baseData = defaultProcessNodeData(overrides.data);
  else if (normalizedType === 'image-output') baseData = defaultImageOutputNodeData(overrides.data);
  else baseData = defaultGenerateNodeData(overrides.data);

  return {
    id: typeof overrides.id === 'string' && overrides.id ? overrides.id : genId('node'),
    type: normalizedType,
    label: typeof overrides.label === 'string' && overrides.label.trim() ? overrides.label.trim() : defaultLabels[normalizedType],
    badgeColor: sanitizeBadgeColor(overrides.badgeColor),
    x: Number.isFinite(Number(overrides.x)) ? Math.round(Number(overrides.x)) : 220,
    y: Number.isFinite(Number(overrides.y)) ? Math.round(Number(overrides.y)) : 160,
    data: baseData
  };
}

export function createDefaultImageWorkflow(legacyImageCfg = {}) {
  const gen = createWorkflowNode('image-generate', {
    id: 'gen-1',
    label: '图像生成',
    x: 80,
    y: 165,
    data: defaultGenerateNodeData(legacyImageCfg)
  });
  const proc = createWorkflowNode('image-process', {
    id: 'proc-1',
    label: '图像处理',
    x: 370,
    y: 165,
    data: defaultProcessNodeData({ mode: 'none' })
  });
  const out = createWorkflowNode('image-output', {
    id: 'out-1',
    label: '结果预览',
    x: 660,
    y: 165,
    data: defaultImageOutputNodeData()
  });
  return {
    id: DEFAULT_IMAGE_WORKFLOW_ID,
    name: '默认全局工作流',
    binding: { kind: 'global', targetId: 'global', targetName: '默认全局工作流' },
    defaultBadgeColor: sanitizeBadgeColor(legacyImageCfg.defaultBadgeColor),
    viewport: { x: 0, y: 0, zoom: 1 },
    nodes: [gen, proc, out],
    edges: [
      { id: 'e-gen-1-proc-1', source: 'gen-1', target: 'proc-1' },
      { id: 'e-proc-1-out-1', source: 'proc-1', target: 'out-1' }
    ]
  };
}

export function normalizeImageWorkflow(raw, legacyImageCfg = {}) {
  const base = createDefaultImageWorkflow(legacyImageCfg);
  if (!raw || typeof raw !== 'object') return base;
  const nodes = Array.isArray(raw.nodes) && raw.nodes.length
    ? raw.nodes.map(n => createWorkflowNode(n?.type, n || {}))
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
        kind: ['global', 'character', 'asset-pack', 'custom'].includes(raw.binding.kind) ? raw.binding.kind : 'custom',
        targetId: typeof raw.binding.targetId === 'string' ? raw.binding.targetId : '',
        ...(typeof raw.binding.gameMediaId === 'string' && raw.binding.gameMediaId && { gameMediaId: raw.binding.gameMediaId }),
        targetName: typeof raw.binding.targetName === 'string' ? raw.binding.targetName : ''
      }
    : { kind: raw.id === DEFAULT_IMAGE_WORKFLOW_ID ? 'global' : 'custom', targetId: raw.id === DEFAULT_IMAGE_WORKFLOW_ID ? 'global' : '', targetName: '' };

  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : genId('wf'),
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : '未命名生图工作流',
    binding,
    defaultBadgeColor: sanitizeBadgeColor(raw.defaultBadgeColor),
    viewport: normalizeWorkflowViewport(vp),
    nodes,
    edges
  };
}

function scrubNodeListSecrets(nodes = []) {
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

export function normalizeImagePreset(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const normalized = normalizeImageWorkflow({
    id: raw.id || genId('imgpreset'),
    name: raw.name || '自定义预设',
    defaultBadgeColor: raw.defaultBadgeColor,
    nodes: raw.nodes,
    edges: raw.edges,
    viewport: raw.viewport
  });
  return {
    id: normalized.id,
    name: String(raw.name || normalized.name || '自定义预设').trim().slice(0, 60) || '自定义预设',
    createdAt: typeof raw.createdAt === 'string' && raw.createdAt ? raw.createdAt : new Date().toISOString(),
    defaultBadgeColor: normalized.defaultBadgeColor || '',
    nodes: scrubNodeListSecrets(normalized.nodes),
    edges: cloneValue(normalized.edges)
  };
}

export function createCustomImagePreset(workflow, name = '') {
  const cleanName = String(name || workflow?.name || '自定义图片预设').trim().slice(0, 60) || '自定义图片预设';
  const normalized = normalizeImageWorkflow(workflow || createDefaultImageWorkflow());
  return {
    id: genId('imgpreset'),
    name: cleanName,
    createdAt: new Date().toISOString(),
    defaultBadgeColor: normalized.defaultBadgeColor || '',
    nodes: scrubNodeListSecrets(normalized.nodes),
    edges: cloneValue(normalized.edges)
  };
}

export function applyCustomImagePreset(targetWorkflow, preset) {
  if (!targetWorkflow || !preset) return targetWorkflow;
  const norm = normalizeImagePreset(preset);
  if (!norm) return targetWorkflow;
  targetWorkflow.defaultBadgeColor = norm.defaultBadgeColor || '';
  targetWorkflow.nodes = cloneValue(norm.nodes);
  targetWorkflow.edges = cloneValue(norm.edges);
  targetWorkflow.viewport = { x: 0, y: 0, zoom: 1 };
  return targetWorkflow;
}

export function ensureImageWorkflowsState(settings) {
  if (!settings || typeof settings !== 'object') return [];
  const legacyCfg = settings.image || {};
  const list = Array.isArray(settings.imageWorkflows)
    ? settings.imageWorkflows.map(wf => normalizeImageWorkflow(wf, legacyCfg))
    : [];
  const existingDefault = list.find(w => w.id === DEFAULT_IMAGE_WORKFLOW_ID || w.binding?.kind === 'global');
  if (!existingDefault) {
    list.unshift(createDefaultImageWorkflow(legacyCfg));
  } else if (existingDefault.id !== DEFAULT_IMAGE_WORKFLOW_ID) {
    existingDefault.id = DEFAULT_IMAGE_WORKFLOW_ID;
  }
  settings.imageWorkflows = list;
  if (!settings.activeImageWorkflowId || !list.some(w => w.id === settings.activeImageWorkflowId)) {
    settings.activeImageWorkflowId = DEFAULT_IMAGE_WORKFLOW_ID;
  }
  if (!settings.assetWorkflowBindings || typeof settings.assetWorkflowBindings !== 'object' || Array.isArray(settings.assetWorkflowBindings)) {
    settings.assetWorkflowBindings = {};
  }
  settings.imageWorkflowPresets = Array.isArray(settings.imageWorkflowPresets)
    ? settings.imageWorkflowPresets.map(normalizeImagePreset).filter(Boolean)
    : [];
  return list;
}

export function syncLegacyImageFromDefaultWorkflow(settings) {
  if (!settings || typeof settings !== 'object') return;
  const workflows = ensureImageWorkflowsState(settings);
  const def = workflows.find(w => w.id === DEFAULT_IMAGE_WORKFLOW_ID) || workflows[0];
  const genNode = def?.nodes?.find(n => n.type === 'image-generate');
  const paramNode = def?.nodes?.find(n => n.type === 'image-params');
  if (!genNode) return;
  const d = genNode.data || {};
  const p = paramNode?.data || {};
  const previousConnection = settings.image;
  settings.image = {
    ...(settings.image || {}),
    protocol: d.protocol || 'openai',
    gatewayHint: d.gatewayHint || '',
    baseUrl: d.baseUrl || d.endpointUrl || 'https://api.openai.com/v1',
    endpointUrl: d.endpointUrl || '',
    model: p.modelOverride || d.model || '',
    apiKey: d.apiKey ?? '',
    width: Number(p.width || d.width) || 1344,
    height: Number(p.height || d.height) || 768,
    steps: Number(p.steps || d.steps) || 28,
    cfg: Number(p.cfg || d.cfg) || 6,
    negative: d.negative ?? '',
    referenceMode: d.referenceMode || 'required',
    sdMode: d.sdMode || 'controlnet',
    controlnetModule: d.controlnetModule || 'ip-adapter_clip_sdxl',
    controlnetModel: d.controlnetModel || '',
    referenceStrength: Number(d.referenceStrength) || 0.75
  };
  updateInheritedConnections(settings,'image',previousConnection);
}

export function createDedicatedImageWorkflow({ name, binding, baseWorkflow = null, legacyOverride = null, legacyImageCfg = {} }) {
  const source = baseWorkflow ? normalizeImageWorkflow(cloneValue(baseWorkflow), legacyImageCfg) : createDefaultImageWorkflow(legacyImageCfg);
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

  if (legacyOverride && legacyOverride.enabled) {
    const primaryGen = nodes.find(n => n.type === 'image-generate');
    if (primaryGen) {
      const migrated = defaultGenerateNodeData({ ...primaryGen.data, ...legacyOverride });
      primaryGen.data = migrated;
    }
  }

  return {
    id: genId('wf'),
    name: String(name || '').trim() || '专属生图工作流',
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

export function findBoundImageWorkflow(workflows = [], kind, targetId, gameMediaId) {
  if (!Array.isArray(workflows) || !targetId) return null;
  return workflows.find(wf => matchesWorkflowTarget(wf, kind, targetId, gameMediaId)) || null;
}

export function resolveImageWorkflowForTask(settings, { kind = 'background', character = null, packId = '', explicitWorkflowId = '' } = {}) {
  // Reading a card should not replace every graph and preset in the editor.
  const workflows = Array.isArray(settings?.imageWorkflows) && settings.imageWorkflows.some(wf => wf?.id === DEFAULT_IMAGE_WORKFLOW_ID)
    ? settings.imageWorkflows : ensureImageWorkflowsState(settings);
  const byId = id => workflows.find(w => w.id === id) || null;
  if (explicitWorkflowId) {
    const explicit = byId(explicitWorkflowId);
    if (explicit) return { workflow: explicit, source: 'explicit' };
  }
  if (character && character.imageWorkflowId !== null && (kind === 'portrait' || (kind === 'cg' && character.imageWorkflowId?.startsWith('pack-')))) {
    const charById = character.imageWorkflowId ? byId(character.imageWorkflowId) : null;
    if (charById) return { workflow: charById, source: 'character' };
    const charByBinding = findBoundImageWorkflow(workflows, 'character', character.id, character.gameMediaId);
    if (charByBinding) return { workflow: charByBinding, source: 'character' };
  }
  if (packId) {
    const boundPackWfId = settings?.assetWorkflowBindings?.[packId];
    const packById = boundPackWfId ? byId(boundPackWfId) : null;
    if (packById) return { workflow: packById, source: 'asset-pack' };
    const packByBinding = findBoundImageWorkflow(workflows, 'asset-pack', packId);
    if (packByBinding) return { workflow: packByBinding, source: 'asset-pack' };
  }
  const def = byId(DEFAULT_IMAGE_WORKFLOW_ID) || workflows[0];
  return { workflow: def, source: 'global' };
}

export function getNodeSubtitle(node) {
  if (!node) return '';
  const d = node.data || {};
  if (node.type === 'reference-image') {
    if (!d.imageDataUrl) return '未选择参考图';
    if (!isWorkflowReferenceImage(d.imageDataUrl)) return '参考图无法读取';
    const name = d.imageName ? d.imageName.slice(0, 12) : '参考图就绪';
    return `${name} · ${Math.round((Number(d.referenceStrength) || 0.75) * 100)}%`;
  }
  if (node.type === 'image-params') {
    const loraCount = Array.isArray(d.loras) ? d.loras.filter(l => l?.enabled !== false && l?.name?.trim()).length : 0;
    const ratioStr = d.aspectRatio === 'custom' ? `${Number(d.width) || 1024}×${Number(d.height) || 1024}` : (d.aspectRatio || '2:3');
    return `${ratioStr} · ${d.steps || 28}步${loraCount ? ` · ${loraCount} LoRA` : ''}`;
  }
  if (node.type === 'image-generate') {
    const count = Math.min(4, Math.max(1, Math.round(Number(d.count) || 1)));
    if (d.protocol === 'gemini') return `Gemini · ${count} 张`;
    if (d.protocol === 'custom-http') {
      if (d.executionMode === 'external-workflow') return `外部工作流 · ${count} 张`;
      if (d.gatewayHint === 'sdwebui') return `SD WebUI · ${count} 张`;
      return `自定义 API · ${count} 张`;
    }
    return `OpenAI · ${count} 张`;
  }
  if (node.type === 'image-process') {
    const mode = d.mode || 'none';
    if (mode === 'none') return '不处理';
    if (mode === 'resize') return `缩放 ${Number(d.width) || 1024}×${Number(d.height) || 1536}`;
    if (mode === 'crop-ratio') return `裁剪 ${d.ratio || '2:3'}`;
    if (mode === 'remove-bg') return '智能抠图';
    if (mode === 'enhance') return '色彩微调';
    if (mode === 'compress') return `压缩 ${(d.format || 'image/webp').replace('image/', '').toUpperCase()}`;
    if (mode === 'custom-http') return '自定义 API';
    return '不处理';
  }
  if (node.type === 'prompt-process') {
    if (d.mode === 'template') return '模板拼接';
    if (d.mode === 'llm-enhance') return 'AI 润色';
    return '直通';
  }
  if (node.type === 'image-output') {
    return '预览 · 可保留/下载';
  }
  return '';
}

export function canConnectNodes(workflow, sourceId, targetId) {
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
    if (cur === sourceId) return { ok: false, reason: '连线会造成工作流循环，已阻止' };
    if (visited.has(cur)) continue;
    visited.add(cur);
    for (const nxt of adj.get(cur) || []) stack.push(nxt);
  }
  return { ok: true, reason: '' };
}

export function topologicalSortWorkflow(workflow) {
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
    throw new Error('工作流存在循环连接，请先断开回环连线');
  }
  return ordered;
}

export const autoLayoutWorkflow = arrangeWorkflowNodes;

export function summarizeWorkflow(workflow) {
  if (!workflow?.nodes?.length) return '空工作流';
  let ordered;
  try { ordered = topologicalSortWorkflow(workflow); } catch { ordered = workflow.nodes; }
  return ordered.map(n => `${n.label} (${getNodeSubtitle(n)})`).join(' → ');
}

export function scrubImageWorkflowSecrets(workflows) {
  if (!Array.isArray(workflows)) return [];
  return cloneValue(workflows).map(wf => ({
    ...wf,
    nodes: scrubNodeListSecrets(wf?.nodes || [])
  }));
}

export function scrubImagePresetSecrets(presets) {
  if (!Array.isArray(presets)) return [];
  return cloneValue(presets).map(p => ({
    ...p,
    nodes: scrubNodeListSecrets(p?.nodes || [])
  }));
}

function loadImageElement(dataUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('图像处理读取像素失败'));
    img.src = dataUrl;
  });
}

export async function processImageOnCanvas(imageDataUrl, cfg = {}) {
  const mode = cfg.mode || 'none';
  if (mode === 'none') return imageDataUrl;
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return imageDataUrl;
  }
  const img = await loadImageElement(imageDataUrl);
  const srcW = img.naturalWidth || img.width || 1024;
  const srcH = img.naturalHeight || img.height || 1024;

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');

  if (mode === 'resize') {
    const targetW = Math.min(4096, Math.max(64, Math.round(Number(cfg.width) || srcW)));
    const targetH = Math.min(4096, Math.max(64, Math.round(Number(cfg.height) || srcH)));
    canvas.width = targetW;
    canvas.height = targetH;
    const fit = cfg.fit || 'cover';
    if (fit === 'stretch') {
      ctx.drawImage(img, 0, 0, targetW, targetH);
    } else {
      const scale = fit === 'contain'
        ? Math.min(targetW / srcW, targetH / srcH)
        : Math.max(targetW / srcW, targetH / srcH);
      const dw = srcW * scale;
      const dh = srcH * scale;
      ctx.drawImage(img, (targetW - dw) / 2, (targetH - dh) / 2, dw, dh);
    }
    return canvas.toDataURL('image/png');
  }

  if (mode === 'crop-ratio') {
    const [rw, rh] = String(cfg.ratio || '2:3').split(':').map(n => Math.max(1, Number(n) || 1));
    const targetRatio = rw / rh;
    const currentRatio = srcW / srcH;
    let sx = 0, sy = 0, sw = srcW, sh = srcH;
    if (currentRatio > targetRatio) {
      sw = Math.round(srcH * targetRatio);
      sx = Math.round((srcW - sw) / 2);
    } else if (currentRatio < targetRatio) {
      sh = Math.round(srcW / targetRatio);
      sy = Math.round((srcH - sh) / 2);
    }
    canvas.width = sw;
    canvas.height = sh;
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
    return canvas.toDataURL('image/png');
  }

  if (mode === 'remove-bg') {
    canvas.width = srcW;
    canvas.height = srcH;
    ctx.drawImage(img, 0, 0);
    const frame = ctx.getImageData(0, 0, srcW, srcH);
    const data = frame.data;
    const corners = [
      [0, 0],
      [srcW - 1, 0],
      [0, srcH - 1],
      [srcW - 1, srcH - 1]
    ];
    let bgR = 0, bgG = 0, bgB = 0;
    for (const [cx, cy] of corners) {
      const idx = (cy * srcW + cx) * 4;
      bgR += data[idx];
      bgG += data[idx + 1];
      bgB += data[idx + 2];
    }
    bgR /= corners.length;
    bgG /= corners.length;
    bgB /= corners.length;

    const tol = Math.min(180, Math.max(4, Number(cfg.tolerance) || 36));
    const tolSq = tol * tol * 3;
    const total = srcW * srcH;
    const visited = new Uint8Array(total);
    const removed = new Uint8Array(total);
    const queue = new Int32Array(total);
    let head = 0, tail = 0;

    const enqueue = pos => {
      if (pos < 0 || pos >= total || visited[pos]) return;
      visited[pos] = 1;
      const p4 = pos * 4;
      if (data[p4 + 3] < 16) {
        removed[pos] = 1;
        queue[tail++] = pos;
        return;
      }
      const dr = data[p4] - bgR;
      const dg = data[p4 + 1] - bgG;
      const db = data[p4 + 2] - bgB;
      if (dr * dr + dg * dg + db * db <= tolSq) {
        removed[pos] = 1;
        queue[tail++] = pos;
      }
    };

    for (let x = 0; x < srcW; x++) {
      enqueue(x);
      enqueue((srcH - 1) * srcW + x);
    }
    for (let y = 1; y < srcH - 1; y++) {
      enqueue(y * srcW);
      enqueue(y * srcW + (srcW - 1));
    }

    while (head < tail) {
      const pos = queue[head++];
      const x = pos % srcW;
      const y = (pos - x) / srcW;
      if (x > 0) enqueue(pos - 1);
      if (x + 1 < srcW) enqueue(pos + 1);
      if (y > 0) enqueue(pos - srcW);
      if (y + 1 < srcH) enqueue(pos + srcW);
    }

    const feather = Math.max(0, Math.min(3, Math.round(Number(cfg.feather) || 0)));
    for (let i = 0; i < total; i++) {
      if (removed[i]) data[i * 4 + 3] = 0;
    }
    if (feather > 0) {
      for (let y = 1; y < srcH - 1; y++) {
        for (let x = 1; x < srcW - 1; x++) {
          const pos = y * srcW + x;
          if (removed[pos]) continue;
          const adjRemoved = removed[pos - 1] + removed[pos + 1] + removed[pos - srcW] + removed[pos + srcW];
          if (adjRemoved > 0) {
            data[pos * 4 + 3] = Math.round(data[pos * 4 + 3] * (1 - 0.14 * adjRemoved));
          }
        }
      }
    }
    ctx.putImageData(frame, 0, 0);
    return canvas.toDataURL('image/png');
  }

  if (mode === 'enhance') {
    canvas.width = srcW;
    canvas.height = srcH;
    const b = Math.min(200, Math.max(30, Number(cfg.brightness) || 100));
    const c = Math.min(200, Math.max(30, Number(cfg.contrast) || 100));
    const s = Math.min(200, Math.max(0, Number(cfg.saturation) || 100));
    ctx.filter = `brightness(${b}%) contrast(${c}%) saturate(${s}%)`;
    ctx.drawImage(img, 0, 0);
    ctx.filter = 'none';
    return canvas.toDataURL('image/png');
  }

  if (mode === 'compress') {
    canvas.width = srcW;
    canvas.height = srcH;
    ctx.drawImage(img, 0, 0);
    const fmt = ['image/webp', 'image/jpeg', 'image/png'].includes(cfg.format) ? cfg.format : 'image/webp';
    const quality = Math.min(1, Math.max(0.2, Number(cfg.quality) || 0.9));
    return canvas.toDataURL(fmt, quality);
  }

  return imageDataUrl;
}

export async function executeImageWorkflow(workflow, {
  prompt = '',
  negative = '',
  references = [],
  loadReferences = null,
  kind = 'background',
  apiCall,
  refinePromptCall = null,
  adaptCustomApiCall = null,
  processCanvas = processImageOnCanvas,
  signal,
  onNodeStatus
} = {}) {
  if (!workflow?.nodes?.length) throw new Error('当前图片工作流为空，请至少添加一个「图像生成」节点');
  const conflicts = detectImageWorkflowConflicts(workflow);
  if (conflicts.length) {
    for (const c of conflicts) {
      for (const nid of c.nodeIds || []) onNodeStatus?.(nid, 'error', c.title);
    }
    throw new WorkflowConflictError({
      workflowKind: 'image',
      workflowId: workflow.id,
      workflowName: workflow.name,
      conflicts,
      logs: []
    });
  }

  const ordered = topologicalSortWorkflow(workflow);
  if (!ordered.some(n => n.type === 'image-generate')) {
    throw new Error('当前图片工作流中缺少「图像生成」节点，请先在画布添加');
  }

  const incoming = new Map(ordered.map(n => [n.id, []]));
  for (const e of workflow.edges || []) {
    if (incoming.has(e.target) && incoming.has(e.source)) incoming.get(e.target).push(e.source);
  }

  const feedsGenerator = new Set(ordered.filter(n => n.type === 'image-generate').map(n => n.id));
  for (const node of [...ordered].reverse()) {
    if (feedsGenerator.has(node.id)) {
      for (const id of incoming.get(node.id)) feedsGenerator.add(id);
    } else if (node.type === 'reference-image' && node.data?.imageDataUrl) {
      throw new Error('参考图未连接到图像生成节点，请先连线或清除该图');
    }
  }

  const outputs = new Map();
  const logs = [];
  let lastImages = [];
  let lastImageNode = null;
  const outputNodeIds = [];

  for (const node of ordered) {
    if (signal?.aborted) throw new Error('工作流执行已取消');
    const predIds = incoming.get(node.id) || [];
    const predOutputs = predIds.map(id => outputs.get(id)).filter(Boolean);
    const modifiedPrompts = predOutputs.filter(o => o.promptModified && o.prompt).map(o => o.prompt);
    const modifiedNegs = predOutputs.filter(o => o.negativeModified).map(o => o.negative);
    const hasModPrompt = modifiedPrompts.length > 0;
    const hasModNeg = modifiedNegs.length > 0;
    const inheritedPrompt = (hasModPrompt ? modifiedPrompts.pop() : predOutputs.map(o => o.prompt).filter(Boolean).pop()) || prompt;
    const inheritedNegative = (hasModNeg ? modifiedNegs.filter(Boolean).join(', ') : predOutputs.map(o => o.negative).filter(Boolean).pop()) || negative;
    const inheritedImages = predOutputs.flatMap(o => o.images || []).filter(Boolean);
    const inheritedRefs = predOutputs.flatMap(o => o.refs || []).filter(Boolean);
    const inheritedParams = predOutputs.reduce((acc, o) => (o.params ? { ...acc, ...o.params } : acc), null);
    const inheritedRefMeta = predOutputs.reduce((acc, o) => (o.refMeta ? { ...acc, ...o.refMeta } : acc), null);

    onNodeStatus?.(node.id, 'running', node.label);
    try {
      if (node.type === 'reference-image') {
        const d = node.data || {};
        if (d.imageDataUrl && !isWorkflowReferenceImage(d.imageDataUrl)) {
          throw new Error('参考图无法读取，请从素材库重新选择或上传');
        }
        const nextRefs = d.imageDataUrl ? [...inheritedRefs, d.imageDataUrl] : inheritedRefs;
        const refMeta = d.imageDataUrl
          ? {
              ...(d.referenceRole && d.referenceRole !== 'auto' ? { sdMode: d.referenceRole === 'img2img' ? 'img2img' : 'controlnet' } : { sdMode: d.sdMode || 'controlnet' }),
              referenceStrength: Number(d.referenceStrength) || 0.75,
              ...(d.controlnetModel ? { controlnetModel: d.controlnetModel } : {}),
              ...(d.controlnetModule ? { controlnetModule: d.controlnetModule } : {})
            }
          : inheritedRefMeta;
        outputs.set(node.id, {
          prompt: inheritedPrompt,
          negative: inheritedNegative,
          promptModified: hasModPrompt,
          negativeModified: hasModNeg,
          images: inheritedImages,
          refs: nextRefs,
          params: inheritedParams,
          refMeta
        });
        const detail = d.imageDataUrl ? `已注入参考图（${d.imageName || '参考图'}）` : '未指定参考图（跳过）';
        logs.push({ nodeId: node.id, label: node.label, type: node.type, detail });
        onNodeStatus?.(node.id, 'done', detail);
      } else if (node.type === 'prompt-process') {
        let nextPrompt = String(inheritedPrompt || '').trim();
        let nextNegative = [inheritedNegative, node.data?.negative].filter(Boolean).join(', ');
        if (node.data?.mode === 'template') {
          nextPrompt = [node.data.prefix, nextPrompt, node.data.suffix].map(s => String(s || '').trim()).filter(Boolean).join(', ');
        } else if (node.data?.mode === 'llm-enhance' && typeof refinePromptCall === 'function') {
          const enhanced = await refinePromptCall(nextPrompt, node.data, signal);
          if (typeof enhanced === 'string' && enhanced.trim()) nextPrompt = enhanced.trim();
        }
        outputs.set(node.id, {
          prompt: nextPrompt,
          negative: nextNegative,
          promptModified: true,
          negativeModified: true,
          images: inheritedImages,
          refs: inheritedRefs,
          params: inheritedParams,
          refMeta: inheritedRefMeta
        });
        logs.push({ nodeId: node.id, label: node.label, type: node.type, detail: '提示词整理完成' });
        onNodeStatus?.(node.id, 'done', '提示词整理完成');
      } else if (node.type === 'image-params') {
        const d = node.data || {};
        const params = {
          width: Number(d.width) || 896,
          height: Number(d.height) || 1344,
          size: `${Number(d.width) || 896}x${Number(d.height) || 1344}`,
          ...(d.modelOverride?.trim() ? { model: d.modelOverride.trim() } : {}),
          sampler: d.sampler || 'DPM++ 2M',
          scheduler: d.scheduler || 'Automatic',
          steps: Number(d.steps) || 28,
          cfg: Number(d.cfg) || 6,
          seed: Number.isFinite(Number(d.seed)) ? Number(d.seed) : -1,
          loras: Array.isArray(d.loras) ? cloneValue(d.loras.filter(l => l?.enabled !== false && l?.name?.trim())) : []
        };
        outputs.set(node.id, {
          prompt: inheritedPrompt,
          negative: inheritedNegative,
          promptModified: hasModPrompt,
          negativeModified: hasModNeg,
          images: inheritedImages,
          refs: inheritedRefs,
          params: inheritedParams ? { ...inheritedParams, ...params } : params,
          refMeta: inheritedRefMeta
        });
        const detail = `${params.width}×${params.height} · ${params.sampler} · ${params.steps}步`;
        logs.push({ nodeId: node.id, label: node.label, type: node.type, detail });
        onNodeStatus?.(node.id, 'done', detail);
      } else if (node.type === 'image-generate') {
        const d = node.data || {};
        const combinedRefs = [...new Set([...inheritedImages, ...inheritedRefs])];
        if (combinedRefs.length > 4) throw new Error('上游参考图超过 4 张，请减少输入');
        if (!combinedRefs.length && loadReferences) {
          references = await loadReferences();
          loadReferences = null;
        }
        const stepRefs = (combinedRefs.length ? combinedRefs : references).slice(0, 4);
        const effectiveNegative = [inheritedNegative, d.negative].filter(Boolean).join(', ');
        const applyParams = d.executionMode !== 'external-workflow' && inheritedParams;
        const adaptedSpec = d.aiAdaptedSpec && typeof d.aiAdaptedSpec === 'object' ? d.aiAdaptedSpec : {};
        let config = {
          ...d,
          ...(inheritedRefMeta || {}),
          ...(applyParams ? inheritedParams : {}),
          ...(d.protocol === 'custom-http' && adaptedSpec.bodyTemplate && !d.bodyTemplate ? { bodyTemplate: adaptedSpec.bodyTemplate } : {}),
          ...(d.protocol === 'custom-http' && adaptedSpec.responsePath && !d.responsePath ? { responsePath: adaptedSpec.responsePath } : {}),
          negative: effectiveNegative,
          referenceMode: kind === 'cg' ? (d.referenceMode || 'required') : (stepRefs.length ? 'optional' : (d.referenceMode === 'required' && kind !== 'background' ? 'required' : 'optional'))
        };
        if (kind === 'cg' && config.referenceMode === 'required' && !stepRefs.length) {
          throw new Error(`节点「${node.label}」开启了严格参考模式，需要角色参考图或上游图像输入`);
        }

        let res;
        try {
          res = await apiCall('image', {
            config,
            prompt: inheritedPrompt,
            references: stepRefs
          }, signal);
        } catch (firstErr) {
          if (firstErr?.isWorkflowConflict) {
            throw new WorkflowConflictError({
              message: firstErr.message,
              code: firstErr.conflictCode || 'EXTERNAL_WORKFLOW_CONFLICT',
              workflowKind: 'image',
              workflowId: workflow.id,
              workflowName: workflow.name,
              conflicts: [{
                code: firstErr.conflictCode || 'EXTERNAL_WORKFLOW_CONFLICT',
                severity: 'error',
                title: '外部工作流执行冲突 / 节点报错',
                message: firstErr.message,
                nodeIds: [node.id],
                nodeLabels: [node.label],
                suggestion: '请核对外部 ComfyUI / 工作流端点地址、工作流节点定义或下载报错日志包排查。'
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
              kind: 'image',
              config: sanitizeForDiagnosticLog(config),
              errorMessage: firstErr.message,
              signal
            }).catch(() => null);
            if (adapted && (adapted.bodyTemplate || adapted.responsePath || adapted.endpointUrl)) {
              d.aiAdaptedSpec = adapted;
              config = {
                ...config,
                ...(adapted.endpointUrl ? { endpointUrl: adapted.endpointUrl } : {}),
                ...(adapted.bodyTemplate ? { bodyTemplate: adapted.bodyTemplate } : {}),
                ...(adapted.responsePath ? { responsePath: adapted.responsePath } : {})
              };
              res = await apiCall('image', {
                config,
                prompt: inheritedPrompt,
                references: stepRefs
              }, signal);
            } else {
              throw firstErr;
            }
          } else {
            throw firstErr;
          }
        }

        const imgs = Array.isArray(res?.images) && res.images.length
          ? res.images
          : (res?.image ? [res.image] : []);
        if (!imgs.length) throw new Error(`节点「${node.label}」未返回任何图像`);
        outputs.set(node.id, {
          prompt: inheritedPrompt,
          negative: effectiveNegative,
          images: imgs,
          refs: inheritedRefs,
          params: inheritedParams,
          refMeta: inheritedRefMeta
        });
        lastImages = imgs;
        lastImageNode = node.id;
        logs.push({ nodeId: node.id, label: node.label, type: node.type, detail: `生成 ${imgs.length} 张` });
        onNodeStatus?.(node.id, 'done', `生成 ${imgs.length} 张`);
      } else if (node.type === 'image-process') {
        const d = node.data || {};
        const sourceImgs = inheritedImages.length ? inheritedImages : lastImages;
        const mode = d.mode || 'none';
        let outImgs = sourceImgs;
        if (sourceImgs.length && mode !== 'none') {
          if (mode === 'custom-http') {
            outImgs = await Promise.all(sourceImgs.map(async src => {
              const r = await apiCall('image-process', { config: d, image: src }, signal);
              if (!r?.image) throw new Error(`节点「${node.label}」未返回处理结果`);
              return r.image;
            }));
          } else {
            outImgs = await Promise.all(sourceImgs.map(src => processCanvas(src, d)));
          }
        }
        outputs.set(node.id, {
          prompt: inheritedPrompt,
          negative: inheritedNegative,
          images: outImgs,
          refs: inheritedRefs,
          params: inheritedParams,
          refMeta: inheritedRefMeta
        });
        if (outImgs.length) {
          lastImages = outImgs;
          lastImageNode = node.id;
        }
        logs.push({ nodeId: node.id, label: node.label, type: node.type, detail: getNodeSubtitle(node) });
        onNodeStatus?.(node.id, 'done', getNodeSubtitle(node));
      } else if (node.type === 'image-output') {
        const sourceImgs = inheritedImages.length ? inheritedImages : lastImages;
        outputs.set(node.id, {
          prompt: inheritedPrompt,
          negative: inheritedNegative,
          images: sourceImgs,
          refs: inheritedRefs,
          params: inheritedParams,
          refMeta: inheritedRefMeta
        });
        if (sourceImgs.length) {
          lastImages = sourceImgs;
          lastImageNode = node.id;
        }
        outputNodeIds.push(node.id);
        const detail = `已就绪 ${sourceImgs.length} 张 · 等待保留或下载`;
        logs.push({ nodeId: node.id, label: node.label, type: node.type, detail });
        onNodeStatus?.(node.id, 'done', detail);
      }
    } catch (error) {
      onNodeStatus?.(node.id, 'error', error.message);
      throw error;
    }
  }

  const sinkIds = ordered.filter(n => !(workflow.edges || []).some(e => e.source === n.id) && (outputs.get(n.id)?.images?.length || 0) > 0);
  const finalImages = sinkIds.length
    ? sinkIds.flatMap(n => outputs.get(n.id).images)
    : (lastImageNode ? outputs.get(lastImageNode)?.images || lastImages : lastImages);

  if (!finalImages.length) throw new Error('工作流未产出任何图片结果');
  return { image: finalImages[0], images: finalImages, logs, outputNodeIds };
}
