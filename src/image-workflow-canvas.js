import { icon, disconnectCross } from './icons.js';
import { mountWorkflowTouch, observeTouchCanvas } from './workflow-touch.js';
import {
  DEFAULT_IMAGE_WORKFLOW_ID,
  IMAGE_ASPECT_RATIOS,
  IMAGE_PROCESS_MODES,
  IMAGE_PROTOCOLS,
  IMAGE_SAMPLERS,
  IMAGE_SCHEDULERS,
  PROMPT_PROCESS_MODES,
  autoLayoutWorkflow,
  canConnectNodes,
  createWorkflowNode,
  defaultGenerateNodeData,
  getNodeSubtitle,
  isWorkflowReferenceImage,
  summarizeWorkflow
} from './image-workflow.js';
import {
  isWorkflowDeleteKey, moveWorkflowEdge, renderBadgeColorPickerHtml, renderWorkflowEdgeLabel, renderWorkflowEdgeNameForm, sanitizeHexColor
} from './workflow-diagnostics.js';
import {
  MIN_WORKFLOW_ZOOM, WORKFLOW_NODE_WIDTH, WORKFLOW_NODE_HEIGHT, fitWorkflowViewport, normalizeWorkflowEdgeLabel,
  workflowConnectionSource, workflowConnectionTarget, workflowDragEdges
} from './workflow-layout.js';

const IMAGE_BADGE_LABELS = {
  'reference-image': '参考图',
  'prompt-process': '提示词',
  'image-params': '生图参数',
  'image-generate': '图像生成',
  'image-process': '图像处理',
  'image-output': '结果预览'
};

const E = v => String(v ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));

function bindingBadgeInfo(wf) {
  const kind = wf?.binding?.kind;
  if (kind === 'global' || wf?.id === DEFAULT_IMAGE_WORKFLOW_ID) return { label: '全局默认', cls: 'is-global' };
  if (kind === 'character') return { label: '角色专属', cls: 'is-char' };
  if (kind === 'asset-pack') return { label: '素材专属', cls: 'is-asset' };
  return { label: '自定义', cls: 'is-custom' };
}

function bezierPath(x1, y1, x2, y2) {
  const dx = Math.abs(x2 - x1);
  const offset = Math.max(48, Math.min(180, dx * 0.52));
  const c1x = x1 + offset;
  const c2x = x2 - offset;
  return {
    d: `M ${x1} ${y1} C ${c1x} ${y1}, ${c2x} ${y2}, ${x2} ${y2}`,
    mx: (x1 + x2) / 2,
    my: (y1 + y2) / 2
  };
}

export async function readReferenceFile(file) {
  if (!file?.size || file.size > 12 * 1024 * 1024) throw new Error('请上传 12 MB 以内的 PNG、JPEG 或 WebP 图片');
  const data = await fileToDataUrl(file);
  if (!isWorkflowReferenceImage(data)) throw new Error('参考图需要 PNG、JPEG 或 WebP 格式');
  const image = new Image();
  image.src = data;
  try { await image.decode(); } catch { throw new Error('参考图无法解码，请重新选择图片'); }
  return data;
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('文件读取失败'));
    reader.readAsDataURL(file);
  });
}

function genLoraId() {
  return `lora-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function mountImageWorkflowStudio(container, hooks = {}) {
  if (!container) return { destroy() {}, refresh() {} };

  let selectedNodeId = null;
  let selectedEdgeId = null;
  let presetMenuOpen = false;
  let testPrompt = 'A serene Japanese cafe interior at dusk, warm lantern glow, anime visual novel art, detailed lighting';
  let testBusy = false;
  let testResult = null;
  let lastErrorObj = null;
  let testError = '';
  let keptIndices = new Set();
  let nodeStatusMap = new Map();
  let dragState = null;

  const getWf = () => hooks.getActiveWorkflow?.();
  const getWorkflows = () => hooks.getSettings?.()?.imageWorkflows || [];
  const getPresets = () => hooks.getPresets?.() || hooks.getSettings?.()?.imageWorkflowPresets || [];

  const autoFit = observeTouchCanvas(() => getWf()?.viewport, () => fitView(null), () => dragState);
  function renderStudio() {
    const wf = getWf();
    if (!wf) return;
    if (selectedNodeId && !wf.nodes.some(n => n.id === selectedNodeId)) selectedNodeId = null;
    if (selectedEdgeId && !wf.edges.some(e => e.id === selectedEdgeId)) selectedEdgeId = null;

    const workflows = getWorkflows();
    const presets = getPresets();
    const badge = bindingBadgeInfo(wf);
    const isGlobal = wf.id === DEFAULT_IMAGE_WORKFLOW_ID;
    const ret = hooks.getReturnContext?.();
    const vp = wf.viewport || { x: 0, y: 0, zoom: 1 };

    container.innerHTML = `
      <div class="rf-studio">
        <div class="rf-studio-bar">
          <div class="rf-studio-bar-left">
            ${ret ? `<button type="button" class="btn quiet compact" data-wf-action="return-back">← ${E(ret.label || '返回')}</button>` : ''}
            <div class="rf-wf-picker">
              <select class="rf-wf-select" data-wf-control="select-workflow" aria-label="选择图片工作流">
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
                  <button type="button" class="rf-preset-item rf-preset-save" data-wf-action="save-preset">+ 将当前工作流保存为预设</button>
                  ${presets.length ? presets.map(p => `
                    <div class="rf-preset-row">
                      <button type="button" class="rf-preset-item" data-wf-action="apply-preset" data-preset-id="${E(p.id)}">${E(p.name)}</button>
                      <button type="button" class="rf-preset-del" data-wf-action="delete-preset" data-preset-id="${E(p.id)}" title="删除预设" aria-label="删除预设 ${E(p.name)}">${icon('trash')}</button>
                    </div>
                  `).join('') : '<div class="rf-preset-empty">暂无自定义预设，搭好节点后点击上方保存</div>'}
                </div>
              ` : ''}
            </div>
            <button type="button" class="btn primary compact" data-wf-action="focus-run">试运行</button>
          </div>
        </div>

        <div class="rf-studio-body">
          <div class="rf-canvas-shell" tabindex="0" aria-label="可视化图片工作流画布">
            <div class="rf-canvas-grid"></div>
            <div class="rf-viewport">
              <svg class="rf-edges" aria-hidden="true"></svg>
              <div class="rf-nodes"></div>
            </div>
            <div class="rf-floating-palette" role="toolbar" aria-label="添加节点">
              <button type="button" class="rf-palette-btn" data-wf-action="add-node" data-node-type="reference-image">+ 参考图</button>
              <button type="button" class="rf-palette-btn" data-wf-action="add-node" data-node-type="prompt-process">+ 提示词整理</button>
              <button type="button" class="rf-palette-btn" data-wf-action="add-node" data-node-type="image-params">+ 生图参数</button>
              <button type="button" class="rf-palette-btn" data-wf-action="add-node" data-node-type="image-generate">+ 图像生成</button>
              <button type="button" class="rf-palette-btn" data-wf-action="add-node" data-node-type="image-process">+ 图像处理</button>
              <button type="button" class="rf-palette-btn" data-wf-action="add-node" data-node-type="image-output">+ 结果预览</button>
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
    const shell = container.querySelector('.rf-canvas-shell');
    const viewport = container.querySelector('.rf-viewport');
    const grid = container.querySelector('.rf-canvas-grid');
    const readout = container.querySelector('.rf-zoom-readout');
    if (!wf || !shell || !viewport) return;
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
      const d = node.data || {};
      const badgeName = IMAGE_BADGE_LABELS[node.type] || '节点';
      const badgeColor = sanitizeHexColor(node.badgeColor || wf.defaultBadgeColor);
      const badgeStyle = badgeColor ? `style="--badge-color:${badgeColor}"` : '';
      const detail = E(getNodeSubtitle(node));
      let previewMarkup = '';
      if (node.type === 'reference-image' && isWorkflowReferenceImage(d.imageDataUrl)) {
        previewMarkup = `<img class="rf-node-thumb" src="${E(d.imageDataUrl)}" alt="参考图预览" />`;
      } else if (node.type === 'image-output' && testResult?.images?.length) {
        previewMarkup = `<img class="rf-node-thumb" src="${E(testResult.images[0])}" alt="生成结果预览" />`;
      }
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
            ${previewMarkup}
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

    let draftMarkup = '';
    if (draftConn) {
      const { d } = bezierPath(draftConn.x1, draftConn.y1, draftConn.x2, draftConn.y2);
      draftMarkup = `<path class="rf-edge-draft" d="${d}"></path>`;
    }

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
      const detail = getNodeSubtitle(node);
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

  function renderImageTarget(output) {
    if (!output) return '<p class="muted">添加结果预览节点后可保留图片。</p>';
    const { packs, packId, destinations } = hooks.getImageDestinations(output.data.targetPackId);
    if (!packs.length) return '<p class="muted">暂无素材包，请先在素材库新建素材包。</p>';
    const options = (rows, value) => rows.map(([id, name]) =>
      `<option value="${E(id)}" ${id === value ? 'selected' : ''}>${E(name)}</option>`).join('');
    return `<label class="field"><span>素材包</span>
      <select data-image-target="targetPackId" data-output-id="${E(output.id)}">
        <option value="">请选择素材包</option>${options(packs.map(p => [p.id, p.name]), packId)}
      </select></label>
      <label class="field"><span>保留位置</span>
      <select data-image-target="targetDestination" data-output-id="${E(output.id)}" ${packId ? '' : 'disabled'}>
        <option value="">请选择分类</option>${options(destinations, output.data.targetDestination)}
      </select></label>`;
  }

  function renderOutputGalleryHtml(images = [], output) {
    if (!images.length) return '';
    return `
      <div class="rf-output-grid">
        ${images.map((img, i) => `
          <div class="rf-output-card">
            <img src="${E(img)}" alt="工作流输出 ${i + 1}" />
            <div class="rf-output-actions">
              <button type="button" class="btn quiet compact" data-wf-action="keep-image" data-img-index="${i}" data-output-id="${E(output?.id)}" ${!output || keptIndices.has(i) ? 'disabled' : ''}>
                ${keptIndices.has(i) ? '已保留' : '保留到素材库'}
              </button>
              <button type="button" class="btn quiet compact" data-wf-action="download-image" data-img-index="${i}">下载</button>
              <button type="button" class="btn quiet compact danger-text" data-wf-action="discard-image" data-img-index="${i}">丢弃</button>
            </div>
          </div>
        `).join('')}
      </div>
    `;
  }

  function renderInspector() {
    const wf = getWf();
    const inspector = container.querySelector('.rf-inspector');
    if (!wf || !inspector) return;

    const selectedNode = selectedNodeId ? wf.nodes.find(n => n.id === selectedNodeId) : null;
    if (selectedNode) {
      inspector.innerHTML = renderNodeInspectorHtml(selectedNode, wf);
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
          上游节点的参考图、生图参数、提示词或生成图像会沿连线自动流入下游节点。按 <code>Delete</code> 键或点击上方按钮可断开。
        </p>
      `;
      return;
    }

    const badge = bindingBadgeInfo(wf);
    const outNode = wf.nodes.find(n => n.type === 'image-output');
    inspector.innerHTML = `
      <div class="rf-inspector-head">
        <div>
          <h3>${E(wf.name)}</h3>
          <small>${E(badge.label)} · ${wf.nodes.length} 个节点 · ${(wf.edges || []).length} 条连线</small>
        </div>
      </div>
      <div class="rf-summary-box">${E(summarizeWorkflow(wf))}</div>
      ${renderBadgeColorPickerHtml({ label: '默认标签颜色', value: wf.defaultBadgeColor || '', scope: 'workflow', resetText: '主题默认' })}
      <p class="muted" style="font-size:12px;line-height:1.6;margin:4px 0 12px">
        点击任意节点可可视化配置参考图、生图参数（比例/采样器/LoRA）、接口协议与输出动作；密钥保存在本机。
      </p>
      <div class="rf-run-box">
        <label class="field">
          <span>试运行提示词</span>
          <textarea rows="4" data-wf-field="testPrompt" placeholder="输入生图提示词来测试整条工作流">${E(testPrompt)}</textarea>
        </label>
        <button type="button" class="btn primary" data-wf-action="run-workflow" ${testBusy ? 'disabled' : ''}>
          ${testBusy ? '正在执行工作流…' : '运行当前工作流'}
        </button>
        ${testError ? `
          <div class="rf-error-box" role="alert">
            <p class="form-error" style="margin:0 0 8px">${E(testError)}</p>
            <button type="button" class="btn quiet compact" data-wf-action="open-conflict-modal">查看详情 / 下载报错日志 (.zip)</button>
          </div>
        ` : ''}
        ${testResult?.images?.length ? `
          <div class="rf-test-result">
            ${renderImageTarget(outNode)}
            ${renderOutputGalleryHtml(testResult.images, outNode)}
            <div class="rf-test-logs">
              ${(testResult.logs || []).map(l => `<span>${E(l.label)}：${E(l.detail)}</span>`).join('')}
            </div>
          </div>
        ` : ''}
      </div>
    `;
  }

  function renderNodeInspectorHtml(node, wf) {
    const d = node.data || {};
    const typeLabels = {
      'reference-image': '参考图输入节点',
      'prompt-process': '提示词整理节点',
      'image-params': '生图参数节点',
      'image-generate': '图像生成节点',
      'image-process': '图像处理节点',
      'image-output': '结果预览与保存节点'
    };
    const typeLabel = typeLabels[node.type] || '工作流节点';
    const canDelete = wf.nodes.length > 1;
    let bodyHtml = '';

    if (node.type === 'reference-image') {
      bodyHtml = `
        <div class="rf-ref-preview-box">
          ${isWorkflowReferenceImage(d.imageDataUrl)
            ? `<img src="${E(d.imageDataUrl)}" alt="参考图预览" />`
            : `<span class="muted">${d.imageDataUrl ? '参考图无法读取，请重新选择' : '尚未选择参考图，请上传图片或从素材库选取'}</span>`}
        </div>
        <div class="inline-actions" style="margin:8px 0 12px">
          <label class="btn quiet compact" style="cursor:pointer">
            上传参考图
            <input type="file" accept="image/png,image/jpeg,image/webp" data-wf-upload="reference-image" style="display:none" />
          </label>
          <button type="button" class="btn quiet compact" data-wf-action="pick-ref-image">从素材库选取</button>
          ${d.imageDataUrl ? `<button type="button" class="btn quiet compact danger-text" data-wf-action="clear-ref-image">清除</button>` : ''}
        </div>
        <div class="form-grid">
          <label class="field">
            <span>参考方式</span>
            <select data-node-prop="referenceRole">
              <option value="auto" ${(d.referenceRole || 'auto') === 'auto' ? 'selected' : ''}>自动适配（推荐）</option>
              <option value="controlnet" ${d.referenceRole === 'controlnet' ? 'selected' : ''}>ControlNet / IP-Adapter</option>
              <option value="img2img" ${d.referenceRole === 'img2img' ? 'selected' : ''}>原生图生图 (img2img)</option>
            </select>
          </label>
          <label class="field">
            <span>参考权重 (0.05–1)</span>
            <input type="number" min="0.05" max="1" step="0.05" data-node-prop="referenceStrength" value="${E(d.referenceStrength ?? 0.75)}" />
          </label>
        </div>
        ${(d.referenceRole === 'controlnet' || d.referenceRole === 'auto') ? `
          <div class="form-grid">
            <label class="field"><span>ControlNet 模型（如用）</span><input type="text" data-node-prop="controlnetModel" value="${E(d.controlnetModel || '')}" placeholder="例如 ip-adapter_sdxl" /></label>
            <label class="field"><span>预处理器（可选）</span><input type="text" data-node-prop="controlnetModule" value="${E(d.controlnetModule || 'ip-adapter_clip_sdxl')}" /></label>
          </div>
        ` : ''}
      `;
    } else if (node.type === 'image-params') {
      const loras = Array.isArray(d.loras) ? d.loras : [];
      bodyHtml = `
        <label class="field">
          <span>生图比例 / 分辨率预设</span>
          <select data-node-prop="aspectRatio">
            ${IMAGE_ASPECT_RATIOS.map(([val, lbl]) => `<option value="${E(val)}" ${(d.aspectRatio || '2:3') === val ? 'selected' : ''}>${E(lbl)}</option>`).join('')}
          </select>
        </label>
        <div class="form-grid">
          <label class="field"><span>宽度 (Width)</span><input type="number" min="256" max="4096" step="64" data-node-prop="width" value="${E(d.width ?? 896)}" /></label>
          <label class="field"><span>高度 (Height)</span><input type="number" min="256" max="4096" step="64" data-node-prop="height" value="${E(d.height ?? 1344)}" /></label>
        </div>
        <label class="field">
          <span>模型 / Checkpoint 覆盖（可选）</span>
          <input type="text" data-node-prop="modelOverride" value="${E(d.modelOverride || '')}" placeholder="留空沿用生图节点模型；SD WebUI 可填底模名称" />
        </label>
        <div class="form-grid">
          <label class="field">
            <span>采样器 (Sampler)</span>
            <select data-node-prop="sampler">
              ${IMAGE_SAMPLERS.map(s => `<option value="${E(s)}" ${(d.sampler || 'DPM++ 2M') === s ? 'selected' : ''}>${E(s)}</option>`).join('')}
            </select>
          </label>
          <label class="field">
            <span>调度器 (Scheduler)</span>
            <select data-node-prop="scheduler">
              ${IMAGE_SCHEDULERS.map(s => `<option value="${E(s)}" ${(d.scheduler || 'Automatic') === s ? 'selected' : ''}>${E(s)}</option>`).join('')}
            </select>
          </label>
        </div>
        <div class="form-grid">
          <label class="field"><span>步数 (Steps)</span><input type="number" min="1" max="150" data-node-prop="steps" value="${E(d.steps ?? 28)}" /></label>
          <label class="field"><span>提示词相关性 (CFG)</span><input type="number" min="1" max="30" step="0.5" data-node-prop="cfg" value="${E(d.cfg ?? 6)}" /></label>
        </div>
        <label class="field"><span>随机种子 (Seed，-1 为随机)</span><input type="number" step="1" data-node-prop="seed" value="${E(d.seed ?? -1)}" /></label>
        <div class="rf-lora-section">
          <div class="section-head-row" style="margin-bottom:6px">
            <span style="font-size:12.5px;font-weight:600">LoRA 挂载列表 (${loras.length})</span>
            <button type="button" class="btn quiet compact" data-wf-action="add-lora">+ 添加 LoRA</button>
          </div>
          ${loras.length ? `
            <div class="rf-lora-list">
              ${loras.map((l, idx) => `
                <div class="rf-lora-row" data-lora-index="${idx}">
                  <input type="checkbox" data-lora-prop="enabled" ${l.enabled !== false ? 'checked' : ''} title="启用/停用" />
                  <input type="text" data-lora-prop="name" value="${E(l.name || '')}" placeholder="LoRA 名称（无需尖括号）" />
                  <input type="number" min="-2" max="2" step="0.05" data-lora-prop="weight" value="${E(l.weight ?? 0.8)}" title="权重" />
                  <button type="button" class="icon-btn danger" data-wf-action="remove-lora" data-lora-index="${idx}" aria-label="移除 LoRA" title="移除 LoRA">${icon('trash')}</button>
                </div>
              `).join('')}
            </div>
          ` : '<p class="muted" style="font-size:12px;margin:0">未挂载 LoRA，点击上方按钮添加画风或角色 LoRA。</p>'}
        </div>
      `;
    } else if (node.type === 'image-generate') {
      const p = d.protocol || 'openai';
      const execMode = d.executionMode || 'smart-gateway';
      const extCount = (() => {
        if (!d.externalWorkflowJson?.trim()) return 0;
        try {
          const parsed = JSON.parse(d.externalWorkflowJson);
          const g = parsed.prompt && typeof parsed.prompt === 'object' ? parsed.prompt : parsed;
          return Object.values(g || {}).filter(v => v && typeof v === 'object' && v.class_type).length;
        } catch { return 0; }
      })();

      bodyHtml = `
        <div class="form-grid">
          <label class="field">
            <span>API 协议</span>
            <select data-node-prop="protocol">
              ${IMAGE_PROTOCOLS.map(([val, label]) => `<option value="${E(val)}" ${p === val ? 'selected' : ''}>${E(label)}</option>`).join('')}
            </select>
          </label>
          <label class="field">
            <span>生成张数</span>
            <input type="number" min="1" max="4" step="1" data-node-prop="count" value="${E(d.count ?? 1)}" />
          </label>
        </div>

        ${p === 'custom-http' ? `
          <label class="field">
            <span>接口对接模式</span>
            <select data-node-prop="executionMode">
              <option value="smart-gateway" ${execMode !== 'external-workflow' ? 'selected' : ''}>智能兼容网关（自动适配 SD WebUI / Flux / SiliconFlow / 通用接口）</option>
              <option value="external-workflow" ${execMode === 'external-workflow' ? 'selected' : ''}>外部工作流直传（如 ComfyUI，仅传提示词与参考图）</option>
            </select>
          </label>
          <label class="field">
            <span>接口地址 (URL)</span>
            <input type="url" data-node-prop="endpointUrl" value="${E(d.endpointUrl || d.baseUrl || '')}" placeholder="${execMode === 'external-workflow' ? 'http://127.0.0.1:8188/prompt' : 'http://127.0.0.1:7860 或 https://api.siliconflow.cn/v1/images/generations'}" />
          </label>
          <div class="form-grid">
            <label class="field">
              <span>API Key（本地服务可留空）</span>
              <div class="password-wrap">
                <input type="password" data-node-prop="apiKey" value="${E(d.apiKey || '')}" placeholder="保存在本机，清空后保存即可删除" />
                <button type="button" class="password-toggle" data-wf-action="toggle-pass" aria-label="显示密钥">👁</button>
              </div>
            </label>
            <label class="field">
              <span>模型名称（可选）</span>
              <model-picker data-kind="image"><input type="text" data-node-prop="model" value="${E(d.model || '')}" placeholder="如 black-forest-labs/FLUX.1-schnell" /></model-picker>
            </label>
          </div>
          ${execMode === 'external-workflow' ? `
            <div class="rf-ext-wf-box">
              <div class="section-head-row" style="margin-bottom:6px">
                <span style="font-size:12.5px;font-weight:600">ComfyUI 外部工作流文件 (.json)</span>
                <div class="inline-actions" style="margin-top:0">
                  <label class="btn quiet compact" style="cursor:pointer">
                    导入 .json
                    <input type="file" accept=".json,application/json" data-wf-upload="external-workflow-json" style="display:none" />
                  </label>
                  ${d.externalWorkflowJson ? `<button type="button" class="btn quiet compact danger-text" data-wf-action="clear-ext-workflow">清除</button>` : ''}
                </div>
              </div>
              <p class="muted" style="font-size:12px;margin:0">
                ${d.externalWorkflowJson
                  ? `已载入：${E(d.externalWorkflowName || 'ComfyUI 工作流')}（检测到 ${extCount} 个节点）。gAlgame 将自动注入正负面提示词并等待出图回传。`
                  : '若填写的是 ComfyUI 封装接口（仅收 prompt），可直接跳过导入；若连原版 ComfyUI /prompt，请导出 Save (API Format) 的 .json 并导入。'}
              </p>
              <p class="muted" style="font-size:11.5px;margin:6px 0 0">注意：外部工作流模式若同时连接上游「生图参数」节点将判定冲突并停止执行。</p>
            </div>
          ` : `
            <label class="switch-row" style="margin:6px 0 10px">
              <span>AI 自动适配未知接口格式<small>遇到非标准响应或参数格式时由对话 AI 自动推理解析，无需手写 JSON</small></span>
              <input type="checkbox" role="switch" data-node-prop="aiAutoAdapt" ${d.aiAutoAdapt !== false ? 'checked' : ''} />
            </label>
          `}
        ` : `
          <label class="field">
            <span>API 基础地址</span>
            <input type="url" data-node-prop="baseUrl" value="${E(d.baseUrl || '')}" placeholder="${p === 'gemini' ? 'https://generativelanguage.googleapis.com/v1beta' : 'https://api.openai.com/v1'}" />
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
              <model-picker data-kind="image"><input type="text" data-node-prop="model" value="${E(d.model || '')}" placeholder="${p === 'gemini' ? 'gemini-2.5-flash-image' : 'gpt-image-2.5-sunburst'}" /></model-picker>
            </label>
          </div>
          ${p === 'openai' ? `
            <label class="field">
              <span>默认输出尺寸 (可被上游生图参数节点覆盖)</span>
              <select data-node-prop="size">
                ${['1536x1024', '1024x1536', '1024x1024', '1792x1024', '1024x1792'].map(sz => `<option value="${sz}" ${(d.size || '1536x1024') === sz ? 'selected' : ''}>${sz}</option>`).join('')}
              </select>
            </label>
          ` : ''}
        `}

        <label class="field">
          <span>CG 角色参考策略</span>
          <select data-node-prop="referenceMode">
            <option value="required" ${d.referenceMode !== 'optional' ? 'selected' : ''}>严格参考 · 必须有参考图</option>
            <option value="optional" ${d.referenceMode === 'optional' ? 'selected' : ''}>允许无参考图 · 纯文字或链式输入</option>
          </select>
        </label>
        <label class="field">
          <span>负面提示词（如协议支持）</span>
          <textarea rows="2" data-node-prop="negative">${E(d.negative || '')}</textarea>
        </label>
      `;
    } else if (node.type === 'image-process') {
      const m = d.mode || 'none';
      bodyHtml = `
        <label class="field">
          <span>处理模式</span>
          <select data-node-prop="mode">
            ${IMAGE_PROCESS_MODES.map(([val, label]) => `<option value="${E(val)}" ${m === val ? 'selected' : ''}>${E(label)}</option>`).join('')}
          </select>
        </label>
        ${m === 'none' ? `<p class="muted" style="font-size:12.5px">当前为直通模式，保持上游生图节点的原始画质与分辨率输出。</p>` : ''}
        ${m === 'resize' ? `
          <div class="form-grid">
            <label class="field"><span>目标宽度</span><input type="number" min="64" max="4096" step="8" data-node-prop="width" value="${E(d.width ?? 1024)}" /></label>
            <label class="field"><span>目标高度</span><input type="number" min="64" max="4096" step="8" data-node-prop="height" value="${E(d.height ?? 1536)}" /></label>
          </div>
          <label class="field">
            <span>填充模式</span>
            <select data-node-prop="fit">
              <option value="cover" ${d.fit !== 'contain' && d.fit !== 'stretch' ? 'selected' : ''}>居中裁满 (Cover)</option>
              <option value="contain" ${d.fit === 'contain' ? 'selected' : ''}>完整保留 (Contain)</option>
              <option value="stretch" ${d.fit === 'stretch' ? 'selected' : ''}>拉伸适应 (Stretch)</option>
            </select>
          </label>
        ` : ''}
        ${m === 'crop-ratio' ? `
          <label class="field">
            <span>目标纵横比</span>
            <select data-node-prop="ratio">
              ${['2:3', '16:9', '3:4', '1:1', '9:16'].map(r => `<option value="${r}" ${(d.ratio || '2:3') === r ? 'selected' : ''}>${r}${r === '2:3' ? '（角色立绘标准）' : r === '16:9' ? '（场景背景/CG）' : ''}</option>`).join('')}
            </select>
          </label>
        ` : ''}
        ${m === 'remove-bg' ? `
          <div class="form-grid">
            <label class="field"><span>背景容差 (4–180)</span><input type="number" min="4" max="180" data-node-prop="tolerance" value="${E(d.tolerance ?? 36)}" /></label>
            <label class="field"><span>边缘羽化 (0–3)</span><input type="number" min="0" max="3" data-node-prop="feather" value="${E(d.feather ?? 1)}" /></label>
          </div>
          <p class="muted" style="font-size:12px">自动从边缘提取纯色/简单背景转为透明 PNG，适合生成角色立绘。</p>
        ` : ''}
        ${m === 'enhance' ? `
          <div class="form-grid">
            <label class="field"><span>亮度 (%)</span><input type="number" min="30" max="200" data-node-prop="brightness" value="${E(d.brightness ?? 100)}" /></label>
            <label class="field"><span>对比度 (%)</span><input type="number" min="30" max="200" data-node-prop="contrast" value="${E(d.contrast ?? 100)}" /></label>
            <label class="field"><span>饱和度 (%)</span><input type="number" min="0" max="200" data-node-prop="saturation" value="${E(d.saturation ?? 100)}" /></label>
          </div>
        ` : ''}
        ${m === 'compress' ? `
          <div class="form-grid">
            <label class="field">
              <span>输出格式</span>
              <select data-node-prop="format">
                <option value="image/webp" ${(d.format || 'image/webp') === 'image/webp' ? 'selected' : ''}>WebP（推荐）</option>
                <option value="image/jpeg" ${d.format === 'image/jpeg' ? 'selected' : ''}>JPEG</option>
                <option value="image/png" ${d.format === 'image/png' ? 'selected' : ''}>PNG</option>
              </select>
            </label>
            <label class="field"><span>画质 (0.2–1.0)</span><input type="number" min="0.2" max="1" step="0.05" data-node-prop="quality" value="${E(d.quality ?? 0.9)}" /></label>
          </div>
        ` : ''}
        ${m === 'custom-http' ? `
          <label class="field"><span>后处理 API 地址（兼容 SD WebUI 超分与通用接口）</span><input type="url" data-node-prop="endpointUrl" value="${E(d.endpointUrl || '')}" placeholder="http://127.0.0.1:7860/sdapi/v1/extra-single-image" /></label>
          <label class="field"><span>API Key（可选）</span>
            <div class="password-wrap">
              <input type="password" data-node-prop="apiKey" value="${E(d.apiKey || '')}" />
              <button type="button" class="password-toggle" data-wf-action="toggle-pass" aria-label="显示密钥">👁</button>
            </div>
          </label>
          <div class="form-grid">
            <label class="field"><span>放大倍数（可选）</span><input type="number" min="1" max="4" step="0.5" data-node-prop="scale" value="${E(d.scale ?? 2)}" /></label>
            <label class="field"><span>超分 / 模型名（可选）</span><input type="text" data-node-prop="upscaler" value="${E(d.upscaler || 'R-ESRGAN 4x+ Anime6B')}" /></label>
          </div>
        ` : ''}
      `;
    } else if (node.type === 'prompt-process') {
      bodyHtml = `
        <label class="field">
          <span>处理模式</span>
          <select data-node-prop="mode">
            ${PROMPT_PROCESS_MODES.map(([val, label]) => `<option value="${E(val)}" ${(d.mode || 'passthrough') === val ? 'selected' : ''}>${E(label)}</option>`).join('')}
          </select>
        </label>
        <label class="field"><span>前置风格提示词 (Prefix)</span><textarea rows="2" data-node-prop="prefix" placeholder="例如：masterpiece, visual novel art, crisp lighting">${E(d.prefix || '')}</textarea></label>
        <label class="field"><span>后置画质补充 (Suffix)</span><textarea rows="2" data-node-prop="suffix" placeholder="例如：high detail, clean edges">${E(d.suffix || '')}</textarea></label>
        <label class="field"><span>附加负面词 (Negative)</span><textarea rows="2" data-node-prop="negative" placeholder="watermark, text, blurry">${E(d.negative || '')}</textarea></label>
      `;
    } else if (node.type === 'image-output') {
      bodyHtml = `
        ${renderImageTarget(node)}
        <div class="inline-actions" style="margin:4px 0 12px">
          <button type="button" class="btn primary compact" data-wf-action="run-workflow" ${testBusy ? 'disabled' : ''}>
            ${testBusy ? '运行中…' : '立即运行并预览结果'}
          </button>
        </div>
        ${testResult?.images?.length
          ? renderOutputGalleryHtml(testResult.images, node)
          : '<p class="muted" style="font-size:12.5px">运行工作流后，可在此直接预览成图并决定「保留到素材库」、「下载保存」或「丢弃」。</p>'}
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

  function addNodeAtCenter(type) {
    const wf = getWf();
    const shell = container.querySelector('.rf-canvas-shell');
    if (!wf || !shell) return;
    const vp = wf.viewport || { x: 0, y: 0, zoom: 1 };
    const rect = shell.getBoundingClientRect();
    const cx = ((rect.width || 620) * 0.5 - vp.x) / (vp.zoom || 1) - 96 + (Math.random() * 48 - 24);
    const cy = ((rect.height || 440) * 0.45 - vp.y) / (vp.zoom || 1) - 34 + (Math.random() * 48 - 24);
    const node = createWorkflowNode(type, { x: cx, y: cy });
    wf.nodes.push(node);
    if (type === 'reference-image') {
      const targets = wf.nodes.filter(n => n.type === 'image-generate');
      if (targets.length === 1) {
        const target = targets[0];
        node.x = target.x - 290;
        node.y = target.y;
        while (wf.nodes.some(n => n !== node && Math.abs(n.x - node.x) < 240 && Math.abs(n.y - node.y) < 128)) node.y += 150;
        wf.edges.push({ id: 'ref-' + node.id, source: node.id, target: target.id });
        fitView('add-reference');
      }
    }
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
    if (!testPrompt.trim()) {
      testError = '请输入试运行提示词';
      lastErrorObj = new Error(testError);
      renderInspector();
      return;
    }
    testBusy = true;
    testError = '';
    lastErrorObj = null;
    testResult = null;
    keptIndices = new Set();
    nodeStatusMap = new Map();
    renderNodes();
    renderInspector();
    try {
      const result = await hooks.onTestRun?.(wf, testPrompt.trim(), (nodeId, state, detail) => {
        nodeStatusMap.set(nodeId, { state, detail });
        renderNodes();
      });
      testResult = result;
      const outNode = wf.nodes.find(n => n.type === 'image-output');
      if (outNode && !selectedNodeId) selectedNodeId = outNode.id;
    } catch (err) {
      testError = err?.message || '工作流执行失败';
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

  function deleteSelectedNode() {
    const wf = getWf();
    if (!wf || !selectedNodeId || wf.nodes.length <= 1) return;
    wf.nodes = wf.nodes.filter(node => node.id !== selectedNodeId);
    wf.edges = wf.edges.filter(edge => edge.source !== selectedNodeId && edge.target !== selectedNodeId);
    selectedNodeId = null;
    renderNodes();
    renderEdges();
    renderInspector();
    mutate('delete-node');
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

    if (action === 'return-back') return hooks.onReturnBack?.();
    if (action === 'new-workflow') {
      const next = await hooks.createWorkflow?.();
      if (next) {
        selectedNodeId = null;
        selectedEdgeId = null;
        testResult = null;
        keptIndices = new Set();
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
        keptIndices = new Set();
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
      autoLayoutWorkflow(wf);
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
      container.querySelector('[data-wf-field="testPrompt"]')?.focus();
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
    if (action === 'pick-ref-image') {
      const wf = getWf();
      const nodeId = selectedNodeId;
      if (!wf?.nodes?.some(node => node.id === nodeId && node.type === 'reference-image')) return;
      const picked = await hooks.pickWorkspaceImage?.();
      if (!picked?.dataUrl || !container.isConnected) return;
      const active = getWf();
      const node = active?.id === wf.id && active.nodes.find(n => n.id === nodeId && n.type === 'reference-image');
      if (node) {
        node.data.imageDataUrl = picked.dataUrl;
        node.data.imageName = picked.name || '素材参考图';
        node.data.librarySource = picked.librarySource || '';
        renderNodes();
        renderInspector();
        mutate('ref-image');
      }
      return;
    }
    if (action === 'clear-ref-image') {
      const wf = getWf();
      const node = wf?.nodes?.find(n => n.id === selectedNodeId && n.type === 'reference-image');
      if (!node) return;
      node.data.imageDataUrl = '';
      node.data.imageName = '';
      node.data.librarySource = '';
      renderNodes();
      renderInspector();
      mutate('ref-image');
      return;
    }
    if (action === 'add-lora') {
      const wf = getWf();
      const node = wf?.nodes?.find(n => n.id === selectedNodeId && n.type === 'image-params');
      if (!node) return;
      node.data.loras = [...(node.data.loras || []), { id: genLoraId(), name: '', weight: 0.8, enabled: true }];
      updateNodeCardInPlace(node.id);
      renderInspector();
      mutate('lora-add');
      return;
    }
    if (action === 'remove-lora') {
      const wf = getWf();
      const node = wf?.nodes?.find(n => n.id === selectedNodeId && n.type === 'image-params');
      const idx = Number(actionEl.dataset.loraIndex);
      if (!node || !Array.isArray(node.data.loras) || idx < 0) return;
      node.data.loras.splice(idx, 1);
      updateNodeCardInPlace(node.id);
      renderInspector();
      mutate('lora-remove');
      return;
    }
    if (action === 'clear-ext-workflow') {
      const wf = getWf();
      const node = wf?.nodes?.find(n => n.id === selectedNodeId && n.type === 'image-generate');
      if (!node) return;
      node.data.externalWorkflowName = '';
      node.data.externalWorkflowJson = '';
      updateNodeCardInPlace(node.id);
      renderInspector();
      mutate('clear-ext-workflow');
      return;
    }
    if (action === 'keep-image') {
      const idx = Number(actionEl.dataset.imgIndex);
      const img = testResult?.images?.[idx];
      if (!img) return;
      const wf = getWf();
      const output = wf.nodes.find(n => n.type === 'image-output' && n.id === actionEl.dataset.outputId);
      if (!output?.data.targetDestination) return hooks.toast?.('请先选择素材包和分类', true);
      actionEl.disabled = true;
      try {
        await hooks.onKeepImage(img, idx, wf, output.data);
        if (testResult?.images?.[idx] === img) keptIndices.add(idx);
      } catch (err) {
        hooks.toast?.(err.message || '图片保存失败', true);
      }
      renderInspector();
      return;
    }
    if (action === 'download-image') {
      const idx = Number(actionEl.dataset.imgIndex);
      const img = testResult?.images?.[idx];
      if (!img) return;
      await hooks.onDownloadImage?.(img, idx, getWf());
      return;
    }
    if (action === 'discard-image') {
      const idx = Number(actionEl.dataset.imgIndex);
      if (!testResult?.images?.length) return;
      testResult.images.splice(idx, 1);
      if (!testResult.images.length) testResult = null;
      keptIndices = new Set();
      renderNodes();
      renderInspector();
      hooks.toast?.('已丢弃该结果预览');
    }
  };

  const onChange = async event => {
    const el = event.target;
    const target = el.dataset.imageTarget;
    if (target === 'targetPackId' || target === 'targetDestination') {
      const output = getWf().nodes.find(n => n.type === 'image-output' && n.id === el.dataset.outputId);
      if (!output) return;
      output.data[target] = el.value;
      if (target === 'targetPackId') output.data.targetDestination = '';
      mutate('node-destination');
      renderInspector();
      return;
    }
    if (el.dataset.wfControl === 'select-workflow') {
      selectedNodeId = null;
      selectedEdgeId = null;
      testResult = null;
      lastErrorObj = null;
      keptIndices = new Set();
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
      if (el.dataset.wfUpload === 'reference-image' && node.type === 'reference-image') {
        try {
          const dataUrl = await readReferenceFile(file);
          const active = getWf();
          const target = active?.id === wf.id && active.nodes.find(n => n.id === node.id && n.type === 'reference-image');
          if (!container.isConnected || !target) return;
          target.data.imageDataUrl = dataUrl;
          target.data.imageName = file.name || '参考图';
          target.data.librarySource = '';
          renderNodes();
          renderInspector();
          mutate('ref-image-upload');
        } catch (err) {
          el.value = '';
          hooks.toast?.(err.message || '参考图读取失败', true);
        }
      } else if (el.dataset.wfUpload === 'external-workflow-json' && node.type === 'image-generate') {
        try {
          const text = await file.text();
          JSON.parse(text);
          node.data.externalWorkflowName = file.name || 'workflow.json';
          node.data.externalWorkflowJson = text;
          updateNodeCardInPlace(node.id);
          renderInspector();
          mutate('ext-workflow-upload');
          hooks.toast?.(`已载入外部工作流文件「${file.name}」`);
        } catch {
          hooks.toast?.('所选文件不是有效的 JSON 工作流格式', true);
        }
      }
      return;
    }

    const wf = getWf();
    const node = selectedNodeId ? wf?.nodes?.find(n => n.id === selectedNodeId) : null;
    if (!node) return;

    const loraRow = el.closest('[data-lora-index]');
    if (loraRow && node.type === 'image-params') {
      const idx = Number(loraRow.dataset.loraIndex);
      const loraProp = el.dataset.loraProp;
      const item = node.data.loras?.[idx];
      if (item && loraProp) {
        if (loraProp === 'enabled') item.enabled = Boolean(el.checked);
        else if (loraProp === 'weight') item.weight = Number.isFinite(Number(el.value)) ? Number(el.value) : 0.8;
        else item[loraProp] = el.value;
        updateNodeCardInPlace(node.id);
        mutate('lora-edit');
      }
      return;
    }

    const prop = el.dataset.nodeProp;
    if (!prop) return;

    if (prop === 'protocol') {
      const nextProto = el.value;
      const defaults = {
        openai: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-image-2.5-sunburst', endpointUrl: '', gatewayHint: '' },
        gemini: { baseUrl: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-2.5-flash-image', endpointUrl: '', gatewayHint: '' },
        'custom-http': {
          baseUrl: node.data?.endpointUrl || node.data?.baseUrl || '',
          endpointUrl: node.data?.endpointUrl || '',
          model: node.data?.model || '',
          executionMode: node.data?.executionMode || 'smart-gateway'
        }
      }[nextProto] || {};
      node.data = { ...defaultGenerateNodeData(node.data), ...defaults, protocol: nextProto };
      updateNodeCardInPlace(node.id);
      renderInspector();
      mutate('node-protocol');
      return;
    }

    if (prop === 'aspectRatio' && node.type === 'image-params') {
      node.data.aspectRatio = el.value;
      const found = IMAGE_ASPECT_RATIOS.find(r => r[0] === el.value);
      if (found && el.value !== 'custom') {
        node.data.width = found[2];
        node.data.height = found[3];
      }
      updateNodeCardInPlace(node.id);
      renderInspector();
      mutate('node-ratio');
      return;
    }

    if (prop === 'aiAutoAdapt') {
      node.data.aiAutoAdapt = Boolean(el.checked);
      mutate('node-prop');
      return;
    }

    if (['executionMode', 'mode', 'referenceRole'].includes(prop)) {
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
    if (el.dataset.wfField === 'testPrompt') {
      testPrompt = el.value;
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

    const loraRow = el.closest('[data-lora-index]');
    if (loraRow && node.type === 'image-params') {
      const idx = Number(loraRow.dataset.loraIndex);
      const loraProp = el.dataset.loraProp;
      const item = node.data.loras?.[idx];
      if (item && loraProp && loraProp !== 'enabled') {
        item[loraProp] = loraProp === 'weight' ? (Number(el.value) || 0) : el.value;
        updateNodeCardInPlace(node.id);
        mutate('lora-edit');
      }
      return;
    }

    const prop = el.dataset.nodeProp;
    if (!prop || ['protocol', 'mode', 'executionMode', 'aspectRatio', 'aiAutoAdapt'].includes(prop)) return;
    if (el.type === 'number') {
      const n = Number(el.value);
      if (Number.isFinite(n)) node.data[prop] = n;
    } else {
      node.data[prop] = el.value;
    }
    if (prop === 'endpointUrl' && node.type === 'image-generate') node.data.baseUrl = el.value;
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
      dragState = {
        kind: 'connect',
        sourceId,
        x1: p1.x,
        y1: p1.y,
        x2: p1.x,
        y2: p1.y,
        pointerId: event.pointerId
      };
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
        moved: false,
        pointerId: event.pointerId
      };
      return;
    }

    dragState = {
      kind: 'pan',
      startClientX: event.clientX,
      startClientY: event.clientY,
      origPanX: vp.x,
      origPanY: vp.y,
      moved: false,
      pointerId: event.pointerId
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
        const check = canConnectNodes(wf, current.sourceId, targetId);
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
    } else if (selectedNodeId && wf.nodes.length > 1) {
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
