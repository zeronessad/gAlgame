import { icon, disconnectCross } from './icons.js';
import { mountWorkflowTouch, observeTouchCanvas } from './workflow-touch.js';
import {
  AUDIO_PROCESS_MODES,
  DEFAULT_TTS_WORKFLOW_ID,
  TEXT_PROCESS_MODES,
  TTS_PROTOCOLS,
  autoLayoutTtsWorkflow,
  canConnectTtsNodes,
  createTtsWorkflowNode,
  defaultTtsSynthesizeNodeData,
  getTtsNodeSubtitle,
  summarizeTtsWorkflow,
  ttsPlaybackForWorkflow,
  ttsPlaybackOutput
} from './tts-workflow.js';
import { filterSpokenText, voiceRegex, voiceRoles, voiceRuleExamples } from './voice-rules.js';
import {
  isWorkflowDeleteKey, moveWorkflowEdge, renderBadgeColorPickerHtml, renderWorkflowEdgeLabel, renderWorkflowEdgeNameForm, sanitizeHexColor
} from './workflow-diagnostics.js';
import {
  MIN_WORKFLOW_ZOOM, WORKFLOW_NODE_WIDTH, WORKFLOW_NODE_HEIGHT, fitWorkflowViewport, normalizeWorkflowEdgeLabel,
  workflowConnectionSource, workflowConnectionTarget, workflowDragEdges
} from './workflow-layout.js';

const TTS_BADGE_LABELS = {
  'reference-audio': '参考音频',
  'text-process': '文本处理',
  'tts-params': '语音参数',
  'tts-synthesize': '语音合成',
  'audio-process': '音频处理',
  'audio-output': '试听保存'
};

const E = v => String(v ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));

const playbackOptions = [
  ['autoVoice', '自动朗读角色'],
  ['autoUser', '自动朗读用户'],
  ['autoOriginalVoice', '自动播放原作配音'],
  ['background', '允许后台播放语音'],
  ['stopOnChatChange', '切换聊天时停止语音']
];
const playbackActions = [['exclude', '跳过匹配内容'], ['include', '只朗读匹配内容']];
const playbackSelectOptions = (items, selected) => items.map(([value, label]) =>
  `<option value="${E(value)}" ${selected === value ? 'selected' : ''}>${E(label)}</option>`).join('');

function bindingBadgeInfo(wf) {
  const kind = wf?.binding?.kind;
  if (kind === 'global' || wf?.id === DEFAULT_TTS_WORKFLOW_ID) return { label: '全局默认', cls: 'is-global' };
  if (kind === 'character') return { label: '角色专属', cls: 'is-char' };
  return { label: '自定义', cls: 'is-custom' };
}

function bezierPath(x1, y1, x2, y2) {
  const dx = Math.abs(x2 - x1);
  const offset = Math.max(48, Math.min(180, dx * 0.52));
  return {
    d: `M ${x1} ${y1} C ${x1 + offset} ${y1}, ${x2 - offset} ${y2}, ${x2} ${y2}`,
    mx: (x1 + x2) / 2,
    my: (y1 + y2) / 2
  };
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('音频文件读取失败'));
    reader.readAsDataURL(file);
  });
}

export function mountTtsWorkflowStudio(container, hooks = {}) {
  if (!container) return { destroy() {}, refresh() {} };

  let selectedNodeId = null;
  let selectedEdgeId = null;
  let presetMenuOpen = false;
  let testText = '你好，欢迎来到 gAlgame。（微笑）我们的故事，从这里开始。';
  let testBusy = false;
  let testResult = null;
  let testAudioUrl = '';
  let keptAudio = false;
  let lastErrorObj = null;
  let testError = '';
  let nodeStatusMap = new Map();
  let dragState = null;

  const revokeTestAudioUrl = () => {
    if (testAudioUrl) {
      try { URL.revokeObjectURL(testAudioUrl); } catch {}
      testAudioUrl = '';
    }
  };

  const getWf = () => hooks.getActiveWorkflow?.();
  const getWorkflows = () => hooks.getSettings?.()?.ttsWorkflows || [];
  const getPresets = () => hooks.getPresets?.() || hooks.getSettings?.()?.ttsWorkflowPresets || [];

  const autoFit = observeTouchCanvas(() => getWf()?.viewport, () => fitView(null), () => dragState);
  function renderStudio() {
    const wf = getWf();
    if (!wf) return;
    if (selectedNodeId && !wf.nodes.some(n => n.id === selectedNodeId)) selectedNodeId = null;
    if (selectedEdgeId && !wf.edges.some(e => e.id === selectedEdgeId)) selectedEdgeId = null;

    const workflows = getWorkflows();
    const presets = getPresets();
    const badge = bindingBadgeInfo(wf);
    const isGlobal = wf.id === DEFAULT_TTS_WORKFLOW_ID;
    const ret = hooks.getReturnContext?.();
    const vp = wf.viewport || { x: 0, y: 0, zoom: 1 };

    container.innerHTML = `
      <div class="rf-studio">
        <div class="rf-studio-bar">
          <div class="rf-studio-bar-left">
            ${ret ? `<button type="button" class="btn quiet compact" data-wf-action="return-back">← ${E(ret.label || '返回')}</button>` : ''}
            <div class="rf-wf-picker">
              <select class="rf-wf-select" data-wf-control="select-workflow" aria-label="选择语音工作流">
                ${workflows.map(item => {
                  const b = bindingBadgeInfo(item);
                  const prefix = b.label === '全局默认' ? '' : `[${b.label}] `;
                  return `<option value="${E(item.id)}" ${item.id === wf.id ? 'selected' : ''}>${E(prefix + item.name)}</option>`;
                }).join('')}
              </select>
              <span class="rf-binding-pill ${badge.cls}">${E(badge.label)}</span>
            </div>
          </div>
          <div class="rf-studio-bar-actions">
            <button type="button" class="btn quiet compact" data-wf-action="new-workflow">+ 新建</button>
            <button type="button" class="btn quiet compact" data-wf-action="rename-workflow">重命名</button>
            <button type="button" class="btn quiet compact" data-wf-action="duplicate-workflow">复制</button>
            ${!isGlobal ? `<button type="button" class="btn quiet compact danger-text" data-wf-action="delete-workflow">删除</button>` : ''}
            <div class="rf-preset-wrap">
              <button type="button" class="btn quiet compact" data-wf-action="toggle-presets">预设 ▾</button>
              ${presetMenuOpen ? `
                <div class="rf-preset-menu">
                  <button type="button" class="rf-preset-item rf-preset-save" data-wf-action="save-preset">+ 将当前语音流保存为预设</button>
                  ${presets.length ? presets.map(p => `
                    <div class="rf-preset-row">
                      <button type="button" class="rf-preset-item" data-wf-action="apply-preset" data-preset-id="${E(p.id)}">${E(p.name)}</button>
                      <button type="button" class="rf-preset-del" data-wf-action="delete-preset" data-preset-id="${E(p.id)}" title="删除预设" aria-label="删除预设 ${E(p.name)}">${icon('trash')}</button>
                    </div>
                  `).join('') : '<div class="rf-preset-empty">暂无自定义预设，搭好节点后点击上方保存</div>'}
                </div>
              ` : ''}
            </div>
            <button type="button" class="btn primary compact" data-wf-action="focus-run">试听</button>
          </div>
        </div>

        <div class="rf-studio-body">
          <div class="rf-canvas-shell" tabindex="0" aria-label="可视化语音工作流画布">
            <div class="rf-canvas-grid"></div>
            <div class="rf-viewport">
              <svg class="rf-edges" aria-hidden="true"></svg>
              <div class="rf-nodes"></div>
            </div>
            <div class="rf-floating-palette" role="toolbar" aria-label="添加语音节点">
              <button type="button" class="rf-palette-btn" data-wf-action="add-node" data-node-type="reference-audio">+ 参考音频</button>
              <button type="button" class="rf-palette-btn" data-wf-action="add-node" data-node-type="text-process">+ 文本预处理</button>
              <button type="button" class="rf-palette-btn" data-wf-action="add-node" data-node-type="tts-params">+ 语音参数</button>
              <button type="button" class="rf-palette-btn" data-wf-action="add-node" data-node-type="tts-synthesize">+ 语音合成</button>
              <button type="button" class="rf-palette-btn" data-wf-action="add-node" data-node-type="audio-process">+ 音频处理</button>
              <button type="button" class="rf-palette-btn" data-wf-action="add-node" data-node-type="audio-output">+ 试听与保存</button>
            </div>
            <div class="rf-controls" aria-label="画布控制">
              <button type="button" class="rf-ctrl-btn" data-wf-action="zoom-out" title="缩小">−</button>
              <span class="rf-zoom-readout">${Math.round((vp.zoom || 1) * 100)}%</span>
              <button type="button" class="rf-ctrl-btn" data-wf-action="zoom-in" title="放大">+</button>
              <button type="button" class="rf-ctrl-btn is-wide" data-wf-action="fit-view" title="适应画布">适应</button>
              <button type="button" class="rf-ctrl-btn is-wide" data-wf-action="auto-layout" title="自动对齐节点">整理</button>
            </div>
          </div>

          <aside class="rf-inspector panel"></aside>
        </div>
      </div>
    `;

    autoFit.watch(container.querySelector('.rf-canvas-shell'));
    syncViewportTransform();
    renderNodes();
    renderEdges();
    renderInspector();
  }

  function syncViewportTransform() {
    const wf = getWf();
    const viewport = container.querySelector('.rf-viewport');
    const grid = container.querySelector('.rf-canvas-grid');
    const readout = container.querySelector('.rf-zoom-readout');
    if (!wf || !viewport) return;
    const vp = wf.viewport || { x: 0, y: 0, zoom: 1 };
    viewport.style.transform = `translate3d(${vp.x}px, ${vp.y}px, 0) scale(${vp.zoom})`;
    if (grid && !globalThis.AndroidBridge) {
      const gap = Math.max(10, 22 * vp.zoom);
      grid.style.backgroundSize = `${gap}px ${gap}px`;
      grid.style.backgroundPosition = `${vp.x}px ${vp.y}px`;
    }
    const zoomText = `${Math.round(vp.zoom * 100)}%`;
    if (readout && readout.textContent !== zoomText) readout.textContent = zoomText;
  }

  function renderNodes() {
    const wf = getWf();
    const nodesEl = container.querySelector('.rf-nodes');
    if (!wf || !nodesEl) return;

    nodesEl.innerHTML = wf.nodes.map(node => {
      const status = nodeStatusMap.get(node.id);
      const isSelected = node.id === selectedNodeId;
      const statusCls = status?.state ? `is-${status.state}` : '';
      const badgeName = TTS_BADGE_LABELS[node.type] || '节点';
      const badgeColor = sanitizeHexColor(node.badgeColor || wf.defaultBadgeColor);
      const badgeStyle = badgeColor ? `style="--badge-color:${badgeColor}"` : '';
      const detail = E(getTtsNodeSubtitle(node));
      return `
        <div class="rf-node ${isSelected ? 'is-selected' : ''} ${statusCls} type-${E(node.type)}"
             data-node-id="${E(node.id)}"
             style="transform:translate(${Math.round(node.x)}px,${Math.round(node.y)}px);width:${WORKFLOW_NODE_WIDTH}px;height:${WORKFLOW_NODE_HEIGHT}px">
          <div class="rf-handle rf-handle-target" data-handle="target" data-node-id="${E(node.id)}" title="输入端点"></div>
          <div class="rf-node-body">
            <div class="rf-node-head">
              <span class="rf-node-badge" ${badgeStyle}>${E(badgeName)}</span>
              ${status?.state ? `<span class="rf-node-status ${E(statusCls)}" title="${E(status.detail || '')}"></span>` : ''}
            </div>
            <strong class="rf-node-title">${E(node.label)}</strong>
            <div class="rf-node-sub" title="${detail}">${detail}</div>
          </div>
          <div class="rf-handle rf-handle-source" data-handle="source" data-node-id="${E(node.id)}" title="拖出连线到下一节点"></div>
        </div>
      `;
    }).join('');
  }

  function getHandleLocalPos(nodeId, kind) {
    const node = getWf()?.nodes?.find(n => n.id === nodeId);
    if (!node) return { x: 0, y: 0 };
    return { x: node.x + (kind === 'source' ? WORKFLOW_NODE_WIDTH : 0), y: node.y + WORKFLOW_NODE_HEIGHT / 2 };
  }

  function renderEdges(draftConn = null) {
    const wf = getWf();
    const svg = container.querySelector('.rf-edges');
    if (!wf || !svg) return;

    const edgeMarkup = (wf.edges || []).map(edge => {
      const p1 = getHandleLocalPos(edge.source, 'source');
      const p2 = getHandleLocalPos(edge.target, 'target');
      const { d, mx, my } = bezierPath(p1.x, p1.y, p2.x, p2.y);
      const selected = edge.id === selectedEdgeId;
      return `
        <g class="rf-edge-group ${selected ? 'is-selected' : ''}" data-edge-id="${E(edge.id)}">
          <path class="rf-edge-hit" d="${d}" data-edge-id="${E(edge.id)}"></path>
          <path class="rf-edge-path" d="${d}"></path>
          ${renderWorkflowEdgeLabel(edge.label, mx, my)}
          ${selected ? `
            <g class="rf-edge-del" data-wf-delete-edge="${E(edge.id)}" transform="translate(${mx}, ${my})">
              <title>断开连线</title>
              <rect x="-10" y="-10" width="20" height="20" fill="transparent" stroke="none"></rect>
              ${disconnectCross}
            </g>
          ` : ''}
        </g>
      `;
    }).join('');

    const draftMarkup = draftConn ? `<path class="rf-edge-draft" d="${bezierPath(draftConn.x1, draftConn.y1, draftConn.x2, draftConn.y2).d}"></path>` : '';
    svg.innerHTML = edgeMarkup + draftMarkup;
  }

  function updateNodeCardInPlace(nodeId) {
    const wf = getWf();
    const node = wf?.nodes?.find(n => n.id === nodeId);
    const el = container.querySelector(`.rf-node[data-node-id="${CSS.escape(nodeId)}"]`);
    if (!node || !el) return;
    const titleEl = el.querySelector('.rf-node-title');
    const subEl = el.querySelector('.rf-node-sub');
    const badgeEl = el.querySelector('.rf-node-badge');
    if (titleEl) titleEl.textContent = node.label;
    if (subEl) {
      const detail = getTtsNodeSubtitle(node);
      subEl.textContent = detail;
      subEl.title = detail;
    }
    if (badgeEl) {
      const c = sanitizeHexColor(node.badgeColor || wf.defaultBadgeColor);
      if (c) badgeEl.style.setProperty('--badge-color', c);
      else badgeEl.style.removeProperty('--badge-color');
    }
    renderEdges();
  }

  function renderAudioOutputBoxHtml() {
    if (!testResult) return '';
    return `
      <div class="rf-test-result">
        ${testAudioUrl
          ? `<audio class="rf-test-audio" controls autoplay src="${E(testAudioUrl)}"></audio>`
          : `<p class="muted" style="font-size:12px">已触发设备本地语音朗读：「${E(testResult.text || '')}」</p>`}
        ${testResult.blob ? `
          <div class="rf-output-actions" style="margin-top:8px">
            <button type="button" class="btn quiet compact" data-wf-action="keep-audio" ${keptAudio ? 'disabled' : ''}>
              ${keptAudio ? '已保留到音频库' : '保留到音频库'}
            </button>
            <button type="button" class="btn quiet compact" data-wf-action="download-audio">下载保存</button>
            <button type="button" class="btn quiet compact danger-text" data-wf-action="discard-audio">丢弃</button>
          </div>
        ` : ''}
        <div class="rf-test-logs">
          ${(testResult.logs || []).map(l => `<span>${E(l.label)}：${E(l.detail)}</span>`).join('')}
        </div>
      </div>
    `;
  }

  function renderInspector() {
    const wf = getWf();
    const inspector = container.querySelector('.rf-inspector');
    if (!wf || !inspector) return;

    const selectedNode = selectedNodeId ? wf.nodes.find(n => n.id === selectedNodeId) : null;
    if (selectedNode) {
      const previousNode = inspector.querySelector('[data-tts-playback]')?.dataset.ttsPlayback;
      const openRules = previousNode === selectedNode.id
        ? new Set([...inspector.querySelectorAll('details[data-tts-rule][open]')].map(row => row.dataset.ttsRule)) : new Set();
      const preview = previousNode === selectedNode.id && inspector.querySelector('[data-tts-rule-preview]');
      const scrollTop = inspector.scrollTop;
      inspector.innerHTML = renderNodeInspectorHtml(selectedNode, wf, openRules);
      if (preview) inspector.querySelector('[data-tts-rule-preview]')?.replaceWith(preview);
      if (previousNode === selectedNode.id) inspector.scrollTop = scrollTop;
      return;
    }

    const selectedEdge = selectedEdgeId ? wf.edges.find(e => e.id === selectedEdgeId) : null;
    if (selectedEdge) {
      const src = wf.nodes.find(n => n.id === selectedEdge.source);
      const dst = wf.nodes.find(n => n.id === selectedEdge.target);
      inspector.innerHTML = `
        <div class="rf-inspector-head">
          <div>
            <h3>连线关系</h3>
            <small>${E(src?.label || selectedEdge.source)} → ${E(dst?.label || selectedEdge.target)}</small>
          </div>
          <button type="button" class="btn quiet compact danger-text rf-disconnect-btn" data-wf-action="delete-selected-edge">${icon('close')}<span>断开连线</span></button>
        </div>
        ${renderWorkflowEdgeNameForm(selectedEdge.id, selectedEdge.label)}
        <p class="muted" style="font-size:12.5px;line-height:1.6">
          上游节点的参考音频、语音参数、台词清洗或合成音频会沿着连线自动传入下一节点。按 <code>Delete</code> 键或点击上方按钮可断开。
        </p>
      `;
      return;
    }

    const badge = bindingBadgeInfo(wf);
    inspector.innerHTML = `
      <div class="rf-inspector-head">
        <div>
          <h3>${E(wf.name)}</h3>
          <small>${E(badge.label)} · ${wf.nodes.length} 个节点 · ${(wf.edges || []).length} 条连线</small>
        </div>
      </div>
      <div class="rf-summary-box">${E(summarizeTtsWorkflow(wf))}</div>
      ${renderBadgeColorPickerHtml({ label: '默认标签颜色', value: wf.defaultBadgeColor || '', scope: 'workflow', resetText: '主题默认' })}
      <p class="muted" style="font-size:12px;line-height:1.6;margin:4px 0 12px">
        点击任意节点可可视化配置参考音频、语音参数、API 协议及试听后保留/下载动作；API 密钥保存在本机。
      </p>
      <div class="rf-run-box">
        <label class="field">
          <span>试听台词文本</span>
          <textarea rows="4" data-wf-field="testText" placeholder="输入一句台词来测试整条语音工作流">${E(testText)}</textarea>
        </label>
        <button type="button" class="btn primary" data-wf-action="run-workflow" ${testBusy ? 'disabled' : ''}>
          ${testBusy ? '正在合成语音…' : '运行并试听'}
        </button>
        ${testError ? `
          <div class="rf-error-box" role="alert">
            <p class="form-error" style="margin:0 0 8px">${E(testError)}</p>
            <button type="button" class="btn quiet compact" data-wf-action="open-conflict-modal">查看详情 / 下载报错日志 (.zip)</button>
          </div>
        ` : ''}
        ${renderAudioOutputBoxHtml()}
      </div>
    `;
  }

  function renderPlaybackFields(node, wf, openRules) {
    const playback = ttsPlaybackForWorkflow(hooks.getSettings?.(), wf);
    const inherited = wf.id !== DEFAULT_TTS_WORKFLOW_ID && !node.data.playback;
    return `
      <div class="tts-playback" data-tts-playback="${E(node.id)}">
        <div class="tts-playback-heading">
          <h4>播放设置</h4>
          ${inherited ? '<small class="muted">跟随全局</small>' : wf.id !== DEFAULT_TTS_WORKFLOW_ID
            ? '<button type="button" class="btn quiet compact" data-wf-action="voice-inherit">跟随全局</button>' : ''}
        </div>
        ${playbackOptions.map(([key, label]) => `<label class="tts-playback-toggle">
          <input type="checkbox" role="switch" data-tts-playback-setting="${key}" ${playback[key] ? 'checked' : ''} />
          <span>${label}</span>
        </label>`).join('')}
        <h4>播放规则</h4>
        <div class="inline-actions">
          <button type="button" class="btn quiet compact" data-wf-action="voice-add">添加规则</button>
          <button type="button" class="btn quiet compact" data-wf-action="voice-examples">添加常用规则</button>
        </div>
        ${playback.rules.map((rule, index) => `
          <details class="tts-playback-rule" data-tts-rule="${E(rule.id)}" ${openRules.has(rule.id) ? 'open' : ''}>
            <summary><span data-tts-rule-name>${E(rule.name || '未命名规则')}</span>${rule.enabled === false ? '<small class="muted">已停用</small>' : ''}</summary>
            <label class="tts-playback-toggle"><input type="checkbox" role="switch" data-tts-rule-field="enabled" ${rule.enabled !== false ? 'checked' : ''} />启用规则</label>
            <label class="field"><span>名称</span><input data-tts-rule-field="name" maxlength="100" value="${E(rule.name)}" /></label>
            <label class="field"><span>动作</span><select data-tts-rule-field="action">${playbackSelectOptions(playbackActions, rule.action)}</select></label>
            <label class="field"><span>发言者</span><select data-tts-rule-field="role">${playbackSelectOptions(voiceRoles, rule.role)}</select></label>
            <label class="field"><span>匹配表达式</span><input class="mono" data-tts-rule-field="pattern" maxlength="310" value="${E(rule.pattern)}" placeholder="例如 &lt;[^&gt;]+&gt;" /></label>
            <small class="form-error" role="status"></small>
            <div class="inline-actions">
              <button type="button" class="btn quiet compact" data-wf-action="voice-move" data-step="-1" ${index === 0 ? 'disabled' : ''}>上移</button>
              <button type="button" class="btn quiet compact" data-wf-action="voice-move" data-step="1" ${index === playback.rules.length - 1 ? 'disabled' : ''}>下移</button>
              <button type="button" class="btn quiet compact danger-text" data-wf-action="voice-delete">删除</button>
            </div>
          </details>`).join('') || '<p class="muted">暂无播放规则</p>'}
        <details class="tts-playback-rule" data-tts-rule-preview>
          <summary>测试规则</summary>
          <label class="field"><span>发言者</span><select data-tts-preview-role>${playbackSelectOptions(voiceRoles.slice(1), 'assistant')}</select></label>
          <label class="field"><span>台词</span><textarea data-tts-preview-text rows="3" maxlength="8000"></textarea></label>
          <button type="button" class="btn quiet compact" data-wf-action="voice-preview">预览朗读文本</button>
          <output class="voice-rule-output" aria-live="polite"></output>
        </details>
      </div>`;
  }

  function canDeleteNode(wf, node) {
    if (wf.nodes.length <= 1) return false;
    if (node !== ttsPlaybackOutput(wf) || (wf.id !== DEFAULT_TTS_WORKFLOW_ID && !node.data.playback)) return true;
    return wf.nodes.some(candidate => candidate.type === 'audio-output' && candidate !== node);
  }

  function deleteSelectedNode() {
    const wf = getWf();
    const node = wf?.nodes.find(candidate => candidate.id === selectedNodeId);
    if (!node || !canDeleteNode(wf, node)) return;
    const playback = node === ttsPlaybackOutput(wf) ? node.data.playback : null;
    wf.nodes = wf.nodes.filter(candidate => candidate !== node);
    wf.edges = wf.edges.filter(edge => edge.source !== node.id && edge.target !== node.id);
    if (playback) ttsPlaybackOutput(wf).data.playback = playback;
    selectedNodeId = null;
    renderNodes();
    renderEdges();
    renderInspector();
    mutate('delete-node');
  }

  function renderNodeInspectorHtml(node, wf, openRules) {
    const d = node.data || {};
    const typeLabels = {
      'reference-audio': '参考音频节点',
      'text-process': '文本预处理节点',
      'tts-params': '语音参数节点',
      'tts-synthesize': '语音合成节点',
      'audio-process': '音频处理节点',
      'audio-output': '试听与保存节点'
    };
    const typeLabel = typeLabels[node.type] || '语音节点';
    const canDelete = canDeleteNode(wf, node);
    let bodyHtml = '';

    if (node.type === 'reference-audio') {
      bodyHtml = `
        <div class="inline-actions" style="margin:0 0 10px">
          <label class="btn quiet compact" style="cursor:pointer">
            上传参考音频
            <input type="file" accept="audio/*" data-wf-upload="reference-audio" style="display:none" />
          </label>
          ${d.audioDataUrl ? `<button type="button" class="btn quiet compact danger-text" data-wf-action="clear-ref-audio">清除音频</button>` : ''}
        </div>
        ${d.audioDataUrl ? `
          <div style="margin-bottom:10px">
            <small class="muted" style="display:block;margin-bottom:4px">已载入：${E(d.audioName || '参考音频')}</small>
            <audio class="rf-test-audio" controls src="${E(d.audioDataUrl)}"></audio>
          </div>
        ` : ''}
        <label class="field">
          <span>服务端参考音频路径（本地 GPT-SoVITS 等使用）</span>
          <input type="text" data-node-prop="serverPath" value="${E(d.serverPath || '')}" placeholder="例如 /voices/ref.wav" />
        </label>
        <label class="field">
          <span>参考音频原文（提示文本）</span>
          <textarea rows="2" data-node-prop="promptText" placeholder="填写参考音频里说话的文字内容">${E(d.promptText || '')}</textarea>
        </label>
        <label class="field">
          <span>参考语种</span>
          <select data-node-prop="promptLang">
            <option value="zh" ${(d.promptLang || 'zh') === 'zh' ? 'selected' : ''}>中文</option>
            <option value="ja" ${d.promptLang === 'ja' ? 'selected' : ''}>日语</option>
            <option value="en" ${d.promptLang === 'en' ? 'selected' : ''}>英语</option>
          </select>
        </label>
      `;
    } else if (node.type === 'tts-params') {
      bodyHtml = `
        <div class="form-grid">
          <label class="field"><span>音色 / 说话人覆盖（可选）</span><input type="text" data-node-prop="voiceOverride" value="${E(d.voiceOverride || '')}" placeholder="留空沿用合成节点音色" /></label>
          <label class="field"><span>模型覆盖（可选）</span><input type="text" data-node-prop="modelOverride" value="${E(d.modelOverride || '')}" placeholder="留空沿用默认模型" /></label>
        </div>
        <div class="form-grid">
          <label class="field">
            <span>合成语言</span>
            <select data-node-prop="language">
              <option value="zh" ${(d.language || 'zh') === 'zh' ? 'selected' : ''}>中文</option>
              <option value="ja" ${d.language === 'ja' ? 'selected' : ''}>日语</option>
              <option value="en" ${d.language === 'en' ? 'selected' : ''}>英语</option>
            </select>
          </label>
          <label class="field">
            <span>输出格式</span>
            <select data-node-prop="format">
              ${['wav', 'mp3', 'opus'].map(fmt => `<option value="${fmt}" ${(d.format || 'wav') === fmt ? 'selected' : ''}>${fmt.toUpperCase()}</option>`).join('')}
            </select>
          </label>
        </div>
        <div class="form-grid">
          <label class="field"><span>语速 (0.25–4)</span><input type="number" min="0.25" max="4" step="0.05" data-node-prop="speed" value="${E(d.speed ?? 1)}" /></label>
          <label class="field"><span>音调倍率 (0.5–2)</span><input type="number" min="0.5" max="2" step="0.05" data-node-prop="pitch" value="${E(d.pitch ?? 1)}" /></label>
        </div>
        <div class="form-grid">
          <label class="field"><span>情感 / 语气标签</span><input type="text" data-node-prop="emotion" value="${E(d.emotion || '自然')}" placeholder="如 自然、温柔、元气、低沉" /></label>
          <label class="field"><span>采样温度 (0.1–2)</span><input type="number" min="0.1" max="2" step="0.05" data-node-prop="temperature" value="${E(d.temperature ?? 1)}" /></label>
        </div>
        <div class="form-grid">
          <label class="field"><span>Top-K（本地推理）</span><input type="number" min="1" max="100" data-node-prop="topK" value="${E(d.topK ?? 15)}" /></label>
          <label class="field"><span>Top-P（本地推理）</span><input type="number" min="0.1" max="1" step="0.05" data-node-prop="topP" value="${E(d.topP ?? 1)}" /></label>
        </div>
      `;
    } else if (node.type === 'tts-synthesize') {
      const p = d.protocol || 'custom-http';
      const execMode = d.executionMode || 'smart-gateway';
      bodyHtml = `
        <label class="field">
          <span>API 协议</span>
          <select data-node-prop="protocol">
            ${TTS_PROTOCOLS.map(([val, label]) => `<option value="${E(val)}" ${p === val ? 'selected' : ''}>${E(label)}</option>`).join('')}
          </select>
        </label>
        ${hooks.onEnrollVoice && p === 'custom-http' ? `<details class="field" data-enroll>
          <summary>复刻音色</summary>
          <small>仅上传有权使用的录音。创建可能产生费用，成功后将音色 ID 填入下方音色栏，合成时需使用同一服务和模型。</small>
          <div class="field"><select aria-label="复刻服务" data-enroll-service><option value="standard">百炼北京 · 按量计费</option><option value="plan">Token Plan</option></select>
          <input aria-label="复刻模型" data-enroll-model value="${E(d.model || 'qwen-audio-3.0-tts-plus')}" />
          <input type="password" autocomplete="off" placeholder="复刻 API Key，仅本次请求" data-enroll-key />
          <input type="file" accept=".wav,.mp3,.flac" data-enroll-file />
          <button type="button" class="btn quiet compact" data-wf-action="enroll">上传录音并创建音色</button>
          <output></output></div>
        </details>` : ''}
        <div class="form-grid">
          <label class="field">
            <span>音色 / Voice</span>
            <input type="text" data-node-prop="voice" value="${E(d.voice || 'alloy')}" placeholder="如 alloy / 角色音色名" />
          </label>
          <label class="field">
            <span>语速 (0.25–4)</span>
            <input type="number" min="0.25" max="4" step="0.05" data-node-prop="speed" value="${E(d.speed ?? 1)}" />
          </label>
        </div>

        ${p === 'custom-http' ? `
          <label class="field">
            <span>接口对接模式</span>
            <select data-node-prop="executionMode">
              <option value="smart-gateway" ${execMode !== 'external-workflow' ? 'selected' : ''}>智能兼容网关（自动适配 GPT-SoVITS / Fish Audio / CosyVoice / 通用接口）</option>
              <option value="external-workflow" ${execMode === 'external-workflow' ? 'selected' : ''}>外部语音工作流直传（仅传台词与参考音频）</option>
            </select>
          </label>
          <label class="field">
            <span>接口地址 (URL)</span>
            <input type="url" data-node-prop="endpointUrl" value="${E(d.endpointUrl || d.baseUrl || '')}" placeholder="http://127.0.0.1:9880/tts 或 https://api.fish.audio/v1/tts" />
          </label>
          <div class="form-grid">
            <label class="field">
              <span>API Key（本地免密钥可留空）</span>
              <div class="password-wrap">
                <input type="password" data-node-prop="apiKey" value="${E(d.apiKey || '')}" placeholder="保存在本机，清空后保存即可删除" />
                <button type="button" class="password-toggle" data-wf-action="toggle-pass" aria-label="显示密钥">👁</button>
              </div>
            </label>
            <label class="field">
              <span>模型 / 声线 ID（可选）</span>
              <model-picker data-kind="tts"><input type="text" data-node-prop="model" value="${E(d.model || '')}" placeholder="如 tts-1 / cosyvoice-300m" /></model-picker>
            </label>
          </div>
          ${execMode === 'external-workflow' ? `
            <div class="rf-ext-wf-box">
              <div class="section-head-row" style="margin-bottom:6px">
                <span style="font-size:12.5px;font-weight:600">外部语音工作流文件 (.json，可选)</span>
                <div class="inline-actions" style="margin-top:0">
                  <label class="btn quiet compact" style="cursor:pointer">
                    导入 .json
                    <input type="file" accept=".json,application/json" data-wf-upload="external-workflow-json" style="display:none" />
                  </label>
                  ${d.externalWorkflowJson ? `<button type="button" class="btn quiet compact danger-text" data-wf-action="clear-ext-workflow">清除</button>` : ''}
                </div>
              </div>
              <p class="muted" style="font-size:12px;margin:0">
                ${d.externalWorkflowJson ? `已载入：${E(d.externalWorkflowName || '外部工作流')}` : '直传模式下若同时连接上游「语音参数」节点将自动检测冲突并停止合成。'}
              </p>
            </div>
          ` : `
            <label class="switch-row" style="margin:6px 0">
              <span>AI 自动适配未知语音网关<small>无需手写 JSON，遇到非标准网关返回格式时自动推理适配</small></span>
              <input type="checkbox" role="switch" data-node-prop="aiAutoAdapt" ${d.aiAutoAdapt !== false ? 'checked' : ''} />
            </label>
            <label class="switch-row" style="margin:6px 0">
              <span>接口地址留空时回退至设备本地语音<small>无需任何密钥即可先试听浏览器系统朗读</small></span>
              <input type="checkbox" role="switch" data-node-prop="localFallback" ${d.localFallback !== false ? 'checked' : ''} />
            </label>
          `}
          <div class="form-grid" style="margin-top:6px">
            <label class="field">
              <span>默认语种（本地网关）</span>
              <select data-node-prop="language">
                <option value="zh" ${(d.language || 'zh') === 'zh' ? 'selected' : ''}>中文</option>
                <option value="ja" ${d.language === 'ja' ? 'selected' : ''}>日语</option>
                <option value="en" ${d.language === 'en' ? 'selected' : ''}>英语</option>
              </select>
            </label>
            <label class="field">
              <span>参考音频路径（若上游未连参考节点）</span>
              <input type="text" data-node-prop="referenceAudio" value="${E(d.referenceAudio || '')}" placeholder="/voices/ref.wav" />
            </label>
          </div>
          <label class="field"><span>参考音频原文（可选）</span><input type="text" data-node-prop="promptText" value="${E(d.promptText || '')}" /></label>
        ` : `
          <label class="field">
            <span>API 基础地址</span>
            <input type="url" data-node-prop="baseUrl" value="${E(d.baseUrl || '')}" placeholder="${p === 'elevenlabs' ? 'https://api.elevenlabs.io/v1' : 'https://api.openai.com/v1'}" />
          </label>
          <div class="form-grid">
            <label class="field">
              <span>API Key</span>
              <div class="password-wrap">
                <input type="password" data-node-prop="apiKey" value="${E(d.apiKey || '')}" placeholder="密钥保存在本机，清空后保存即可删除" />
                <button type="button" class="password-toggle" data-wf-action="toggle-pass" aria-label="显示密钥">👁</button>
              </div>
            </label>
            <label class="field">
              <span>模型名称</span>
              <model-picker data-kind="tts"><input type="text" data-node-prop="model" value="${E(d.model || '')}" placeholder="${p === 'elevenlabs' ? 'eleven_multilingual_v2' : 'tts-1'}" /></model-picker>
            </label>
          </div>
          ${p === 'openai' ? `
            <label class="field">
              <span>输出格式</span>
              <select data-node-prop="format">
                ${['mp3', 'wav', 'opus'].map(fmt => `<option value="${fmt}" ${(d.format || 'mp3') === fmt ? 'selected' : ''}>${fmt.toUpperCase()}</option>`).join('')}
              </select>
            </label>
          ` : ''}
          ${p === 'elevenlabs' ? `
            <label class="field"><span>ElevenLabs Voice ID</span><input type="text" data-node-prop="voiceId" value="${E(d.voiceId || '')}" placeholder="填写 ElevenLabs Voice ID" /></label>
            <div class="form-grid">
              <label class="field"><span>稳定性 (0–1)</span><input type="number" min="0" max="1" step="0.05" data-node-prop="stability" value="${E(d.stability ?? 0.5)}" /></label>
              <label class="field"><span>相似度 (0–1)</span><input type="number" min="0" max="1" step="0.05" data-node-prop="similarityBoost" value="${E(d.similarityBoost ?? 0.8)}" /></label>
            </div>
          ` : ''}
        `}
      `;
    } else if (node.type === 'audio-process') {
      const m = d.mode || 'none';
      bodyHtml = `
        <label class="field">
          <span>处理模式</span>
          <select data-node-prop="mode">
            ${AUDIO_PROCESS_MODES.map(([val, label]) => `<option value="${E(val)}" ${m === val ? 'selected' : ''}>${E(label)}</option>`).join('')}
          </select>
        </label>
        ${m === 'none' ? `<p class="muted" style="font-size:12.5px">保持上游语音节点合成的原始音频输出。</p>` : ''}
        ${m === 'playback' ? `
          <div class="form-grid">
            <label class="field"><span>播放音量 (0–1)</span><input type="number" min="0" max="1" step="0.05" data-node-prop="volume" value="${E(d.volume ?? 1)}" /></label>
            <label class="field"><span>播放倍速 (0.5–2.5)</span><input type="number" min="0.5" max="2.5" step="0.05" data-node-prop="playbackRate" value="${E(d.playbackRate ?? 1)}" /></label>
          </div>
        ` : ''}
        ${m === 'trim-silence' ? `
          <label class="field"><span>静音判定阈值 (0.002–0.2)</span><input type="number" min="0.002" max="0.2" step="0.002" data-node-prop="threshold" value="${E(d.threshold ?? 0.015)}" /></label>
          <p class="muted" style="font-size:12px">自动裁掉首尾静音段，加快角色对话推进衔接速度。</p>
        ` : ''}
        ${m === 'normalize' ? `
          <label class="field"><span>目标峰值电平 (0.2–0.99)</span><input type="number" min="0.2" max="0.99" step="0.02" data-node-prop="targetPeak" value="${E(d.targetPeak ?? 0.92)}" /></label>
          <p class="muted" style="font-size:12px">平衡不同模型与角色的语音响度。</p>
        ` : ''}
        ${m === 'custom-http' ? `
          <label class="field"><span>音频后处理 API 地址</span><input type="url" data-node-prop="endpointUrl" value="${E(d.endpointUrl || '')}" placeholder="http://127.0.0.1:7870/rvc" /></label>
          <label class="field"><span>API Key（可选）</span>
            <div class="password-wrap">
              <input type="password" data-node-prop="apiKey" value="${E(d.apiKey || '')}" />
              <button type="button" class="password-toggle" data-wf-action="toggle-pass" aria-label="显示密钥">👁</button>
            </div>
          </label>
          <div class="form-grid">
            <label class="field"><span>后处理模型 / 音色（可选）</span><model-picker data-kind="tts"><input type="text" data-node-prop="model" value="${E(d.model || '')}" placeholder="如 rvc-v2" /></model-picker></label>
            <label class="field"><span>处理强度 (0–1)</span><input type="number" min="0" max="1" step="0.05" data-node-prop="strength" value="${E(d.strength ?? 0.75)}" /></label>
          </div>
        ` : ''}
      `;
    } else if (node.type === 'text-process') {
      const m = d.mode || 'clean-stage';
      bodyHtml = `
        <label class="field">
          <span>文本处理模式</span>
          <select data-node-prop="mode">
            ${TEXT_PROCESS_MODES.map(([val, label]) => `<option value="${E(val)}" ${m === val ? 'selected' : ''}>${E(label)}</option>`).join('')}
          </select>
        </label>
        ${m === 'clean-stage' ? `
          <p class="muted" style="font-size:12.5px">自动剔除台词中的动作与情绪旁白括号，如 <code>（微笑）</code> <code>*叹气*</code> 与 Markdown 符号，使配音更自然。</p>
        ` : ''}
        ${m === 'pronunciation' ? `
          <label class="field">
            <span>发音替换规则（每行一条：原词=读音）</span>
            <textarea rows="4" class="mono" data-node-prop="replacements" placeholder="gAlgame=盖尔盖姆&#10;/[Ss]etaria/=塞塔利亚">${E(d.replacements || '')}</textarea>
          </label>
        ` : ''}
        ${m === 'llm-rewrite' ? `
          <label class="field">
            <span>AI 口语润色 / 翻译指令</span>
            <textarea rows="3" data-node-prop="llmInstruction">${E(d.llmInstruction || '')}</textarea>
          </label>
        ` : ''}
      `;
    } else if (node.type === 'audio-output') {
      bodyHtml = `
        <label class="field">
          <span>默认保存格式</span>
          <select data-node-prop="format">
            ${['wav', 'mp3', 'opus'].map(fmt => `<option value="${fmt}" ${(d.format || 'wav') === fmt ? 'selected' : ''}>${fmt.toUpperCase()}</option>`).join('')}
          </select>
        </label>
        <div class="inline-actions" style="margin:4px 0 12px">
          <button type="button" class="btn primary compact" data-wf-action="run-workflow" ${testBusy ? 'disabled' : ''}>
            ${testBusy ? '合成中…' : '运行并试听'}
          </button>
        </div>
        ${testResult
          ? renderAudioOutputBoxHtml()
          : '<p class="muted" style="font-size:12.5px">运行工作流后，可在此直接试听合成音频并决定「保留到音频库」、「下载保存」或「丢弃」。</p>'}
        ${node === ttsPlaybackOutput(wf) ? renderPlaybackFields(node, wf, openRules) : ''}
      `;
    }

    return `
      <div class="rf-inspector-head">
        <div>
          <h3>${E(typeLabel)}</h3>
          <small>${E(wf.name)}</small>
        </div>
        <div class="inline-actions" style="margin-top:0">
          ${canDelete ? `<button type="button" class="btn quiet compact danger-text" data-wf-action="delete-selected-node">删除节点</button>` : ''}
          <button type="button" class="btn quiet compact" data-wf-action="clear-selection">完成</button>
        </div>
      </div>
      <label class="field">
        <span>节点名称</span>
        <input type="text" data-node-title="1" value="${E(node.label)}" maxlength="40" />
      </label>
      ${renderBadgeColorPickerHtml({ value: node.badgeColor || '' })}
      ${bodyHtml}
    `;
  }

  function mutate(reason = 'edit') {
    const wf = getWf();
    if (!wf) return;
    hooks.onWorkflowMutated?.(wf, reason);
  }

  function editPlaybackAction(action, el) {
    const wf = getWf();
    const node = ttsPlaybackOutput(wf);
    if (!node || node.id !== selectedNodeId) return;
    const current = ttsPlaybackForWorkflow(hooks.getSettings?.(), wf);
    if (action === 'voice-preview') {
      const preview = el.closest('[data-tts-rule-preview]');
      const role = preview.querySelector('[data-tts-preview-role]').value;
      const text = preview.querySelector('[data-tts-preview-text]').value;
      preview.querySelector('output').textContent = filterSpokenText(text, role, current.rules) || '这段内容会被跳过';
      return;
    }
    const playback = structuredClone(current);
    let addedId = '';
    if (action === 'voice-add') {
      addedId = crypto.randomUUID();
      playback.rules.push({ id: addedId, name: '新规则', enabled: false, role: 'all', action: 'exclude', pattern: '' });
    } else if (action === 'voice-examples') {
      for (const rule of voiceRuleExamples) {
        if (!playback.rules.some(item => item.action === rule.action && item.role === rule.role && item.pattern === rule.pattern)) {
          playback.rules.push({ ...rule, id: crypto.randomUUID(), enabled: rule.action === 'exclude' });
        }
      }
    } else if (action !== 'voice-inherit') {
      const index = playback.rules.findIndex(rule => rule.id === el.closest('[data-tts-rule]')?.dataset.ttsRule);
      if (index < 0) return;
      if (action === 'voice-delete') playback.rules.splice(index, 1);
      else if (action === 'voice-move') {
        const target = index + Number(el.dataset.step);
        if (target < 0 || target >= playback.rules.length) return;
        [playback.rules[index], playback.rules[target]] = [playback.rules[target], playback.rules[index]];
      }
    }
    if (action === 'voice-inherit') delete node.data.playback;
    else node.data.playback = playback;
    mutate('playback');
    renderInspector();
    if (addedId) {
      const row = container.querySelector(`[data-tts-rule="${addedId}"]`);
      if (row) {
        row.open = true;
        row.querySelector('[data-tts-rule-field="name"]').focus();
      }
    }
  }

  function addNodeAtCenter(type) {
    const wf = getWf();
    const shell = container.querySelector('.rf-canvas-shell');
    if (!wf || !shell) return;
    const vp = wf.viewport || { x: 0, y: 0, zoom: 1 };
    const rect = shell.getBoundingClientRect();
    const cx = ((rect.width || 620) * 0.5 - vp.x) / (vp.zoom || 1) - 96 + (Math.random() * 48 - 24);
    const cy = ((rect.height || 440) * 0.45 - vp.y) / (vp.zoom || 1) - 34 + (Math.random() * 48 - 24);
    const node = createTtsWorkflowNode(type, { x: cx, y: cy });
    wf.nodes.push(node);
    selectedNodeId = node.id;
    selectedEdgeId = null;
    renderNodes();
    renderEdges();
    renderInspector();
    mutate('add-node');
  }

  function fitView(reason = 'viewport') {
    const wf = getWf();
    const shell = container.querySelector('.rf-canvas-shell');
    if (!wf?.nodes?.length || !shell) return;
    const rect = shell.getBoundingClientRect();
    wf.viewport = fitWorkflowViewport(wf.nodes, rect.width || 680, rect.height || 480);
    syncViewportTransform();
    if (reason) mutate(reason);
  }

  async function runWorkflowNow() {
    const wf = getWf();
    if (!wf || testBusy) return;
    if (!testText.trim()) {
      testError = '请输入试听台词文本';
      lastErrorObj = new Error(testError);
      renderInspector();
      return;
    }
    testBusy = true;
    testError = '';
    lastErrorObj = null;
    testResult = null;
    keptAudio = false;
    revokeTestAudioUrl();
    nodeStatusMap = new Map();
    renderNodes();
    renderInspector();
    try {
      const result = await hooks.onTestRun?.(wf, testText.trim(), (nodeId, state, detail) => {
        nodeStatusMap.set(nodeId, { state, detail });
        renderNodes();
      });
      if (result?.blob) testAudioUrl = URL.createObjectURL(result.blob);
      testResult = result;
      const outNode = wf.nodes.find(n => n.type === 'audio-output');
      if (outNode && !selectedNodeId) selectedNodeId = outNode.id;
    } catch (err) {
      testError = err?.message || '语音工作流执行失败';
      lastErrorObj = err;
      if (err?.isWorkflowConflict) {
        hooks.onWorkflowConflict?.(err, wf);
      }
    } finally {
      testBusy = false;
      renderNodes();
      renderInspector();
    }
  }

  const onClick = async event => {
    const edgeDel = event.target.closest('[data-wf-delete-edge]');
    if (edgeDel) {
      event.stopPropagation();
      const wf = getWf();
      const id = edgeDel.dataset.wfDeleteEdge;
      wf.edges = wf.edges.filter(e => e.id !== id);
      if (selectedEdgeId === id) selectedEdgeId = null;
      renderEdges();
      renderInspector();
      mutate('delete-edge');
      return;
    }

    const edgeHit = event.target.closest('.rf-edge-hit, .rf-edge-label')?.closest('[data-edge-id]');
    if (edgeHit) {
      event.stopPropagation();
      selectedEdgeId = edgeHit.dataset.edgeId;
      selectedNodeId = null;
      container.querySelector('.rf-canvas-shell')?.focus({ preventScroll: true });
      renderNodes();
      renderEdges();
      renderInspector();
      return;
    }

    const pickColorEl = event.target.closest('[data-pick-badge-color]');
    if (pickColorEl) {
      const wf = getWf();
      if (!wf) return;
      const color = sanitizeHexColor(pickColorEl.dataset.pickBadgeColor);
      if (pickColorEl.dataset.colorScope === 'workflow') {
        wf.defaultBadgeColor = color;
        renderNodes();
      } else if (selectedNodeId) {
        const node = wf.nodes.find(n => n.id === selectedNodeId);
        if (!node) return;
        node.badgeColor = color;
        updateNodeCardInPlace(node.id);
      }
      renderInspector();
      mutate('badge-color');
      return;
    }

    const actionEl = event.target.closest('[data-wf-action]');
    if (!actionEl) {
      if (presetMenuOpen && !event.target.closest('.rf-preset-wrap')) {
        presetMenuOpen = false;
        renderStudio();
      }
      return;
    }
    const action = actionEl.dataset.wfAction;

    if (action === 'enroll') {
      const panel = actionEl.closest('[data-enroll]');
      const status = panel.querySelector('output');
      const file = panel.querySelector('[data-enroll-file]').files[0];
      const key = panel.querySelector('[data-enroll-key]');
      const model = panel.querySelector('[data-enroll-model]').value.trim();
      const plan = panel.querySelector('[data-enroll-service]').value === 'plan';
      if (!file || file.size > 10 * 1024 * 1024 || !key.value.trim() || !model) {
        status.textContent = '请选择 10 MB 以内的录音，并填写模型和密钥。';
        return;
      }
      if (!confirm('确认将录音发送到' + (plan ? ' Token Plan' : '百炼北京按量计费接口') + '创建音色？')) return;
      actionEl.disabled = true;
      status.textContent = '正在创建音色…';
      const apiKey = key.value.trim();
      key.value = '';
      try {
        const { voice } = await hooks.onEnrollVoice({ apiKey, model, plan, audio: await fileToDataUrl(file) });
        if (!panel.isConnected) { window.prompt('请复制音色 ID', voice); return; }
        const input = container.querySelector('[data-node-prop="voice"]');
        input.value = voice;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
        status.textContent = '音色 ID 已填入：' + voice;
      } catch (error) { status.textContent = error.message; }
      finally { actionEl.disabled = false; }
      return;
    }
    if (action.startsWith('voice-')) return editPlaybackAction(action, actionEl);
    if (action === 'return-back') return hooks.onReturnBack?.();
    if (action === 'new-workflow') {
      const next = await hooks.createWorkflow?.();
      if (next) {
        selectedNodeId = null;
        selectedEdgeId = null;
        testResult = null;
        keptAudio = false;
        revokeTestAudioUrl();
        renderStudio();
      }
      return;
    }
    if (action === 'rename-workflow') {
      if (await hooks.renameWorkflow?.()) renderStudio();
      return;
    }
    if (action === 'duplicate-workflow') {
      if (await hooks.duplicateWorkflow?.()) {
        selectedNodeId = null;
        selectedEdgeId = null;
        renderStudio();
      }
      return;
    }
    if (action === 'delete-workflow') {
      if (await hooks.deleteWorkflow?.()) {
        selectedNodeId = null;
        selectedEdgeId = null;
        testResult = null;
        keptAudio = false;
        revokeTestAudioUrl();
        renderStudio();
      }
      return;
    }
    if (action === 'toggle-presets') {
      presetMenuOpen = !presetMenuOpen;
      renderStudio();
      return;
    }
    if (action === 'save-preset') {
      presetMenuOpen = false;
      await hooks.savePreset?.(getWf());
      renderStudio();
      return;
    }
    if (action === 'apply-preset') {
      presetMenuOpen = false;
      hooks.applyPreset?.(actionEl.dataset.presetId);
      selectedNodeId = null;
      selectedEdgeId = null;
      renderStudio();
      return;
    }
    if (action === 'delete-preset') {
      event.stopPropagation();
      await hooks.deletePreset?.(actionEl.dataset.presetId);
      renderStudio();
      return;
    }
    if (action === 'add-node') {
      addNodeAtCenter(actionEl.dataset.nodeType);
      return;
    }
    if (action === 'zoom-in' || action === 'zoom-out') {
      const wf = getWf();
      if (!wf) return;
      const vp = wf.viewport || { x: 0, y: 0, zoom: 1 };
      const delta = action === 'zoom-in' ? 0.15 : -0.15;
      vp.zoom = Number(Math.min(1.8, Math.max(MIN_WORKFLOW_ZOOM, vp.zoom + delta)).toFixed(2));
      wf.viewport = vp;
      syncViewportTransform();
      mutate('viewport');
      return;
    }
    if (action === 'fit-view') {
      fitView();
      return;
    }
    if (action === 'auto-layout') {
      const wf = getWf();
      if (!wf) return;
      autoLayoutTtsWorkflow(wf);
      renderNodes();
      renderEdges();
      fitView('auto-layout');
      return;
    }
    if (action === 'delete-selected-node') return deleteSelectedNode();
    if (action === 'delete-selected-edge') {
      const wf = getWf();
      if (!wf || !selectedEdgeId) return;
      wf.edges = wf.edges.filter(e => e.id !== selectedEdgeId);
      selectedEdgeId = null;
      renderEdges();
      renderInspector();
      mutate('delete-edge');
      return;
    }
    if (action === 'clear-selection') {
      selectedNodeId = null;
      selectedEdgeId = null;
      renderNodes();
      renderEdges();
      renderInspector();
      return;
    }
    if (action === 'focus-run') {
      selectedNodeId = null;
      selectedEdgeId = null;
      renderNodes();
      renderEdges();
      renderInspector();
      container.querySelector('[data-wf-field="testText"]')?.focus();
      return;
    }
    if (action === 'run-workflow') {
      await runWorkflowNow();
      return;
    }
    if (action === 'open-conflict-modal') {
      const wf = getWf();
      if (lastErrorObj) hooks.onWorkflowConflict?.(lastErrorObj, wf);
      return;
    }
    if (action === 'toggle-pass') {
      const input = actionEl.closest('.password-wrap')?.querySelector('input');
      if (input) input.type = input.type === 'password' ? 'text' : 'password';
      return;
    }
    if (action === 'clear-ref-audio') {
      const wf = getWf();
      const node = wf?.nodes?.find(n => n.id === selectedNodeId && n.type === 'reference-audio');
      if (!node) return;
      node.data.audioDataUrl = '';
      node.data.audioName = '';
      updateNodeCardInPlace(node.id);
      renderInspector();
      mutate('clear-ref-audio');
      return;
    }
    if (action === 'clear-ext-workflow') {
      const wf = getWf();
      const node = wf?.nodes?.find(n => n.id === selectedNodeId && n.type === 'tts-synthesize');
      if (!node) return;
      node.data.externalWorkflowName = '';
      node.data.externalWorkflowJson = '';
      updateNodeCardInPlace(node.id);
      renderInspector();
      mutate('clear-ext-workflow');
      return;
    }
    if (action === 'keep-audio') {
      if (!testResult?.blob) return;
      await hooks.onKeepAudio?.(testResult.blob, getWf(), testText);
      keptAudio = true;
      renderInspector();
      return;
    }
    if (action === 'download-audio') {
      if (!testResult?.blob) return;
      await hooks.onDownloadAudio?.(testResult.blob, getWf());
      return;
    }
    if (action === 'discard-audio') {
      testResult = null;
      keptAudio = false;
      revokeTestAudioUrl();
      renderInspector();
      hooks.toast?.('已丢弃该试听音频');
    }
  };

  const onChange = async event => {
    const el = event.target;
    if (el.dataset.wfControl === 'select-workflow') {
      selectedNodeId = null;
      selectedEdgeId = null;
      testResult = null;
      keptAudio = false;
      lastErrorObj = null;
      revokeTestAudioUrl();
      testError = '';
      nodeStatusMap = new Map();
      hooks.selectWorkflow?.(el.value);
      renderStudio();
      return;
    }

    if (el.dataset.wfUpload) {
      const file = el.files?.[0];
      if (!file) return;
      const wf = getWf();
      const node = selectedNodeId ? wf?.nodes?.find(n => n.id === selectedNodeId) : null;
      if (!node) return;
      if (el.dataset.wfUpload === 'reference-audio' && node.type === 'reference-audio') {
        try {
          node.data.audioDataUrl = await fileToDataUrl(file);
          node.data.audioName = file.name || '参考音频';
          updateNodeCardInPlace(node.id);
          renderInspector();
          mutate('ref-audio-upload');
        } catch (err) {
          hooks.toast?.(err.message || '参考音频读取失败', true);
        }
      } else if (el.dataset.wfUpload === 'external-workflow-json' && node.type === 'tts-synthesize') {
        try {
          const text = await file.text();
          JSON.parse(text);
          node.data.externalWorkflowName = file.name || 'tts-workflow.json';
          node.data.externalWorkflowJson = text;
          updateNodeCardInPlace(node.id);
          renderInspector();
          mutate('ext-workflow-upload');
          hooks.toast?.(`已载入外部语音工作流「${file.name}」`);
        } catch {
          hooks.toast?.('所选文件不是有效的 JSON 工作流格式', true);
        }
      }
      return;
    }

    const wf = getWf();
    const node = selectedNodeId ? wf?.nodes?.find(n => n.id === selectedNodeId) : null;
    if (!node) return;
    if (el.dataset.ttsPlaybackSetting || el.dataset.ttsRuleField) {
      const playback = structuredClone(ttsPlaybackForWorkflow(hooks.getSettings?.(), wf));
      const prop = el.dataset.ttsRuleField;
      if (prop) {
        const row = el.closest('[data-tts-rule]');
        const rule = playback.rules.find(item => item.id === row?.dataset.ttsRule);
        if (!rule) return;
        const value = el.type === 'checkbox' ? el.checked : el.value.trim();
        const feedback = row.querySelector('.form-error');
        try {
          if (prop === 'pattern' && (value || rule.enabled)) voiceRegex(value);
          if (prop === 'enabled' && value) voiceRegex(rule.pattern);
        } catch (error) {
          feedback.textContent = error.message;
          el.setAttribute('aria-invalid', 'true');
          if (prop === 'enabled') el.checked = false;
          return;
        }
        rule[prop] = value;
        if (feedback.textContent && prop !== 'pattern') row.querySelector('[data-tts-rule-field="pattern"]').value = rule.pattern;
        for (const field of row.querySelectorAll('[aria-invalid]')) field.removeAttribute('aria-invalid');
        feedback.textContent = '';
      } else {
        playback[el.dataset.ttsPlaybackSetting] = el.checked;
      }
      node.data.playback = playback;
      mutate('playback');
      const inheritance = container.querySelector('.tts-playback-heading small');
      if (inheritance || prop === 'enabled') renderInspector();
      else if (prop === 'name') el.closest('[data-tts-rule]').querySelector('[data-tts-rule-name]').textContent = el.value.trim() || '未命名规则';
      return;
    }
    const prop = el.dataset.nodeProp;
    if (!prop) return;

    if (prop === 'protocol') {
      const nextProto = el.value;
      const defaults = {
        openai: { baseUrl: 'https://api.openai.com/v1', model: 'tts-1', endpointUrl: '', gatewayHint: '', localFallback: false },
        elevenlabs: { baseUrl: 'https://api.elevenlabs.io/v1', model: 'eleven_multilingual_v2', endpointUrl: '', gatewayHint: '', localFallback: false },
        'custom-http': {
          baseUrl: node.data?.endpointUrl || node.data?.baseUrl || '',
          endpointUrl: node.data?.endpointUrl || '',
          localFallback: node.data?.localFallback !== false,
          executionMode: node.data?.executionMode || 'smart-gateway'
        }
      }[nextProto] || {};
      node.data = { ...defaultTtsSynthesizeNodeData(node.data), ...defaults, protocol: nextProto };
      updateNodeCardInPlace(node.id);
      renderInspector();
      mutate('node-protocol');
      return;
    }

    if (prop === 'aiAutoAdapt' || prop === 'localFallback') {
      node.data[prop] = Boolean(el.checked);
      updateNodeCardInPlace(node.id);
      mutate('node-prop');
      return;
    }

    if (['mode', 'executionMode', 'language', 'format', 'promptLang'].includes(prop)) {
      node.data[prop] = el.value;
      updateNodeCardInPlace(node.id);
      renderInspector();
      mutate(`node-${prop}`);
      return;
    }

    node.data[prop] = el.value;
    updateNodeCardInPlace(node.id);
    mutate('node-prop');
  };

  const onInput = event => {
    const el = event.target;
    if (el.dataset.badgeColorInput) {
      const wf = getWf();
      if (!wf) return;
      const color = sanitizeHexColor(el.value);
      if (el.dataset.badgeColorInput === 'workflow') {
        wf.defaultBadgeColor = color;
        renderNodes();
      } else if (selectedNodeId) {
        const node = wf.nodes.find(n => n.id === selectedNodeId);
        if (!node) return;
        node.badgeColor = color;
        updateNodeCardInPlace(node.id);
      }
      mutate('badge-color');
      return;
    }
    if (el.dataset.wfField === 'testText') {
      testText = el.value;
      return;
    }
    const wf = getWf();
    const node = selectedNodeId ? wf?.nodes?.find(n => n.id === selectedNodeId) : null;
    if (!node) return;

    if (el.dataset.nodeTitle) {
      node.label = el.value;
      updateNodeCardInPlace(node.id);
      mutate('node-title');
      return;
    }
    const prop = el.dataset.nodeProp;
    if (!prop || ['protocol', 'mode', 'executionMode', 'aiAutoAdapt', 'localFallback'].includes(prop)) return;
    if (el.type === 'number') {
      const n = Number(el.value);
      if (Number.isFinite(n)) node.data[prop] = n;
    } else {
      node.data[prop] = el.value;
    }
    if (prop === 'endpointUrl' && node.type === 'tts-synthesize') node.data.baseUrl = el.value;
    updateNodeCardInPlace(node.id);
    mutate('node-prop');
  };

  let pointerFrame = 0;
  let pendingPointerMove;

  const onPointerDown = event => {
    if (dragState || !event.isPrimary || event.button !== 0) return;
    const shell = container.querySelector('.rf-canvas-shell');
    if (!shell || !shell.contains(event.target)) return;
    if (event.target.closest('.rf-floating-palette, .rf-controls, .rf-edge-del, .rf-edge-hit, .rf-edge-label')) return;

    const wf = getWf();
    if (!wf) return;
    const vp = wf.viewport || (wf.viewport = { x: 0, y: 0, zoom: 1 });

    try { shell.setPointerCapture(event.pointerId); } catch {}
    const sourceHandle = workflowConnectionSource(event, shell);
    if (sourceHandle) {
      event.preventDefault();
      event.stopPropagation();
      const sourceId = sourceHandle.dataset.nodeId;
      const p1 = getHandleLocalPos(sourceId, 'source');
      dragState = { kind: 'connect', sourceId, x1: p1.x, y1: p1.y, x2: p1.x, y2: p1.y, pointerId: event.pointerId };
      shell.classList.add('is-connecting');
      return;
    }

    const nodeEl = event.target.closest('.rf-node');
    if (nodeEl) {
      event.preventDefault();
      shell.focus({ preventScroll: true });
      const nodeId = nodeEl.dataset.nodeId;
      const node = wf.nodes.find(n => n.id === nodeId);
      if (!node) return;
      dragState = {
        kind: 'node',
        nodeId,
        node,
        nodeEl,
        edges: workflowDragEdges(wf, shell, nodeId),
        startClientX: event.clientX,
        startClientY: event.clientY,
        origX: node.x,
        origY: node.y,
        moved: false, pointerId: event.pointerId
      };
      return;
    }

    dragState = {
      kind: 'pan',
      startClientX: event.clientX,
      startClientY: event.clientY,
      origPanX: vp.x,
      origPanY: vp.y,
      moved: false, pointerId: event.pointerId
    };
  };

  const applyPointerMove = event => {
    if (dragState?.pointerId !== event.pointerId) return;
    if (dragState.kind === 'node') {
      const wf = getWf();
      if (!wf) return;
      const vp = wf.viewport;
      const dx = (event.clientX - dragState.startClientX) / vp.zoom;
      const dy = (event.clientY - dragState.startClientY) / vp.zoom;
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) dragState.moved = true;
      const { node, nodeEl, edges } = dragState;
      if (!nodeEl.isConnected) return;
      const x = Math.round(dragState.origX + dx);
      const y = Math.round(dragState.origY + dy);
      if (x === node.x && y === node.y) return;
      node.x = x;
      node.y = y;
      nodeEl.style.transform = `translate(${x}px, ${y}px)`;
      for (const { source, target, group } of edges) {
        moveWorkflowEdge(group, bezierPath(source.x + WORKFLOW_NODE_WIDTH, source.y + WORKFLOW_NODE_HEIGHT / 2,
          target.x, target.y + WORKFLOW_NODE_HEIGHT / 2));
      }
      return;
    }

    const wf = getWf();
    const shell = container.querySelector('.rf-canvas-shell');
    if (!wf || !shell) return;
    const vp = wf.viewport;

    if (dragState.kind === 'pan') {
      const dx = event.clientX - dragState.startClientX;
      const dy = event.clientY - dragState.startClientY;
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) dragState.moved = true;
      vp.x = Math.round(dragState.origPanX + dx);
      vp.y = Math.round(dragState.origPanY + dy);
      syncViewportTransform();
      return;
    }

    if (dragState.kind === 'connect') {
      const rect = shell.getBoundingClientRect();
      dragState.x2 = (event.clientX - rect.left - vp.x) / vp.zoom;
      dragState.y2 = (event.clientY - rect.top - vp.y) / vp.zoom;
      const hovered = workflowConnectionTarget(event, shell, dragState.sourceId);
      container.querySelectorAll('.rf-handle-target.is-drop-ready').forEach(el => el.classList.remove('is-drop-ready'));
      if (hovered && hovered.dataset.nodeId !== dragState.sourceId) {
        hovered.classList.add('is-drop-ready');
        const snap = getHandleLocalPos(hovered.dataset.nodeId, 'target');
        dragState.x2 = snap.x;
        dragState.y2 = snap.y;
      }
      const draft = shell.querySelector('.rf-edge-draft');
      if (draft) draft.setAttribute('d', bezierPath(dragState.x1, dragState.y1, dragState.x2, dragState.y2).d);
      else renderEdges(dragState);
    }
  };

  function flushPointerMove() {
    cancelAnimationFrame(pointerFrame);
    pointerFrame = 0;
    const move = pendingPointerMove;
    pendingPointerMove = null;
    if (move) applyPointerMove(move);
  }

  const onPointerMove = event => {
    if (dragState?.pointerId !== event.pointerId) return;
    pendingPointerMove = event;
    if (!pointerFrame) pointerFrame = requestAnimationFrame(flushPointerMove);
  };

  const onPointerCancel = event => {
    if (dragState?.pointerId !== event.pointerId) return;
    flushPointerMove();
    const current = dragState;
    dragState = null;
    container.querySelector('.rf-canvas-shell')?.classList.remove('is-connecting');
    container.querySelector('.rf-handle-target.is-drop-ready')?.classList.remove('is-drop-ready');
    if (current.kind === 'connect') container.querySelector('.rf-edge-draft')?.remove();
    else if (current.moved) mutate(current.kind === 'pan' ? 'viewport' : 'move-node');
  };

  const onPointerUp = event => {
    if (dragState?.pointerId !== event.pointerId) return;
    flushPointerMove();
    const shell = container.querySelector('.rf-canvas-shell');
    const current = dragState;
    dragState = null;
    if (shell) shell.classList.remove('is-connecting');
    container.querySelectorAll('.rf-handle-target.is-drop-ready').forEach(el => el.classList.remove('is-drop-ready'));

    if (current.kind === 'connect') {
      const wf = getWf();
      const targetHandle = workflowConnectionTarget(event, shell, current.sourceId);
      if (wf && targetHandle) {
        const targetId = targetHandle.dataset.nodeId;
        const check = canConnectTtsNodes(wf, current.sourceId, targetId);
        if (check.ok) {
          const edge = { id: `e-${current.sourceId}-${targetId}-${Date.now().toString(36)}`, source: current.sourceId, target: targetId };
          wf.edges.push(edge);
          selectedEdgeId = edge.id;
          selectedNodeId = null;
          renderNodes();
          renderEdges();
          renderInspector();
          mutate('add-edge');
          return;
        }
        if (check.reason) hooks.toast?.(check.reason, true);
      }
      renderEdges();
      return;
    }

    const selection = current.kind === 'node' ? current.nodeId : current.moved ? selectedNodeId : null;
    if (selection !== selectedNodeId || (!current.moved && selectedEdgeId)) {
      const hadEdge = Boolean(selectedEdgeId);
      selectedNodeId = selection;
      selectedEdgeId = null;
      for (const card of shell.querySelectorAll('.rf-node')) {
        card.classList.toggle('is-selected', card.dataset.nodeId === selection);
      }
      if (hadEdge) renderEdges();
      renderInspector();
    }
    if (current.moved) mutate(current.kind === 'pan' ? 'viewport' : 'move-node');
  };

  const onWheel = event => {
    const shell = container.querySelector('.rf-canvas-shell');
    if (!shell || !shell.contains(event.target)) return;
    event.preventDefault();
    const wf = getWf();
    if (!wf) return;
    const vp = wf.viewport || (wf.viewport = { x: 0, y: 0, zoom: 1 });
    const rect = shell.getBoundingClientRect();
    const factor = event.deltaY < 0 ? 1.08 : 0.92;
    const nextZoom = Number(Math.min(1.8, Math.max(MIN_WORKFLOW_ZOOM, vp.zoom * factor)).toFixed(2));
    if (nextZoom === vp.zoom) return;
    const mx = event.clientX - rect.left;
    const my = event.clientY - rect.top;
    const ratio = nextZoom / vp.zoom;
    vp.x = Math.round(mx - (mx - vp.x) * ratio);
    vp.y = Math.round(my - (my - vp.y) * ratio);
    vp.zoom = nextZoom;
    syncViewportTransform();
  };

  const onKeyDown = event => {
    if (!isWorkflowDeleteKey(event)) return;
    const active = document.activeElement;
    if (active && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName)) return;
    const shell = container.querySelector('.rf-canvas-shell');
    if (!shell || (active !== shell && !container.contains(active))) return;
    const wf = getWf();
    if (!wf) return;
    if (selectedEdgeId) {
      event.preventDefault();
      wf.edges = wf.edges.filter(e => e.id !== selectedEdgeId);
      selectedEdgeId = null;
      renderEdges();
      renderInspector();
      mutate('delete-edge');
    } else if (selectedNodeId) {
      event.preventDefault();
      deleteSelectedNode();
    }
  };

  const onSubmit = event => {
    const form = event.target;
    if (!form.matches('[data-workflow-edge-name]')) return;
    event.preventDefault();
    event.stopPropagation();
    const edge = getWf()?.edges.find(item => item.id === selectedEdgeId && item.id === form.dataset.edgeId);
    if (!edge) return;
    const label = normalizeWorkflowEdgeLabel(form.elements.edgeLabel.value);
    form.elements.edgeLabel.value = label;
    if (label) edge.label = label;
    else delete edge.label;
    renderEdges();
    mutate('edge-label');
    container.querySelector('.rf-canvas-shell')?.focus({ preventScroll: true });
  };

  container.addEventListener('click', onClick);
  container.addEventListener('submit', onSubmit);
  container.addEventListener('change', onChange);
  container.addEventListener('input', onInput);
  container.addEventListener('pointerdown', onPointerDown);
  container.addEventListener('wheel', onWheel, { passive: false });
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerCancel);
  window.addEventListener('keydown', onKeyDown);

  const stopTouch = mountWorkflowTouch(container, {
    viewport: () => getWf()?.viewport, minZoom: MIN_WORKFLOW_ZOOM,
    render: syncViewportTransform, commit: () => mutate('viewport'),
    cancelDrag: pointerId => onPointerCancel({ pointerId })
  });
  renderStudio();

  return {
    refresh() {
      renderStudio();
    },
    destroy() {
      stopTouch();
      autoFit.disconnect();
      revokeTestAudioUrl();
      container.removeEventListener('click', onClick);
      container.removeEventListener('submit', onSubmit);
      container.removeEventListener('change', onChange);
      container.removeEventListener('input', onInput);
      container.removeEventListener('pointerdown', onPointerDown);
      container.removeEventListener('wheel', onWheel);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
      cancelAnimationFrame(pointerFrame);
      window.removeEventListener('keydown', onKeyDown);
      container.innerHTML = '';
    }
  };
}
