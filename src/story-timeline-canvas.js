import { isWorkflowDeleteKey, moveWorkflowEdge, renderWorkflowEdgeLabel, sanitizeHexColor } from './workflow-diagnostics.js';
import { disconnectCross } from './icons.js';
import { mountWorkflowTouch, observeTouchCanvas } from './workflow-touch.js';
import {
  MIN_WORKFLOW_ZOOM, normalizeWorkflowViewport, WORKFLOW_NODE_WIDTH as NODE_W, WORKFLOW_NODE_HEIGHT as NODE_H,
  workflowConnectionSource, workflowConnectionTarget, workflowGridPosition
} from './workflow-layout.js';

const E = v => String(v ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));

function bezierCurve(x1, y1, x2, y2, lane = 0) {
  const dx = Math.abs(x2 - x1);
  const offset = Math.max(46, Math.min(180, dx * 0.5));
  const c1x = x1 + offset;
  const c2x = x2 - offset;
  return {
    d: `M ${x1} ${y1} C ${c1x} ${y1 + lane}, ${c2x} ${y2 + lane}, ${x2} ${y2}`,
    mx: (x1 + x2) / 2,
    my: (y1 + y2) / 2 + lane * 0.75
  };
}

function classifyEdge(edge) {
  if (edge.isForkEnding) return { cls: 'is-fork-ending', editable: false };
  if (edge.isFork) return { cls: 'is-fork', editable: false };
  if (edge.isRejoin) {
    return {
      cls: edge.rejoinState === 'converging' ? 'is-rejoin is-converging' : 'is-rejoin',
      editable: !edge.rejoinState
    };
  }
  if (edge.isMerge) return { cls: 'is-merge', editable: true };
  return { cls: 'is-canon', editable: true };
}

function classifyNode(item, { entryNodeId, activeNodeId, selectedId, kind }) {
  const n = item.node;
  const isRoot = item.id === entryNodeId;
  const isForkEnding = Boolean(n.isForkEnding);
  const isFork = Boolean(n.isFork);
  const isEnding = Boolean(!isFork && !isForkEnding && (n.isEnding || n.nodeKind === 'ending'));
  const isSel = item.id === selectedId;
  const isCurrent = item.id === activeNodeId;

  let kindCls = 'is-canon';
  let tagCls = '';
  let tagText = n.chapter || (kind === 'game' ? '原作主线' : '剧情节点');
  if (isForkEnding) {
    kindCls = 'is-fork-ending';
    tagCls = 'is-fork-ending';
    tagText = '独立结局';
  } else if (isFork) {
    kindCls = `is-fork status-${n.forkStatus || 'active'}`;
    tagCls = `is-fork status-${n.forkStatus || 'active'}`;
    tagText = n.isHistoryTurn ? '剧情记录' : n.forkStatus === 'converged'
      ? '已转回原作'
      : n.forkStatus === 'converging'
        ? '收束回原作'
        : n.forkStatus === 'ended'
          ? '独立分支 · 完结'
          : n.forkStatus === 'diverged'
            ? '独立分支'
            : 'AI 对话分支';
  } else if (isRoot) {
    kindCls = 'is-canon is-root';
    tagCls = 'is-root';
    tagText = '开篇';
  } else if (isEnding) {
    kindCls = 'is-ending';
    tagCls = 'is-ending';
    tagText = n.isCanonEnding ? '原作结局' : '独立结局';
  } else if (n.nodeKind === 'player-free') {
    kindCls = 'is-player-free';
    tagCls = 'is-player-free';
    tagText = '主角插话';
  } else if (n.nodeKind === 'condition') {
    kindCls = 'is-condition';
    tagCls = 'is-condition';
    tagText = '数值判定';
  } else if (n.nodeKind === 'rejoin') {
    kindCls = 'is-rejoin';
    tagCls = 'is-rejoin';
    tagText = '汇回主线';
  } else if (n.nodeKind === 'choice') {
    kindCls = 'is-choice';
    tagCls = 'is-choice';
    tagText = '分支选择';
  }

  return {
    kindCls,
    tagCls,
    tagText,
    isSel,
    isCurrent,
    isRoot,
    isFork,
    isForkEnding
  };
}

/**
 * Interactive ReactFlow-style horizontal story timeline workflow canvas
 * matching the Image/TTS workflow design: smooth theme-accent Bezier connectors,
 * top-left custom-color name badges (without whole-card tinting), node editing,
 * drag-repositioning, drag-to-connect, and full node palette.
 */
export function mountStoryTimelineCanvas(container, hooks = {}) {
  if (!container) return { destroy() {}, setSelected() {}, setSelectedEdge() {}, updateNodeBadgeColor() {}, fitView() {} };

  const layout = hooks.layout || { items: [], edges: [], cols: 0, rows: 0 };
  const activeNodeId = hooks.activeNodeId || '';
  const kind = hooks.kind || 'game';
  const presentation = hooks.presentation;
  const badgeColors = new Map(layout.items.map(item => [item.id, sanitizeHexColor(item.node.badgeColor)]));
  let selectedId = hooks.selectedId ?? '';
  let selectedEdgeKey = hooks.selectedEdgeKey || '';

  const customPositions = { ...(hooks.savedLayout?.positions || {}) };
  const viewport = normalizeWorkflowViewport(hooks.savedLayout?.viewport, presentation?.minZoom);
  const hasSavedViewport = Boolean(
    hooks.savedLayout?.viewport
    && Number.isFinite(hooks.savedLayout.viewport.zoom)
  );

  const defaultPosFor = workflowGridPosition;

  // A branch endpoint moves forward when a new turn is committed.
  // Do not reuse its previous coordinates on top of the new history node.
  const growing = new Set(layout.items.filter(item => item.node.isHistoryTurn && !customPositions[item.id])
    .map(item => item.node.historyBranchId).filter(Boolean));
  const posMap = new Map();
  for (const item of layout.items) {
    const saved = !growing.has(item.node.timelineId) && customPositions[item.id];
    if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) {
      posMap.set(item.id, { x: saved.x, y: saved.y });
    } else {
      posMap.set(item.id, defaultPosFor(item));
    }
  }

  const paletteHtml = presentation ? `
    <div class="rf-floating-palette" role="toolbar" aria-label="添加工作流节点">
      ${presentation.palette.map(([type, label]) => `<button type="button" class="rf-palette-btn" data-tl-add="${E(type)}">+ ${E(label)}</button>`).join('')}
    </div>
  ` : `
    <div class="rf-floating-palette story-rf-palette" role="toolbar" aria-label="添加剧情节点">
      <button type="button" class="rf-palette-btn" data-tl-add="dialogue">+ 对话节点</button>
      <button type="button" class="rf-palette-btn" data-tl-add="choice">+ 分支选择</button>
      <button type="button" class="rf-palette-btn" data-tl-add="player-free">+ 主角插话</button>
      <button type="button" class="rf-palette-btn" data-tl-add="condition">+ 数值判定</button>
      <button type="button" class="rf-palette-btn" data-tl-add="rejoin">+ 汇回主线</button>
      <button type="button" class="rf-palette-btn" data-tl-add="ending">+ 独立结局</button>
    </div>
  `;

  container.innerHTML = `
    <div class="rf-canvas-shell story-rf-shell" tabindex="0" aria-label="${E(presentation?.label || '可视化故事时间轴画布')}">
      <div class="rf-canvas-grid"></div>
      <div class="rf-viewport">
        <svg class="rf-edges story-rf-edges" aria-hidden="true"></svg>
        <div class="rf-nodes story-rf-nodes"></div>
      </div>
      ${hooks.readOnly ? '' : paletteHtml}
      <div class="rf-controls" aria-label="画布控制">
        <button type="button" class="rf-ctrl-btn" data-tl-action="zoom-out" title="缩小">−</button>
        <span class="rf-zoom-readout">100%</span>
        <button type="button" class="rf-ctrl-btn" data-tl-action="zoom-in" title="放大">+</button>
        <button type="button" class="rf-ctrl-btn is-wide" data-tl-action="fit-view" title="适应画布">适应</button>
        <button type="button" class="rf-ctrl-btn is-wide" data-tl-action="auto-layout" title="自动对齐节点">整理</button>
      </div>
    </div>
  `;

  const shell = container.querySelector('.story-rf-shell');
  const gridEl = container.querySelector('.rf-canvas-grid');
  const vpEl = container.querySelector('.rf-viewport');
  const edgesSvg = container.querySelector('.story-rf-edges');
  const nodesLayer = container.querySelector('.rf-nodes');
  const zoomReadout = container.querySelector('.rf-zoom-readout');

  let dragState = null;
  const edgeLanes = new Map();
  const parallelEdges = new Map();
  for (const edge of layout.edges) {
    const pair = JSON.stringify([edge.fromId, edge.toId, Boolean(edge.isRejoin)]);
    if (!parallelEdges.has(pair)) parallelEdges.set(pair, []);
    parallelEdges.get(pair).push(edge.id);
  }
  for (const ids of parallelEdges.values()) {
    ids.forEach((id, index) => edgeLanes.set(id, (index - (ids.length - 1) / 2) * 48));
  }

  function applyViewport() {
    vpEl.style.transform = `translate3d(${viewport.x}px, ${viewport.y}px, 0) scale(${viewport.zoom})`;
    if (!globalThis.AndroidBridge) {
      const step = 22 * viewport.zoom;
      gridEl.style.backgroundSize = `${step}px ${step}px`;
      gridEl.style.backgroundPosition = `${viewport.x}px ${viewport.y}px`;
    }
    const zoomText = `${Math.round(viewport.zoom * 100)}%`;
    if (zoomReadout && zoomReadout.textContent !== zoomText) zoomReadout.textContent = zoomText;
  }

  const edgeGeometry = e => {
    const fromPos = posMap.get(e.fromId);
    const toPos = posMap.get(e.toId);
    let d, mx, my;
    const backward = toPos.x <= fromPos.x + NODE_W * 0.45;
    if (e.isRejoin && backward) {
      const goingUp = fromPos.y > toPos.y;
      const x1 = fromPos.x + NODE_W / 2;
      const y1 = goingUp ? fromPos.y : fromPos.y + NODE_H;
      const x2 = toPos.x + NODE_W / 2;
      const y2 = goingUp ? toPos.y + NODE_H : toPos.y;
      const bowY = goingUp ? Math.min(y1, y2) - 46 : Math.max(y1, y2) + 46;
      d = `M ${x1} ${y1} C ${x1} ${bowY}, ${x2} ${bowY}, ${x2} ${y2}`;
      mx = (x1 + x2) / 2;
      my = (y1 + 6 * bowY + y2) / 8;
    } else {
      const x1 = fromPos.x + NODE_W;
      const y1 = fromPos.y + NODE_H / 2;
      const x2 = toPos.x;
      const y2 = toPos.y + NODE_H / 2;
      ({ d, mx, my } = bezierCurve(x1, y1, x2, y2, edgeLanes.get(e.id)));
    }

    return { d, mx, my };
  };

  function renderEdges() {
    edgesSvg.innerHTML = layout.edges.map(e => {
      const { cls, editable } = classifyEdge(e);
      const key = e.id;
      const { d, mx, my } = edgeGeometry(e);
      return `
        <g class="rf-edge-group story-rf-edge-group ${cls} ${key === selectedEdgeKey ? 'is-selected' : ''}" data-edge-key="${E(key)}" data-from-id="${E(e.fromId)}" data-to-id="${E(e.toId)}">
          <path class="rf-edge-hit" d="${d}"></path>
          <path class="story-rf-edge ${cls}" d="${d}"></path>
          ${renderWorkflowEdgeLabel(e.label, mx, my)}
          ${editable && !hooks.readOnly ? `
            <g class="rf-edge-del" data-tl-delete-edge="${E(key)}" transform="translate(${mx}, ${my})">
              <title>断开连线</title>
              <rect x="-10" y="-10" width="20" height="20" fill="transparent" stroke="none"></rect>
              ${disconnectCross}
            </g>
          ` : ''}
        </g>
      `;
    }).join('') + '<path class="rf-edge-draft"></path>';
  }

  const edgeById = new Map(layout.edges.map(edge => [edge.id, edge]));
  const edgesByNode = new Map();
  for (const edge of layout.edges) {
    for (const nodeId of new Set([edge.fromId, edge.toId])) {
      const connected = edgesByNode.get(nodeId) || [];
      connected.push(edge);
      edgesByNode.set(nodeId, connected);
    }
  }
  let edgeElements;
  let draftPath;
  let frame = 0;
  let pendingPointerMove;
  function updateDraggedEdges() {
    if (dragState?.kind === 'connect') {
      const { x1, y1, x2, y2 } = dragState;
      draftPath.setAttribute('d', bezierCurve(x1, y1, x2, y2).d);
    } else if (dragState?.kind === 'node') {
      const { nodeId } = dragState;
      for (const edge of edgesByNode.get(nodeId) || []) {
        moveWorkflowEdge(edgeElements.get(edge.id), edgeGeometry(edge));
      }
    }
  }

  function renderNodes() {
    nodesLayer.innerHTML = layout.items.map(item => {
      const pos = posMap.get(item.id) || defaultPosFor(item);
      const n = item.node;
      if (presentation) {
        const { label, title, snippet, input, output, status } = presentation.node(n);
        const color = badgeColors.get(item.id);
        return `
          <div class="rf-node story-rf-node ${item.id === selectedId ? 'is-selected' : ''} ${status ? `is-${E(status)}` : ''}"
               data-node-id="${E(item.id)}" style="transform:translate(${pos.x}px,${pos.y}px);width:${NODE_W}px;height:${NODE_H}px"
               role="button" tabindex="0">
            ${input ? `<span class="rf-handle rf-handle-target" data-node-id="${E(item.id)}" title="连接输入端" aria-hidden="true"></span>` : ''}
            <div class="rf-node-head">
              <span class="story-tree-tag"${color ? ` style="--badge-color:${color}"` : ''}>${E(label)}</span>
              <span class="rf-node-status${status ? ` is-${E(status)}` : ''}" aria-hidden="true"></span>
            </div>
            <strong class="story-tree-title">${E(title)}</strong>
            <p class="story-tree-snippet">${E(snippet)}</p>
            ${output ? `<span class="rf-handle rf-handle-source" data-node-id="${E(item.id)}" title="拖出连线到目标节点" aria-hidden="true"></span>` : ''}
          </div>`;
      }
      const meta = classifyNode(item, { entryNodeId: layout.entryNodeId, activeNodeId, selectedId, kind });
      const title = n.title || n.scene || n.id;
      const snippet = (n.text || '').slice(0, 28) || '点击编辑节点内容';
      const customColor = badgeColors.get(item.id);
      const badgeStyle = customColor ? `style="--badge-color:${customColor}"` : '';
      return `
        <div class="rf-node story-rf-node ${meta.kindCls} ${meta.isSel ? 'is-selected' : ''} ${meta.isCurrent ? 'is-current' : ''}"
             data-node-id="${E(item.id)}"
             style="transform:translate(${pos.x}px,${pos.y}px);width:${NODE_W}px;height:${NODE_H}px"
             role="button" tabindex="0">
          ${!hooks.readOnly && !meta.isFork && !meta.isForkEnding ? `<span class="rf-handle rf-handle-target" data-node-id="${E(item.id)}" title="连接输入端" aria-hidden="true"></span>` : ''}
          <div class="story-rf-node-head">
            <span class="story-tree-tag ${meta.tagCls}" ${badgeStyle} title="${E(meta.tagText)}">${E(meta.tagText)}</span>
            <span class="story-rf-speaker-wrap">
              ${meta.isCurrent ? '<span class="story-current-dot" title="当前所在幕" aria-label="当前所在幕"></span>' : ''}
              <small title="${E(n.speaker || '旁白')}">${E(n.speaker || '旁白')}</small>
            </span>
          </div>
          <strong class="story-tree-title">${E(title)}</strong>
          <p class="story-tree-snippet">${E(snippet)}</p>
          ${!hooks.readOnly && !meta.isFork && !meta.isForkEnding && (!n.isEnding || n.isCanonEnding && (n.nextNodeId || n.choices?.length)) ? `
            <span class="rf-handle rf-handle-source" data-node-id="${E(item.id)}" title="拖出连线到目标节点" aria-hidden="true"></span>
            <button type="button" class="tree-quick-add" data-action="story-tree-quick-add" data-node-id="${E(item.id)}" title="添加后续或分支节点">+</button>` : ''}
        </div>
      `;
    }).join('');
  }

  function fitView() {
    if (!layout.items.length) return;
    const rect = shell.getBoundingClientRect();
    const viewW = rect.width || 880;
    const viewH = rect.height || 480;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const item of layout.items) {
      const p = posMap.get(item.id) || defaultPosFor(item);
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x + NODE_W);
      maxY = Math.max(maxY, p.y + NODE_H);
    }
    const contentW = Math.max(240, maxX - minX);
    const contentH = Math.max(120, maxY - minY);
    const pad = Math.min(56, viewW * 0.1);
    const zoom = Math.max(presentation?.minZoom ?? MIN_WORKFLOW_ZOOM,
      Math.min(1.05, (viewW - pad * 2) / contentW, (viewH - pad * 2) / contentH));
    viewport.zoom = Number(zoom.toFixed(3));
    viewport.x = Math.round((viewW - contentW * viewport.zoom) / 2 - minX * viewport.zoom);
    viewport.y = Math.round((viewH - contentH * viewport.zoom) / 2 - minY * viewport.zoom);
    applyViewport();
  }

  function focusNode(id) {
    const pos = posMap.get(id);
    if (!pos) return;
    const rect = shell.getBoundingClientRect();
    const zoom = Math.max(viewport.zoom, rect.width < 520 ? 0.78 : 0.95);
    viewport.zoom = zoom;
    viewport.x = Math.round(rect.width / 2 - (pos.x + NODE_W / 2) * zoom);
    viewport.y = Math.round(rect.height / 2 - (pos.y + NODE_H / 2) * zoom);
    applyViewport();
    emitLayoutChange();
  }

  function getLayout() {
    const positions = {};
    for (const [id, p] of posMap.entries()) {
      positions[id] = { x: Math.round(p.x), y: Math.round(p.y) };
    }
    return { positions, viewport: { ...viewport } };
  }
  const emitLayoutChange = () => hooks.onLayoutChange?.(getLayout());

  function setSelected(nodeId) {
    selectedId = nodeId || '';
    if (selectedId) setSelectedEdge('');
    for (const el of nodesLayer.querySelectorAll('.story-rf-node')) {
      el.classList.toggle('is-selected', el.dataset.nodeId === selectedId);
    }
  }

  function setSelectedEdge(edgeKey) {
    edgeElements.get(selectedEdgeKey)?.classList.remove('is-selected');
    selectedEdgeKey = edgeKey || '';
    edgeElements.get(selectedEdgeKey)?.classList.add('is-selected');
    if (selectedEdgeKey) {
      selectedId = '';
      for (const el of nodesLayer.querySelectorAll('.story-rf-node')) {
        el.classList.remove('is-selected');
      }
    }
  }

  function updateNodeBadgeColor(nodeId, color) {
    const clean = sanitizeHexColor(color);
    badgeColors.set(nodeId, clean);
    const nodeEl = nodesLayer.querySelector(`.story-rf-node[data-node-id="${CSS.escape(nodeId)}"] .story-tree-tag`);
    if (!nodeEl) return;
    if (clean) nodeEl.style.setProperty('--badge-color', clean);
    else nodeEl.style.removeProperty('--badge-color');
  }

  function updateDefaultBadgeColor(color) {
    shell.style.setProperty('--timeline-badge-color', sanitizeHexColor(color) || 'var(--accent)');
  }

  function screenToWorld(clientX, clientY) {
    const rect = shell.getBoundingClientRect();
    return {
      x: (clientX - rect.left - viewport.x) / viewport.zoom,
      y: (clientY - rect.top - viewport.y) / viewport.zoom
    };
  }

  function onPointerDown(event) {
    if (dragState || !event.isPrimary || event.button !== 0) return;
    if (event.target.closest('.rf-controls, .tree-quick-add, .rf-floating-palette, .story-rf-edge-group')) return;

    const srcHandle = workflowConnectionSource(event, shell);
    if (srcHandle) {
      event.preventDefault();
      event.stopPropagation();
      const sourceId = srcHandle.dataset.nodeId;
      const p = posMap.get(sourceId);
      if (!p) return;
      dragState = {
        kind: 'connect',
        pointerId: event.pointerId,
        sourceId,
        x1: p.x + NODE_W,
        y1: p.y + NODE_H / 2,
        x2: p.x + NODE_W,
        y2: p.y + NODE_H / 2
      };
      shell.classList.add('is-connecting');
      try { shell.setPointerCapture(event.pointerId); } catch {}
      return;
    }

    const nodeEl = event.target.closest('.story-rf-node');
    if (nodeEl) {
      const nodeId = nodeEl.dataset.nodeId;
      const pos = posMap.get(nodeId);
      if (!pos) return;
      const worldPt = screenToWorld(event.clientX, event.clientY);
      dragState = {
        kind: 'node',
        pointerId: event.pointerId,
        nodeId,
        nodeEl,
        startClientX: event.clientX,
        startClientY: event.clientY,
        offsetX: worldPt.x - pos.x,
        offsetY: worldPt.y - pos.y,
        moved: false
      };
      try { nodeEl.setPointerCapture?.(event.pointerId); } catch {}
      return;
    }

    dragState = {
      kind: 'pan',
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startX: viewport.x,
      startY: viewport.y,
      moved: false
    };
    try { shell.setPointerCapture?.(event.pointerId); } catch {}
  }

  function onPointerMove(event) {
    if (!dragState || dragState.pointerId !== event.pointerId) return;
    pendingPointerMove = event;
    if (!frame) frame = requestAnimationFrame(flushPointerMove);
  }

  function flushPointerMove() {
    cancelAnimationFrame(frame);
    frame = 0;
    const event = pendingPointerMove;
    pendingPointerMove = null;
    if (event && dragState) applyPointerMove(event);
  }

  function applyPointerMove(event) {
    if (dragState.kind === 'node') {
      const dist = Math.hypot(event.clientX - dragState.startClientX, event.clientY - dragState.startClientY);
      if (dist > 3) dragState.moved = true;
      if (!dragState.moved) return;
      const worldPt = screenToWorld(event.clientX, event.clientY);
      const nextPos = {
        x: Math.round(worldPt.x - dragState.offsetX),
        y: Math.round(worldPt.y - dragState.offsetY)
      };
      const previous = posMap.get(dragState.nodeId);
      if (previous?.x === nextPos.x && previous.y === nextPos.y) return;
      posMap.set(dragState.nodeId, nextPos);
      dragState.nodeEl.style.transform = `translate(${nextPos.x}px, ${nextPos.y}px)`;
      updateDraggedEdges();
      return;
    }
    if (dragState.kind === 'connect') {
      const worldPt = screenToWorld(event.clientX, event.clientY);
      dragState.x2 = worldPt.x;
      dragState.y2 = worldPt.y;
      const hovered = workflowConnectionTarget(event, shell, dragState.sourceId);
      nodesLayer.querySelectorAll('.rf-handle-target.is-drop-ready').forEach(el => el.classList.remove('is-drop-ready'));
      if (hovered && hovered.dataset.nodeId && hovered.dataset.nodeId !== dragState.sourceId
        && (!presentation?.canConnect || presentation.canConnect(dragState.sourceId, hovered.dataset.nodeId))) {
        hovered.classList.add('is-drop-ready');
        const tgtPos = posMap.get(hovered.dataset.nodeId);
        if (tgtPos) {
          dragState.x2 = tgtPos.x;
          dragState.y2 = tgtPos.y + NODE_H / 2;
        }
      }
      updateDraggedEdges();
      return;
    }
    if (dragState.kind === 'pan') {
      const dx = event.clientX - dragState.startClientX;
      const dy = event.clientY - dragState.startClientY;
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) dragState.moved = true;
      viewport.x = Math.round(dragState.startX + dx);
      viewport.y = Math.round(dragState.startY + dy);
      applyViewport();
    }
  }

  function onPointerUp(event) {
    if (!dragState || dragState.pointerId !== event.pointerId) return;
    flushPointerMove();
    const finished = dragState;
    dragState = null;
    shell.classList.remove('is-connecting');
    nodesLayer.querySelectorAll('.rf-handle-target.is-drop-ready').forEach(el => el.classList.remove('is-drop-ready'));

    if (finished.kind === 'connect') {
      const targetId = workflowConnectionTarget(event, shell, finished.sourceId)?.dataset.nodeId;
      if (targetId && targetId !== finished.sourceId) {
        hooks.onConnectNodes?.(finished.sourceId, targetId);
      }
      draftPath.removeAttribute('d');
      return;
    }
    if (finished.kind === 'node') {
      if (!finished.moved) {
        finished.nodeEl.focus({ preventScroll: true });
        setSelected(finished.nodeId);
        hooks.onSelectNode?.(finished.nodeId);
      } else {
        emitLayoutChange();
      }
    } else if (finished.kind === 'pan') {
      if (finished.moved) emitLayoutChange();
      else {
        setSelected('');
        setSelectedEdge('');
        hooks.onClearSelection?.();
      }
    }
  }

  function onPointerCancel(event) {
    if (!dragState || dragState.pointerId !== event.pointerId) return;
    flushPointerMove();
    if (dragState.kind !== 'connect' && dragState.moved) emitLayoutChange();
    dragState = null;
    draftPath.removeAttribute('d');
    shell.classList.remove('is-connecting');
    nodesLayer.querySelector('.is-drop-ready')?.classList.remove('is-drop-ready');
  }

  function onWheel(event) {
    event.preventDefault();
    const rect = shell.getBoundingClientRect();
    const factor = event.deltaY < 0 ? 1.12 : 0.89;
    const nextZoom = Math.max(presentation?.minZoom ?? MIN_WORKFLOW_ZOOM, Math.min(1.8, Number((viewport.zoom * factor).toFixed(3))));
    if (nextZoom === viewport.zoom) return;
    const px = event.clientX - rect.left;
    const py = event.clientY - rect.top;
    const wx = (px - viewport.x) / viewport.zoom;
    const wy = (py - viewport.y) / viewport.zoom;
    viewport.zoom = nextZoom;
    viewport.x = Math.round(px - wx * nextZoom);
    viewport.y = Math.round(py - wy * nextZoom);
    applyViewport();
    emitLayoutChange();
  }

  function onControlClick(event) {
    const delEdgeBtn = event.target.closest('[data-tl-delete-edge]');
    if (delEdgeBtn) {
      event.stopPropagation();
      hooks.onDisconnectNodes?.(edgeById.get(delEdgeBtn.dataset.tlDeleteEdge));
      return;
    }
    const edgeHit = event.target.closest('.story-rf-edge-group');
    if (edgeHit) {
      event.stopPropagation();
      const key = edgeHit.dataset.edgeKey;
      const edgeObj = edgeById.get(key);
      shell.focus({ preventScroll: true });
      setSelectedEdge(key);
      if (edgeObj) hooks.onSelectEdge?.(edgeObj);
      return;
    }
    const addBtn = event.target.closest('[data-tl-add]');
    if (addBtn) {
      event.stopPropagation();
      hooks.onAddNode?.(addBtn.dataset.tlAdd, selectedId);
      return;
    }
    const btn = event.target.closest('[data-tl-action]');
    if (!btn) return;
    const act = btn.dataset.tlAction;
    const rect = shell.getBoundingClientRect();
    const cx = (rect.width || 800) / 2;
    const cy = (rect.height || 480) / 2;
    const zoomTo = nextZoom => {
      const clamped = Math.max(presentation?.minZoom ?? MIN_WORKFLOW_ZOOM, Math.min(1.8, Number(nextZoom.toFixed(3))));
      const wx = (cx - viewport.x) / viewport.zoom;
      const wy = (cy - viewport.y) / viewport.zoom;
      viewport.zoom = clamped;
      viewport.x = Math.round(cx - wx * clamped);
      viewport.y = Math.round(cy - wy * clamped);
      applyViewport();
      emitLayoutChange();
    };
    if (act === 'zoom-in') zoomTo(viewport.zoom * 1.18);
    else if (act === 'zoom-out') zoomTo(viewport.zoom * 0.85);
    else if (act === 'fit-view') {
      fitView();
      emitLayoutChange();
    } else if (act === 'auto-layout') {
      for (const item of layout.items) {
        posMap.set(item.id, defaultPosFor(item));
      }
      renderNodes();
      refreshEdges();
      fitView();
      hooks.onLayoutChange?.({ positions: {}, viewport: { ...viewport } });
    }
  }

  function onKeyDown(event) {
    if (isWorkflowDeleteKey(event)) {
      if (hooks.readOnly) return;
      const edge = edgeById.get(selectedEdgeKey);
      if (edge && classifyEdge(edge).editable) {
        event.preventDefault();
        hooks.onDisconnectNodes?.(edge);
      } else if (selectedId && hooks.onDeleteNode) {
        event.preventDefault();
        hooks.onDeleteNode(selectedId);
      }
      return;
    }
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const nodeEl = event.target.closest?.('.story-rf-node');
    if (!nodeEl || nodeEl !== event.target) return;
    event.preventDefault();
    const nodeId = nodeEl.dataset.nodeId;
    if (nodeId) {
      setSelected(nodeId);
      hooks.onSelectNode?.(nodeId);
    }
  }

  function refreshEdges() {
    renderEdges();
    edgeElements = new Map([...edgesSvg.querySelectorAll('[data-edge-key]')].map(group => [group.dataset.edgeKey, group]));
    draftPath = edgesSvg.querySelector('.rf-edge-draft');
  }

  renderNodes();
  refreshEdges();
  updateDefaultBadgeColor(hooks.defaultBadgeColor);
  const autoFit = observeTouchCanvas(() => viewport, fitView, () => dragState);
  if (hasSavedViewport) {
    applyViewport();
  } else {
    fitView();
  }
  autoFit.watch(shell, !hasSavedViewport);

  shell.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerCancel);
  shell.addEventListener('wheel', onWheel, { passive: false });
  shell.addEventListener('click', onControlClick);
  shell.addEventListener('keydown', onKeyDown);

  const stopTouch = mountWorkflowTouch(container, {
    viewport: () => viewport, minZoom: presentation?.minZoom ?? MIN_WORKFLOW_ZOOM,
    render: applyViewport, commit: emitLayoutChange,
    cancelDrag: pointerId => onPointerCancel({ pointerId })
  });
  return {
    destroy() {
      stopTouch();
      autoFit.disconnect();
      if (frame) cancelAnimationFrame(frame);
      shell.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
      shell.removeEventListener('wheel', onWheel);
      shell.removeEventListener('click', onControlClick);
      shell.removeEventListener('keydown', onKeyDown);
    },
    setSelected,
    setSelectedEdge,
    updateNodeBadgeColor,
    updateDefaultBadgeColor,
    setNodeStatus(id, status = '') {
      const el = nodesLayer.querySelector(`[data-node-id="${CSS.escape(id)}"]`);
      if (!el) return;
      for (const name of ['running', 'done', 'error']) el.classList.toggle(`is-${name}`, status === name);
      const dot = el.querySelector('.rf-node-status');
      if (dot) dot.className = status ? `rf-node-status is-${status}` : 'rf-node-status';
    },
    focusNode,
    getLayout,
    fitView
  };
}
