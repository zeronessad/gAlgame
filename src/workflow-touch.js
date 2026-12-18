function hasVisibleNodes(shell) {
  const rect = shell.getBoundingClientRect?.();
  const nodes = shell.querySelectorAll?.('.rf-node');
  if (!rect || !nodes?.length) return true;
  // One visible node in a multi-node graph can still leave every link
  // outside the canvas. Check the endpoints once when restoring a legacy view.
  let needed = Math.min(nodes.length, 2);
  for (const node of nodes) {
    const r = node.getBoundingClientRect();
    const x = r.x + r.width / 2, y = r.y + r.height / 2;
    if (x > rect.left && x < rect.right && y > rect.top && y < rect.bottom && --needed === 0) return true;
  }
  return false;
}

// A saved pan is relative to the old canvas. Keep a manual view within the
// same window size, but do not strand its nodes after rotating or resizing.
// This metadata rides along with the next edit; a resize never emits a save.
const fittedViews = new WeakMap();
export function observeTouchCanvas(read, fit, busy) {
  if (!globalThis.ResizeObserver || !globalThis.matchMedia?.('(pointer: coarse)').matches) {
    return { watch() {}, disconnect() {} };
  }
  let shell;
  const observer = new ResizeObserver(entries => {
    const box = entries.find(entry => entry.target === shell)?.contentRect;
    if (!box?.width || !box.height || busy()) return;
    const vp = read();
    if (!vp) return;
    const initial = vp.x === 0 && vp.y === 0 && vp.zoom === 1;
    const last = fittedViews.get(vp);
    const width = Math.round(box.width), height = Math.round(box.height);
    const auto = last && vp.x === last.x && vp.y === last.y && vp.zoom === last.zoom;
    const known = vp.canvasWidth > 0 && vp.canvasHeight > 0;
    const resized = known && (Math.abs(width - vp.canvasWidth) > Math.max(20, width * .08) ||
      Math.abs(height - vp.canvasHeight) > Math.max(20, height * .12));
    if (!initial && !auto && !resized) {
      if (known) return;
      if (hasVisibleNodes(shell)) {
        Object.assign(vp, { canvasWidth: width, canvasHeight: height });
        return;
      }
    }
    fit();
    const next = read();
    if (!next) return;
    Object.assign(next, { canvasWidth: width, canvasHeight: height });
    fittedViews.set(next, { ...next });
  });
  return {
    watch(target, initiallyFitted = false) {
      observer.disconnect();
      if (initiallyFitted && read()) fittedViews.set(read(), { ...read() });
      shell = target;
      if (shell) observer.observe(shell);
    },
    disconnect() { observer.disconnect(); shell = null; }
  };
}

function edgeNearPoint(shell, point) {
  return document.elementsFromPoint(point.x, point.y)
    .find(element => shell.contains(element) && element.matches('.rf-edge-hit, .rf-edge-label'));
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
