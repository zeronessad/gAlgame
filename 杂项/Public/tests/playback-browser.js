// Runs only inside the two disposable test profiles. Keep setup and resume in
// separate renderer processes/pages so in-memory caches cannot hide lost writes.
async function exercisePlaybackStorage() {
  const check = (ok, name) => { if (!ok) throw Error('playback: ' + name); };
  const store = await import('/src/store.js');
  const { emptyStory } = await import('/src/engine.js');
  const { getActiveTimelineWorkflow, createStoryProject } = await import('/src/story-studio.js');
  const { openGameTimeline, replayStep, rollbackScriptTo } = await import('/src/game-session.js');
  const { beginTimelineRun, compileTimeline, stepTimelineRun } = await import('/src/story-timeline-runtime.js');
  await store.flushDesktop();
  // Simulate a picker-backed ZIP entry that can be read but whose Blob
  // reference Chromium refuses to persist. Use a real IDB transaction on retry.
  const mediaId = 'qa-picker-' + crypto.randomUUID();
  const original = new Blob([new Uint8Array(8 * 1024 * 1024), 'END'], {type:'audio/wav'});
  const put = IDBObjectStore.prototype.put;
  let rejected = 0;
  try {
    IDBObjectStore.prototype.put = function(value, key) {
      if (key?.[0] === mediaId && value === original) {
        rejected++;
        throw new DOMException('Failed to write blobs (InvalidBlob)', 'UnknownError');
      }
      return put.apply(this,arguments);
    };
    await store.putGameMedia(mediaId, [['voice.wav',original]]);
    const saved = await store.getGameMedia(mediaId,'voice.wav');
    check(rejected === 1 && saved?.size === original.size && saved.type === original.type
      && (await saved.slice(-3).text()) === 'END', 'detached picker media');
  } finally {
    IDBObjectStore.prototype.put = put;
    await store.deleteGameMedia(mediaId);
  }
  const state = await store.load();
  const id = 'qa-long-run';
  const nodes = Array.from({ length: 10473 }, (_, i) => ({
    id: 'n' + i, text: '验证对白' + i, speaker: '旁白', chapter: '旅途', choices: [],
    flagsDelta: { 进度: 1 }, nextNodeId: i < 10472 ? 'n' + (i + 1) : null
  }));
  const world = { name: '测试', background: '', entries: [], endings: [], initialFlags: { 进度: 0 } };
  // The first line already satisfies the last node's numeric gate. Legacy
  // projects recorded that node as the rule ID without an explicit nodeId.
  const gate = { title:'归途', description:'', mode:'all', conditions:[{flag:'进度',op:'>=',value:1}] };
  const boundWorld = { ...world, endings:[{ ...gate, id:'n10472' }] };
  const game = state.games[id] = {
    id, graph: { nodes }, timelines: [], lore: { world: boundWorld, characters: [], subworlds: [] },
    manifest: { id, title: '长篇验证', entryNodeId: 'n0', initialFlags: { 进度: 0 }, assets: {}, endings: [{...gate,nodeId:'n10472'}] }
  };
  const second = 'qa-switch-run';
  state.games[second] = {
    id: second, graph: { nodes: [{
      ...nodes[0], text: '第二个故事', nextNodeId: null,
      choices: Array.from({length: 8}, (_,i) => ({
        text: '回应' + (i + 1), targetNodeId: 'n1', conditions: [], effects: { 进度: i + 1 }
      }))
    }, { ...nodes[1], nextNodeId: null, endingTitle: '测试终点' }] },
    timelines: [], lore: { world, characters: [], subworlds: [] }, manifest: { ...game.manifest, id: second, title: '切换测试', endings: [{ nodeId:'n1', title:'测试终点', conditions:[] }] }
  };
  // PC stores custom projects outside IndexedDB. Their frame must be
  // applied after joining the category files, and before reopening a slot.
  const project = createStoryProject({id:'qa-project',title:'自建长篇',mode:'live',entryNodeId:'n0',nodes:nodes.slice(0, 420)});
  project.nodes[2].chapter = '下一章';
  const own = getActiveTimelineWorkflow(project);
  state.stories.push(project);
  // No connection or external model is needed to follow prewritten lines.
  state.settings.llm.model = '';
  state.story = { ...emptyStory(), active:true, title:project.title, id:'qa-custom', storyProjectId:project.id };
  state.world = world;
  beginTimelineRun(state,own,null);
  const ownPlan = compileTimeline(own,null,world.initialFlags);
  await store.persist(state);
  for(let i=0;i<150;i++) check(stepTimelineRun(state,ownPlan),'advance custom');
  check((await store.persistPlayback(state)).playbackOnly,'custom incremental commit');
  const custom = await store.load();
  const savedProject = custom.stories.find(p=>p.id===project.id);
  check(savedProject.currentNodeId==='n150' && savedProject.snapshot.story.nodeId==='n150'
    && custom.story.history.length===150, 'custom rejoin and restore');
  openGameTimeline(state, game);
  await store.persist(state);
  const writes = [];
  for (let i = 0; i < 145; i++) {
    check(replayStep(state, game), 'advance script');
    if (i >= 120) writes.push(store.persistPlayback(state));
  }
  check((await Promise.all(writes)).every(result => result.playbackOnly), 'script incremental commits');
  const after = await store.load();
  check(after.story.nodeId === 'n145' && after.games[id].exploredNodeIds.length === 146, 'restore original progress');
  check(rollbackScriptTo(after, after.games[id]) && after.story.nodeId === 'n144', 'script rollback');
  state.story = { ...emptyStory(), active: true, id: 'qa-progress', title: game.manifest.title };
  const flow = getActiveTimelineWorkflow(game, { kind: 'game' });
  beginTimelineRun(state, flow, game);
  check(!state.story.endingId && state.story.nodeId === 'n0' && state.story.flags.进度 === 1,
    'a satisfied condition must wait for its destination');
  const plan = compileTimeline(flow, game, world.initialFlags);
  await store.persist(state);
  const commits = [];
  for (let i = 1; i <= 189; i++) {
    check(stepTimelineRun(state, plan), 'advance timeline');
    if (i % 10 === 0 || i === 189) commits.push(store.persistPlayback(state));
  }
  check((await Promise.all(commits)).every(result => result.playbackOnly), 'timeline incremental commits');
  await store.flushDesktop();
}

// Only the disposable Android profile exposes a mock bridge. A rejected ZIP
// should remain available for retry until it is replaced or dismissed.
async function exerciseZipPicker(check) {
  const bridge = window.AndroidBridge;
  if (!bridge || bridge.releaseImportedZip) return;
  const released = [];
  const modal = document.querySelector('#modal');
  bridge.releaseImportedZip = (name, size, modified) => released.push([name, size, modified]);
  try {
    const open = document.querySelector('[data-action="game-workshop"]');
    open.click();
    const form = modal.querySelector('#game-import-form');
    const input = form.elements.files;
    const choose = name => {
      const transfer = new DataTransfer();
      transfer.items.add(new File(['bad'], name, { lastModified: 1234 }));
      input.files = transfer.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    };
    choose('first.zip');
    for (let attempt = 0; attempt < 2; attempt++) {
      form.requestSubmit();
      for (let i = 0; input.disabled && i < 50; i++) await new Promise(done => setTimeout(done, 10));
      check(!input.disabled && modal.open && !released.length
        && form.querySelector('#game-import-log').textContent.includes('ZIP'), 'retry invalid ZIP');
    }
    choose('second.ZIP');
    check(released.length === 1 && released[0].join() === 'first.zip,3,1234', 'replace ZIP');
    const closed = new Promise(done => modal.addEventListener('close', done, {once:true}));
    form.querySelector('[data-action="close-modal"]').click();
    await closed;
    check(released.length === 2 && released[1][0] === 'second.ZIP', 'cancel ZIP');
    open.click();
    choose('late.zip');
    check(!input.isConnected && released.length === 3 && released[2][0] === 'late.zip', 'late ZIP');
  } finally {
    if (modal.open) modal.close();
    delete bridge.releaseImportedZip;
  }
}

async function exercisePlaybackUI() {
  const store = await import('/src/store.js');
  const el = selector => document.querySelector(selector);
  const check = (ok, name) => { if (!ok) throw Error('resume: ' + name); };
  const delay = ms => new Promise(done => setTimeout(done, ms));
  const click = async (selector, ms = 80) => {
    const target = el(selector);
    check(target && !target.disabled, selector);
    target.click();
    await delay(ms);
  };
  const load = async () => { await store.flushDesktop(); return store.load(); };
  const run = (await load()).story;
  check(run.mode === 'timeline' && run.nodeId === 'n189' && !run.endingId, 'timeline restart');
  check(run.history.length === 189 && run.sourceReplay.path.length === 190 && run.flags.进度 === 190, 'history, route, flags');
  check(el('.stage') && el('.dialogue-insert-btn'), 'stage and insertion button');
  await click('[data-action="history"]');
  check(document.querySelectorAll('.history-list .history-item').length === 80, 'history page size');
  check(el('.history-list').textContent.includes('验证对白189'), 'last page');
  await click('[data-history-page="1"]');
  await click('[data-history-page="2"]');
  check(el('.history-list').textContent.includes('验证对白0'), 'opening retained');
  await click('[data-history-page="0"]');
  await click('.history-list [data-action="rollback-to"][data-index="46"]', 400);
  const back = (await load()).story;
  check(back.nodeId === 'n187' && back.history.length === 187 && back.flags.进度 === 188, 'rollback from history');
  await click('[data-action="game-timeline"]', 500);
  await click('[data-action="story-tl-new"]', 240);
  const form = el('#workflow-name-form');
  check(form, 'new workflow modal');
  form.elements.namedItem('value').value = '独立时间轴';
  form.requestSubmit();
  await delay(550);
  const game = (await load()).games['qa-long-run'];
  const flow = game.timelineWorkflows.find(item => item.name === '独立时间轴');
  check(flow && flow.id === game.activeTimelineWorkflowId, 'new timeline saved');
  await click('[data-action="story-start-fresh"]', 550);
  const fresh = (await load()).story;
  check(fresh.timelineWorkflowId === flow.id && fresh.nodeId === 'n0' && !fresh.endingId, 'start selected workflow');
  check(fresh.history.length === 0 && fresh.checkpoints.length === 0, 'clean restart');
  await click('[data-action="game-timeline"]', 300);
  await click('[data-action="story-tl-delete"]');
  await click('[data-action="confirm-action"]', 400);
  const edited = await load();
  check(!edited.games[game.id].timelineWorkflows.some(item => item.id === flow.id), 'removed from library');
  const { currentTimelineWorkflow, compileTimeline, stepTimelineRun } = await import('/src/story-timeline-runtime.js');
  const { workflow, source } = currentTimelineWorkflow(edited);
  check(workflow?.id === flow.id && stepTimelineRun(edited, compileTimeline(workflow, source, edited.world.initialFlags)),
    'removed workflow still plays');
  const { makeSave, validateSaveSnapshot } = await import('/src/engine.js');
  const save = makeSave(edited, '独立时间轴进度');
  validateSaveSnapshot(save);
  const { restoreWorkspaceSnapshot } = await import('/src/game-session.js');
  restoreWorkspaceSnapshot(edited, save);
  check(currentTimelineWorkflow(edited).workflow?.id === flow.id && edited.story.nodeId === 'n1', 'slot retains route');
  await click('[data-action="story-start-fresh"]', 500);
  const restarted = await load();
  check(restarted.story.timelineWorkflowId !== flow.id && !restarted.story.retainedWorkflow && !restarted.story.endingId,
    'fresh start follows the library');
  await click('.stage .next-line', 450);
  const moved = await load();
  check(moved.story.nodeId === 'n1', 'advance before story switch');
  const library = async () => {
    await click('.sidebar [data-view="stories"]', 260);
    if (el('[data-action="story-editor-back"]')) await click('[data-action="story-editor-back"]', 300);
  };
  for (let pass = 0; pass < 2; pass++) {
    await library();
    if (!pass) await exerciseZipPicker(check);
    await click('[data-action="story-continue"][data-id="qa-switch-run"]', 400);
    const second = await load();
    check(second.story.gameId === 'qa-switch-run' && second.story.nodeId === 'n0', 'second story');
    check(second.saves.filter(slot => slot.kind === 'switch' && slot.story.gameId === game.id).length === 1, 'one resume slot');
    const choices = el('.stage .choices');
    check(choices.children.length === 8 && choices.scrollTop === 0, 'all eight responses on resume');
    const index = pass === 0 ? 7 : 0;
    if (index) choices.scrollTop = choices.scrollHeight;
    const list = choices.getBoundingClientRect();
    const item = choices.children[index].getBoundingClientRect();
    check(item.top >= list.top - 1 && item.bottom <= list.bottom + 1, 'response ' + index + ' within the list');
    await click('.stage .choice[data-index="' + index + '"]', 300);
    const chosen = (await load()).story;
    check(chosen.nodeId === 'n1' && chosen.flags.进度 === index + 3, 'distinct effects despite a shared destination');
    await click('.stage-tools [data-action="rollback"]', 300);
    check((await load()).story.nodeId === 'n0' && el('.stage .choices').scrollTop === 0, 'response list reset after rollback');
    if (pass===1) {
      // Jumping directly to the true end gives no checkpoint to roll back.
      await click('[data-action="game-timeline"]', 250);
      const target = el('.story-rf-node[data-node-id="n1"]');
      check(target, 'terminal on timeline');
      target.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
      await click('[data-action="play-timeline-node"][data-node-id="n1"]', 400);
      check(el('.ending-overlay') && !el('.ending-overlay [data-action="rollback"]'), 'no empty rollback');
      await click('.ending-overlay [data-action="game-timeline"]', 240);
      check(el('.story-rf-node[data-node-id="n0"]'), 'return from a direct ending');
    }
    await library();
    await click('[data-action="story-continue"][data-id="qa-long-run"]', 450);
    const returned = await load();
    check(returned.story.nodeId === 'n1' && returned.story.timelineWorkflowId === moved.story.timelineWorkflowId
      && returned.story.history.length === 1 && !returned.story.endingId, 'resume the exact timeline');
  }
  await library();
  await click('[data-action="story-start-fresh"][data-id="qa-project"]', 400);
  const offline = await load();
  check(offline.story.storyProjectId === 'qa-project' && offline.story.nodeId === 'n0' && !offline.story.endingId,
    'open prewritten live-mode content without a model');
  await click('.stage .next-line', 350);
  check((await load()).story.nodeId === 'n1', 'advance authored dialogue offline');
  await click('.stage [data-action="toggle-stage-reply"]');
  const composer = el('#stage-inline-composer');
  const draft = '暂未发送的插话';
  composer.elements.utterance.value = draft;
  composer.requestSubmit();
  await delay(650);
  const returnedInput = el('#stage-inline-composer input[name="utterance"]');
  check(returnedInput?.value === draft && !returnedInput.form.hidden, 'preserve an unsent reply');
  const snapshot = (await load()).story;
  check(snapshot.nodeId === 'n1' && snapshot.history.length === 1 && snapshot.flags.进度 === 2,
    'failed generation must not invent a reply or move the cursor');
  await click('#stage-inline-composer .stage-reply-close', 160);
  check(el('#stage-inline-composer').hidden, 'close composer after failed generation');
}
