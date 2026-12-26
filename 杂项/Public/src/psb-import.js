import { createLiveBinding } from './live-bindings.js';
import { readPsb } from './psb-reader.js';
import { motionClips } from './psb-motion.js';
import { renderPortrait } from './psb-render.js';
import { filePicker, button } from './ui-elements.js';

const maxModel = 256 * 1024 * 1024;
const sizeLabel = bytes => bytes < 1048576 ? Math.max(.1, bytes / 1024).toFixed(1) + ' KB' : (bytes / 1048576).toFixed(2) + ' MB';

export async function portraitFiles(file, signal) {
  let candidates = [{path:file.name, offset:0, size:file.size}];
  if (/\.noa$/i.test(file.name)) {
    const { inspectNoa } = await import('../plugins/galgame-unpacker/noa.js');
    candidates = (await inspectNoa(file, { signal })).filter(e => /\.(?:psb|pimg|mdf)$/i.test(e.path));
  }
  if (!candidates.length) throw new Error('归档中未找到 PSB、PIMG 或 MDF 文件。');
  const files = [];
  let protectedCount = 0, large = 0;
  // Read only the headers, including when one archive contains several GB of models.
  for (let i = 0; i < candidates.length; i += 8) {
    signal?.throwIfAborted();
    const part = candidates.slice(i, i + 8);
    const headers = await Promise.all(part.map(e => file.slice(e.offset, e.offset + Math.min(e.size, 8)).arrayBuffer()));
    headers.forEach((buffer, j) => {
      const e = part[j], h = new Uint8Array(buffer);
      if (h.length !== 8) return;
      const magic = String.fromCharCode(...h.subarray(0, 4));
      if (magic === 'PSB\0') {
        if (h[6] || h[7]) { protectedCount++; return; }
        if (h[5] || h[4] < 2 || h[4] > 4) return;
      } else if (magic === '8BPS' && h[4] === 0 && (h[5] === 1 || h[5] === 2)) {
        if (e.size > 128 * 1048576) { large++; return; }
        files.push({...e, photoshop:true});
        return;
      } else if (magic.toLowerCase() !== 'mdf\0') return;
      if (e.size > maxModel) { large++; return; }
      files.push(e);
    });
  }
  if (protectedCount === candidates.length) {
    const label = protectedCount === 1 ? '此 PSB 带有加密标记' : '此归档的 ' + protectedCount + ' 个 PSB 均带有加密标记';
    throw new Error(label + '。请选择未加密的模型，或使用预先导出的动画 WebP。');
  }
  if (!files.length) throw new Error(large ? '单个模型不能超过 256 MB，Photoshop 图像上限为 128 MB。' : '未找到可读取的 PSB 2–4、PIMG、MDF 或 Photoshop 合成图。');
  const skipped = candidates.length - files.length;
  return { files, hint: skipped ? '已跳过 ' + skipped + ' 个不可用文件，其中 ' + protectedCount + ' 个带有加密标记。' : '' };
}

export async function readPortraitModel(buffer, entry) {
  if (!entry.photoshop) return (await readPsb(buffer)).root;
  const { decodePhotoshop } = await import('./portrait-raster.js');
  const { width, height, pixels } = await decodePhotoshop(new Uint8Array(buffer));
  const image = {width, height, type:'RGBA8', pixel:new Uint8Array(pixels.buffer)};
  return {spec:'common', imageList:[{label:'合成图', width, height, texture:[{image}]}]};
}

export function openPortraitImport({ modal, showModal, onSave, initialFiles }) {
  showModal('导入动态立绘', [
    '<div class="game-workbench" id="psb-import">',
    '<div class="motion-scroll"><div class="motion-fields">',
    '<div class="game-drop"><small>选择未加密的 PSB、NOA、PIMG 或 Live2D 模型 ZIP。散装模型请同时选择清单、模型、贴图和动作。</small>',
    filePicker({name:'psb', accept:'.psb,.noa,.mdf,.pimg,.psd,.zip,.json,.moc3,.png,.jpg,.jpeg,.webp', multiple:true}), '</div>',
    '<small data-note hidden></small>',
    '<label class="field" hidden><span>模型文件</span><select name="modelFile"></select></label>',
    '<div class="field-grid" data-clips hidden>',
    '<label class="field"><span>动作</span><select name="motion"></select></label>',
    '<label class="field"><span>最长边</span><select name="resolution">',
    '<option value="640">640 px</option><option value="960" selected>960 px</option><option value="1280">1280 px</option>',
    '</select></label></div>',
    '</div><div class="use-asset-preview" hidden><img alt="立绘动作预览" /></div></div>',
    '<div class="game-import-log" role="status" aria-live="polite"></div>',
    '<p class="form-error" role="alert"></p>',
    '<div class="modal-actions">',
    button('close-modal', '取消', null, 'quiet'),
    '<button type="button" class="btn quiet" data-render disabled>生成预览</button>',
    '<button type="button" class="btn primary" data-save disabled>导入立绘</button></div></div>'
  ].join(''), true);
  modal.classList.add('portrait-dialog');
  const panel = modal.querySelector('#psb-import');
  const el = selector => panel.querySelector(selector);
  const input = el('input'), model = el('[name="modelFile"]'), motion = el('[name="motion"]');
  const size = el('[name="resolution"]'), preview = el('img'), status = el('.game-import-log');
  const save = el('[data-save]'), render = el('[data-render]'), error = el('[role="alert"]');
  if (document.documentElement.classList.contains('native-android')) size.value = '640';
  let operation, file, entries, root, clips, output, url, live;
  function reset() {
    operation?.abort();
    if (url) URL.revokeObjectURL(url);
    preview.removeAttribute('src');
    preview.parentElement.hidden = true;
    panel.classList.remove('has-preview');
    url = output = null;
    save.disabled = true;
    error.textContent = status.textContent = '';
  }
  function teardown() {
    observer.disconnect();
    modal.removeEventListener('close', teardown);
    reset();
    root = file = clips = entries = live = null;
  }
  const observer = new MutationObserver(() => { if (!panel.isConnected) teardown(); });
  observer.observe(modal, {childList:true});
  modal.addEventListener('close', teardown);
  const run = async task => {
    reset();
    operation = new AbortController();
    const { signal } = operation;
    render.disabled = true;
    try { await task(signal); }
    catch (e) {
      if (!signal.aborted) {
        reset();
        error.textContent = e.message || '无法读取此模型';
      }
    } finally {
      if (operation?.signal === signal) render.disabled = !(root || live);
    }
  };
  function clearModel() {
    root = clips = live = null;
    motion.replaceChildren();
    el('[data-clips]').hidden = true;
    render.disabled = true;
  }
  async function load(signal) {
    clearModel();
    const e = entries[model.selectedIndex];
    if (!e) throw new Error('请重新选择模型文件。');
    status.textContent = '正在读取动作…';
    let missing = 0;
    if (e.load) {
      const data = await e.load(signal);
      signal.throwIfAborted();
      ({live, clips, missing} = data);
    } else {
      const buffer = await file.slice(e.offset, e.offset + e.size).arrayBuffer();
      signal.throwIfAborted();
      const parsed = await readPortraitModel(buffer, e);
      signal.throwIfAborted();
      clips = motionClips(parsed);
      root = parsed;
    }
    const still = clips.every(c => c.still);
    motion.previousElementSibling.textContent = live ? '预览差分' : still ? '图像' : '动作';
    motion.replaceChildren(...clips.map((c, i) => new Option(c.chara + ' · ' + c.name + (c.base ? '（默认）' : ''), i)));
    el('[data-clips]').hidden = false;
    const tip = live
      ? clips.filter(c => c.expression).length + ' 个表情、' + clips.filter(c => c.File).length + ' 个动作。导入时保留整套模型，可在角色卡中分配差分。'
      : '共 ' + clips.length + (still ? ' 张立绘' : ' 个动作') + '，选择后可生成预览。';
    status.textContent = tip + (missing ? '已跳过 ' + missing + ' 个缺失的可选文件。' : '');
  }
  function open(selected) {
    if (!selected?.length) return;
    return run(async signal => {
      file = selected[0];
      entries = null;
      clearModel();
      model.replaceChildren();
      model.parentElement.hidden = el('[data-note]').hidden = true;
      el('.motion-scroll').scrollTop = 0;
      const pickerStatus = el('.file-picker-status');
      pickerStatus.textContent = selected.length === 1 ? file.name : '已选 ' + selected.length + ' 个文件';
      input.setAttribute('aria-label', '选择文件，当前为' + pickerStatus.textContent);
      status.textContent = '正在检查模型文件…';
      const psb = selected.some(item => /\.(?:psb|mdf|noa|pimg|psd)$/i.test(item.name));
      if (psb && selected.length > 1) throw new Error('请单独选择一个 PSB 模型或 NOA 归档。');
      const result = psb ? await portraitFiles(file, signal)
        : await (await import('./live-portrait.js')).livePortraitFiles(selected, signal);
      signal.throwIfAborted();
      entries = result.files;
      el('[data-note]').textContent = result.hint;
      el('[data-note]').hidden = !result.hint;
      model.replaceChildren(...entries.map((e, i) => new Option(e.path + ' · ' + sizeLabel(e.size), i)));
      model.parentElement.hidden = entries.length === 1;
      await load(signal);
    });
  }
  input.onchange = () => { const files = [...input.files]; input.value = ''; open(files); };
  model.onchange = () => run(load);
  motion.onchange = size.onchange = () => { reset(); render.disabled = !(root || live); };
  render.onclick = () => run(async signal => {
    status.textContent = '正在合成图层…';
    const draw = live ? (await import('./live-portrait.js')).renderLivePortrait : renderPortrait;
    signal.throwIfAborted();
    let result;
    const requested = Number(size.value);
    for (const maxEdge of [requested, ...[640,400].filter(n => n < requested)]) {
      try {
        result = await draw(live || root, clips[motion.selectedIndex], {
          signal, maxEdge,
          progress: (i, n) => { if (i === n || i % 4 === 1) status.textContent =
            (maxEdge < requested ? '预览过大，改用 ' + maxEdge + ' px · ' : '') + '正在合成 ' + i + ' / ' + n; }
        });
        break;
      } catch (e) {
        signal.throwIfAborted();
        if (e.code !== 'ANIMATION_TOO_LARGE' || maxEdge <= 400) throw e;
      }
    }
    signal.throwIfAborted();
    url = URL.createObjectURL(result.blob);
    preview.src = url;
    await preview.decode();
    signal.throwIfAborted();
    preview.parentElement.hidden = false;
    panel.classList.add('has-preview');
    status.textContent = [result.frames === 1 ? '静态立绘 · 仅 1 帧' : result.frames + ' 帧 · ' + (result.ms / 1000).toFixed(2) + ' 秒循环',
      result.width + ' × ' + result.height, sizeLabel(result.blob.size)].join(' · ');
    if (result.textureSize) status.textContent += ' · 已缩小贴图至 ' + result.textureSize + ' px';
    if (live) status.textContent += ' · 导入后可分配全部差分';
    output = result;
    save.disabled = false;
    const scroller = el('.motion-scroll');
    // No page jump on narrow phones. Only reveal the preview inside the dialog.
    if (preview.getBoundingClientRect().bottom > scroller.getBoundingClientRect().bottom) {
      scroller.scrollTop = scroller.scrollHeight;
    }
  });
  save.onclick = async () => {
    if (!output || save.disabled) return;
    const name = entries[model.selectedIndex].path.split('/').pop().replace(/\.(?:psb|mdf|psd|pimg|model3\.json)$/i, '');
    const clip = clips[motion.selectedIndex];
    const controls = [...modal.querySelectorAll('input,select,button')];
    const enabled = controls.filter(control => !control.disabled);
    enabled.forEach(control => { control.disabled = true; });
    const prevent = event => event.preventDefault();
    modal.addEventListener('cancel', prevent);
    try {
      const data = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = reader.onabort = () => reject(new Error('立绘保存失败'));
        reader.onload = () => resolve(reader.result);
        reader.readAsDataURL(output.blob);
      });
      if (!modal.open || !panel.isConnected || !output) return;
      const model = {};
      if (live) {
        status.textContent = '正在保存模型与差分…';
        model.live2d = createLiveBinding(crypto.randomUUID(), name, clips, output.controls);
        model.modelBlob = await (await import('./live-portrait.js')).archiveLivePortrait(live);
        if (!modal.open || !panel.isConnected || !output) return;
        const poster = document.createElement('canvas');
        const ratio = Math.min(1,320/Math.max(output.width,output.height));
        poster.width = Math.max(1,Math.round(output.width*ratio));
        poster.height = Math.max(1,Math.round(output.height*ratio));
        poster.getContext('2d').drawImage(preview,0,0,poster.width,poster.height);
        model.poster = poster.toDataURL('image/webp',.87);
      }
      await onSave({...model, data, name:(name + ' · ' + clip.name).slice(0, 150) + '.webp', frames:output.frames});
    } catch (e) {
      error.textContent = e.message;
    } finally {
      modal.removeEventListener('cancel', prevent);
      enabled.forEach(control => { control.disabled = false; });
    }
  };
  if (initialFiles) open(initialFiles);
}
