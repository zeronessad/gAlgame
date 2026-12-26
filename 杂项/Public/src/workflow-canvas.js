import { MIN_WORKFLOW_ZOOM } from './workflow-layout.js';
import { mountWorkflowTouch } from './workflow-touch.js';

// Curved connectors retain the separate timeline lane offsets and midpoint.
export function edgeCurve(x1, y1, x2, y2, lane = 0, timeline = false) {
  const offset = Math.max(timeline ? 46 : 48, Math.min(180, Math.abs(x2 - x1) * (timeline ? 0.5 : 0.52)));
  return {
    d: 'M ' + x1 + ' ' + y1 + ' C ' + (x1 + offset) + ' ' + (y1 + lane) + ', ' +
      (x2 - offset) + ' ' + (y2 + lane) + ', ' + x2 + ' ' + y2,
    mx: (x1 + x2) / 2, my: (y1 + y2) / 2 + lane * 0.75
  };
}

export function paintViewport(vp, layer, grid, readout, minGap = 0) {
  if (!vp || !layer) return;
  layer.style.transform = 'translate3d(' + vp.x + 'px, ' + vp.y + 'px, 0) scale(' + vp.zoom + ')';
  if (grid && !globalThis.AndroidBridge) {
    const gap = Math.max(minGap, 22 * vp.zoom);
    grid.style.backgroundSize = gap + 'px ' + gap + 'px';
    grid.style.backgroundPosition = vp.x + 'px ' + vp.y + 'px';
  }
  const text = Math.round(vp.zoom * 100) + '%';
  if (readout && readout.textContent !== text) readout.textContent = text;
}

export function zoomAt(vp, x, y, factor, minZoom = MIN_WORKFLOW_ZOOM) {
  const zoom = Math.max(minZoom, Math.min(1.8, +(vp.zoom * factor).toFixed(3)));
  if (zoom === vp.zoom) return false;
  const ratio = zoom / vp.zoom;
  vp.x = x - (x - vp.x) * ratio;
  vp.y = y - (y - vp.y) * ratio;
  vp.zoom = zoom;
  return true;
}

// Do not take a full workspace snapshot in the middle of a drag. Include
// gestures on an edge and the remaining finger after a pinch.
const activeCanvases = new Set();
export const canvasGestureActive = () => activeCanvases.size > 0;

// Use screen deltas for both editors. No DOM measurements are needed after
// pointerdown, even for a dense timeline at a fractional scale.
export function dragPosition(drag, event, zoom) {
  const dx = event.clientX - drag.startClientX, dy = event.clientY - drag.startClientY;
  if (!drag.moved && Math.hypot(dx, dy) <= (event.pointerType === 'touch' ? 4 : 2)) return null;
  drag.moved = true;
  const x = drag.origX + dx / zoom, y = drag.origY + dy / zoom;
  return event.pointerType === 'touch' && event.type === 'pointermove'
    ? { x, y } : { x: Math.round(x), y: Math.round(y) };
}

export function mountCanvasInput(container, {
  shell, viewport, drag, down, move, up, cancel, render, commit, autoFit, minZoom = MIN_WORKFLOW_ZOOM
}) {
  const lifetime = new AbortController();
  const options = { signal: lifetime.signal };
  let inTouch = false;
  const touching = active => {
    inTouch = active;
    if (active || drag()) activeCanvases.add(lifetime);
    else activeCanvases.delete(lifetime);
  };
  let pending, moveFrame = 0, wheelFrame = 0, wheelView;
  const flushMove = () => {
    moveFrame = 0;
    const event = pending;
    pending = undefined;
    if (event && event.pointerId === drag()?.pointerId) move(event);
  };
  const stop = (event, finish) => {
    const current = drag();
    if (!current || event.pointerId !== current.pointerId) return;
    if (moveFrame) cancelAnimationFrame(moveFrame);
    // Android can coalesce a short swipe into down/up, or report a final
    // position well beyond the last move. Cancel events can contain (0, 0).
    if (event.type === 'pointerup' && event.pointerType === 'touch' && current.kind !== 'connect') {
      pending = event;
    }
    flushMove();
    finish(event);
    if (!inTouch) activeCanvases.delete(lifetime);
    autoFit?.flush();
  };
  const cancelDrag = pointerId => stop({ pointerId }, cancel);
  const paintWheel = () => {
    wheelFrame = 0;
    if (wheelView !== viewport()) return;
    render();
    commit();
  };
  container.addEventListener('pointerdown', event => {
    const target = shell();
    if (!target?.contains(event.target)) return;
    down(event);
    if (drag()) activeCanvases.add(lifetime);
  }, options);
  window.addEventListener('pointermove', event => {
    const current = drag();
    if (!current || event.pointerId !== current.pointerId) return;
    // WebView already coalesces pointermove. Paint translations immediately;
    // connector hit testing and high-rate mouse input remain frame-batched.
    if (event.pointerType === 'touch' && current.kind !== 'connect') return move(event);
    pending = event;
    if (!moveFrame) moveFrame = requestAnimationFrame(flushMove);
  }, options);
  window.addEventListener('pointerup', e => stop(e, up), options);
  window.addEventListener('pointercancel', e => stop(e, cancel), options);
  window.addEventListener('blur', () => { if (drag()) cancelDrag(drag().pointerId); }, options);
  container.addEventListener('wheel', event => {
    const target = shell();
    if (!target?.contains(event.target) || !event.deltaY || drag()) return;
    const vp = viewport();
    if (!vp) return;
    event.preventDefault();
    const rect = target.getBoundingClientRect();
    if (!zoomAt(vp, event.clientX - rect.left, event.clientY - rect.top,
      event.deltaY < 0 ? 1.08 : 1 / 1.08, minZoom)) return;
    wheelView = vp;
    if (!wheelFrame) wheelFrame = requestAnimationFrame(paintWheel);
  }, { ...options, passive: false });
  const stopTouch = mountWorkflowTouch(container, { viewport, minZoom, render, commit, cancelDrag, autoFit, touching });
  return () => {
    stopTouch();
    activeCanvases.delete(lifetime);
    lifetime.abort();
    cancelAnimationFrame(moveFrame);
    cancelAnimationFrame(wheelFrame);
    pending = undefined;
  };
}
