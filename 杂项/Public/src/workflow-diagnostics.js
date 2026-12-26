import { createZip } from './zip.js';
import { MAX_WORKFLOW_EDGE_LABEL, normalizeWorkflowEdgeLabel } from './workflow-layout.js';

export class WorkflowConflictError extends Error {
  constructor({
    message = '',
    code = 'WORKFLOW_CONFLICT',
    workflowKind = 'image',
    workflowId = '',
    workflowName = '',
    conflicts = [],
    logs = [],
    externalDetail = null,
    cause = null
  } = {}) {
    const firstMsg = conflicts?.[0]?.message || message || '工作流存在参数或外部流水线冲突，已停止执行';
    super(firstMsg);
    this.name = 'WorkflowConflictError';
    this.isWorkflowConflict = true;
    this.code = conflicts?.[0]?.code || code;
    this.workflowKind = workflowKind;
    this.workflowId = workflowId;
    this.workflowName = workflowName;
    this.conflicts = Array.isArray(conflicts) ? conflicts : [];
    this.logs = Array.isArray(logs) ? logs : [];
    this.externalDetail = externalDetail ?? null;
    this.timestamp = new Date().toISOString();
    if (cause) this.cause = cause;
  }
}

function collectAncestorIds(workflow, targetId) {
  const incoming = new Map((workflow?.nodes || []).map(n => [n.id, []]));
  for (const e of workflow?.edges || []) {
    if (incoming.has(e.target) && incoming.has(e.source)) incoming.get(e.target).push(e.source);
  }
  const visited = new Set();
  const stack = [...(incoming.get(targetId) || [])];
  while (stack.length) {
    const id = stack.pop();
    if (visited.has(id)) continue;
    visited.add(id);
    for (const prev of incoming.get(id) || []) stack.push(prev);
  }
  return visited;
}

function normalizeEndpointStr(nodeData = {}) {
  return String(nodeData.endpointUrl || nodeData.baseUrl || '').trim();
}

function isComfyLikeEndpoint(url = '') {
  return /:8188\b|\/(?:api\/)?prompt(?:[/?#]|$)/i.test(String(url || ''));
}

function validateExternalWorkflowJson(rawJson, node) {
  const txt = String(rawJson || '').trim();
  if (!txt) return null;
  let parsed;
  try {
    parsed = JSON.parse(txt);
  } catch (err) {
    return {
      code: 'EXTERNAL_WORKFLOW_SCHEMA_CONFLICT',
      severity: 'error',
      title: '外部工作流 JSON 文件无法解析',
      message: `节点「${node.label}」导入的外部工作流 JSON 格式损坏（${err.message}），已停止执行。`,
      nodeIds: [node.id],
      nodeLabels: [node.label],
      suggestion: '请在 ComfyUI 中使用「Export (API)」重新导出有效的 API 格式 .json 文件后再导入。'
    };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      code: 'EXTERNAL_WORKFLOW_SCHEMA_CONFLICT',
      severity: 'error',
      title: '外部工作流结构无效',
      message: `节点「${node.label}」导入的外部工作流必须为对象格式（ComfyUI API 工作流 JSON），已停止执行。`,
      nodeIds: [node.id],
      nodeLabels: [node.label],
      suggestion: '请导出 ComfyUI API 格式工作流（包含各节点 ID 与 class_type），而非纯 UI 布局 JSON。'
    };
  }
  const graph = parsed.prompt && typeof parsed.prompt === 'object' ? parsed.prompt : parsed;
  const entries = Object.values(graph).filter(v => v && typeof v === 'object');
  const hasClassType = entries.some(v => typeof v.class_type === 'string' && v.class_type.trim());
  if (!entries.length || !hasClassType) {
    return {
      code: 'EXTERNAL_WORKFLOW_SCHEMA_CONFLICT',
      severity: 'error',
      title: '外部工作流缺少可执行节点定义',
      message: `节点「${node.label}」导入的外部工作流中未检测到任何带 class_type 的节点，无法交由外部引擎执行。`,
      nodeIds: [node.id],
      nodeLabels: [node.label],
      suggestion: '请在 ComfyUI 设置中开启 Dev mode 后点击「Save (API Format)」导出工作流。'
    };
  }
  return null;
}

/**
 * Pre-flight conflict detector for Image ReactFlow workflows.
 */
export function detectImageWorkflowConflicts(workflow) {
  const conflicts = [];
  if (!workflow?.nodes?.length) return conflicts;
  const nodes = workflow.nodes;
  const nodeMap = new Map(nodes.map(n => [n.id, n]));

  const genNodes = nodes.filter(n => n.type === 'image-generate');
  for (const gen of genNodes) {
    const gd = gen.data || {};
    const ancestorIds = collectAncestorIds(workflow, gen.id);
    const paramAncestors = [...ancestorIds].map(id => nodeMap.get(id)).filter(n => n?.type === 'image-params');

    const endpoint = normalizeEndpointStr(gd);
    const isExternalMode = gd.protocol === 'custom-http' && (
      gd.executionMode === 'external-workflow'
      || Boolean(String(gd.externalWorkflowJson || '').trim())
      || (gd.gatewayHint !== 'sdwebui' && isComfyLikeEndpoint(endpoint))
    );

    if (gd.protocol === 'custom-http' && String(gd.externalWorkflowJson || '').trim()) {
      const schemaIssue = validateExternalWorkflowJson(gd.externalWorkflowJson, gen);
      if (schemaIssue) conflicts.push(schemaIssue);
    }

    if (isExternalMode && paramAncestors.length) {
      conflicts.push({
        code: 'EXTERNAL_WORKFLOW_PARAM_CONFLICT',
        severity: 'error',
        title: 'ReactFlow 参数节点与外部工作流冲突',
        message: `生图节点「${gen.label}」已配置为外部工作流模式（如 ComfyUI），但上游连接了「${paramAncestors.map(p => p.label).join(' / ')}」参数节点。为避免分辨率、采样器或 LoRA 与外部工作流内置设置冲突，已停止运行。`,
        nodeIds: [...paramAncestors.map(p => p.id), gen.id],
        nodeLabels: [...paramAncestors.map(p => p.label), gen.label],
        suggestion: '若希望仅传提示词/参考图给 ComfyUI，请断开上游「生图参数」节点；若希望由 gAlgame 控制采样与 LoRA，请将生图节点对接模式切换为「智能兼容网关」。'
      });
    }

    if (paramAncestors.length >= 2) {
      const specs = paramAncestors.map(n => {
        const d = n.data || {};
        return JSON.stringify({
          w: Number(d.width) || 0,
          h: Number(d.height) || 0,
          sampler: String(d.sampler || ''),
          steps: Number(d.steps) || 0,
          cfg: Number(d.cfg) || 0,
          modelOverride: String(d.modelOverride || '')
        });
      });
      if (new Set(specs).size > 1) {
        conflicts.push({
          code: 'DUPLICATE_PARAM_NODES_CONFLICT',
          severity: 'error',
          title: '多个参数节点设置互相冲突',
          message: `节点「${gen.label}」上游同时连接了多个配置不同的「生图参数」节点（${paramAncestors.map(p => p.label).join('、')}），请仅保留一条参数输入链。`,
          nodeIds: [...paramAncestors.map(p => p.id), gen.id],
          nodeLabels: [...paramAncestors.map(p => p.label), gen.label],
          suggestion: '删除或断开多余的「生图参数」节点，使参数来源唯一。'
        });
      }
    }

    if (isExternalMode && endpoint) {
      for (const e of workflow.edges || []) {
        if (e.source !== gen.id) continue;
        const nextNode = nodeMap.get(e.target);
        if (nextNode?.type === 'image-process' && nextNode.data?.mode === 'custom-http') {
          const postUrl = normalizeEndpointStr(nextNode.data);
          if (postUrl && postUrl === endpoint && isComfyLikeEndpoint(postUrl)) {
            conflicts.push({
              code: 'EXTERNAL_POSTPROCESS_CONFLICT',
              severity: 'error',
              title: '生图节点与后处理节点指向同一外部工作流端口',
              message: `「${gen.label}」与下游「${nextNode.label}」均指向同一外部工作流端点 (${endpoint})，会导致重复调度与输出冲突，已停止运行。`,
              nodeIds: [gen.id, nextNode.id],
              nodeLabels: [gen.label, nextNode.label],
              suggestion: '将下游后处理改为本地处理节点或独立的放大 API，或直接合并到外部工作流内。'
            });
          }
        }
      }
    }
  }
  return conflicts;
}

/**
 * Pre-flight conflict detector for Voice (TTS) ReactFlow workflows.
 */
export function detectTtsWorkflowConflicts(workflow) {
  const conflicts = [];
  if (!workflow?.nodes?.length) return conflicts;
  const nodes = workflow.nodes;
  const nodeMap = new Map(nodes.map(n => [n.id, n]));

  const synthNodes = nodes.filter(n => n.type === 'tts-synthesize');
  for (const synth of synthNodes) {
    const sd = synth.data || {};
    const ancestorIds = collectAncestorIds(workflow, synth.id);
    const paramAncestors = [...ancestorIds].map(id => nodeMap.get(id)).filter(n => n?.type === 'tts-params');
    const endpoint = normalizeEndpointStr(sd);

    const isExternalMode = sd.protocol === 'custom-http' && (
      sd.executionMode === 'external-workflow'
      || Boolean(String(sd.externalWorkflowJson || '').trim())
    );

    if (sd.protocol === 'custom-http' && String(sd.externalWorkflowJson || '').trim()) {
      const schemaIssue = validateExternalWorkflowJson(sd.externalWorkflowJson, synth);
      if (schemaIssue) conflicts.push(schemaIssue);
    }

    if (isExternalMode && paramAncestors.length) {
      conflicts.push({
        code: 'EXTERNAL_WORKFLOW_PARAM_CONFLICT',
        severity: 'error',
        title: 'ReactFlow 语音参数节点与外部工作流冲突',
        message: `语音合成节点「${synth.label}」已设为外部工作流直传模式，但上游连接了「${paramAncestors.map(p => p.label).join(' / ')}」参数节点。为防止与外部工作流参数冲突，已停止合成。`,
        nodeIds: [...paramAncestors.map(p => p.id), synth.id],
        nodeLabels: [...paramAncestors.map(p => p.label), synth.label],
        suggestion: '请断开上游「语音参数」节点（仅向外部工作流传入台词文本/参考音频），或切回「智能兼容网关」模式。'
      });
    }

    if (paramAncestors.length >= 2) {
      const specs = paramAncestors.map(n => {
        const d = n.data || {};
        return JSON.stringify({
          voice: String(d.voiceOverride || ''),
          model: String(d.modelOverride || ''),
          language: String(d.language || ''),
          speed: Number(d.speed) || 1,
          pitch: Number(d.pitch) || 1,
          format: String(d.format || '')
        });
      });
      if (new Set(specs).size > 1) {
        conflicts.push({
          code: 'DUPLICATE_PARAM_NODES_CONFLICT',
          severity: 'error',
          title: '多个语音参数节点设置互相冲突',
          message: `节点「${synth.label}」上游同时连接了多个不同的「语音参数」节点（${paramAncestors.map(p => p.label).join('、')}），请保留唯一参数节点。`,
          nodeIds: [...paramAncestors.map(p => p.id), synth.id],
          nodeLabels: [...paramAncestors.map(p => p.label), synth.label],
          suggestion: '移除多余的「语音参数」连线。'
        });
      }
    }

    if (isExternalMode && endpoint) {
      for (const e of workflow.edges || []) {
        if (e.source !== synth.id) continue;
        const nextNode = nodeMap.get(e.target);
        if (nextNode?.type === 'audio-process' && nextNode.data?.mode === 'custom-http') {
          const postUrl = normalizeEndpointStr(nextNode.data);
          if (postUrl && postUrl === endpoint) {
            conflicts.push({
              code: 'EXTERNAL_POSTPROCESS_CONFLICT',
              severity: 'error',
              title: '语音合成与音频后处理指向同一外部工作流端点',
              message: `「${synth.label}」与下游「${nextNode.label}」指向同一端点 (${endpoint})，已停止执行以防止循环调用。`,
              nodeIds: [synth.id, nextNode.id],
              nodeLabels: [synth.label, nextNode.label],
              suggestion: '将下游音频处理切回本地处理模式，或更换独立的后处理端点。'
            });
          }
        }
      }
    }
  }
  return conflicts;
}

export function sanitizeForDiagnosticLog(value, keyHint = '') {
  if (value == null) return value;
  if (typeof value === 'string') {
    if (/api[-_]?key|token|secret|password|authorization|xi-api-key|x-goog-api-key/i.test(keyHint) && value) {
      return '[REDACTED]';
    }
    const mediaMatch = /^data:(image|audio|video)\/[^;]+;base64,/i.exec(value);
    if (mediaMatch && value.length > 256) {
      return `[${mediaMatch[1]}-data-omitted:${Math.round(value.length * 0.75 / 1024)}KB]`;
    }
    if (keyHint === 'headersJson' && value.trim()) {
      try {
        const parsed = JSON.parse(value);
        return JSON.stringify(sanitizeForDiagnosticLog(parsed, ''), null, 2);
      } catch {
        return '[headers-omitted]';
      }
    }
    return value.length > 16000 ? `${value.slice(0, 16000)}...(truncated ${value.length} chars)` : value;
  }
  if (Array.isArray(value)) {
    return value.map(item => sanitizeForDiagnosticLog(item, keyHint));
  }
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (/api[-_]?key|token|secret|password|authorization|xi-api-key|x-goog-api-key/i.test(k) && v) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = sanitizeForDiagnosticLog(v, k);
      }
    }
    return out;
  }
  return value;
}

function formatTimestampForFilename(date = new Date()) {
  const pad = n => String(n).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

/**
 * Build a secret-scrubbed .zip diagnostic bundle for workflow conflicts and external errors.
 */
export async function buildWorkflowErrorLogZip({
  error,
  workflow = null,
  workflowKind = 'image',
  logs = [],
  extra = {}
} = {}) {
  const now = new Date();
  const iso = now.toISOString();
  const conflicts = Array.isArray(error?.conflicts) && error.conflicts.length
    ? error.conflicts
    : [{
        code: error?.conflictCode || error?.code || 'WORKFLOW_EXECUTION_ERROR',
        severity: 'error',
        title: error?.isWorkflowConflict ? '外部工作流冲突' : '工作流执行报错',
        message: error?.message || String(error || '未知错误'),
        nodeIds: [],
        nodeLabels: [],
        suggestion: '请检查 ReactFlow 节点连接、API 地址与外部工作流设置。'
      }];

  const kindLabel = workflowKind === 'tts' ? '语音合成工作流' : '图像生成工作流';
  const summaryLines = [
    '# gAlgame 工作流报错诊断日志',
    '',
    `- **生成时间**: ${iso}`,
    `- **工作流类型**: ${kindLabel} (${workflowKind})`,
    `- **工作流名称**: ${workflow?.name || error?.workflowName || '未命名工作流'}`,
    `- **错误代码**: ${conflicts[0]?.code || 'WORKFLOW_ERROR'}`,
    `- **摘要**: ${error?.message || conflicts[0]?.message || ''}`,
    '',
    '## 检测到的冲突与问题',
    ...conflicts.flatMap((c, idx) => [
      `### ${idx + 1}. ${c.title || c.code}`,
      `- **详情**: ${c.message}`,
      c.nodeLabels?.length ? `- **涉及节点**: ${c.nodeLabels.join(' / ')}` : '',
      c.suggestion ? `- **修复建议**: ${c.suggestion}` : '',
      ''
    ].filter(Boolean)),
    '## 安全说明',
    '所有 API Key、Token 与媒体 Base64 数据均已在导出前自动脱敏清除。'
  ];

  const conflictReport = sanitizeForDiagnosticLog({
    generatedAt: iso,
    workflowKind,
    workflowId: workflow?.id || error?.workflowId || '',
    workflowName: workflow?.name || error?.workflowName || '',
    errorName: error?.name || 'Error',
    errorCode: error?.code || error?.conflictCode || '',
    message: error?.message || '',
    conflicts,
    externalDetail: error?.externalDetail || null
  });

  const workflowSnapshot = sanitizeForDiagnosticLog(workflow || {});
  const execLogs = sanitizeForDiagnosticLog(Array.isArray(logs) && logs.length ? logs : (error?.logs || []));
  const envInfo = sanitizeForDiagnosticLog({
    timestamp: iso,
    workflowKind,
    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : 'node',
    platform: typeof navigator !== 'undefined' ? navigator.platform : process?.platform || 'unknown',
    extra
  });

  const files = {
    'README-报错摘要.md': summaryLines.join('\n'),
    'conflict-report.json': JSON.stringify(conflictReport, null, 2),
    'workflow-snapshot.json': JSON.stringify(workflowSnapshot, null, 2),
    'execution-logs.json': JSON.stringify(execLogs, null, 2),
    'environment.json': JSON.stringify(envInfo, null, 2)
  };

  const bytes = await createZip(files, { compress: true });
  const blob = new Blob([bytes], { type: 'application/zip' });
  const filename = `gAlgame-workflow-error-${formatTimestampForFilename(now)}.zip`;
  return { bytes, blob, filename };
}

/**
 * Save a Blob allowing the user to pick destination folder/filename when the browser
 * supports File System Access API (`showSaveFilePicker`), with automatic fallback.
 */
export async function saveBlobWithLocationPicker(blob, suggestedName, {
  description = 'ZIP 报错日志包',
  mime = 'application/zip',
  extensions = ['.zip'],
  fallbackDownload = null
} = {}) {
  const safeName = String(suggestedName || 'download.zip').replace(/[<>:"/\\|?*]/g, '_');
  if (typeof window !== 'undefined' && typeof window.showSaveFilePicker === 'function') {
    try {
      const handle = await window.showSaveFilePicker({
        suggestedName: safeName,
        types: [{
          description,
          accept: { [mime]: extensions }
        }]
      });
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return { saved: true, method: 'picker', name: handle.name || safeName };
    } catch (err) {
      if (err?.name === 'AbortError') {
        return { saved: false, cancelled: true, name: safeName };
      }
      // Fall through to standard download if picker failed due to security/iframe restriction
    }
  }
  if (typeof fallbackDownload === 'function') {
    fallbackDownload(blob, safeName);
    return { saved: true, method: 'download', name: safeName };
  }
  if (typeof document !== 'undefined' && typeof URL?.createObjectURL === 'function') {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = safeName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
    return { saved: true, method: 'download', name: safeName };
  }
  return { saved: false, cancelled: false, name: safeName };
}

export const RF_BADGE_SWATCHES = ['#64748b', '#1a73e8', '#1e8e3e', '#d97706', '#d93025', '#7c3aed', '#db2777'];

export const sanitizeHexColor = v => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v.trim()) ? v.trim().toLowerCase() : '');

const escAttr = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function renderWorkflowEdgeLabel(label, x, y) {
  const name = normalizeWorkflowEdgeLabel(label);
  if (!name) return '';
  const chars = Array.from(name);
  const display = chars.length > 14 ? chars.slice(0, 13).join('') + '…' : name;
  const width = Math.max(48, Array.from(display).length * 11 + 16);
  return `<g class="rf-edge-label" transform="translate(${x}, ${y})">
    <title>${escAttr(name)}</title>
    <rect x="${-width / 2}" y="-10" width="${width}" height="20" rx="10"></rect>
    <text text-anchor="middle" y="3.5">${escAttr(display)}</text>
  </g>`;
}

export function renderWorkflowEdgeNameForm(edgeId, label, fallback = '') {
  return `<form class="rf-edge-name-form" data-workflow-edge-name data-edge-id="${escAttr(edgeId)}">
    <label class="field"><span>连线名称</span>
      <input name="edgeLabel" maxlength="${MAX_WORKFLOW_EDGE_LABEL}" value="${escAttr(label)}" placeholder="${escAttr(fallback || '输入连线名称')}" autocomplete="off">
    </label>
    <button type="submit" class="btn primary compact">保存名称</button>
  </form>`;
}

export function isWorkflowDeleteKey(event) {
  if (event.defaultPrevented || event.repeat || event.isComposing || (event.key !== 'Delete' && event.key !== 'Backspace')) return false;
  const target = event.target;
  return !target?.isContentEditable && !target?.closest?.('input, textarea, select, [role="textbox"]');
}

// Editors replace the entire SVG group on structural changes. During a
// drag the same paths, label and delete target move together on every frame.
const edgeParts = new WeakMap();
export function moveWorkflowEdge(group, { d, mx, my }) {
  if (!group) return;
  let parts = edgeParts.get(group);
  if (!parts) {
    parts = {
      paths: group.querySelectorAll(':scope > path'),
      markers: group.querySelectorAll('.rf-edge-label, .rf-edge-del')
    };
    edgeParts.set(group, parts);
  }
  for (const path of parts.paths) path.setAttribute('d', d);
  if (parts.markers.length) {
    const transform = `translate(${mx}, ${my})`;
    for (const marker of parts.markers) marker.setAttribute('transform', transform);
  }
}

/**
 * Shared badge color swatch + native color input picker for all 3 ReactFlow studios.
 */
export function renderBadgeColorPickerHtml({
  label = '标签颜色',
  value = '',
  scope = 'node',
  resetText = '默认'
} = {}) {
  const current = sanitizeHexColor(value);
  return `
    <div class="field">
      <span>${escAttr(label)}</span>
      <div class="rf-color-picker-row" data-color-scope="${escAttr(scope)}">
        <button type="button" class="rf-color-swatch is-default-swatch ${!current ? 'is-active' : ''}" data-pick-badge-color="" data-color-scope="${escAttr(scope)}" title="使用默认颜色" aria-label="使用默认颜色"></button>
        ${RF_BADGE_SWATCHES.map(hex => `
          <button type="button" class="rf-color-swatch ${current === hex ? 'is-active' : ''}" data-pick-badge-color="${hex}" data-color-scope="${escAttr(scope)}" style="background:${hex}" title="${hex}" aria-label="选择颜色 ${hex}"></button>
        `).join('')}
        <input type="color" class="rf-color-input" data-badge-color-input="${escAttr(scope)}" value="${current || '#1a73e8'}" aria-label="自定义颜色" title="自定义颜色" />
        <button type="button" class="btn quiet compact" data-pick-badge-color="" data-color-scope="${escAttr(scope)}">${escAttr(resetText)}</button>
      </div>
    </div>
  `;
}
