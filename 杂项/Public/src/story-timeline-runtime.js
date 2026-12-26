import { bindLegacyEndingRules, checkEnding, recoverTimelineEnding, resolveNodeEnding, clone, emptyStory, isValidStoryFlagKey, pushStageCheckpoint, resolveStoryFlagKey, uid } from './engine.js';
import { advanceReplay, jumpReplay, replayNode, startReplay, visibleChoices } from './story-graph.js';
import { isProtagonistSpeaker, replaceProtagonistNamesInText, resolveProtagonistSpeaker } from './protagonist.js';
import { conditionTargets, TIMELINE_OPERATORS } from './story-studio.js';
import { stageTimelineSource } from './story-save.js';

const compiled = new WeakMap();
const validCondition = item => item && isValidStoryFlagKey(item.flag)
  && TIMELINE_OPERATORS.includes(item.op) && Number.isFinite(item.value);

// Retain the original script between displayed milestones. Only an edited
// connection replaces the corresponding original jump.
export function compileTimeline(workflow, source = null, initialFlags = {}) {
  const cached = compiled.get(workflow);
  // A loaded save wraps the game in a new Proxy on each read. Key the cache
  // by the actual script and settings, not the short-lived wrapper.
  if (cached && cached.graph === source?.graph && cached.manifest === source?.manifest
      && cached.game.id === source?.id && cached.updatedAt === workflow.updatedAt
      && cached.nodes === workflow.nodes && cached.flags === initialFlags) return cached.game;
  const flags = { ...source?.manifest?.initialFlags, ...initialFlags };
  const flagKey = name => resolveStoryFlagKey(flags, name) || name;
  const numericChanges = input => Object.fromEntries(Object.entries(input || {})
    .filter(([key, value]) => isValidStoryFlagKey(key) && Number.isFinite(value))
    .map(([key, value]) => [flagKey(key), value]));
  const original = new Map((source?.graph?.nodes || []).map(node => [node.id, node]));
  const authored = new Map((workflow.nodes || []).map(node => [node.id, node]));
  const removed = new Set(workflow.removedCanonNodeIds || []);
  const exists = id => Boolean(id && (authored.has(id) || (original.has(id) && !removed.has(id))));
  const target = id => exists(id) ? id : null;
  const projectTarget = id => {
    const seen = new Set();
    while (id && !seen.has(id)) {
      if (authored.has(id)) return id;
      seen.add(id);
      const node = original.get(id);
      id = node?.callNodeId || node?.branches?.[0]?.targetNodeId || node?.nextNodeId;
    }
    return null;
  };
  const recoveredChoices = new Set();
  const edits = [...authored.values()].map(node => {
    const base = node.canonNodeId === node.id ? original.get(node.id) : null;
    const originalNext = Object.hasOwn(node, 'canonNextId') ? node.canonNextId : projectTarget(base?.nextNodeId);
    let nextNodeId = base && (node.nextNodeId || null) === (originalNext || null) ? base.nextNodeId : node.nextNodeId;
    const used = new Set();
    let choices = (node.choices || []).map(choice => {
      const index = choice.canonChoiceIndex ?? base?.choices?.findIndex((item, i) =>
        !used.has(i) && projectTarget(item.targetNodeId) === choice.targetNodeId);
      const originalChoice = base?.choices?.[index];
      if (originalChoice) used.add(index);
      const sameTarget = originalChoice && (choice.canonTargetId ?? projectTarget(originalChoice.targetNodeId)) === choice.targetNodeId;
      return {
        text: choice.text,
        targetNodeId: target(sameTarget ? originalChoice.targetNodeId : choice.targetNodeId),
        conditions: (choice.conditions ?? originalChoice?.conditions ?? []).filter(validCondition)
          .map(condition => ({ ...condition, flag: flagKey(condition.flag) })),
        effects: numericChanges(originalChoice && choice.canonChoiceIndex == null && !Object.keys(choice.effects || {}).length
          ? originalChoice.effects : choice.effects)
      };
    }).filter(choice => choice.targetNodeId);
    // Old projections skipped destinations that require the caller's stack.
    // Restore only commands with no static destination. A new projection marks
    // its choices complete so deleting one in the editor always sticks.
    if (base?.choices?.length && !node.canonChoicesComplete) {
      base.choices.forEach((choice, index) => {
        if (used.has(index) || !exists(choice.targetNodeId) || projectTarget(choice.targetNodeId)) return;
        if (Object.hasOwn(node, 'canonNextId') && !original.get(choice.targetNodeId)?.internal) return;
        choices.splice(index, 0, choice);
        recoveredChoices.add(node.id);
      });
    }

    let branches = [];
    let isEnding = Boolean(node.isEnding || node.nodeKind === 'ending');
    if (node.isCanonEnding && base && (base.nextNodeId || base.choices?.length)) isEnding = false;
    if (node.nodeKind === 'condition') {
      const { trueNodeId, falseNodeId } = conditionTargets(node);
      const { flag, op, value } = node.condition || {};
      const test = { flag, op, value };
      if (exists(trueNodeId) && validCondition(test)) branches = [{ targetNodeId: trueNodeId, conditions: [{ ...test, flag: flagKey(test.flag) }] }];
      nextNodeId = falseNodeId;
      choices = [];
    } else if (node.nodeKind === 'rejoin') {
      nextNodeId = node.rejoinTargetId;
      choices = [];
    } else if (isEnding) {
      nextNodeId = null;
      choices = [];
    }
    return {
      ...base,
      id: node.id,
      nodeKind: node.nodeKind,
      chapter: node.chapter || base?.chapter,
      sceneTitle: node.scene || base?.sceneTitle,
      speaker: node.speaker,
      text: node.text,
      mood: node.mood,
      background: node.bg,
      nextNodeId: target(nextNodeId),
      flagsDelta: { ...base?.flagsDelta, ...numericChanges(node.flagsDelta) },
      choices,
      branches,
      internal: node.nodeKind === 'condition',
      // A leaf in an imported script is a stopping point, not proof that
      // the author defined a new ending. Explicit authored endings keep titles.
      endingTitle: isEnding
        ? node.endingTitle || base?.endingTitle || (base && node.isCanonEnding ? '' : node.title || '独立结局')
        : ''
    };
  });
  const nodes = [...original.values()].filter(node => !authored.has(node.id) && !removed.has(node.id));
  if (removed.size) {
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      nodes[i] = { ...node, nextNodeId: target(node.nextNodeId), callNodeId: target(node.callNodeId),
        choices: (node.choices || []).filter(item => exists(item.targetNodeId)),
        branches: (node.branches || []).filter(item => exists(item.targetNodeId)) };
    }
  }
  nodes.push(...edits);
  const entryNodeId = source?.manifest?.entryNodeId && workflow.entryNodeId === projectTarget(source.manifest.entryNodeId)
    ? source.manifest.entryNodeId : workflow.entryNodeId;
  const game = { id: source?.id, manifest: { entryNodeId, initialFlags: flags }, graph: { nodes }, recoveredChoices };
  compiled.set(workflow, { manifest: source?.manifest, nodes: workflow.nodes, graph: source?.graph, updatedAt: workflow.updatedAt, flags: initialFlags, game });
  return game;
}

// Destructive edits operate on the library (or on the loaded slot's working
// copy). Keep a single copy of the running route until a fresh start. A save
// folds this copy back into its normal, independently editable workflow list.
export function retainPlayingWorkflow(state, owner, workflow, kind) {
  const story = state.story;
  if (story?.mode !== 'timeline' || story.retainedWorkflow || !workflow?.id
      || story.timelineWorkflowId !== workflow.id || !owner?.id
      || (kind === 'game' ? story.gameId : story.storyProjectId) !== owner.id) return false;
  story.retainedWorkflow = clone(workflow);
  return true;
}

function stagePlayer(story) {
  const name = String(story.player?.name || '').trim();
  return name === '旅人' ? '' : name;
}

export function currentTimelineWorkflow(state) {
  const story = state.story;
  const source = stageTimelineSource(state, state.games?.[story.gameId], 'game');
  const project = stageTimelineSource(state, (state.stories || []).find(item => item.id === story.storyProjectId), 'story');
  const workflows = (source || project)?.timelineWorkflows;
  const workflow = story.retainedWorkflow?.id === story.timelineWorkflowId && story.retainedWorkflow
    || (Array.isArray(workflows) ? workflows.find(item => item?.id === story.timelineWorkflowId) : undefined);
  return { source, project, workflow };
}

// Older timelines omitted return instructions from the projected choices.
// Repair only those imported nodes, using the slot's own workflow and flags.
// The earlier frames can later become live through rollback.
export function restoreTimelineChoices(state) {
  const { story } = state;
  if (story?.mode !== 'timeline' || !story.gameId) return;
  const { workflow, source } = currentTimelineWorkflow(state);
  if (!workflow?.nodes || !source?.graph?.nodes) return;
  const frames = [story, ...(story.checkpoints || [])].filter(point =>
    point?.sourceReplay && point.timelineWorkflowId === workflow.id);
  const ids = new Set(frames.map(point => point.sourceReplay.nodeId));
  const legacy = new Set(workflow.nodes.filter(node =>
    node.canonNodeId === node.id && !node.canonChoicesComplete && ids.has(node.id)).map(node => node.id));
  const calls = source.graph.nodes.some(n => n.internal && n.callNodeId);
  if (!calls && !source.graph.nodes.some(n => n.choices?.length && legacy.has(n.id))) return;
  const game = compileTimeline(workflow, source, state.world.initialFlags);
  // Compare actual recovered commands, not counts. A player can have added
  // a custom choice in place of the missing return.
  for (const point of frames) {
    if (game.recoveredChoices.has(point.sourceReplay.nodeId)) refreshTimelineChoices(state, game, point);
  }
  if (calls) restoreSavedReturns(game, source, story.sourceReplay?.path, frames);
  recoverTimelineEnding(state);
}

// A legacy jump could skip the caller, even when the return comes several
// lines later. Recover the initial caller once. Follow the recorded path so
// two visits to the same subroutine keep their own return addresses.
function restoreSavedReturns(game, source, path, frames) {
  if (!path?.length) return;
  const pending = new Map();
  for (const point of frames) {
    const cursor = point.sourceReplay;
    if (cursor.stack?.length) continue;
    const length = point.checkpointPrefix?.path ?? cursor.path?.length;
    if (!length || path[length - 1] !== cursor.nodeId) continue;
    if (!pending.has(length)) pending.set(length, []);
    pending.get(length).push(cursor);
  }
  if (!pending.size) return;
  const seed = { nodeId: path[0], stack: [] };
  if (seed.nodeId !== source.manifest.entryNodeId) recoverReturnStack(seed, game, source);
  const { stack } = seed;
  for (let i = 0; i < path.length && pending.size; i++) {
    const node = replayNode(game, { nodeId: path[i] });
    if (node?.internal && node.callNodeId) stack.push(node.nextNodeId ?? null);
    else if (node?.internal && node.return) stack.pop();
    if (!pending.has(i + 1)) continue;
    for (const cursor of pending.get(i + 1)) cursor.stack = stack.slice();
    pending.delete(i + 1);
  }
}

export function refreshTimelineChoices(state, game, story = state.story) {
  const node = replayNode(game, story.sourceReplay);
  if (!node) throw new Error('时间轴找不到当前节点，请读取旧存档或重新开始');
  story.sourceReplay.flags = { ...story.flags };
  story.choices = visibleChoices(node, story.flags).map(choice => ({
    text: replaceProtagonistNamesInText(choice.text, { game: state.games?.[story.gameId], playerName: stagePlayer(story) }),
    targetNodeId: choice.targetNodeId
  }));
  story.scriptFinished = !story.choices.length && !node.nextNodeId;
}

function presentTimelineNode(state, game, cursor, previousFlags) {
  const node = replayNode(game, cursor);
  if (!node) throw new Error('时间轴未找到可播放节点');
  const story = state.story;
  const source = state.games?.[story.gameId];
  const playerName = stagePlayer(story);
  const isPlayer = Boolean(node.isPlayer || isProtagonistSpeaker(node.speaker, source));
  const line = {
    speaker: resolveProtagonistSpeaker(node.speaker || '旁白', { game: source, playerName, isPlayer }),
    text: replaceProtagonistNamesInText(node.text || (node.internal ? '此判定路线尚未连接后续节点。' : ''), { game: source, playerName }),
    mood: node.mood || '', action: '', isPlayer
  };
  Object.assign(story, {
    sourceReplay: cursor, sourceStage: clone(cursor.stage), flags: { ...cursor.flags }, line,
    nodeId: node.id, authoredNodeId: node.id, timelineNodeKind: node.nodeKind || (node.choices?.length ? 'choice' : 'dialogue'),
    chapter: cursor.stage.chapter || story.chapter || '序章', scene: cursor.stage.sceneTitle || story.scene
  });
  if (node.background) story.background = node.background;
  else if (node.bg != null) story.background = '';
  refreshTimelineChoices(state, game);
  const manifest = source?.manifest;
  let ending = story.scriptFinished ? resolveNodeEnding(state.world, story.flags, manifest, node) : null;
  if (!ending && previousFlags) ending = checkEnding(state.world, story.flags, { manifest, previousFlags });
  story.endingId = ending?.id || null;
  if (!ending) {
    delete story.endingTitle;
    delete story.endingDescription;
  } else {
    story.endingTitle = ending.title;
    story.endingDescription = ending.description || (story.scriptFinished ? line.text : '');
    const world = story.title;
    state.unlockedEndings ||= [];
    if (!state.unlockedEndings.some(item => item.world === world && item.id === ending.id)) {
      state.unlockedEndings.push({ world, id: ending.id, title: ending.title, at: new Date().toISOString() });
    }
  }
}

function recoverReturnStack(cursor, game, source) {
  const entry = source?.manifest?.entryNodeId;
  if (entry && !cursor.stack.length && game.graph.nodes.some(n => n.internal && n.callNodeId)) {
    // Jumping straight into a subroutine skips the call instruction. Recover
    // just its return addresses, never skipped choices, flags or dialogue.
    const fromEntry = { ...game, manifest: { ...game.manifest, entryNodeId: entry } };
    try {
      cursor.stack = jumpReplay(fromEntry, cursor.nodeId).stack;
    } catch {
      // A detached or newly authored scene can still be previewed standalone.
    }
  }
}

export function beginTimelineRun(state, workflow, source, startNodeId = '') {
  state.world = bindLegacyEndingRules(state.world, source?.manifest);
  const game = compileTimeline(workflow, source, state.world.initialFlags);
  const target = startNodeId && startNodeId !== workflow.entryNodeId ? startNodeId : game.manifest.entryNodeId;
  const cursor = startReplay(game, target);
  if (target !== source?.manifest?.entryNodeId) recoverReturnStack(cursor, game, source);
  const previous = state.story;
  const sameSource = source ? previous.gameId === source.id : !previous.gameId;
  // This entry point is also used for jumps from an existing run. Keep the
  // session identity and the fresh project's cover, never a prior route's state.
  const fresh = !previous.sourceReplay && !previous.turn && !previous.history?.length;
  state.story = {
    ...emptyStory(previous.player), id: previous.id || uid(), active: true, title: previous.title,
    ...(fresh && { chapter: previous.chapter, scene: previous.scene, background: previous.background, backgroundId: previous.backgroundId }),
    ...((fresh || sameSource) && previous.loadedSaveId && { loadedSaveId: previous.loadedSaveId, loadedSaveLabel: previous.loadedSaveLabel }),
    mode: 'timeline', timelineId: uid(), timelineWorkflowId: workflow.id, timelineName: workflow.name,
    ...(source ? { gameId: source.id } : previous.storyProjectId && { storyProjectId: previous.storyProjectId })
  };
  presentTimelineNode(state, game, cursor);
}

export function stepTimelineRun(state, game, choiceIndex) {
  const story = state.story;
  const before = story.choices;
  const selected = before[choiceIndex];
  refreshTimelineChoices(state, game);
  // An older UI may still hold a shorter list. Do not apply its index to
  // a different response when the live script has restored a missing option.
  const current = story.choices[choiceIndex];
  if (selected && (before.length !== story.choices.length
      || selected.targetNodeId !== current?.targetNodeId || selected.text !== current?.text)) {
    const matches = story.choices.filter(item => item.targetNodeId === selected.targetNodeId && item.text === selected.text);
    if (matches.length !== 1) throw new Error('选项已更新，请重新选择');
    choiceIndex = story.choices.indexOf(matches[0]);
  }
  const cursor = advanceReplay(game, story.sourceReplay, choiceIndex);
  if (!cursor) return false;
  pushStageCheckpoint(story);
  const choice = story.choices[choiceIndex];
  if (choice) story.history.push({ role: 'user', content: choice.text });
  story.turn++;
  presentTimelineNode(state, game, cursor, story.flags);
  story.history.push({ role: 'assistant', content: JSON.stringify({ ...story.line, scene: story.scene, chapter: story.chapter }) });
  return true;
}
