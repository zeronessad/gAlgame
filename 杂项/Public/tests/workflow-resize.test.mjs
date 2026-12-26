import test from 'node:test';
import assert from 'node:assert/strict';
import { observeTouchCanvas, mountWorkflowTouch } from '../src/workflow-touch.js';

test('touch canvas follows rotation until manual viewport changes', t => {
  let resize, fits = 0, dragging = false;
  const shell = {};
  const vp = { x: 0, y: 0, zoom: 1 };
  for (const key of ['matchMedia', 'ResizeObserver']) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else delete globalThis[key];
    });
  }
  globalThis.matchMedia = () => ({ matches: true });
  globalThis.ResizeObserver = class {
    constructor(callback) {
      resize = (width = 600, height = 400) => callback([{ target: shell, contentRect: { width, height } }]);
    }
    observe() {}
    disconnect() {}
  };
  const observer = observeTouchCanvas(() => vp, () => { vp.x = ++fits; }, () => dragging);
  observer.watch(shell);
  resize();
  resize();
  assert.equal(fits, 2);
  dragging = true;
  resize();
  assert.equal(fits, 2);
  dragging = false;
  vp.zoom = 0.8;
  resize();
  assert.equal(fits, 2);
  resize(597, 400);
  assert.equal(fits, 2);
  resize(360, 640);
  assert.equal(fits, 3);
  assert.equal(vp.canvasWidth, 360);
  assert.equal(vp.canvasHeight, 640);
  observer.touching(true);
  resize(810,420);
  resize(900,450);
  observer.flush();
  assert.equal(fits, 3);
  dragging = true;
  observer.touching(false);
  assert.equal(fits, 3);
  dragging = false;
  observer.flush();
  assert.equal(fits, 4);
  assert.equal(vp.canvasWidth, 900);
  assert.equal(vp.canvasHeight, 450);
  observer.flush();
  assert.equal(fits, 4);
  observer.touching(true);
  resize(360,640);
  observer.disconnect();
  observer.touching(false);
  resize();
  assert.equal(fits, 4);
});

test('a delayed WebView click on a newly drawn disconnect icon belongs to the original tap', async t => {
  const events = new Map();
  let time = 10;
  const element = { isConnected: true, contains: () => true };
  const target = (edge = false) => ({
    isConnected: true,
    closest(selector) {
      if (selector === '.rf-canvas-shell') return element;
      if (selector.includes('.rf-edge-del')) return edge ? null : this;
      return selector.includes('.rf-edge-hit') && edge ? this : null;
    }
  });
  const disconnect = target(), hit = target(true);
  const api = {
    window: { addEventListener(type, fn) { events.set(type, fn); } },
    document: { addEventListener() {} },
    MouseEvent: class { constructor(type) { this.type = type; } },
    performance: {now: () => time},
    cancelAnimationFrame() {}
  };
  for (const [key, value] of Object.entries(api)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else delete globalThis[key];
    });
    Object.defineProperty(globalThis, key, {configurable:true, value});
  }
  const destroy = mountWorkflowTouch(element, {});
  let selects = 0;
  hit.dispatchEvent = event => {
    assert.equal(event.type, 'click');
    selects++;
    // Rendering the inspector can take focus away from another control.
    events.get('blur')({target: {nodeName:'BUTTON'}});
  };
  const pointer = (type, target, pointerType='touch') => events.get(type)({
    type, target, pointerType, isPrimary:true, pointerId:2, clientX:78, clientY:62
  });
  const clickBlocked = (detail=1) => {
    let blocked = false;
    events.get('click')({
      target:disconnect, isTrusted:true, detail, clientX:78, clientY:62,
      preventDefault() {}, stopImmediatePropagation() { blocked = true; }
    });
    return blocked;
  };
  for (const next of ['touch', 'mouse']) {
    pointer('pointerdown',hit);
    pointer('pointerup',hit);
    await new Promise(resolve => setTimeout(resolve, 5));
    time += 1200;
    assert.equal(clickBlocked(0), false, 'keyboard or accessibility activation');
    assert.equal(clickBlocked(), true, 'delayed pointer click must not delete the edge');
    pointer('pointerdown',disconnect,next);
    pointer('pointerup',disconnect,next);
    assert.equal(clickBlocked(), false, 'an explicit second press can disconnect');
  }
  assert.equal(selects, 2);
  destroy();
});
