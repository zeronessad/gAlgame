const check = (condition, message) => { if (!condition) throw Error(message); };
const delay = ms => new Promise(r=>setTimeout(r,ms));
const call = async (name, payload={}) => {
  const response = await fetch('/api/'+name,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
  if (!response.ok) throw Error(name+' '+response.status);
  return response.json();
};
window.step = 'API';
const health = await (await fetch('/api/health')).json();
check(health.ok && health.name==='gAlgame','health');
const list = await call('plugins/local');
check(list.plugins.length === 3,'plugins');
const mcp = await call('mcp/status');
check(mcp.ok && mcp.nodePath.endsWith('node.exe') && mcp.endpoint.endsWith('/mcp'),'MCP');
const {tools} = await call('unpack/tools');
check(tools.resources.includes('GARbro-Mod') && tools.images.includes('GARbro-Mod'),'GARbro');
window.step = 'Workspace';
const store = await import('/src/store.js');
await store.flushDesktop();
const state = await store.load();
check(state.settings.imageWorkflows.length && state.settings.ttsWorkflows.length,'workflows');
const id = 'desktop-test';
if (round === 'reopen') {
  window.step = 'Reopen the last chapter after a failed save and retry';
  const saved = state.saves.some(slot => slot.kind === 'auto' && slot.story.nodeId === 'n2');
  check(saved && state.story.nodeId === 'n3' && state.story.history.length === 3
    && state.story.flags.进度 === 4 && !state.story.endingId, 'reopen the recovered chapter');
  return;
}
if (round === 'resume') {
  window.step = 'Resume paged playback and play selected timeline';
  await exercisePlaybackUI();
  window.step = 'Close while the new chapter is waiting for its first paint';
  const request = window.requestAnimationFrame;
  try {
    // Cover the gap after the DOM changes and before the deferred full save.
    window.requestAnimationFrame = callback => request(() => setTimeout(callback, 150));
    document.querySelector('.stage .next-line').click();
    const chapterVisible = () => document.querySelector('.story-kicker')?.textContent.includes('下一章');
    for (let i = 0; i < 100 && !chapterVisible(); i++) await delay(5);
    check(chapterVisible(), 'chapter navigation');
    await window.__finishDesktopWrites();
    const after = await store.load();
    check(after.story.nodeId === 'n2' && after.story.history.length === 2
      && after.saves.some(slot => slot.kind === 'auto' && slot.story.nodeId === 'n2'), 'chapter and autosave on close');
  } finally { window.requestAnimationFrame = request; }
  window.step = 'Refuse silent exit on failed write, then retry';
  const put = IDBObjectStore.prototype.put;
  let failures = 0;
  try {
    IDBObjectStore.prototype.put = function (value, key) {
      if (key === 'state') {
        failures++;
        throw new DOMException('Simulated disk full', 'QuotaExceededError');
      }
      return put.apply(this, arguments);
    };
    document.querySelector('.stage .next-line').click();
    for (let i = 0; i < 150 && !failures; i++) await delay(20);
    await window.__finishDesktopWrites();
    check(failures >= 2 && window.__desktopExitIssue === 'failed', 'report failed write to the desktop shell');
    check((await store.load()).story.nodeId === 'n2', 'previous chapter still readable');
  } finally { IDBObjectStore.prototype.put = put; }
  await window.__finishDesktopWrites();
  check(!window.__desktopExitIssue && (await store.load()).story.nodeId === 'n3', 'retry newest frame on exit');
  return;
}
if (round === 'cues') {
  const role = state.characters.find(c=>c.name === 'QA立绘');
  const live = role.live2d;
  const original = live.rules.find(r=>r.kind==='expression' && r.enabled && r.index !== live.face);
  const ai = live.rules.find(r=>r.kind==='action' && r.enabled && r.index !== live.idle);
  const canvas = () => document.querySelector('.stage-actor.live-ready canvas');
  async function see(label,expression,motion) {
    window.step=label+' expression='+expression+' motion='+motion;
    for (let n=0;n<110;n++) {
      const c=canvas();
      if (c && Number(c.dataset.expression)===expression && Number(c.dataset.motion)===motion) {
        await delay(230);
        return c;
      }
      await delay(60);
    }
    throw Error(label+' cue mismatch '+JSON.stringify({...canvas()?.dataset})+' '+document.querySelector('#toast')?.innerText);
  }
  const first = await see('Scripted sprite',original?.index ?? live.face,live.idle);
  const advance = () => document.querySelector('.stage .next-line').click();
  for (let i=0;i<2 && document.querySelector('#dialogue-text')?.textContent!=='第二句';i++) {
    advance();
    await delay(420);
  }
  const next = await see('Script transition',live.face,live.idle);
  check(first === next,'WebGL context replaced between adjacent lines');
  const actor = next.closest('.stage-actor');
  check(!actor.classList.contains('is-speaking') && getComputedStyle(actor.querySelector('img')).display==='none',
    'the speaker switched but the live poster reappeared');
  const bounds=next.getBoundingClientRect(), box=document.querySelector('.stage .dialogue-box').getBoundingClientRect();
  check(bounds.width>0 && bounds.height>0 && bounds.top+bounds.height/2<box.top, 'centred model behind dialogue');
  document.querySelector('.sidebar [data-view=saves]').click();
  await delay(350);
  const target = state.saves.find(s=>s.label==='QA-AI');
  const load = document.querySelector('[data-action=load-save][data-save-id="'+target.id+'"]');
  check(load,'missing AI save');
  load.click();
  await see('Restored AI speech',live.face,ai?.index ?? live.idle);
  check(document.querySelector('#dialogue-text')?.textContent?.includes('回应'),'AI line restored');
  return;
}
if (round === 'zip') {
  window.step='Package worker and ZIP';
  const {importGame} = await import('/plugins/galgame-unpacker/unpacker.js');
  const {packGameZip,unpackGameZip} = await import('/src/story-graph.js');
  const script = JSON.stringify({nodes:[{id:'start',text:'打开窗户。',speaker:'旁白',bg:'room.png'}]});
  const input = new Map([['script.json',new Blob([script])],['bg/room.png',new Blob([new Uint8Array(17*1024*1024)])]]);
  const game = await importGame(input,{title:'导入测试'});
  const zip = await packGameZip(game,{asBlob:true});
  const imported = await unpackGameZip(zip);
  check(imported.graph.nodes[0].text==='打开窗户。','ZIP decode');
  const res = await fetch('/api/unpack/save-zip?title='+encodeURIComponent('桌面测试'),{
    method:'POST',headers:{'Content-Type':'application/zip'},body:zip});
  check(res.ok && (await res.json()).savedPath.endsWith('桌面测试.zip'),'ZIP save');
  const packages = await call('unpack/local-list');
  check(packages.files.some(f=>f.name==='桌面测试.zip'),'ZIP directory');
  await call('unpack/local-delete',{name:'桌面测试.zip'});
  window.step='Resume a legacy timeline with an early ending';
  const {beginTimelineRun,compileTimeline,stepTimelineRun} = await import('/src/story-timeline-runtime.js');
  const {emptyStory} = await import('/src/engine.js');
  const {getActiveTimelineWorkflow} = await import('/src/story-studio.js');
  const testRun = structuredClone(state);
  const condition = {flag:'温度',op:'>=',value:1};
  const route = testRun.games.route = {id:'route',timelines:[],
    manifest:{title:'终点验证',entryNodeId:'open',initialFlags:{温度:1},endings:[{nodeId:'end',title:'终点',conditions:[condition]}]},
    graph:{nodes:['open','middle','end'].map((id,i)=>({id,text:id,choices:[],flagsDelta:{},nextNodeId:['middle','end',null][i]}))}};
  testRun.story = {...emptyStory(),active:true,id:'recover-run',title:'终点验证'};
  testRun.world = {...testRun.world,initialFlags:{温度:1},endings:[{id:'rule',nodeId:'end',title:'终点',mode:'all',conditions:[condition]}]};
  const flow = getActiveTimelineWorkflow(route,{kind:'game'});
  beginTimelineRun(testRun,flow,route);
  check(!testRun.story.endingId,'no early ending on first line');
  Object.assign(testRun.story,{endingId:'rule',endingTitle:'终点'});
  await store.persist(testRun);
  const recovered = await store.load();
  check(recovered.story.nodeId==='open' && !recovered.story.endingId,'recovered previous workspace');
  const plan = compileTimeline(flow,recovered.games.route,recovered.world.initialFlags);
  check(stepTimelineRun(recovered,plan) && !recovered.story.endingId,'advance after recovery');
  check(stepTimelineRun(recovered,plan) && recovered.story.endingId==='end','only the real final node ends');
  window.step='Immutable graph, replace, remove';
  const graph = {nodes: Array.from({length:10473}, (_, i) => ({id: 'n'+i, text: '测试对白'+i}))};
  state.games[id] = {id, graph};
  await store.persist(state);
  state.games[id].replay = {nodeId: 'n17'};
  await store.persist(state);
  const savedGame = (await store.load()).games[id];
  check(savedGame.graph.nodes[10472].text==='测试对白10472' && savedGame.replay.nodeId==='n17', 'graph reload');
  state.games[id].graph = {nodes:[{id:'replaced'}]};
  window.step='Failed transaction preserves the previous graph, cursor and media';
  let rolledBack = false;
  try {
    await store.persist(state, {addMedia:{gameId:id, path:'m/a.png', blob:new Blob(['duplicate'])}});
  } catch (error) { rolledBack = error.name === 'ConstraintError'; }
  check(rolledBack, 'duplicate media must abort');
  const original = (await store.load()).games[id];
  check(original.graph.nodes.length===10473 && original.replay.nodeId==='n17', 'graph rollback');
  check(await (await store.getGameMedia(id,'m/a.png')).text()==='sample', 'media rollback');
  window.step='Retry graph replacement';
  await store.persist(state);
  check((await store.load()).games[id].graph.nodes[0].id==='replaced', 'graph replacement');
  delete state.games[id];
  await store.persist(state);
  check(!(await store.load()).games[id], 'graph removal');
  window.step='Large reference';
  const index=state.settings.imageWorkflows[0].nodes[0];
  index.data.qaReference='a'.repeat(5000000);
  await store.persist(state);
  check((await store.load()).settings.imageWorkflows[0].nodes[0].data.qaReference.length === 5000000,'large workflow data');
  delete index.data.qaReference;
  await store.persist(state);
  window.step = 'Script and timeline incremental commits';
  await exercisePlaybackStorage();
  return;
}
if(round==='write'){
  if(!state.userCards.some(c=>c.id===id)) state.userCards.push({id,name:'测试甲'});
  if(!state.worldLibrary.some(c=>c.id===id)) state.worldLibrary.push({id,name:'测试世界'});
  state.settings.llm.model = 'local-test-model';
  state.settings.llm.apiKey = 'not-a-real-credential';
  if(!state.settings.imageWorkflowPresets.some(c=>c.id===id)) state.settings.imageWorkflowPresets.push({id, name:'测试预设'});
  await store.putGameMedia(id,[['m/a.png',new Blob(['sample'],{type:'image/png'})]]);
  const outcome = await store.persist(state);
  check(!outcome.configError,'config save');
} else {
  check(state.userCards.some(c=>c.id===id && c.name==='测试甲'),'card after relaunch');
  check(state.worldLibrary.some(c=>c.id===id && c.name==='测试世界'),'world after relaunch');
  check(state.settings.imageWorkflowPresets.some(c=>c.id===id),'presets after relaunch');
  check(state.settings.llm.apiKey==='not-a-real-credential' && state.settings.llm.model==='local-test-model','config after relaunch');
  check(await (await store.getGameMedia(id,'m/a.png')).text()==='sample','media after relaunch');
}
window.step='UI';
const views=[...document.querySelectorAll('.sidebar .nav-item')].map(b=>b.dataset.view);
check(views.length>=8,'sidebar');
for(const v of views) {
  window.step='UI '+v;
  document.querySelector('.sidebar .nav-item[data-view="'+v+'"]').click();
  await delay(260);
  check(document.getElementById('main').innerText.trim().length>0,'empty '+v);
  if (v === 'theme' && round === 'story') await exerciseSelectMenu();
  if (v === 'connections') {
    for (const tab of ['image','tts']) {
      window.step='Workflow '+tab;
      document.querySelector('#connection-tab-'+tab).click();
      await delay(220);
      check(document.querySelectorAll('#'+tab+'-workflow-studio-mount .rf-node').length >= 3,tab+' graph');
      if(round==='story') await exerciseCanvas(document.querySelector('#'+tab+'-workflow-studio-mount'),tab);
    }
  }
  if (v === 'plugins') {
    for (const kind of ['vector','decision']) {
      window.step='Workflow '+kind;
      document.querySelector('[data-tool-id="'+kind+'-workflow"]').click();
      await delay(320);
      check(document.querySelectorAll('[data-memory-canvas] .rf-node').length >= 2,kind+' graph');
      if(round==='story') await exerciseCanvas(document.querySelector('[data-memory-canvas]'),kind);
      document.querySelector('[data-action="close-memory-workflow"]').click();
      await delay(180);
    }
  }
}
if(round==='story'){
  window.step='Story';
  document.querySelector('.sidebar .nav-item[data-view="stories"]').click();
  await delay(260);
  document.querySelector('[data-action="new-story"]').click();
  await delay(140);
  const form=document.getElementById('new-story-form');
  for (const [name,value] of Object.entries({title:'桌面应用验证',mode:'demo',scene:'公园',summary:'今天是个好天气。',worldId:'',userCardId:''}))
    form.elements.namedItem(name).value=value;
  form.requestSubmit();
  await delay(800);
  check(document.querySelector('.stage'),'story stage');
  window.step='PSB import+binding';
  const portrait = await exercisePortrait();
  check(portrait.includes('image/webp'),'animation');
  if (window.qaLiveModel) {
    window.step='Live2D import + binding';
    window.step=await exerciseLivePortrait(window.qaLiveModel,true);
    delete window.qaLiveModel;
    await delay(240);
  }
  document.querySelector('[data-action="quick-save"]').click();
  await delay(500);
  await store.flushDesktop();
  check((await store.load()).saves.length>0,'manual save');
}
if(round==='read') {
  check((await store.load()).saves.length>0,'save after restart');
  const live = state.characters.find(c=>c.name==='QA立绘')?.live2d;
  if (live) {
    const saved=state.saves.find(s=>s.characters?.some(c=>c.live2d?.id === live.id));
    check(saved && (await store.getGameMedia(0,live.id))?.size,'model reference after restart');
    if (live.controls?.length) {
      const custom = live.rules.find(r => r.name === '参数表情验收');
      check(Object.values(custom?.pose || {}).includes(.65),'saved custom parameters');
    }
    window.step='Live2D restored ' + live.rules.length;
    await delay(200);
    const {openGameTimeline,forkGameTimeline,applyHijackStageDirection}=await import('/src/game-session.js');
    const {validateWorld,buildMessages,commitTurn,parseStageTurn,makeSave}=await import('/src/engine.js');
    const role = structuredClone(state.characters.find(c=>c.name==='QA立绘'));
    const original=role.live2d.rules.find(r=>r.kind==='expression' && r.enabled && r.index !== live.face);
    const ai=role.live2d.rules.find(r=>r.kind==='action' && r.enabled && r.index !== live.idle);
    if (original) original.sourceId='original-qa';
    if (ai) ai.tags.push('招呼测试');
    role.expressions.push({id:'original-qa',name:'指定原作差分',image:'orig-1',tags:['原作']});
    const sprite = src => ({characterKey:role.name,src,position:'center',activeSpeaker:true});
    const nodes=['第一句','第二句','第三句'].map((text,i)=>({id:'l'+i,text,speaker:i===1?'旁白':role.name,chapter:'一',
      nextNodeId:i===2?null:'l'+(i+1),choices:[],flagsSet:{},flagsDelta:{},sprites:[{...sprite('orig-'+(i+1)),activeSpeaker:i!==1}]}));
    const game={id:'live-qa',manifest:{title:'QA',entryNodeId:'l0',assets:{},mediaCatalog:{},initialFlags:{},endings:[]},
      graph:{entryNodeId:'l0',nodes},timelines:[],exploredNodeIds:[],replayHistory:[],
      lore:{world:validateWorld({...state.world,id:'qa-world',name:'QA'}),subworlds:[],characters:[role]}};
    state.games[game.id]=game;
    openGameTimeline(state,game);
    forkGameTimeline(state,game,{id:'qa-ai',name:'测试',instruction:'回应',nodeId:'l0'});
    if(ai) check(JSON.stringify(buildMessages(state,'测试')).includes('招呼测试'),'cue not sent');
    const reply = parseStageTurn(JSON.stringify({speaker:role.name,text:'回应',mood:'暖意',action:'招呼测试',present:[role.name]}));
    commitTurn(state,reply,'问候');
    applyHijackStageDirection(state,game,reply,'问候');
    state.saves.unshift(makeSave(state,'QA-AI'));
    openGameTimeline(state,game);
    await store.persist(state);
    await store.flushDesktop();
  }
  check(state.characters.some(c=>c.name==='QA立绘' && c.portrait.startsWith('data:image/webp;')),'animation after restart');
}
window.step='UI '+views.join(',');
