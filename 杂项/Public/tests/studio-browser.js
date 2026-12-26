// UI assertions shared by the isolated WebView2 and packaged Android tests.
async function exerciseSelectMenu(fontOnly = false) {
  const check = (ok, why) => { if (!ok) throw Error('Selection: ' + why); };
  const menu = () => document.querySelector('dialog.select-menu[open]');
  const key = (target, key) => target.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));
  const frame = () => new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
  const font = document.querySelector('select[data-font-setting="family"]');
  font.scrollIntoView({block:'center',behavior:'instant'});
  await frame();
  const old = font.value;
  check(!font.dispatchEvent(new MouseEvent('mousedown',{button:0,cancelable:true,bubbles:true})), 'native mousedown');
  font.click();
  await frame();
  check(menu()?.querySelectorAll('[role=option]').length === font.options.length, 'font list');
  const box = menu().getBoundingClientRect();
  check(box.width > 80 && box.left >= 0 && box.right <= innerWidth+1 && box.top >= 0 && box.bottom <= innerHeight+1,
    'font menu overflow ' + JSON.stringify(box));
  check(getComputedStyle(font).fontFamily === getComputedStyle(menu().querySelector('[role=option]')).fontFamily,'theme font');
  check(window.__galgameHandleBack() && !menu() && font.value === old, 'back button changed selection');
  if (fontOnly) return;
  const holder = document.createElement('dialog');
  holder.innerHTML = '<form><model-picker><select name="choice"><option value="">手动输入</option><optgroup label="测试模型"></optgroup></select></model-picker></form>';
  document.body.append(holder);
  const control = holder.querySelector('select');
  for (let i = 0; i < 190; i++) control.lastElementChild.append(new Option('qa-model-'+i, 'id-'+i));
  control.options[2].disabled = true;
  control.options[3].hidden = true;
  let changes = 0;
  control.onchange = () => changes++;
  holder.showModal();
  control.click();
  const input = menu().querySelector('[role=combobox]');
  check(input && menu().querySelectorAll('[role=option]').length <= 60, 'model list or paging');
  menu().querySelector('[aria-disabled=true]').click();
  check(menu() && !changes && !Array.from(menu().querySelectorAll('[role=option]')).some(row => row.textContent.trim() === 'qa-model-2'), 'hidden/disabled');
  input.value = 'model-185';
  input.dispatchEvent(new Event('input',{bubbles:true}));
  check(menu().querySelectorAll('[role=option]').length === 1, 'filter');
  key(input,'Enter');
  check(control.value === 'id-185' && changes === 1 && !menu() && holder.open &&
    new FormData(holder.querySelector('form')).get('choice') === 'id-185', 'selected model');
  key(control,'Enter');
  key(menu().querySelector('[role=listbox]'),'Home');
  key(menu().querySelector('[role=listbox]'),'Enter');
  check(control.selectedIndex === 0 && changes === 2 && !menu(), 'manual mode');
  control.click();
  key(menu(),'Escape');
  check(!menu() && holder.open && changes === 2, 'nested escape');
  control.click();
  control.options[4].label = 'replaced';
  await frame();
  check(!menu(), 'stale menu after model refresh');
  holder.close();holder.remove();
}

async function exerciseRaster() {
  const check = (ok, why) => { if (!ok) throw Error('Raster: ' + why); };
  const { convertRaster } = await import(new URL('src/portrait-raster.js', document.baseURI).href);
  const { decodePsbTexture } = await import(new URL('src/psb-texture.js', document.baseURI).href);
  const tga=new Uint8Array(26);
  tga[2]=2;tga[12]=2;tga[14]=1;tga[16]=32;tga[17]=8;
  tga.set([28,20,16,255,255,0,0,0],18);
  const psd=new Uint8Array(54);
  psd.set([56,66,80,83,0,1]);
  psd[13]=4;psd[17]=1;psd[21]=2;psd[23]=8;psd[25]=3;
  psd[37]=6;psd[41]=2;psd[42]=psd[43]=255;
  psd.set([16,0,20,0,28,255,255,0],46);
  const bmp=new Uint8Array(62);
  bmp[0]=66;bmp[1]=77;bmp[2]=62;bmp[10]=54;bmp[14]=40;
  bmp[18]=2;bmp[22]=1;bmp[26]=1;bmp[28]=24;bmp[34]=8;
  bmp.set([28,20,16,255,0,0],54);
  const canvas = document.createElement('canvas');
  canvas.width=2;canvas.height=1;
  const ctx = canvas.getContext('2d',{willReadFrequently:true});
  for (const [name, bytes] of Object.entries({bmp, tga, psd})) {
    const file = await convertRaster(new File([bytes], 'qa.' + name));
    check(file.name === 'qa.png' && file.type === 'image/png',name + ' conversion');
    const bitmap = await createImageBitmap(file);
    check(bitmap.width===2 && bitmap.height===1, name + ' size');
    ctx.clearRect(0,0,2,1);
    ctx.drawImage(bitmap,0,0);
    bitmap.close();
    const rgba=ctx.getImageData(0,0,2,1).data;
    check(rgba[0]===16 && rgba[2]===28 && rgba[7]===(name==='bmp'?255:0),name + ' color/alpha');
  }
  for (const mime of ['image/png','image/jpeg']) {
    const data = await new Promise(resolve=>canvas.toBlob(resolve,mime));
    const decoded = await decodePsbTexture({pixel:new Uint8Array(await data.arrayBuffer())},'common');
    check(decoded.width===2 && decoded.height===1,mime + ' PSB image');
    decoded.close();
  }
  const {renderPortrait} = await import(new URL('src/psb-render.js',document.baseURI).href);
  const {motionClips} = await import(new URL('src/psb-motion.js',document.baseURI).href);
  const {portraitFiles,readPortraitModel} = await import(new URL('src/psb-import.js',document.baseURI).href);
  const block = pixel => ({width:4,height:4,type:'RGBA8',pixel:Uint8Array.from({length:64},(_,i)=>pixel[i%4])});
  const tiles={imageList:[{label:'two tiles',width:32,height:12,texture:[
    {image:block([255,0,0,255]),left:4,top:4},
    {image:block([0,0,255,255]),left:24,top:4}
  ]}]};
  const composite=await renderPortrait(tiles,motionClips(tiles)[0]);
  const merged=await createImageBitmap(composite.blob);
  check(merged.width===32 && merged.height===12,'imageList dimensions');
  const output=document.createElement('canvas');
  output.width=32;output.height=12;
  const paint=output.getContext('2d',{willReadFrequently:true});
  paint.drawImage(merged,0,0);
  merged.close();
  const row=paint.getImageData(0,6,32,1).data;
  check(!row[3] && row[6*4]>210 && !row[16*4+3] && row[26*4+2]>210,'imageList offsets or transparency');
  const psb=new Uint8Array(50);
  psb.set(psd.subarray(0,34));psb[5]=2;psb[13]=3;psb.set([235,0,0,0,0,225],44);
  const f=new File([psb],'large.psb');
  const {files}=await portraitFiles(f);
  const model=await readPortraitModel(await f.arrayBuffer(),files[0]);
  const flat=await renderPortrait(model,motionClips(model)[0]);
  check(flat.width===2 && flat.height===1 && flat.frames===1, 'Photoshop PSB');
  const pimg={width:32,height:12,layers:[
    {layer_id:1,width:4,height:4,left:4,top:4,visible:1},
    {layer_id:2,width:4,height:4,left:24,top:4,visible:0}
  ],'1.raw':tiles.imageList[0].texture[0].image.pixel,'2.raw':tiles.imageList[0].texture[1].image.pixel};
  const layers=await renderPortrait(pimg,motionClips(pimg)[0]);
  const img=await createImageBitmap(layers.blob);
  paint.clearRect(0,0,32,12);paint.drawImage(img,0,0);img.close();
  const visible=paint.getImageData(0,6,32,1).data;
  check(visible[6*4]>210 && !visible[26*4+3],'PIMG visibility');
  if (globalThis.ImageDecoder && await ImageDecoder.isTypeSupported('image/gif')) {
    const one = [33,249,4,0,10,0,0,0,44,0,0,0,0,1,0,1,0,0,2,2];
    const gif = Uint8Array.from([71,73,70,56,57,97,1,0,1,0,128,0,0,255,0,0,0,0,255,
      ...one,68,1,0,...one,76,1,0,59]);
    const webp = await convertRaster(new File([gif],'color.gif'));
    const decoder = new ImageDecoder({type:webp.type, data:await webp.arrayBuffer()});
    try {
      await decoder.tracks.ready;
      check(webp.name==='color.webp' && decoder.tracks.selectedTrack.frameCount===2,'two-frame GIF');
      for (let i=0;i<2;i++) {
        const {image}=await decoder.decode({frameIndex:i});
        ctx.drawImage(image,0,0); image.close();
        const rgba=ctx.getImageData(0,0,1,1).data;
        check(rgba[i*2]>200, 'GIF frame '+i);
      }
    } finally { decoder.close(); }
  }
}

async function exercisePortrait(onReady) {
  await exerciseRaster();
  const check = (ok, why) => { if (!ok) throw Error('Portrait: ' + why); };
  const el = s => document.querySelector(s);
  const delay = ms => new Promise(r=>setTimeout(r,ms));
  const wait = async (f, why, limit = 4000) => {
    for (let t = 0; t < limit; t += 40) {
      const value = f();
      if (value) return value;
      await delay(40);
    }
    throw Error('Portrait: ' + why + ' ' + (el('#modal[open] .form-error')?.textContent || '').slice(0,150));
  };
  const click = async (selector, gap = 180) => {
    const node = await wait(()=>el(selector), selector);
    node.click();
    await delay(gap);
  };
  await click('.sidebar [data-view=characters]');
  await click('[data-action=character-filter-scope][data-panel=stage]');
  await click('[data-action=add-stage-character]');
  if (el('#stage-character-form')) await click('[data-action=create-stage-character]');
  const form = await wait(()=>el('#character-form'), 'missing form');
  form.elements.namedItem('name').value = 'QA立绘';
  form.requestSubmit();
  await wait(()=>!el('#modal[open]'),'create character');
  await click('.sidebar [data-view=assets]');
  await click('[data-action=assets-import]');
  await click('[data-action=assets-import-portrait]');
  const input = await wait(()=>el('#psb-import input[type=file]'),'missing picker');
  const selectFile = (bytes,name) => {
    const files = new DataTransfer();
    files.items.add(new File([bytes],name));
    input.files = files.files;
    input.dispatchEvent(new Event('change',{bubbles:true}));
  };
  const blocked = makePortraitSample();
  blocked[6] = 1;
  selectFile(blocked,'test.psb');
  await wait(()=>el('#psb-import .form-error').textContent.includes('加密'),'invalid protected input');
  check(el('#psb-import [data-save]').disabled, 'protected file was accepted');
  selectFile(makePortraitSample(true),'psb.noa');
  await wait(()=>el('#psb-import [data-render]:enabled'),'noa load');
  const size = el('#psb-import [name=resolution]');
  size.click();
  await click('.select-menu [role=option]');
  check(size.value === '640' && input.isConnected, 'select on import panel');
  await click('#psb-import [data-render]');
  const ready = await wait(()=>el('#psb-import [data-save]:enabled'),'no preview');
  await onReady?.();
  const bounds = ready.getBoundingClientRect();
  check(bounds.bottom<=innerHeight && bounds.left>=0 && bounds.right<=innerWidth && ready.contains(document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2)), 'import action off-screen');
  const src = el('#psb-import img').src;
  const blob = await (await fetch(src)).blob();
  check(blob.type === 'image/webp' && el('#psb-import img').naturalWidth === 44, 'preview type or unstable bounds');
  if (globalThis.ImageDecoder) {
    const decoder = new ImageDecoder({data:await blob.arrayBuffer(),type:blob.type});
    await decoder.tracks.ready;
    check(decoder.tracks.selectedTrack.frameCount === 2, 'encoded frame count');
    const canvas = document.createElement('canvas');
    canvas.width=44;canvas.height=24;
    const ctx=canvas.getContext('2d',{willReadFrequently:true});
    for(let i=0;i<2;i++){
      const {image}=await decoder.decode({frameIndex:i});
      ctx.clearRect(0,0,44,24);ctx.drawImage(image,0,0);
      const rgba=ctx.getImageData(i ? 26 : 12,12,1,1).data;
      check(rgba[i*2]>200 && Math.abs(rgba[3]-(i?180:255)) < 3 && !ctx.getImageData(i?5:39,12,1,1).data[3],'colour or opacity '+i);
      check(Math.abs(image.duration-250000)<1000,'frame delay');
      image.close();
    }
    decoder.close();
  }
  ready.click();
  await wait(()=>!el('#modal[open]'),'save');
  await click('.asset-card.is-portrait [data-action=use-asset]');
  const action = [...document.querySelectorAll('[data-action=asset-portrait][data-scope=story]')].find(b=>b.innerText.includes('QA立绘'));
  check(action,'missing character');
  action.click();
  await wait(()=>el('#crop-apply'),'apply');
  check(!el('#crop-canvas') && el('#crop-apply').textContent.includes('动态'),'animated image flattened');
  await click('#crop-apply',350);
  await click('.sidebar [data-view=play]');
  const portrait = await wait(()=>el('.stage-portrait-img[alt^="QA立绘"]'),'stage actor');
  await portrait.decode();
  check(portrait.naturalWidth===44 && portrait.src.startsWith('data:image/webp;'),'stage image');
  return portrait.src;
}

// Optional integration check accepts a local model fixture (never bundled in a release).
async function exerciseLivePortrait(sample, bind = false) {
  const el = s => document.querySelector(s);
  const wait = async (f, why, n=200) => {
    for (let i=0;i<n;i++) {
      if (f()) return;
      const err = el('#psb-import .form-error')?.textContent;
      if (err) throw Error(why+' '+err);
      await new Promise(r=>setTimeout(r,80));
    }
    throw Error(why+' '+(el('#game-import-log')?.textContent || '').slice(-120));
  };
  el('.sidebar [data-view=stories]').click();
  await wait(()=>el('[data-action=game-workshop]'),'story import');
  el('[data-action=game-workshop]').click();
  await wait(()=>el('#game-import-form'),'zip picker');
  const files = new DataTransfer();
  const parts = (Array.isArray(sample) ? sample : [sample]).map(s => {
    const raw = atob(s), data = new Uint8Array(raw.length);
    for (let i=0; i<raw.length; i++) data[i]=raw.charCodeAt(i);
    return data;
  });
  files.items.add(new File(parts,'live.zip',{type:'application/zip'}));
  const input = el('#game-import-form input[type=file]');
  input.files = files.files;
  input.dispatchEvent(new Event('change',{bubbles:true}));
  el('#game-import-form').requestSubmit();
  await wait(()=>el('#psb-import [data-render]:enabled'),'Live2D ZIP auto-recognition');
  el('#psb-import [name=resolution]').value='640';
  el('#psb-import [data-render]').click();
  await wait(()=>el('#psb-import [data-save]:enabled'),'Live2D motion',1500);
  const preview=el('#psb-import img');
  const status=el('#psb-import [role=status].game-import-log').textContent;
  if (!preview.naturalWidth || !/([2-9]|\d{2,}) 帧/.test(status)) throw Error('empty or static Live2D '+status);
  const motion=el('#psb-import [name=motion]');
  if (bind) {
    const change = (element,value) => {
      element.value = value;
      element.dispatchEvent(new Event('change',{bubbles:true}));
    };
    window.step = 'Live2D asset ' + status;
    el('#psb-import [data-save]').click();
    await wait(()=>!el('#modal[open]'),'Live2D save');
    await wait(()=>el('.asset-card.is-portrait [data-action=use-asset]'),'new Live2D asset');
    el('.asset-card.is-portrait [data-action=use-asset]').click();
    await wait(()=>el('[data-live-target]'),'live targets');
    const target = el('[data-live-target]');
    const character = [...target.options].find(o=>o.text.includes('QA立绘'));
    if (!character) throw Error('missing QA character');
    target.value=character.value;
    el('[data-action=assign-live]').click();
    await wait(()=>el('[data-live-card][open]'),'assignment editor');
    await wait(()=>el('.live-preview canvas'),'model runtime in card');
    const selector = el('[data-rule]');
    const addPose = el('[data-pose-add]');
    const face = el('[data-face] option:not([value="-1"])')?.value;
    if (!addPose.hidden) {
      addPose.click();
      const slider = el('[data-axis]');
      if (!slider) throw Error('custom expressions need a slider');
      slider.value = 65;
      slider.dispatchEvent(new Event('input',{bubbles:true}));
      const input = el('[data-cue-name]');
      input.value = '参数表情验收';
      input.dispatchEvent(new Event('input',{bubbles:true}));
      input.dispatchEvent(new Event('change',{bubbles:true}));
      await wait(()=>el('.live-preview canvas')?.dataset.expression === selector.value, 'custom pose on role card');
    }
    if (face != null) {
      change(selector,face);
      await wait(()=>el('.live-preview canvas')?.dataset.expression===face,'expression preview');
      const input=el('[data-cue-tags]');
      input.value='测试情绪、暖意';
      input.dispatchEvent(new Event('input',{bubbles:true}));
      change(el('[data-face]'),face);
    }
    const action = el('[data-idle] option:not([value="-1"])')?.value;
    if (action != null) {
      change(selector,action);
      await wait(()=>el('.live-preview canvas')?.dataset.motion===action,'motion preview');
      change(el('[data-idle]'),action);
    }
    window.step = 'Live2D stage with ' + (selector.options.length-1) + ' differences';
    el('#character-form').requestSubmit();
    await wait(()=>!el('#modal[open]'),'save role');
    el('.sidebar [data-view=play]').click();
    await wait(()=>el('.stage-actor.live-ready canvas'),'runtime stage');
    const canvas=el('.stage-actor.live-ready canvas');
    if (!canvas.width || !canvas.height || (face != null && canvas.dataset.expression!==face) ||
      (action != null && canvas.dataset.motion !== action)) throw Error('stage cue mismatch');
    return window.step+' verified';
  }
  motion.selectedIndex=motion.options.length-1;
  motion.dispatchEvent(new Event('change',{bubbles:true}));
  if (preview.hasAttribute('src') || !el('#psb-import [data-save]').disabled) throw Error('stale Live2D preview');
  el('#psb-import [data-action=close-modal]').click();
  await wait(()=>!el('#modal[open]'),'close live preview');
  return status;
}
