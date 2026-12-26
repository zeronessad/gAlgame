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
  if (!globalThis.ResizeObserver || (!globalThis.AndroidBridge && !globalThis.matchMedia?.('(any-pointer: coarse)').matches)) {
    return { watch() {}, disconnect() {}, touching() {}, flush() {} };
  }
  let shell, pendingBox, touching = false;
  // ResizeObserver can fire just once during rotation. Flush the most recent
  // size after the gesture (including cancel and pause), without polling.
  const flush = () => {
    if (!shell || !pendingBox || touching || busy()) return;
    const box = pendingBox;
    pendingBox = null;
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
  };
  const observer = new ResizeObserver(entries => {
    const box = entries.find(entry => entry.target === shell)?.contentRect;
    pendingBox = box?.width && box.height ? box : null;
    flush();
  });
  return {
    flush,
    touching(active) {
      touching = active;
      if (!active) flush();
    },
    watch(target, initiallyFitted = false) {
      observer.disconnect();
      pendingBox = null;
      touching = false;
      if (initiallyFitted && read()) fittedViews.set(read(), { ...read() });
      shell = target;
      if (shell) observer.observe(shell);
    },
    disconnect() { observer.disconnect(); shell = pendingBox = null; }
  };
}

function edgeNearPoint(shell, point) {
  return document.elementsFromPoint(point.x, point.y)
    .find(element => shell.contains(element) && element.matches('.rf-edge-hit, .rf-edge-label'));
}

export function mountWorkflowTouch(container, { viewport, minZoom, render, commit, cancelDrag, autoFit, touching }) {
  const listeners = new AbortController();
  const options = { capture: true, signal: listeners.signal };
  const contacts = new Map();
  let shell;
  // A view gesture owns its contacts through 1 -> 2 -> 1 transitions. A
  // surviving finger must not re-trigger the original node, edge or tool.
  let gesture;
  let handledShell;
  let frame = 0;
  const controls = '.rf-floating-palette, .rf-controls, .rf-edge-del, .tree-quick-add';
  const point = event => ({ x: event.clientX, y: event.clientY });
  const stop = event => { event.preventDefault(); event.stopImmediatePropagation(); };
  const capture = id => {
    try { shell.setPointerCapture(id); } catch {}
  };

  const measure = () => {
    const [a, b] = contacts.values();
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, span: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
  };
  const update = () => {
    frame = 0;
    if (!gesture || !shell?.isConnected) return;
    const view = viewport();
    if (!view) return;
    if (contacts.size === 2) {
      const current = measure();
      const zoom = Math.max(minZoom, Math.min(1.8, gesture.zoom * current.span / gesture.span));
      view.zoom = zoom;
      view.x = current.x - gesture.left - gesture.worldX * zoom;
      view.y = current.y - gesture.top - gesture.worldY * zoom;
    } else {
      const contact = contacts.values().next().value;
      view.x = gesture.x + contact.x;
      view.y = gesture.y + contact.y;
    }
    render();
  };
  const panFrom = (origin, id) => {
    const view = viewport();
    if (!view) return;
    gesture = { x: view.x - origin.x, y: view.y - origin.y };
    capture(id);
  };
  const reset = () => {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    const changed = gesture && shell?.isConnected;
    contacts.clear();
    gesture = shell = null;
    touching?.(false);
    autoFit?.touching(false);
    if (changed) commit();
  };
  window.addEventListener('pointerdown', event => {
    handledShell = null;
    if (event.pointerType !== 'touch') return;
    if (shell && (!shell.isConnected || event.isPrimary)) reset();
    const canvas = event.target.closest?.('.rf-canvas-shell');
    if (!canvas || !container.contains(canvas) || (shell && canvas !== shell)) return;
    if (contacts.size === 2) return stop(event);
    shell = canvas;
    touching?.(true);
    autoFit?.touching(true);
    const start = point(event);
    // The palette can cover much of a phone canvas. Leave taps to its
    // buttons, but count both contacts when a pinch crosses the toolbar.
    const onControl = event.target.closest(controls);
    const edge = !onControl && event.target.closest('.rf-edge-hit, .rf-edge-label');
    contacts.set(event.pointerId, { ...start, start, edge, allowEdge: !onControl && !event.target.closest('.rf-node') });
    if (contacts.size < 2) return;
    stop(event);
    cancelDrag(contacts.keys().next().value);
    const view = viewport();
    if (!view) return;
    const rect = shell.getBoundingClientRect();
    const { x, y, span } = measure();
    gesture = { span, zoom: view.zoom, left: rect.left, top: rect.top,
      worldX: (x - rect.left - view.x) / view.zoom, worldY: (y - rect.top - view.y) / view.zoom };
    capture(event.pointerId);
  }, options);
  const track = (contact, event) => {
    contact.x = event.clientX;
    contact.y = event.clientY;
    if (!contact.moved && Math.hypot(contact.x - contact.start.x, contact.y - contact.start.y) > 4) {
      contact.moved = true;
      // The generous hit strip on a connector should help taps, not
      // swallow swipes. Start at the original point, without a jump.
      if (!gesture && contact.edge) panFrom(contact.start, event.pointerId);
    }
  };
  window.addEventListener('pointermove', event => {
    const contact = contacts.get(event.pointerId);
    if (!contact) return;
    track(contact, event);
    if (!gesture) return;
    stop(event);
    if (contacts.size === 1) update();
    else if (!frame) frame = requestAnimationFrame(update);
  }, options);
  const end = event => {
    const contact = contacts.get(event.pointerId);
    if (!contact) return;
    if (event.type === 'pointerup') track(contact, event);
    if (gesture) {
      stop(event);
      // WebView may deliver the last coordinate only on pointerup.
      if (frame) cancelAnimationFrame(frame);
      if (frame || event.type === 'pointerup') update();
      handledShell = shell;
    } else if (event.type === 'pointerup' && !contact.moved && contact.allowEdge) {
      const edge = contact.edge || edgeNearPoint(shell, point(event));
      if (edge) {
        handledShell = shell;
        // A tap that landed just outside the hit strip may have started
        // a blank pan. Release it before selecting the connector.
        cancelDrag?.(event.pointerId);
        if (edge.isConnected) edge.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      }
    }
    contacts.delete(event.pointerId);
    if (!contacts.size || event.type === 'pointercancel') reset();
    else if (gesture) {
      const [id, remaining] = contacts.entries().next().value;
      panFrom(remaining, id);
    }
  };
  window.addEventListener('pointerup', end, options);
  window.addEventListener('pointercancel', end, options);
  // A WebView may background without delivering the final pointerup or blur.
  const pause = () => {
    if (contacts.size) cancelDrag(contacts.keys().next().value);
    handledShell = null;
    reset();
  };
  // Focusing the inspector can blur a button inside the page. Only leaving
  // the window should cancel a gesture or release its compatibility click.
  window.addEventListener('blur', event => { if (event.target === window) pause(); }, options);
  document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); }, options);
  window.addEventListener('click', event => {
    // WebView can deliver a click long after pointerup. By then selecting
    // the edge may have put the disconnect button under the same finger.
    // Consume that gesture's click until a new press, regardless of render
    // time. Explicit clicks dispatched here and keyboard actions still pass.
    if (!handledShell || !event.isTrusted || !event.detail || !handledShell.contains(event.target)) return;
    handledShell = null;
    stop(event);
  }, options);
  return () => { listeners.abort(); cancelAnimationFrame(frame); };
}
