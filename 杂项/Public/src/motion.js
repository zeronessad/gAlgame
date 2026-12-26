const reducedMotion = typeof matchMedia === 'function'
  ? matchMedia('(prefers-reduced-motion: reduce)')
  : { matches: false, addEventListener() {} };
const ease = 'cubic-bezier(0.22, 0.72, 0.26, 1)';
const dissolve = 'cubic-bezier(0.4, 0, 0.2, 1)';
const animations = new WeakMap();
const pendingImages = new WeakMap();
const pendingCasts = new WeakMap();
const renderedCasts = new WeakMap();
const activeAnimations = new Set();
const animateStageLayers = !globalThis.AndroidBridge;

reducedMotion.addEventListener('change', () => {
  if (reducedMotion.matches) {
    for (const animation of activeAnimations) animation.cancel();
  }
});

export function motionEnabled() {
  return !reducedMotion.matches;
}

export function animateElement(element, frames, duration, easing = ease) {
  if (!element) return null;
  animations.get(element)?.cancel();
  if (!element.animate || !motionEnabled()) return null;
  const animation = element.animate(frames, { duration, easing });
  animations.set(element, animation);
  activeAnimations.add(animation);
  animation.finished.then(clear, clear);
  function clear() {
    activeAnimations.delete(animation);
    if (animations.get(element) === animation) animations.delete(element);
  }
  return animation;
}

// On a dense tablet a grid-width transition relayouts the stage, the canvas
// and every card on every frame. Lay out once, then animate the two bounds.
// The top-right controls and the rail's hit targets stay anchored.
let railMotion;
export function toggleRail(root, update) {
  const rail = root.querySelector('.sidebar');
  const title = root.querySelector('.topbar-left');
  const main = root.querySelector('.main-content');
  if (!motionEnabled() || !rail?.animate || !main || !title ||
      getComputedStyle(rail).position !== 'sticky') {
    update();
    return;
  }
  // Read the current animated bounds before toggling. Both target widths
  // come from the grid, so the click needn't force a second layout pass.
  const style = getComputedStyle(root);
  const expanded = parseFloat(style.getPropertyValue('--sidebar-expanded'));
  const collapsed = parseFloat(style.getPropertyValue('--sidebar-rail'));
  const target = root.classList.contains('sidebar-collapsed') ? expanded : collapsed;
  const previous = main.getBoundingClientRect();
  const nextX = root.getBoundingClientRect().left + target;
  const nextWidth = previous.right - nextX;
  if (!(expanded > collapsed && nextWidth > 0)) {
    update();
    return;
  }
  const dx = previous.x - nextX;
  const end = expanded - target;
  const start = Math.max(0, end - dx);
  railMotion?.forEach(animation => animation?.cancel());
  root.classList.add('rail-shifting');
  update();
  const shift = x => `translate3d(${x}px, 0, 0)`;
  const mask = n => `inset(0px ${n}px 0px 0px)`;
  const duration = 330;
  const current = railMotion = [
    animateElement(rail, [{ clipPath: mask(start) }, { clipPath: mask(end) }], duration),
    animateElement(title, [{ transform: shift(dx) }, { transform: shift(0) }], duration),
    animateElement(main, [
      { transformOrigin: '0 0', transform: shift(dx) + ' scaleX(' + (previous.width / nextWidth) + ')' },
      { transformOrigin: '0 0', transform: shift(0) }
    ], duration)
  ];
  settle(current[0], () => {
    if (current === railMotion) {
      root.classList.remove('rail-shifting');
      railMotion = null;
    }
  });
}

export function revealPage(element) {
  if (!motionEnabled()) return;
  // Keep the title and scrolling surface anchored. Fade only the compact header
  // so a long page never needs to be composited into a full-screen texture.
  const heading = element?.querySelector('.page-heading, .story-heading');
  if (heading) animateElement(heading, [{ opacity: 0.78 }, { opacity: 1 }], 300);
}

export function revealContent(element) {
  animateElement(element, [{ opacity: 0.84 }, { opacity: 1 }], 260);
}

function settle(animation, callback) {
  if (animation) animation.finished.then(callback, callback);
  else callback();
}

export async function imageReady(image) {
  if (image.complete) return image.naturalWidth > 0;
  if (image.decode) {
    try { await image.decode(); return true; }
    catch { return image.complete && image.naturalWidth > 0; }
  }
  return new Promise(resolve => {
    image.addEventListener('load', () => resolve(true), { once: true });
    image.addEventListener('error', () => resolve(false), { once: true });
  });
}

function retainImage(host, src, install, onError) {
  const previous = pendingImages.get(host);
  if (previous?.src === src) return;
  const request = { src };
  pendingImages.set(host, request);
  return async (image) => {
    const ready = !image || await imageReady(image);
    if (pendingImages.get(host) !== request || !host.isConnected) return;
    pendingImages.delete(host);
    if (ready) install();
    else onError?.();
  };
}

export function computeStageAspectRatio(naturalWidth, naturalHeight) {
  if (!naturalWidth || !naturalHeight || !Number.isFinite(naturalWidth) || !Number.isFinite(naturalHeight)) return null;
  return Number(Math.min(2.4, Math.max(0.75, naturalWidth / naturalHeight)).toFixed(6));
}

export function syncStageBackgroundAspect(stage, bgEl = null) {
  if (!stage) return;
  const img = bgEl || stage.querySelector('.stage-background:not([data-leaving])');
  if (!img || img.tagName !== 'IMG') {
    stage.style?.removeProperty('--stage-bg-aspect');
    return;
  }
  const apply = () => {
    if (stage.isConnected === false || img.dataset?.leaving !== undefined) return;
    const ratio = computeStageAspectRatio(img.naturalWidth, img.naturalHeight);
    if (ratio && stage.style.getPropertyValue?.('--stage-bg-aspect') !== String(ratio)) {
      stage.style.setProperty('--stage-bg-aspect', String(ratio));
    }
  };
  if (img.complete && img.naturalWidth > 0) apply();
  else img.addEventListener?.('load', apply, { once: true });
}

export function updateStageBackground(stage, src, alt) {
  const canvas = stage.querySelector('.stage-canvas') || stage;
  const current = canvas.querySelector('.stage-background:not([data-leaving])');
  const currentSrc = current?.getAttribute('src') || '';
  if (currentSrc === src) {
    if (pendingImages.get(stage)?.src !== src) pendingImages.delete(stage);
    if (current?.tagName === 'IMG' && current.alt !== alt) current.alt = alt;
    syncStageBackgroundAspect(stage, current);
    return;
  }
  const incoming = document.createElement(src ? 'img' : 'div');
  incoming.className = 'stage-background';
  if (src) {
    incoming.alt = alt;
    incoming.src = src;
  } else {
    incoming.classList.add('stage-background-empty');
    incoming.setAttribute('aria-hidden', 'true');
  }
  const ready = retainImage(stage, src, () => {
    if (current) {
      for (const prior of canvas.querySelectorAll('.stage-background[data-leaving]')) prior.remove();
      current.dataset.leaving = '';
      current.setAttribute('aria-hidden', 'true');
      current.after(incoming);
    } else canvas.prepend(incoming);
    syncStageBackgroundAspect(stage, src ? incoming : null);
    const animation = animateStageLayers ? animateElement(incoming, [{ opacity: 0 }, { opacity: 1 }], 480, dissolve) : null;
    settle(animation, () => current?.remove());
  });
  ready?.(src ? incoming : null);
}

export async function updateStageCast(stage, html) {
  if (renderedCasts.get(stage) === html || pendingCasts.get(stage)?.html === html) return;
  const template = document.createElement('template');
  template.innerHTML = html.trim();
  const incoming = template.content.firstElementChild;
  const canvas = stage.querySelector('.stage-canvas') || stage;
  const current = canvas.querySelector('.stage-cast:not([data-leaving])');
  if (!incoming && !current) {
    pendingCasts.delete(stage);
    renderedCasts.set(stage, html);
    return;
  }
  const oldActors = [...(current?.children || [])];
  const newActors = [...(incoming?.children || [])];

  const syncExistingActor = (actor, next) => {
    // The player owns readiness. Updating the speaker class must not
    // reveal the poster while the reused canvas is still drawing.
    const readyModel = actor.classList.contains('live-ready') && next.classList.contains('has-live-model');
    actor.className = next.className + (readyModel ? ' live-ready' : '');
    if (next.hasAttribute('data-position')) actor.dataset.position = next.dataset.position;
    else actor.removeAttribute('data-position');
    const desired = next.firstElementChild;
    const src = desired.getAttribute('src');
    if (actor.firstElementChild.getAttribute('src') === src) {
      pendingImages.delete(actor);
      actor.firstElementChild.alt = desired.alt;
      return;
    }
    const image = new Image();
    image.className = desired.className;
    image.alt = desired.alt;
    image.src = src;
    const ready = retainImage(actor, src, () => {
      actor.firstElementChild.replaceWith(image);
      if (animateStageLayers) animateElement(image, [{ opacity: 0.90 }, { opacity: 1 }], 210);
    }, () => renderedCasts.delete(stage));
    ready?.(image);
  };

  const sameCast = current && incoming && oldActors.length === newActors.length
    && newActors.every((actor, index) => actor.dataset.actor === oldActors[index].dataset.actor);
  if (sameCast) {
    pendingCasts.delete(stage);
    renderedCasts.set(stage, html);
    current.className = incoming.className;
    for (const [index, next] of newActors.entries()) syncExistingActor(oldActors[index], next);
    return;
  }

  // If the cast container stays active and shares actors, patch keyed children in place to prevent full-cast flicker
  if (current && incoming) {
    const oldByKey = new Map(oldActors.map(a => [a.dataset.actor, a]));
    const sharedCount = newActors.filter(a => oldByKey.has(a.dataset.actor)).length;
    if (sharedCount > 0) {
      pendingCasts.delete(stage);
      renderedCasts.set(stage, html);
      current.className = incoming.className;
      const newKeys = new Set(newActors.map(a => a.dataset.actor));
      for (const old of oldActors) {
        if (!newKeys.has(old.dataset.actor)) old.remove();
      }
      for (const next of newActors) {
        const existing = oldByKey.get(next.dataset.actor);
        if (existing) {
          syncExistingActor(existing, next);
          current.appendChild(existing);
        } else {
          const desired = next.firstElementChild;
          // Decode the actual incoming image once. A later expression may
          // already have replaced it when decoding completes.
          desired.decoding = 'async';
          current.appendChild(next);
          imageReady(desired).then(ok => {
            if (!next.isConnected || next.firstElementChild !== desired || renderedCasts.get(stage) !== html) return;
            if (!ok) { renderedCasts.delete(stage); return; }
            if (animateStageLayers) animateElement(next, [{ opacity: 0.68 }, { opacity: 1 }], 250);
          });
        }
      }
      return;
    }
  }

  renderedCasts.delete(stage);
  const request = { html };
  pendingCasts.set(stage, request);
  if (incoming) {
    // Images owned by a template's inert document do not start fetching.
    document.adoptNode(incoming);
    const loaded = await Promise.all(newActors.map(actor => {
      const desired = actor.firstElementChild;
      desired.decoding = 'async';
      return imageReady(desired);
    }));
    if (!stage.isConnected || pendingCasts.get(stage) !== request) return;
    if (loaded.every(Boolean)) renderedCasts.set(stage, html);
  } else {
    renderedCasts.set(stage, html);
  }
  pendingCasts.delete(stage);
  for (const prior of canvas.querySelectorAll('.stage-cast[data-leaving]')) prior.remove();
  if (incoming) {
    if (current) current.after(incoming);
    else {
      const scrim = canvas.querySelector('.stage-scrim');
      if (scrim) scrim.after(incoming);
      else canvas.append(incoming);
    }
    if (animateStageLayers) animateElement(incoming, [{ opacity: 0 }, { opacity: 1 }], 200);
  }
  if (current) {
    current.dataset.leaving = '';
    current.setAttribute('aria-hidden', 'true');
    const exit = animateStageLayers ? animateElement(current, [{ opacity: 1 }, { opacity: 0 }], 160, dissolve) : null;
    settle(exit, () => current.remove());
  }
}
