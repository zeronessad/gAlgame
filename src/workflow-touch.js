function edgeNearPoint(shell, point) {
  let best;
  let distance = 13;
  for (const path of shell.querySelectorAll('.rf-edge-hit')) {
    const box = path.getBoundingClientRect();
    if (point.x < box.left - distance || point.x > box.right + distance ||
        point.y < box.top - distance || point.y > box.bottom + distance) continue;
    const matrix = path.getScreenCTM();
    if (!matrix) continue;
    const length = path.getTotalLength();
    const scale = Math.hypot(matrix.a, matrix.b);
    const steps = Math.max(2, Math.min(160, Math.ceil(length * scale / 8)));
    for (let index = 0; index <= steps; index++) {
      const local = path.getPointAtLength(length * index / steps);
      const screen = new DOMPoint(local.x, local.y).matrixTransform(matrix);
      const gap = Math.hypot(screen.x - point.x, screen.y - point.y);
      if (gap < distance) { distance = gap; best = path; }
    }
  }
  return best;
}

export function mountWorkflowTouch(container, { viewport, minZoom, render, commit, cancelDrag }) {
  const listeners = new AbortController();
  const options = { capture: true, signal: listeners.signal };
  const contacts = new Map();
  let shell;
  let pinch;
  let edgeTap;
  let frame = 0;
  const controls = '.rf-floating-palette, .rf-controls, .rf-edge-del, .tree-quick-add';
  const point = event => ({ x: event.clientX, y: event.clientY });
  const stop = event => { event.preventDefault(); event.stopImmediatePropagation(); };

  const measure = () => {
    const [a, b] = contacts.values();
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, span: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
  };
  const update = () => {
    frame = 0;
    if (contacts.size < 2 || !shell?.isConnected) return;
    const current = measure();
    const view = viewport();
    if (!view) return;
    const zoom = Math.max(minZoom, Math.min(1.8, pinch.zoom * current.span / pinch.span));
    view.zoom = zoom;
    view.x = current.x - pinch.left - pinch.worldX * zoom;
    view.y = current.y - pinch.top - pinch.worldY * zoom;
    render();
  };
  window.addEventListener('pointerdown', event => {
    if (event.pointerType !== 'touch') return;
    const canvas = event.target.closest('.rf-canvas-shell');
    if (canvas && container.contains(canvas)) edgeTap = null;
    if (!canvas || !container.contains(canvas) || event.target.closest(controls) || (shell && canvas !== shell)) return;
    if (contacts.size === 2) return stop(event);
    shell = canvas;
    const start = point(event);
    const edge = event.target.closest('.rf-edge-hit, .rf-edge-label');
    contacts.set(event.pointerId, { ...start, start, edge, allowEdge: !event.target.closest('.rf-node') });
    if (contacts.size < 2) return;
    stop(event);
    cancelDrag(contacts.keys().next().value);
    const view = viewport();
    if (!view) return;
    const rect = shell.getBoundingClientRect();
    const { x, y, span } = measure();
    pinch = { span, zoom: view.zoom, left: rect.left, top: rect.top,
      worldX: (x - rect.left - view.x) / view.zoom, worldY: (y - rect.top - view.y) / view.zoom };
    try { shell.setPointerCapture(event.pointerId); } catch {}
  }, options);
  window.addEventListener('pointermove', event => {
    const contact = contacts.get(event.pointerId);
    if (!contact) return;
    Object.assign(contact, point(event));
    if (Math.hypot(contact.x - contact.start.x, contact.y - contact.start.y) > 8) contact.moved = true;
    if (!pinch) return;
    stop(event);
    if (!frame && contacts.size === 2) frame = requestAnimationFrame(update);
  }, options);
  const end = event => {
    const contact = contacts.get(event.pointerId);
    if (!contact) return;
    if (pinch) {
      stop(event);
      if (frame) { cancelAnimationFrame(frame); update(); }
    } else if (event.type === 'pointerup' && !contact.moved && contact.allowEdge &&
      Math.hypot(event.clientX - contact.start.x, event.clientY - contact.start.y) <= 8) {
      const edge = contact.edge || edgeNearPoint(shell, point(event));
      if (edge) {
        edgeTap = { shell, ...point(event), until: performance.now() + 400 };
        setTimeout(() => {
          if (!listeners.signal.aborted && edge.isConnected) edge.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        }, 0);
      }
    }
    contacts.delete(event.pointerId);
    if (contacts.size) return;
    if (pinch && shell?.isConnected) commit();
    pinch = null;
    shell = null;
  };
  window.addEventListener('pointerup', end, options);
  window.addEventListener('pointercancel', end, options);
  window.addEventListener('click', event => {
    if (!edgeTap || !event.isTrusted || !edgeTap.shell.contains(event.target)) return;
    const matches = performance.now() <= edgeTap.until &&
      Math.hypot(event.clientX - edgeTap.x, event.clientY - edgeTap.y) <= 14;
    edgeTap = null;
    if (matches) stop(event);
  }, options);
  return () => { listeners.abort(); cancelAnimationFrame(frame); };
}
