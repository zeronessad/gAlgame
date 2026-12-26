import { poseExpression } from './live-parameters.js';

// One model per visible actor. Loading is serialized to bound peak texture
// decode memory on tablets. Reuse the context between lines and DOM patches.
let loading = Promise.resolve();
// A 24 Hz threshold against a 60 Hz WebView skipped two out of three
// callbacks. Run the visible scene on the display clock, capped at 60 Hz.
const frameInterval = 1000 / 60;
const activePlayers = new Set();
let background = false;

// A native pause can arrive before the document's visibility changes.
export function setLiveBackground(hidden) {
  background = Boolean(hidden);
  for (const update of activePlayers) update();
}
export function createLivePlayers(readModel, reportError) {
  const players = new Map();
  let frame = 0;
  function wake() {
    if (!frame && !background && !document.hidden && players.size) frame = requestAnimationFrame(tick);
  }
  function visibility() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    for (const p of players.values()) p.previous = 0;
    wake();
  }
  function tick(now) {
    frame = 0;
    let active = false;
    const dialog = document.querySelector('dialog[open]');
    for (const p of players.values()) {
      if (!p.host.isConnected) { release(p); continue; }
      if (!p.scene || !p.visible || document.hidden || dialog && !dialog.contains(p.host)) {
        p.previous = 0;
        continue;
      }
      active = true;
      const elapsed = now - p.previous;
      if (p.previous && elapsed + 0.5 < frameInterval) continue;
      try {
        p.scene.draw(p.previous ? Math.min(elapsed/1000, .1) : 0);
        p.previous = now;
      } catch (error) { fail(p, error); }
    }
    if (active) wake();
  }
  const viewport = new IntersectionObserver(entries => {
    for (const entry of entries) for (const p of players.values()) {
      if (p.host === entry.target) p.visible = entry.isIntersecting;
    }
    wake();
  });
  function release(p) {
    if (p.controller.signal.aborted) return;
    p.controller.abort();
    players.delete(p.key);
    viewport.unobserve(p.host);
    p.host.classList.remove('live-ready');
    p.scene?.canvas.remove();
    p.scene?.dispose();
    p.scene = null;
    if (!players.size) {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      activePlayers.delete(visibility);
      document.removeEventListener('close', wake, true);
    }
  }
  function fail(p, error) {
    if (p.controller.signal.aborted) return;
    release(p);
    reportError(error);
  }
  function attach(p) {
    p.host.append(p.scene.canvas);
    p.host.classList.add('live-ready');
    wake();
  }
  async function requestMotion(p, index, loop) {
    const clip = p.clips[index];
    const gesture = loop ? p.cue.defaultGesture : p.cue.gesture;
    if (!clip?.File && !gesture) { p.scene.runtime.stopMotions(); return; }
    const opts = {loop, sound:false, priority:3, fadeIn:.15, fadeOut:.22};
    const play = gesture ? await p.scene.startGesture(gesture,opts) :
      await p.scene.runtime.startMotion(clip.group,clip.index,opts);
    if (!play || loop) return;
    const key = p.motionKey;
    play.ended.then(result => {
      if (p.controller.signal.aborted || result.reason !== 'finished' || p.motionKey !== key) return;
      requestMotion(p, p.cue.idle, true).catch(error => fail(p,error));
    });
  }
  async function apply(p) {
    if (!p.scene || p.applying) return;
    p.applying = true;
    const {signal} = p.controller;
    try {
      // Only the newest cue is painted when several lines arrive during IO.
      do {
        const cue = p.cue;
        const looping = cue.motion === cue.idle;
        const motionKey = looping ? 'idle:' + cue.idle : cue.motion + ':' + cue.event;
        // A speaker change can retain the same pose. Don't replay the
        // outgoing actor's one-shot gesture while someone else is talking.
        const retained = cue.event === 'inactive' && p.motion === cue.motion && !looping;
        if (!retained && p.motionKey !== motionKey) {
          p.motion = cue.motion;
          p.motionKey = motionKey;
          await requestMotion(p, cue.motion, looping);
          if (signal.aborted) return;
        }
        const poseKey = cue.pose ? JSON.stringify(cue.pose) : '';
        if (p.expression !== cue.expression || p.poseKey !== poseKey) {
          p.poseKey = poseKey;
          const expression = p.clips[cue.expression]?.expression;
          if (cue.pose) p.scene.runtime.playExpression(poseExpression(p.scene.runtime.parameters,cue.pose));
          else if (expression) await p.scene.runtime.setExpression(expression, {fadeIn:.18,fadeOut:.2});
          else p.scene.runtime.clearExpression({fadeOut:.18});
          if (signal.aborted) return;
          p.expression = cue.expression;
        }
        if (cue !== p.cue) continue;
        const canvas = p.scene.canvas;
        canvas.dataset.expression = cue.expression;
        canvas.dataset.motion = cue.motion;
        if (canvas.parentElement !== p.host) {
          p.scene.draw(0);
          attach(p);
        }
        break;
      } while (!signal.aborted);
    } catch (error) { fail(p,error); }
    finally { p.applying = false; }
  }
  function start(key, host, cue) {
    const controller = new AbortController(), {signal} = controller;
    const p = {key, host, cue, controller, visible:true, previous:0};
    players.set(key,p);
    viewport.observe(host);
    activePlayers.add(visibility);
    document.addEventListener('close', wake, true);
    loading = loading.then(async () => {
      if (signal.aborted) return;
      const {loadArchivedPortrait, createLiveScene} = await import('./live-portrait.js');
      const blob = await readModel(cue.id);
      signal.throwIfAborted();
      const {live,clips} = await loadArchivedPortrait(blob,signal);
      const maxEdge = cue.preview ? 480 : document.documentElement.classList.contains('native-android') ? 640 : 960;
      const scene = await createLiveScene(live, {signal,maxEdge});
      if (signal.aborted) { scene.dispose(); return; }
      p.scene = scene;
      p.clips = clips;
      scene.canvas.className = 'live-model-canvas stage-portrait-img';
      scene.canvas.setAttribute('aria-hidden','true');
      scene.canvas.addEventListener('webglcontextlost', () => fail(p,new Error('图形设备暂不可用')), {signal});
      await apply(p);
    }).catch(error => fail(p,error));
  }
  function sync(requests) {
    const wanted = new Map(requests.map(r => [r.key,r]));
    for (const p of players.values()) {
      if (p.cue.id !== wanted.get(p.key)?.cue.id) release(p);
    }
    for (const [key,{host,cue}] of wanted) {
      const p = players.get(key);
      if (!p) { start(key,host,cue); continue; }
      p.cue = cue;
      if (p.host !== host) {
        viewport.unobserve(p.host);
        p.host.classList.remove('live-ready');
        p.host = host;
        viewport.observe(host);
        if (p.scene?.canvas.isConnected || p.scene?.canvas.parentElement) attach(p);
      }
      apply(p);
    }
    wake();
  }
  return {sync, clear:() => sync([])};
}
