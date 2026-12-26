// Plain E-mote motion data. Field names and conventions are documented in
// https://github.com/UlyssesWu/FreeMote/blob/master/FreeMote.Psb/StaticMotionPainterCore.cs
// Compile once, sample by timestamp, never run model code.
import { compileStill, stillClips } from './psb-still.js';

const num = (v, fallback = 0) => Number.isFinite(v) ? v : fallback;
const own = (map, key) => map && Object.hasOwn(map, key) ? map[key] : null;
const list = v => Array.isArray(v) ? v : [];
const check = (ok, msg) => { if (!ok) throw new Error('PSB 动作：' + msg); };

export function motionClips(root) {
  const base = root?.metadata?.base;
  const clips = [];
  for (const [chara, actor] of Object.entries(root?.object || {})) {
    for (const [name, clip] of Object.entries(actor?.motion || {})) {
      if (!list(clip?.layer).length) continue;
      check(clips.length < 4096, '动作数量过多');
      clips.push({ chara, name, base: chara === base?.chara && name === base?.motion });
    }
  }
  if (!clips.length) clips.push(...stillClips(root));
  check(clips.length, '没有可用的立绘动作或静态图层。请使用含图层的模型。');
  return clips.sort((a, b) => Number(b.base) - Number(a.base));
}

function pose(raw) {
  const c = raw?.content;
  if (!c || raw.type === 0) return null;
  return {
    src: typeof c.src === 'string' ? c.src : '', icon: String(c.icon ?? ''),
    x: num(c.coord?.[0], num(c.x)), y: num(c.coord?.[1], num(c.y)), z: num(c.coord?.[2], num(c.z)),
    opa: num(c.opa, num(c.opacity, 255)), ox: num(c.ox), oy: num(c.oy),
    zx: num(c.zx, num(c.zoomX, 1)), zy: num(c.zy, num(c.zoomY, 1)),
    fx: !!(c.fx ?? c.flipX), fy: !!(c.fy ?? c.flipY),
    angle: num(c.angle), sx: num(c.sx), sy: num(c.sy)
  };
}

const linearKeys = ['x', 'y', 'z', 'opa', 'ox', 'oy', 'angle', 'zx', 'zy', 'sx', 'sy'];
function sample(keys, t) {
  let lo = 0, hi = keys.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (keys[mid].time <= t) lo = mid + 1;
    else hi = mid;
  }
  const a = keys[lo - 1], b = keys[lo];
  if (!a?.pose || (a.type === 1 && t - a.time >= 1)) return null;
  if (a.type !== 3 || !b?.pose || t === a.time) return a.pose;
  const result = { ...a.pose };
  const weight = (t - a.time) / (b.time - a.time);
  for (const k of linearKeys) result[k] += (b.pose[k] - a.pose[k]) * weight;
  return result;
}

const identity = { a: 1, b: 0, c: 0, d: 1, x: 0, y: 0, z: 0, alpha: 1 };
function transform(p, frame, layer) {
  const radians = frame.angle * Math.PI / 180;
  const cos = Math.cos(radians), sin = Math.sin(radians);
  const zx = frame.zx * (frame.fx ? -1 : 1), zy = frame.zy * (frame.fy ? -1 : 1);
  const a = zx * cos - frame.sy * zy * sin, b = zx * sin + frame.sy * zy * cos;
  const c = frame.sx * zx * cos - zy * sin, d = frame.sx * zx * sin + zy * cos;
  return {
    a: p.a * a + p.c * b, b: p.b * a + p.d * b,
    c: p.a * c + p.c * d, d: p.b * c + p.d * d,
    x: p.x + p.a * frame.x + p.c * frame.y, y: p.y + p.b * frame.x + p.d * frame.y, z: p.z + frame.z,
    alpha: Math.max(0, Math.min(1, frame.opa / 255)) * ((layer.inheritOpacity ?? true) ? p.alpha : 1)
  };
}

function source(root, frame) {
  const parts = frame.src.split('/');
  const qualified = parts[0] === 'motion' || parts[0] === 'src' || parts[0] === 'source';
  const part = qualified ? parts[1] : frame.src;
  const id = qualified && parts.length > 2 ? parts.slice(2).join('/') : frame.icon;
  const group = own(root.source, part);
  if (parts[0] === 'motion' || (!group && own(root.object, part))) {
    return { nested: own(own(root.object, part)?.motion, id) };
  }
  const icon = own(group?.icon, id);
  if (!icon) return null;
  const sheet = group.texture && !(icon.pixel || icon.data || icon.resource || icon instanceof Uint8Array);
  const texture = sheet ? group.texture : icon;
  return {
    texture, left: sheet ? num(icon.left) : 0, top: sheet ? num(icon.top) : 0,
    w: icon.width, h: icon.height, ox: num(icon.originX), oy: num(icon.originY),
    resolution: num(icon.resolution, 1) > 0 ? num(icon.resolution, 1) : 1
  };
}

export function compileMotion(root, clip) {
  if (clip.still) return compileStill(root, clip);
  const { chara, name } = clip;
  const selected = own(own(root?.object, chara)?.motion, name);
  check(selected, '找不到选中的动作');
  const compiled = new Map(), ancestors = new Set();
  let count = 0, frames = 0;
  function compile(clip, depth) {
    check(clip && !ancestors.has(clip) && depth < 32, '缺少子动作、嵌套过深或出现循环引用');
    if (compiled.has(clip)) return compiled.get(clip);
    ancestors.add(clip);
    let end = 0, autoEnd = 0;
    function prepare(layers, level) {
      check(level < 64, '图层嵌套过深');
      return list(layers).map(layer => {
        check(++count <= 8192 && layer, '图层数量过多或数据无效');
        const keys = list(layer.frameList).map(raw => {
          check(++frames <= 180000, '关键帧数量过多');
          const time = num(raw?.time);
          check(time >= 0 && time <= 3600000, '关键帧时间无效');
          const value = pose(raw);
          end = Math.max(end, time + Number(!!value));
          let ref = null;
          if (value?.src && (layer.exportSelf ?? true)) {
            check(value.src.length <= 2048 && value.icon.length <= 2048, '素材路径过长');
            ref = source(root, value);
            check(ref, '模型引用了缺失的纹理或不支持的图层');
            if ('nested' in ref) {
              ref = { clip: compile(ref.nested, depth + 1) };
              autoEnd = Math.max(autoEnd, time + ref.clip.duration);
            }
            value.ref = ref;
          }
          return { time, type: raw?.type, pose: value };
        }).sort((a, b) => a.time - b.time);
        const children = [...list(layer.children), ...list(layer.layer)];
        return { layer, keys, children: children.length ? prepare(children, level + 1) : [] };
      });
    }
    const tree = prepare(clip.layer, 0);
    // A populated key on lastTime is an inclusive final frame; a stop key is exclusive.
    // A parent with its own duration can deliberately crop a nested motion.
    const declared = num(clip.lastTime);
    const duration = Math.max(1, end, declared > 0 ? declared : autoEnd);
    const loop = num(clip.loopTime, -1);
    const info = { tree, duration, loop };
    compiled.set(clip, info);
    ancestors.delete(clip);
    return info;
  }
  const main = compile(selected, 0);
  const fps = num(selected.fps, num(root.fps, 60));
  check(fps >= 1 && fps <= 240 && main.duration <= fps * 120, '帧率无效或单个动作超过 120 秒');
  function at(time) {
    const draw = [];
    let visits = 0;
    function walk(tree, t, parent, depth) {
      check(depth <= 96, '合成层级过深');
      for (const { layer, keys, children } of tree) {
        check(++visits <= 16000, '展开后的图层数量过多');
        if (!(layer.exportSelf ?? true) || !(layer.visible ?? true)) continue;
        const frame = sample(keys, t);
        const state = frame ? transform(parent, frame, layer) : parent;
        const ref = frame?.ref;
        if (ref?.clip) {
          const { loop, duration } = ref.clip;
          const subTime = t < duration ? t : loop >= 0 && loop < duration
            ? loop + ((t - loop) % (duration - loop)) : Math.max(0, duration - 1);
          walk(ref.clip.tree, subTime, state, depth + 1);
        } else if (ref && state.alpha > 0 && Math.abs(state.a * state.d - state.b * state.c) > 1e-9) {
          draw.push({ ...ref, ox: ref.ox + frame.ox, oy: ref.oy + frame.oy, ...state });
        }
        if (children.length) walk(children, t, state, depth + 1);
      }
    }
    walk(main.tree, time, identity, 0);
    return draw.sort((a, b) => a.z - b.z);
  }
  return { duration: main.duration, fps, at };
}
