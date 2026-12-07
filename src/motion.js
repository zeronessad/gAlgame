const reducedMotion = typeof matchMedia === 'function'
  ? matchMedia('(prefers-reduced-motion: reduce)')
  : { matches: false, addEventListener() {} };
const ease = 'cubic-bezier(0.22, 1, 0.36, 1)';
const dissolve = 'cubic-bezier(0.4, 0, 0.2, 1)';
const animations = new WeakMap();
const pendingImages = new WeakMap();
const pendingCasts = new WeakMap();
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

export function revealPage(element) {
  animateElement(element, [
    { opacity: 0.65, transform: 'translateY(5px)' },
    { opacity: 1, transform: 'translateY(0)' }
  ], 300);
}

export function revealContent(element) {
  animateElement(element, [{ opacity: 0.55 }, { opacity: 1 }], 200);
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

function retainImage(host, src, install) {
  const previous = pendingImages.get(host);
  if (previous?.src === src) return;
  const request = { src };
  pendingImages.set(host, request);
  return async (image) => {
    const ready = !image || await imageReady(image);
    if (pendingImages.get(host) !== request || !host.isConnected) return;
    pendingImages.delete(host);
    if (ready) install();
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
    if (ratio) stage.style.setProperty('--stage-bg-aspect', String(ratio));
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
    if (current?.tagName === 'IMG') current.alt = alt;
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
  const template = document.createElement('template');
  template.innerHTML = html.trim();
  const incoming = template.content.firstElementChild;
  const canvas = stage.querySelector('.stage-canvas') || stage;
  const current = canvas.querySelector('.stage-cast:not([data-leaving])');
  if (!incoming && !current) { pendingCasts.delete(stage); return; }
  const oldActors = [...(current?.children || [])];
  const newActors = [...(incoming?.children || [])];

  const syncExistingActor = (actor, next, fadeSwap = false) => {
    actor.className = next.className;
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
      if (fadeSwap) animateElement(image, [{ opacity: 0.94 }, { opacity: 1 }], 120);
    });
    ready?.(image);
  };

  const sameCast = current && incoming && oldActors.length === newActors.length
    && newActors.every((actor, index) => actor.dataset.actor === oldActors[index].dataset.actor);
  if (sameCast) {
    pendingCasts.delete(stage);
    current.className = incoming.className;
    for (const [index, next] of newActors.entries()) syncExistingActor(oldActors[index], next, false);
    return;
  }

  // If the cast container stays active and shares actors, patch keyed children in place to prevent full-cast flicker
  if (current && incoming) {
    const oldByKey = new Map(oldActors.map(a => [a.dataset.actor, a]));
    const sharedCount = newActors.filter(a => oldByKey.has(a.dataset.actor)).length;
    if (sharedCount > 0) {
      pendingCasts.delete(stage);
      current.className = incoming.className;
      const newKeys = new Set(newActors.map(a => a.dataset.actor));
      for (const old of oldActors) {
        if (!newKeys.has(old.dataset.actor)) old.remove();
      }
      for (const next of newActors) {
        const existing = oldByKey.get(next.dataset.actor);
        if (existing) {
          syncExistingActor(existing, next, false);
          current.appendChild(existing);
        } else {
          const desired = next.firstElementChild;
          const preload = new Image();
          preload.className = desired.className;
          preload.alt = desired.alt;
          preload.src = desired.getAttribute('src');
          imageReady(preload).then(ok => {
            if (!ok || !current.isConnected) return;
            next.firstElementChild.replaceWith(preload);
            if (animateStageLayers) animateElement(next, [{ opacity: 0 }, { opacity: 1 }], 180);
          });
          current.appendChild(next);
        }
      }
      return;
    }
  }

  if (pendingCasts.get(stage)?.html === html) return;
  const request = { html };
  pendingCasts.set(stage, request);
  if (incoming) {
    const loaded = await Promise.all(newActors.map(async actor => {
      const desired = actor.firstElementChild;
      const image = new Image();
      image.className = desired.className;
      image.alt = desired.alt;
      image.src = desired.getAttribute('src');
      return await imageReady(image) ? [actor, image] : null;
    }));
    if (!stage.isConnected || pendingCasts.get(stage) !== request) return;
    for (const entry of loaded) {
      if (entry) entry[0].firstElementChild.replaceWith(entry[1]);
    }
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
