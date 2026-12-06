import { checkEnding, clone, isValidStoryFlagKey, resolveStoryFlagKey, uid } from './engine.js';
import { advanceReplay, replayNode, startReplay, visibleChoices } from './story-graph.js';
import { replaceProtagonistNamesInText, resolveProtagonistSpeaker } from './game-session.js';
import { conditionTargets, TIMELINE_OPERATORS } from './story-studio.js';
import { stageTimelineSource } from './story-save.js';

const compiled = new WeakMap();
const validCondition = item => item && isValidStoryFlagKey(item.flag)
  && TIMELINE_OPERATORS.includes(item.op) && Number.isFinite(item.value);

// Retain the original script between displayed milestones. Only an edited
// connection replaces the corresponding original jump.
export function compileTimeline(workflow, source = null, initialFlags = {}) {
  const cached = compiled.get(workflow);
  if (cached?.source === source && cached.graph === source?.graph && cached.updatedAt === workflow.updatedAt && cached.flags === initialFlags) return cached.game;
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
    // An older overview may omit a raw choice whose destination was outside its
    // summary. Newer workflows record all projected choices, even beyond the viewport.
    if (base && !choices.length && !node.choices?.length && !Object.hasOwn(node, 'canonNextId')) {
      choices = (base.choices || []).filter(choice => exists(choice.targetNodeId) && !projectTarget(choice.targetNodeId));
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
      ...(isEnding ? { endingTitle: node.endingTitle || base?.endingTitle || node.title || '独立结局' } : { endingTitle: '' })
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
  const entryNodeId = workflow.entryNodeId === projectTarget(source?.manifest?.entryNodeId)
    ? source.manifest.entryNodeId : workflow.entryNodeId;
  const game = { id: source?.id, manifest: { entryNodeId, initialFlags: flags }, graph: { nodes } };
  compiled.set(workflow, { source, graph: source?.graph, updatedAt: workflow.updatedAt, flags: initialFlags, game });
  return game;
}

export function currentTimelineWorkflow(state) {
  const story = state.story;
  const source = stageTimelineSource(state, state.games?.[story.gameId], 'game');
  const project = stageTimelineSource(state, (state.stories || []).find(item => item.id === story.storyProjectId), 'story');
  const workflows = (source || project)?.timelineWorkflows;
  const workflow = Array.isArray(workflows) ? workflows.find(item => item?.id === story.timelineWorkflowId) : undefined;
  return { source, project, workflow };
}

export function refreshTimelineChoices(state, game) {
  const story = state.story;
  const node = replayNode(game, story.sourceReplay);
  if (!node) throw new Error('时间轴找不到当前节点，请读取旧存档或重新开始');
  story.sourceReplay.flags = { ...story.flags };
  story.choices = visibleChoices(node, story.flags).map(choice => ({
    text: replaceProtagonistNamesInText(choice.text, { game: state.games?.[story.gameId], playerName: story.player?.name }),
    targetNodeId: choice.targetNodeId
  }));
  story.scriptFinished = !story.choices.length && !node.nextNodeId;
}

function presentTimelineNode(state, game, cursor) {
  const node = replayNode(game, cursor);
  if (!node) throw new Error('时间轴未找到可播放节点');
  const story = state.story;
  const source = state.games?.[story.gameId];
  const playerName = story.player?.name;
  const line = {
    speaker: resolveProtagonistSpeaker(node.speaker || '旁白', { game: source, playerName, isPlayer: Boolean(node.isPlayer) }),
    text: replaceProtagonistNamesInText(node.text || (node.internal ? '此判定路线尚未连接后续节点。' : ''), { game: source, playerName }),
    mood: node.mood || '', action: '', isPlayer: Boolean(node.isPlayer)
  };
  Object.assign(story, {
    sourceReplay: cursor, sourceStage: clone(cursor.stage), flags: { ...cursor.flags }, line,
    nodeId: node.id, authoredNodeId: node.id, timelineNodeKind: node.nodeKind || (node.choices?.length ? 'choice' : 'dialogue'),
    chapter: cursor.stage.chapter || story.chapter || '序章', scene: cursor.stage.sceneTitle || story.scene
  });
  if (node.background) story.background = node.background;
  else if (node.bg != null) story.background = '';
  refreshTimelineChoices(state, game);
  const ending = story.scriptFinished && node.endingTitle
    ? { id: node.id, title: node.endingTitle, description: line.text } : checkEnding(state.world, story.flags);
  if (ending) {
    Object.assign(story, { endingId: ending.id, endingTitle: ending.title, endingDescription: ending.description || '' });
    const world = story.title;
    state.unlockedEndings ||= [];
    if (!state.unlockedEndings.some(item => item.world === world && item.id === ending.id)) {
      state.unlockedEndings.push({ world, id: ending.id, title: ending.title, at: new Date().toISOString() });
    }
  }
}

export function beginTimelineRun(state, workflow, source, startNodeId = '') {
  const game = compileTimeline(workflow, source, state.world.initialFlags);
  const cursor = startReplay(game, startNodeId && startNodeId !== workflow.entryNodeId ? startNodeId : game.manifest.entryNodeId);
  Object.assign(state.story, {
    mode: 'timeline', timelineId: uid(), timelineWorkflowId: workflow.id, timelineName: workflow.name,
    ...(source && { gameId: source.id })
  });
  presentTimelineNode(state, game, cursor);
}

export function stepTimelineRun(state, game, choiceIndex) {
  const story = state.story;
  refreshTimelineChoices(state, game);
  const cursor = advanceReplay(game, story.sourceReplay, choiceIndex);
  if (!cursor) return false;
  const { checkpoints, ...before } = story;
  checkpoints.push(clone(before));
  if (checkpoints.length > 48) checkpoints.shift();
  const choice = story.choices[choiceIndex];
  if (choice) story.history.push({ role: 'user', content: choice.text });
  story.turn++;
  presentTimelineNode(state, game, cursor);
  story.history.push({ role: 'assistant', content: JSON.stringify({ ...story.line, scene: story.scene, chapter: story.chapter }) });
  return true;
}
