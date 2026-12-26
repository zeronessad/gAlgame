import { disconnectCross } from './icons.js';
import { mountCanvasInput, dragPosition, edgeCurve, paintViewport } from './workflow-canvas.js';
import { observeTouchCanvas } from './workflow-touch.js';
import { moveWorkflowEdge, renderWorkflowEdgeLabel } from './workflow-diagnostics.js';
import {
  WORKFLOW_NODE_WIDTH, WORKFLOW_NODE_HEIGHT, workflowConnectionSource, workflowConnectionTarget,
  workflowDragEdges, fitWorkflowViewport
} from './workflow-layout.js';

const E = v => String(v ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));

// Image and speech editors supply only their specific cards, inspector and model.
export function createMediaCanvas(container, {
  getWf, selectedEdge, selectNode, selectEdge, canConnect, mutate, toast
}) {
  let dragState, shell, layer, grid, readout, svg;
  const viewport = () => {
    const wf = getWf();
    return wf && (wf.viewport ??= { x: 0, y: 0, zoom: 1 });
  };
  const syncViewportTransform = () => paintViewport(viewport(), layer, grid, readout, 10);
  const autoFit = observeTouchCanvas(viewport, () => fitView(null), () => dragState);
  function watch(target) {
    dragState = null;
    shell = target;
    layer = shell.querySelector('.rf-viewport');
    grid = shell.querySelector('.rf-canvas-grid');
    svg = shell.querySelector('.rf-edges');
    readout = shell.querySelector('.rf-zoom-readout');
    autoFit.watch(shell);
  }
  function fitView(reason = 'viewport') {
    const wf = getWf();
    if (!wf?.nodes?.length || !shell) return;
    const rect = shell.getBoundingClientRect();
    wf.viewport = fitWorkflowViewport(wf.nodes, rect.width || 680, rect.height || 480);
    syncViewportTransform();
    if (reason) mutate(reason);
  }

  function handle(node, kind) {
    return { x: node.x + (kind === 'source' ? WORKFLOW_NODE_WIDTH : 0), y: node.y + WORKFLOW_NODE_HEIGHT / 2 };
  }

  function renderEdges() {
    const wf = getWf();
    if (!wf || !svg) return;
    const nodes = new Map(wf.nodes.map(n => [n.id, n]));
    const selectedEdgeId = selectedEdge();
    svg.innerHTML = (wf.edges || []).map(edge => {
      const from = nodes.get(edge.source), to = nodes.get(edge.target);
      if (!from || !to) return '';
      const p1 = handle(from, 'source'), p2 = handle(to, 'target');
      const { d, mx, my } = edgeCurve(p1.x, p1.y, p2.x, p2.y);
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

  }

  const onPointerDown = event => {
    if (dragState || !event.isPrimary || event.button !== 0) return;
    if (!shell || !shell.contains(event.target)) return;
    if (event.target.closest('.rf-floating-palette, .rf-controls, .rf-edge-del, .rf-edge-hit, .rf-edge-label')) return;

    const wf = getWf();
    if (!wf) return;
    const vp = wf.viewport || (wf.viewport = { x: 0, y: 0, zoom: 1 });

    const sourceHandle = workflowConnectionSource(event, shell, vp, wf.nodes);
    try { shell.setPointerCapture(event.pointerId); } catch {}
    if (sourceHandle) {
      event.preventDefault();
      event.stopPropagation();
      const sourceId = sourceHandle.dataset.nodeId;
      const node = wf.nodes.find(item => item.id === sourceId);
      if (!node) return;
      const p1 = handle(node, 'source');
      const draft = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      draft.setAttribute('class', 'rf-edge-draft');
      svg.append(draft);
      dragState = {
        kind: 'connect', draft, nodes: new Map(wf.nodes.map(n => [n.id, n])),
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
      origX: vp.x,
      origY: vp.y,
      moved: false,
      pointerId: event.pointerId
    };
  };

  const applyPointerMove = event => {
    if (dragState?.pointerId !== event.pointerId) return;
    if (dragState.kind === 'node') {
      const wf = getWf();
      if (!wf) return;
      const pos = dragPosition(dragState, event, wf.viewport.zoom);
      if (!pos) return;
      const { node, nodeEl, edges } = dragState;
      if (!nodeEl.isConnected) return;
      const { x, y } = pos;
      if (x === node.x && y === node.y) return;
      node.x = x;
      node.y = y;
      nodeEl.style.transform = `translate(${x}px, ${y}px)`;
      for (const { source, target, group } of edges) {
        moveWorkflowEdge(group, edgeCurve(source.x + WORKFLOW_NODE_WIDTH, source.y + WORKFLOW_NODE_HEIGHT / 2,
          target.x, target.y + WORKFLOW_NODE_HEIGHT / 2));
      }
      return;
    }

    const wf = getWf();
    if (!wf || !shell) return;
    const vp = wf.viewport;

    if (dragState.kind === 'pan') {
      const pos = dragPosition(dragState, event, 1);
      if (!pos) return;
      Object.assign(vp, pos);
      syncViewportTransform();
      return;
    }

    if (dragState.kind === 'connect') {
      const rect = shell.getBoundingClientRect();
      dragState.x2 = (event.clientX - rect.left - vp.x) / vp.zoom;
      dragState.y2 = (event.clientY - rect.top - vp.y) / vp.zoom;
      const hovered = workflowConnectionTarget(event, shell, dragState.sourceId);
      if (dragState.hovered !== hovered) {
        dragState.hovered?.classList.remove('is-drop-ready');
        hovered?.classList.add('is-drop-ready');
        dragState.hovered = hovered;
      }
      const node = hovered && dragState.nodes.get(hovered.dataset.nodeId);
      if (node) {
        const snap = handle(node, 'target');
        dragState.x2 = snap.x;
        dragState.y2 = snap.y;
      }
      dragState.draft.setAttribute('d', edgeCurve(dragState.x1, dragState.y1, dragState.x2, dragState.y2).d);
    }
  };

  function finish(event, cancelled = false) {
    const current = dragState;
    dragState = null;
    if (current.kind === 'connect') {
      current.draft.remove();
      current.hovered?.classList.remove('is-drop-ready');
      shell.classList.remove('is-connecting');
      if (cancelled) return;
      const workflow = getWf();
      const target = workflowConnectionTarget(event, shell, current.sourceId)?.dataset.nodeId;
      if (!workflow || !target) return;
      const source = current.sourceId;
      const check = canConnect(workflow, source, target);
      if (!check.ok) return toast?.(check.reason, true);
      const edge = { id: 'e-' + source + '-' + target + '-' + Date.now().toString(36), source, target };
      workflow.edges.push(edge);
      selectEdge(edge.id);
      mutate('add-edge');
      return;
    }
    if (!cancelled && (!current.moved || (current.kind === 'node' && event.pointerType !== 'touch'))) {
      selectNode(current.nodeId || null);
    }
    if (current.moved) mutate(current.kind === 'pan' ? 'viewport' : 'move-node');
  }
  const stop = mountCanvasInput(container, {
    autoFit,
    shell: () => shell, viewport, drag: () => dragState,
    down: onPointerDown, move: applyPointerMove, up: finish, cancel: event => finish(event, true),
    render: syncViewportTransform, commit: () => mutate('viewport')
  });
  return {
    watch, syncViewportTransform, fitView, renderEdges,
    destroy() { stop(); autoFit.disconnect(); dragState = null; }
  };
}
