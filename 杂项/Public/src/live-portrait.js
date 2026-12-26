// A model only ever sees files in the user's selection. No URLs, scripts,
// remote sounds or third-party scripts are used, even in real-time playback.
import { createZip, readZip } from './zip.js';
import { archivePath } from './story-graph.js';
import { gestureTrack, supportedControls } from './live-parameters.js';
import { captureAnimation } from './psb-render.js';

const supported = /\.(?:model3\.json|moc3|motion3\.json|exp3\.json|physics3\.json|pose3\.json|cdi3\.json|png|webp|jpe?g)$/i;
const maxBytes = 256 * 1024 * 1024;
const leaf = path => path.split('/').at(-1);
const title = path => leaf(path).replace(/\.(?:motion3\.json|exp3\.json|moc3|model3\.json)$/i,'');
const encode = obj => new TextEncoder().encode(JSON.stringify(obj));
const ensure = (ok, message) => { if (!ok) throw new Error(message); };
const pathOf = path => archivePath(path.replaceAll('\\','/').normalize('NFC'));
const isTexture = path => /\.(?:png|webp|jpe?g)$/i.test(path);
const json = (bytes, path) => {
  ensure(bytes?.length && bytes.length <= 12 * 1048576, '模型配置缺失或超过 12 MB：' + path);
  try { return JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(bytes)); }
  catch { throw new Error('无法读取模型配置：' + path); }
};

export async function livePortraitFiles(selection, signal) {
  const files = new Map();
  let total = 0;
  const zip = selection.length === 1 && /\.zip$/i.test(selection[0].name);
  const add = (name, blob) => {
    if (!supported.test(name) || name.startsWith('__MACOSX/')) return;
    const key = pathOf(name);
    ensure(!files.has(key), '模型中有重名文件，请使用保留目录结构的 ZIP。');
    total += blob.size;
    ensure(total <= maxBytes && files.size < 2048, '模型包过大，最多 2048 个文件、展开后 256 MB。');
    files.set(key, blob);
  };
  if (zip) {
    await readZip(selection[0], {
      maxEntries:2048, maxBytes, asBlobs:true, asMap:true, filter:name => supported.test(name),
      onEntry:(name, data) => { signal?.throwIfAborted(); add(name, data); }
    });
  } else {
    for (const file of selection) add(file.webkitRelativePath || file.name, file);
  }
  const paths = [...files.keys()];
  const models = paths.filter(p => /\.model3\.json$/i.test(p));
  let hint = '';
  if (!models.length) {
    const mocs = paths.filter(p => /\.moc3$/i.test(p));
    const candidates = paths.filter(isTexture);
    const atlases = candidates.filter(p => /(?:^|\/)(?:textures?\/|texture[_ -]?\d+\.|\d+\.png$)/i.test(p));
    const textures = (atlases.length ? atlases : candidates).sort((a,b) => a.localeCompare(b, 'en', {numeric:true}));
    ensure(mocs.length === 1, '请一起选择 .model3.json、.moc3、贴图和动作，或导入包含它们的 ZIP。');
    ensure(textures.length, '只有 .moc3 无法显示立绘，请同时选择贴图和 .model3.json。');
    const entries = paths.filter(p => /\.motion3\.json$/i.test(p)).map(File => ({File}));
    const expressions = paths.filter(p => /\.exp3\.json$/i.test(p)).map(File => ({Name:title(File),File}));
    const refs = {Moc:mocs[0], Textures:textures, Motions:{ Idle:entries }, Expressions:expressions};
    for (const [key, suffix] of [['Physics','.physics3.json'],['Pose','.pose3.json'],['DisplayInfo','.cdi3.json']]) {
      const found = paths.filter(p => p.toLowerCase().endsWith(suffix));
      if (found.length === 1) refs[key] = found[0];
    }
    const path = title(mocs[0]) + '.model3.json';
    add(path, new Blob([encode({Version:3, FileReferences:refs})]));
    models.push(path);
    hint = '缺少模型清单，已按文件名排列贴图。请确认预览无误。';
  }
  return {files:models.map(path => ({path, size:files.get(path).size,
    load:signal => loadLiveFiles(files, path, !zip, signal)})), hint};
}

async function loadLiveFiles(files, path, flat, signal) {
  const get = async key => {
    signal?.throwIfAborted();
    const part = files.get(key);
    if (part instanceof Uint8Array) return part;
    const result = new Uint8Array(await part.arrayBuffer());
    signal?.throwIfAborted();
    return result;
  };
  const settings = json(await get(path), path);
  const refs = settings?.FileReferences;
  ensure(refs && Array.isArray(refs.Textures) && refs.Textures.length && refs.Textures.length <= 64,
    '模型清单缺少贴图或贴图数量超过 64 张。');
  const data = new Map();
  const base = path.split('/').slice(0,-1);
  const normalize = rel => {
    ensure(typeof rel === 'string' && rel.length < 4096 && !/^[/\\]|[:\x00-\x1f]/.test(rel), '模型只能引用包内文件。');
    const segments = base.slice();
    for (const name of rel.replaceAll('\\','/').split('/')) {
      if (name === '.') continue;
      if (name === '..') {
        ensure(segments.length, '模型引用超出所选目录。');
        segments.pop();
      } else segments.push(name);
    }
    const full = pathOf(segments.join('/'));
    if (files.has(full)) return full;
    return flat && files.has(leaf(full)) ? leaf(full) : full;
  };
  async function readRef(rel, pattern, required = false) {
    const key = normalize(rel);
    ensure(pattern.test(key), '模型引用的文件格式有误：' + key);
    if (!files.has(key)) {
      ensure(!required, '缺少模型文件：' + key + '。请同时选择贴图和模型，或使用 ZIP。');
      return null;
    }
    if (!data.has(key)) data.set(key, await get(key));
    return key;
  }
  const Moc = await readRef(refs.Moc, /\.moc3$/i, true);
  const moc = data.get(Moc);
  ensure(moc.length >= 64 && String.fromCharCode(...moc.subarray(0,4)) === 'MOC3', '模型主体无效：' + Moc);
  const Textures = [];
  for (const texture of refs.Textures) Textures.push(await readRef(texture, /\.(?:png|webp|jpe?g)$/i, true));
  const local = {Moc, Textures, Motions:Object.create(null), Expressions:[]};
  const clips = [];
  let missing = 0, total = 0;
  for (const tag of ['Physics', 'Pose', 'DisplayInfo']) {
    if (!refs[tag]) continue;
    const key = await readRef(refs[tag], /\.(?:physics3|pose3|cdi3)\.json$/i);
    if (key) local[tag] = key;
    else missing++;
  }
  // Some single-model tracking exports put toggles next to the manifest
  // without a category. Never mix files across characters in a model set.
  const paths = [...files.keys()];
  const prefix = base.length ? base.join('/') + '/' : '';
  const single = paths.filter(p => /\.model3\.json$/i.test(p)).length === 1 &&
    paths.filter(p => /\.moc3$/i.test(p)).length === 1;
  const extras = suffix => !single ? [] : paths.filter(p => p.startsWith(prefix) && p.toLowerCase().endsWith(suffix))
    .map(p => ({File:p.slice(prefix.length)}));
  const motions = Object.entries(refs.Motions || {});
  if (!motions.some(([,entries]) => entries?.length)) motions.push(['扩展动作',extras('.motion3.json')]);
  for (const [group, entries] of motions) {
    ensure(Array.isArray(entries) && group.length < 256, '模型动作组无效');
    for (const row of entries) {
      ensure(++total <= 2048, '动作或表情过多');
      const File = await readRef(row?.File, /\.motion3\.json$/i);
      if (!File) { missing++; continue; }
      const bucket = local.Motions[group] ||= [];
      clips.push({chara:group || '动作', name:title(File), File, index:bucket.length, group});
      bucket.push({File});
    }
  }
  const expressions = refs.Expressions?.length ? refs.Expressions : extras('.exp3.json');
  ensure(Array.isArray(expressions), '模型表情列表无效');
  for (const row of expressions) {
    ensure(++total <= 2048, '动作或表情过多');
    const File = await readRef(row?.File, /\.exp3\.json$/i);
    if (!File) { missing++; continue; }
    const initial = String(row.Name || title(File)).slice(0, 120);
    let Name = initial, i = 2;
    while (local.Expressions.some(e => e.Name === Name)) Name = initial + ' #' + i++;
    local.Expressions.push({Name, File});
    clips.push({chara:'表情',name:Name, expression:Name});
  }
  clips.sort((a,b) => Number(/^idle$/i.test(b.group)) - Number(/^idle$/i.test(a.group)));
  // A face-tracked model may only ship expression toggles. Never enable a
  // random toggle as its initial pose.
  const idle = {chara:'模型', name:'自然待机'};
  if (clips.some(c => c.File)) clips.push(idle);
  else clips.unshift(idle);
  clips[0].base = true;
  // Every reference is normalized to the virtual root. Keep the synthetic manifest there too.
  const manifest = 'portrait.model3.json';
  data.set(manifest, encode({Version:3, FileReferences:local, Groups:settings.Groups || [], Layout:settings.Layout || {}}));
  return {clips, live:{data,path:manifest}, missing};
}

// Repack only the files the sanitized manifest references. Never persist a
// drop containing unrelated assets, configuration, scripts or audio tracks.
export async function archiveLivePortrait({data}) {
  return createZip([...data].map(([name,bytes]) => ({name, data:bytes})), {compress:false, asBlob:true});
}

export async function loadArchivedPortrait(blob, signal) {
  ensure(blob?.size, '本地模型不存在，请从素材库重新绑定。');
  // Our local archive is uncompressed and already pruned. Avoid independent
  // IndexedDB Blob reads for every expression, especially on Android.
  signal?.throwIfAborted();
  const bytes = blob.size <= 16 * 1048576 ? await blob.arrayBuffer() : blob;
  signal?.throwIfAborted();
  const files = await readZip(bytes, {asMap:true, maxEntries:2048, maxBytes,
    filter:name => supported.test(name), onEntry:() => signal?.throwIfAborted()});
  const manifest = 'portrait.model3.json';
  ensure(files.has(manifest), '本地模型清单不存在，请重新导入。');
  return loadLiveFiles(files, manifest, false, signal);
}

export async function createLiveScene({data, path}, {signal, maxEdge = 960, capture = false} = {}) {
  const { MemoryFileSource, LiveModel, ModelRuntime, loadModelTextures } = await import('./mochi2d-runtime.js');
  signal?.throwIfAborted();
  const scene = document.createElement('canvas');
  const gl = scene.getContext('webgl2', {alpha:true, premultipliedAlpha:true, antialias:capture, preserveDrawingBuffer:capture});
  ensure(gl, 'Live2D 需要 WebGL 2，请开启硬件加速，或使用已导出的透明动画。');
  let model, disposed = false;
  function dispose() {
    if (disposed) return;
    disposed = true;
    try { model?.dispose(); } finally {
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      scene.width = scene.height = 0;
    }
  }
  try {
    const source = new MemoryFileSource('本地立绘', data);
    const runtime = await ModelRuntime.load(source, path);
    signal?.throwIfAborted();
    // Validate declared input separately from the decoded GPU working set.
    // 8K VTube Studio atlases are common even on a 640px preview.
    const limits = {maxSide:8192, maxPixels:64 * 1048576, maxTotalPixels:128 * 1048576};
    const compact = document.documentElement.classList.contains('native-android') || navigator.deviceMemory <= 4;
    const maxSize = !capture && compact ? 1536 : compact || maxEdge <= 640 ? 2048 : 3072;
    // Use native mip generation. Older Android GL drivers reject rendering
    // from one mip level to another level of the same texture.
    const {textures, loader} = await loadModelTextures(gl, source, path, runtime.settings, {
      limits, maxSize, budgetBytes:(capture ? (compact ? 40 : 64) : (compact ? 24 : 40)) * 1048576,
      workers:1, exact:false, mipmaps:true, oversize:'downscale',
      uploadStripRows:256, stripThresholdPixels:2 * 1048576
    });
    try {
      signal?.throwIfAborted();
      ensure(gl.getError() === gl.NO_ERROR, '设备无法载入模型贴图，请使用较小的贴图。');
      model = new LiveModel(gl, runtime, textures, loader, {fit:1,gpuTiming:false,textureLimits:limits});
    } catch (e) { loader.release(textures); loader.dispose(); throw e; }
    const {width,height} = model.runtime.model.canvas;
    ensure(width > 0 && height > 0 && width <= 65536 && height <= 65536, '模型画布尺寸无效');
    const scale = Math.min(1, Math.min(1280, maxEdge) / Math.max(width, height));
    scene.width = Math.max(1, Math.round(width * scale));
    scene.height = Math.max(1, Math.round(height * scale));
    let first = true;
    function draw(dt) {
      ensure(!disposed && !gl.isContextLost(), '图形设备资源不足，请减小尺寸。');
      model.update(dt);
      // A static pose keeps its composited frame. Captures always need
      // pixels in the drawing buffer, including identical consecutive frames.
      if (!capture && !first && !model.needsRedraw(scene.width,scene.height)) return;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, scene.width, scene.height);
      gl.disable(gl.SCISSOR_TEST);
      gl.colorMask(true,true,true,true);
      gl.clearColor(0,0,0,0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      model.draw(scene.width,scene.height);
      if (first) ensure(gl.getError() === gl.NO_ERROR, 'WebGL 立绘绘制失败，请检查图形设备。');
      first = false;
    }
    const reduced = textures.filter(t => t.scale < 1);
    const textureSize = reduced.length ? Math.max(...reduced.map(t => Math.max(t.texture.width,t.texture.height))) : 0;
    const gestures = new Map();
    function startGesture(id, options) {
      if (!gestures.has(id)) {
        const motion = gestureTrack(runtime.parameters,id);
        if (!motion) return false;
        const file = 'local-' + crypto.randomUUID() + '.motion3.json';
        source.set(file,encode(motion));
        gestures.set(id,file);
      }
      return runtime.startMotionFile(gestures.get(id),options);
    }
    return {canvas:scene, runtime:model.runtime, draw, dispose, textureSize, startGesture};
  } catch (error) {
    dispose();
    if (error?.name === 'TextureLimitError' || error?.name === 'TextureTooLarge') {
      throw new Error('贴图过大，请将单张图片限制在 8192 × 8192 以内，整套模型限制在 1.34 亿像素以内。');
    }
    if (error?.name === 'TextureFormatError') throw new Error('模型贴图格式异常，请检查 PNG、JPEG 或 WebP 文件是否完整。');
    throw error;
  }
}

export async function renderLivePortrait(live, clip, options) {
  const seconds = clip.File ? json(live.data.get(clip.File), clip.File)?.Meta?.Duration : 4;
  ensure(Number.isFinite(seconds) && seconds > 0 && seconds <= 120, '动作时长无效或超过 120 秒。');
  const scene = await createLiveScene(live, {...options, capture:true});
  const canvas = document.createElement('canvas');
  try {
    canvas.width = scene.canvas.width;
    canvas.height = scene.canvas.height;
    if (clip.File) await scene.runtime.startMotion(clip.group, clip.index, {loop:true, fadeIn:0, fadeOut:0, sound:false});
    if (clip.expression) await scene.runtime.setExpression(clip.expression);
    const count = Math.max(2, Math.min(180, Math.ceil(seconds * 24)));
    const rendered = await captureAnimation(canvas, count, i => (i + 1) * seconds * 1000 / count, (i, ctx) => {
      scene.draw(i ? seconds / count : 0);
      ctx.drawImage(scene.canvas,0,0);
    }, options);
    rendered.controls = supportedControls(scene.runtime.parameters);
    if (scene.textureSize) rendered.textureSize = scene.textureSize;
    return rendered;
  } finally {
    scene.dispose();
    canvas.width = canvas.height = 0;
  }
}
