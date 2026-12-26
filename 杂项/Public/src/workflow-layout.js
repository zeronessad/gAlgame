export const WORKFLOW_NODE_WIDTH = 216;
export const WORKFLOW_NODE_HEIGHT = 104;
export const MIN_WORKFLOW_ZOOM = 0.16;
export const MAX_WORKFLOW_EDGE_LABEL = 60;

export function normalizeWorkflowViewport(raw, minZoom = MIN_WORKFLOW_ZOOM) {
  const number = (value, fallback) => Number.isFinite(Number(value)) ? Number(value) : fallback;
  const width = number(raw?.canvasWidth, 0), height = number(raw?.canvasHeight, 0);
  return {
    x: number(raw?.x, 0), y: number(raw?.y, 0),
    zoom: Math.min(1.8, Math.max(minZoom, number(raw?.zoom, 1))),
    ...(width > 0 && height > 0 && { canvasWidth: width, canvasHeight: height })
  };
}

export function workflowConnectionSource(event, shell, viewport, positions) {
  const direct = event.target.closest('.rf-handle-source');
  if (direct || event.pointerType !== 'touch') return direct;
  // Keep a fingertip-sized area when zoomed out. A dense graph used to
  // measure every handle on each press, forcing layout before the first move.
  const rect = shell.getBoundingClientRect();
  const x = event.clientX - rect.left - shell.clientLeft - viewport.x;
  const y = event.clientY - rect.top - shell.clientTop - viewport.y;
  const nodes = Array.isArray(positions) ? new Map(positions.map(n => [n.id, n])) : positions;
  let nearest = null;
  let distance = 14 * 14;
  for (const handle of shell.querySelectorAll('.rf-handle-source')) {
    const node = nodes.get(handle.dataset.nodeId);
    if (!node) continue;
    const dx = x - (node.x + WORKFLOW_NODE_WIDTH) * viewport.zoom;
    const dy = y - (node.y + WORKFLOW_NODE_HEIGHT / 2) * viewport.zoom;
    const range = dx * dx + dy * dy;
    if (range < distance) {
      distance = range;
      nearest = handle;
    }
  }
  return nearest;
}

export function workflowConnectionTarget(event, shell, sourceId) {
  const hit = document.elementFromPoint(event.clientX, event.clientY);
  if (!hit || !shell?.contains(hit) || hit.closest('.rf-floating-palette, .rf-controls')) return null;
  const handle = hit.closest('.rf-handle-target')
    || (event.pointerType !== 'mouse' || shell.classList.contains('story-rf-shell')
      ? hit.closest('.rf-node')?.querySelector('.rf-handle-target') : null);
  return handle?.dataset.nodeId === sourceId ? null : handle;
}

export const normalizeWorkflowEdgeLabel = value => typeof value === 'string'
  ? Array.from(value.trim()).slice(0, MAX_WORKFLOW_EDGE_LABEL).join('') : '';

export function workflowGridPosition({ depth, row }) {
  return { x: 36 + depth * 286, y: 36 + row * 138 };
}

export function layoutWorkflowNodes(nodes, edges = []) {
  const byId = new Map(nodes.map(node => [node.id, {
    node, incoming: new Set(), outgoing: new Set(), depth: 0, row: 0
  }]));
  for (const { source, target } of edges) {
    const from = byId.get(source);
    const to = byId.get(target);
    if (!from || !to || from === to) continue;
    from.outgoing.add(to);
    to.incoming.add(from);
  }

  const items = [...byId.values()];
  for (const item of items) item.pending = item.incoming.size;
  const ready = items.filter(item => !item.pending);
  let next = 0;
  function placeReady() {
    while (next < ready.length) {
      const item = ready[next++];
      item.placed = true;
      for (const child of item.outgoing) {
        if (child.placed) continue;
        child.depth = Math.max(child.depth, item.depth + 1);
        child.parent ??= item;
        if (--child.pending === 0) ready.push(child);
      }
    }
  }
  placeReady();
  // Old imported graphs can contain cycles. Lay out their nodes once, with the
  // feedback connections still visible and available to disconnect.
  for (const item of items) {
    if (item.placed) continue;
    ready.push(item);
    placeReady();
  }

  const seen = new Set();
  let row = 0;
  for (const item of ready) {
    if (seen.has(item)) continue;
    const component = [item];
    seen.add(item);
    for (const member of component) {
      for (const neighbor of [...member.incoming, ...member.outgoing]) {
        if (seen.has(neighbor)) continue;
        seen.add(neighbor);
        component.push(neighbor);
      }
    }
    const stack = component.filter(member => !member.parent).reverse();
    while (stack.length) {
      const member = stack.pop();
      member.row = row;
      const branches = [...member.outgoing].filter(child => child.parent === member);
      // Keep the first continuation on the same lane, like the story timeline.
      if (branches.length) stack.push(...branches.reverse());
      else row++;
    }
  }
  return items.map(({ node, depth, row }) => ({ id: node.id, node, depth, row }));
}

export function arrangeWorkflowNodes(workflow) {
  if (!workflow?.nodes?.length) return workflow;
  for (const item of layoutWorkflowNodes(workflow.nodes, workflow.edges)) {
    Object.assign(item.node, workflowGridPosition(item));
  }
  return workflow;
}

export function fitWorkflowViewport(nodes, width, height) {
  const minX = Math.min(...nodes.map(node => node.x));
  const minY = Math.min(...nodes.map(node => node.y));
  const spanX = Math.max(...nodes.map(node => node.x)) + WORKFLOW_NODE_WIDTH - minX;
  const spanY = Math.max(...nodes.map(node => node.y)) + WORKFLOW_NODE_HEIGHT - minY;
  const padX = Math.min(50, width * 0.08);
  const padY = Math.min(90, height * 0.22);
  const fit = Math.min((width - padX * 2) / spanX, (height - padY * 2) / spanY);
  const zoom = Math.min(1.25, Math.max(MIN_WORKFLOW_ZOOM, Math.floor(fit * 1000) / 1000));
  return {
    x: Math.round((width - spanX * zoom) / 2 - minX * zoom),
    y: Math.round((height - spanY * zoom) / 2 - minY * zoom),
    zoom
  };
}

export function workflowDragEdges(workflow, canvas, nodeId) {
  const connected = workflow.edges.filter(edge => edge.source === nodeId || edge.target === nodeId);
  const nodes = new Map(workflow.nodes.map(node => [node.id, node]));
  return connected.map(edge => ({
    source: nodes.get(edge.source),
    target: nodes.get(edge.target),
    group: canvas.querySelector(`.rf-edge-group[data-edge-id="${CSS.escape(edge.id)}"]`)
  })).filter(edge => edge.source && edge.target && edge.group);
}
