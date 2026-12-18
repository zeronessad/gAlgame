import test from 'node:test';
import assert from 'node:assert/strict';
import { observeTouchCanvas } from '../src/workflow-touch.js';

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
  observer.disconnect();
  resize();
  assert.equal(fits, 3);
});
