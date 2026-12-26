(async () => {
  const frame = document.getElementById('mobile');
  const delay = ms => new Promise(r => setTimeout(r, ms));
  const log = [];
  const check = (ok, why) => { if (!ok) throw Error(why); };
  let error;
  try {
    const loaded = () => new Promise(resolve => frame.onload = resolve);
    const failure = loaded();
    frame.src = '/index.html?qa=1';
    await failure;
    for (let i=0; i<80 && !frame.contentDocument.querySelector('.boot button'); i++) await delay(100);
    const retry = frame.contentDocument.querySelector('.boot button');
    check(retry && retry.textContent === '重新加载', 'no recovery from missing module');
    const recovery = loaded();
    retry.click();
    await recovery;
    log.push('boot retry');
    const win = frame.contentWindow, doc = frame.contentDocument;
    const el = selector => frame.contentDocument.querySelector(selector);
    async function click(selector, wait=180) {
      check(el(selector), 'no ' + selector);
      el(selector).click();
      await delay(wait);
    }
    const open = name => click('.sidebar [data-view="'+name+'"]', 310);
    const resize = async (w,h) => {
      frame.width = String(w);
      frame.height = String(h);
      await delay(300);
      check(frame.contentDocument.documentElement.scrollWidth <= w+2, 'horizontal overflow '+w+': '+frame.contentDocument.documentElement.scrollWidth);
    };
    for(let i=0; i<80 && !el('.sidebar .nav-item'); i++) await delay(100);
    check(doc.documentElement.classList.contains('native-android'), 'android styles');
    await open('theme');
    await Promise.all(bundledFonts.map(async name => {
      const faces = await doc.fonts.load('16px "' + name + '"');
      check(faces.length > 0 && faces[0].status === 'loaded', 'font '+name);
    }));
    log.push(bundledFonts.length+' fonts');
    const slider = el('.theme-page-editor [data-theme="radius"]');
    for (const radius of [14, 20]) {
      slider.value = String(radius);
      slider.dispatchEvent(new win.Event('input', {bubbles:true}));
      await delay(360);
      const box = el('.theme-preview .dialogue-box');
      check(win.getComputedStyle(box).borderTopLeftRadius === radius + 'px', 'radius '+radius);
    }
    log.push('theme');
    await win.exerciseSelectMenu();
    log.push('theme font + model menu');
    const sizes = [[320,640],[360,780],[390,844],[420,500],[530,460],[800,1140],
      [1280,800],[1024,768],[844,390],[740,330],[640,360]];
    for (const [w,h] of sizes) {
      await resize(w,h);
      await win.exerciseSelectMenu(true);
      const rect = selector => el(selector).getBoundingClientRect();
      const preview = rect('.theme-preview'), editor = rect('.theme-page-editor'), box = rect('.theme-preview .dialogue-box');
      check(box.width>0 && box.top >= preview.top-1 && box.bottom <= preview.bottom+1, 'detached preview '+w);
      if (w<h) check(editor.bottom <= preview.top+1, 'portrait order '+w);
      if (w>=1200) check(editor.right <= preview.left+1, 'landscape order '+w);
      log.push(w+'x'+h);
    }
    await resize(800,1140);
    await open('connections');
    for (const name of ['image','tts']) {
      await click('#connection-tab-'+name, 360);
      await win.exerciseCanvas(el('#'+name+'-workflow-studio-mount'), name, resize);
      log.push(name);
    }
    await resize(1280,800);
    await open('plugins');
    for (const name of ['vector','decision']) {
      await click('[data-tool-id="'+name+'-workflow"]', 400);
      await win.exerciseCanvas(el('[data-memory-canvas]'), name, resize);
      await click('[data-action="close-memory-workflow"]', 300);
      log.push(name);
    }
    const mod = await win.timelineModule();
    const host = doc.createElement('section');
    host.style.cssText = 'position:fixed;inset:10px;z-index:999';
    doc.body.append(host);
    const items = ['a','b'].map((id,depth) => ({id, depth, row:0, node:{id, title:id, text:id}}));
    const canvas = mod.mountStoryTimelineCanvas(host,{layout:{items, edges:[{id:'a-b',fromId:'a',toId:'b'}],entryNodeId:'a'}});
    await delay(200);
    await win.exerciseCanvas(host,'timeline',resize);
    canvas.destroy();
    host.remove();
    log.push('timeline');
    await open('stories');
    await click('[data-action="game-workshop"]');
    const picker = el('#game-import-form .file-picker-control');
    check(picker?.control?.type === 'file' && win.getComputedStyle(picker).userSelect === 'none'
      && win.getComputedStyle(el('#story-import-formats')).userSelect !== 'none', 'touch file picker');
    await click('#game-import-form [data-action="close-modal"]');
    log.push('file input label and selectable help');
    await click('[data-action="new-story"]');
    const form = el('#new-story-form');
    for (const [name,value] of Object.entries({title:'独立资料库测试',mode:'demo',scene:'公园',summary:'今天晴。',worldId:'',userCardId:''}))
      form.elements.namedItem(name).value = value;
    form.requestSubmit();
    await delay(850);
    check(el('.stage'), 'demo stage');
    const animated = await win.exercisePortrait(async () => {
      const rect = selector => el('#psb-import ' + selector).getBoundingClientRect();
      for (const [w,h] of sizes) {
        await resize(w,h);
        const content = el('#psb-import .motion-scroll');
        check(content.scrollWidth <= content.clientWidth+2, 'wide portrait form '+w);
        const fields = rect('.motion-fields'), preview = rect('.use-asset-preview');
        if (w<h) check(fields.bottom <= preview.top+1, 'portrait stack '+w);
        if (w>=600 && w>h) check(fields.right <= preview.left+1, 'landscape preview '+w);
        for (const action of el('#psb-import .modal-actions').querySelectorAll('button')) {
          const r=action.getBoundingClientRect();
          const top=doc.elementFromPoint(r.left+r.width/2, r.top+r.height/2);
          check(r.bottom<=h+1 && r.x>=0 && r.right<=w+1 && action.contains(top),'hidden preview controls '+w+' x '+h+' '+action.textContent);
        }
      }
      await resize(800,1140);
      log.push('static compositing, animated GIF, PSD/PSB, motion controls in 11 sizes');
    });
    log.push('noa -> PSB -> animated WebP -> actor');
    await resize(844,390);
    await click('[data-action="quick-save"]', 550);
    const store = await win.storeModule();
    await store.flushDesktop();
    const saved = (await store.load()).saves[0]?.id;
    check(saved, 'missing save');
    check(win.faults.length === 0, win.faults.join(', '));
    await new Promise(resolve => { frame.onload = resolve; win.location.reload(); });
    await delay(700);
    const reopened = await frame.contentWindow.storeModule();
    check((await reopened.load()).saves.some(item => item.id === saved), 'missing save after reload');
    check((await reopened.load()).characters.find(c=>c.name === 'QA立绘')?.portrait === animated, 'animation lost on reload');
    log.push('demo + save + reload');
    await win.exercisePlaybackStorage();
    check(win.faults.length === 0, win.faults.join(', '));
    await new Promise(resolve => { frame.onload = resolve; win.location.reload(); });
    await delay(700);
    await win.exercisePlaybackUI();
    const problems = [];
    for (const [w,h] of sizes) {
      await resize(w,h);
      const rect = selector => el(selector)?.getBoundingClientRect();
      const stage = rect('.stage'), dialogue = rect('.stage .dialogue-box');
      const inside = (a,b) => a?.width>0 && a.height>0 && a.top>=b.top-1 && a.left>=b.left-1 && a.right<=b.right+1 && a.bottom<=b.bottom+1;
      if (!inside(dialogue,stage)) problems.push(w+' dialogue');
      for (const control of ['.dialogue-insert-btn','.next-line','.line-voice','#dialogue-text']) {
        if (!inside(rect(control),dialogue)) problems.push(w+' '+control);
      }
      // Branches can have more than four responses. Flex centering used to
      // put the first few buttons above the start of the scrollable area.
      const choices = el('.stage .choices');
      const sample = '<button class="choice" type="button"><span class="choice-number">01</span><span class="choice-text">继续与队友一起调查</span></button>';
      choices.innerHTML = sample.repeat(8);
      const text = el('#dialogue-text');
      const beforeText = text.innerHTML;
      text.textContent = '这条对白要占几行，选项依然能正常点击。'.repeat(18);
      choices.scrollTop = 0;
      const list = choices.getBoundingClientRect();
      if (!inside(list,stage) || list.top < rect('.stage-top').bottom-1 || list.bottom > rect('.stage .dialogue-box').top+1) {
        problems.push(w+' overlapping response list');
      }
      if (!inside(rect('.choice:first-child'),list)) problems.push(w+' first response');
      choices.scrollTop = choices.scrollHeight;
      if (!inside(rect('.choice:last-child'),list)) problems.push(w+' final response');
      choices.innerHTML = sample;
      const single = rect('.choice');
      if (Math.abs((single.top+single.bottom)-(list.top+list.bottom))>2) problems.push(w+' short list off center');
      choices.replaceChildren();
      text.innerHTML = beforeText;

      const end = frame.contentDocument.createElement('div');
      end.className = 'ending-overlay';
      end.innerHTML = '<span class="ending-badge">故事抵达了一个终点</span><h2>最后的约定</h2><p>'
        + '故事已经告一段落，仍可回溯到上一个选择。'.repeat(28)
        + '</p><div class="ending-actions"><button class="btn">回溯</button><button class="btn">自定义开篇</button></div>';
      el('.stage').append(end);
      if (!inside(rect('.ending-badge'),stage)) problems.push(w+' clipped ending title');
      end.scrollTop = end.scrollHeight;
      if (!inside(rect('.ending-actions'),stage)) problems.push(w+' clipped ending controls');
      end.remove();
      await click('.dialogue-insert-btn',100);
      const row = rect('#stage-inline-composer');
      for (const part of ['input[name="utterance"]','.stage-reply-close','[type="submit"]','.stage-ai-assist-btn']) {
        const b = rect('#stage-inline-composer ' + part);
        if (!inside(b,row) || b.left<0 || b.right>w) problems.push(w+' composer '+part);
      }
      await click('.stage-reply-close',100);
    }
    check(!problems.length, 'clipped controls: '+problems.join(', '));
    log.push('stage, 8 responses, long ending and input controls in '+sizes.length+' sizes');
    log.push('10,473 lines + incremental saves + reopen + paging + rollback + custom route + offline dialogue');
    const exited = new Promise(resolve => { win.AndroidBridge.exitReady = (id, ok) => resolve(id === 'qa' && ok); });
    check(win.__galgamePrepareExit('qa') === true && await exited, 'flush on exit');
    log.push('exit flush');
  } catch (e) { error = String(e)+' '+e.stack; }
  await fetch('/result', {method:'POST',body:JSON.stringify({log,error,faults:frame.contentWindow.faults})});
})();
