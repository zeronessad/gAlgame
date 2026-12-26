import { characterIdentityKey, clone, defaultWorld, validateCharacter, validateWorld } from './engine.js';
import { replaceProtagonistNamesInText, resolveProtagonistSpeaker } from './protagonist.js';
import { normalizeWorkflowEdgeLabel } from './workflow-layout.js';

const nextId = () => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `id-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);

export const STORY_NODE_KINDS = ['dialogue', 'choice', 'player-free', 'condition', 'rejoin', 'ending'];
export const DEFAULT_TIMELINE_WORKFLOW_ID = 'default-timeline';
export const sanitizeTimelineBadgeColor = v => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v.trim()) ? v.trim().toLowerCase() : '');
export const TIMELINE_OPERATORS = ['>=', '<=', '==', '!=', '>', '<'];

function edgeLabelField(key, value) {
  const label = normalizeWorkflowEdgeLabel(value);
  return label ? { [key]: label } : {};
}

const conditionEdgeLabelKey = { trueNodeId: 'trueEdgeLabel', falseNodeId: 'falseEdgeLabel' };

export function normalizeStoryNode(node, fallbackScene = '') {
  const choices = Array.isArray(node?.choices)
    ? node.choices.filter(c => c && typeof c.targetNodeId === 'string' && c.targetNodeId).map(c => ({
        text: typeof c.text === 'string' && c.text.trim() ? c.text.trim() : '继续',
        targetNodeId: c.targetNodeId,
        ...edgeLabelField('edgeLabel', c.edgeLabel),
        effects: c.effects && typeof c.effects === 'object' ? clone(c.effects) : {},
        ...(Array.isArray(c.conditions) && { conditions: clone(c.conditions) }),
        ...(Number.isInteger(c.canonChoiceIndex) && { canonChoiceIndex: c.canonChoiceIndex, canonTargetId: c.canonTargetId })
      }))
    : [];
  // Old package summaries marked chapter credits as endings even when
  // they had an explicit continuation. Keep those nodes playable and editable.
  const continues = node?.isCanonEnding && (node.nextNodeId || choices.length);
  const isEnding = !continues && Boolean(node?.isEnding || node?.nodeKind === 'ending');
  const inferredKind = !continues && STORY_NODE_KINDS.includes(node?.nodeKind)
    ? node.nodeKind
    : (isEnding ? 'ending' : (choices.length ? 'choice' : 'dialogue'));

  const cond = node?.condition && typeof node.condition === 'object'
    ? {
        flag: typeof node.condition.flag === 'string' ? node.condition.flag : '',
        op: TIMELINE_OPERATORS.includes(node.condition.op) ? node.condition.op : '>=',
        value: Number.isFinite(Number(node.condition.value)) ? Number(node.condition.value) : 1,
        ...(typeof node.condition.trueNodeId === 'string' && { trueNodeId: node.condition.trueNodeId }),
        ...(typeof node.condition.falseNodeId === 'string' && { falseNodeId: node.condition.falseNodeId })
      }
    : { flag: '', op: '>=', value: 1 };

  return {
    id: String(node?.id || `node-${nextId().slice(0, 8)}`),
    nodeKind: inferredKind,
    title: typeof node?.title === 'string' ? node.title.trim() : '',
    chapter: typeof node?.chapter === 'string' ? node.chapter : '序章',
    scene: typeof node?.scene === 'string' ? node.scene : fallbackScene,
    speaker: typeof node?.speaker === 'string' && node.speaker.trim() ? node.speaker.trim() : '旁白',
    mood: typeof node?.mood === 'string' ? node.mood.trim() : '',
    text: typeof node?.text === 'string' ? node.text : '',
    bg: typeof node?.bg === 'string' ? node.bg : '',
    badgeColor: sanitizeTimelineBadgeColor(node?.badgeColor),
    nextNodeId: node?.nextNodeId || null,
    rejoinTargetId: typeof node?.rejoinTargetId === 'string' ? node.rejoinTargetId : '',
    ...edgeLabelField('nextEdgeLabel', node?.nextEdgeLabel),
    ...edgeLabelField('rejoinEdgeLabel', node?.rejoinEdgeLabel),
    ...edgeLabelField('trueEdgeLabel', node?.trueEdgeLabel),
    ...edgeLabelField('falseEdgeLabel', node?.falseEdgeLabel),
    condition: cond,
    choices,
    flagsDelta: node?.flagsDelta && typeof node.flagsDelta === 'object' ? clone(node.flagsDelta) : {},
    isEnding,
    ...(isEnding && node?.isCanonEnding ? { isCanonEnding: true } : {}),
    ...(typeof node?.canonNodeId === 'string' && node.canonNodeId ? { canonNodeId: node.canonNodeId } : {}),
    ...(node?.canonChoicesComplete === true && { canonChoicesComplete: true }),
    ...(Object.hasOwn(node || {}, 'canonNextId') && { canonNextId: node.canonNextId }),
    endingTitle: typeof node?.endingTitle === 'string' ? node.endingTitle.trim() : ''
  };
}

export function conditionTargets(node) {
  const { condition = {}, choices = [], nextNodeId = '' } = node;
  return {
    trueNodeId: condition.trueNodeId ?? choices[0]?.targetNodeId ?? nextNodeId ?? '',
    falseNodeId: condition.falseNodeId ?? choices[1]?.targetNodeId ?? nextNodeId ?? ''
  };
}

export function createStoryProject(input = {}) {
  const id = input.id || nextId();
  const title = String(input.title || '未命名故事').trim() || '未命名故事';
  const scene = String(input.scene || '初始场景').trim();
  const chapter = String(input.chapter || '序章').trim() || '序章';
  const entryNodeId = input.entryNodeId || 'node-1';
  const nodes = Array.isArray(input.nodes) && input.nodes.length
    ? input.nodes.map(n => normalizeStoryNode(n, scene))
    : [normalizeStoryNode({
      id: entryNodeId,
      title: '开篇',
      chapter,
      scene,
      speaker: input.speaker || '旁白',
      text: input.openingText || input.summary || `${title}的序幕缓缓拉开。`,
      mood: '序幕'
    }, scene)];

  return {
    id,
    title,
    cover: typeof input.cover === 'string' ? input.cover : '',
    summary: typeof input.summary === 'string' ? input.summary.trim() : '',
    chapter,
    scene,
    worldId: typeof input.worldId === 'string' ? input.worldId : '',
    worldName: typeof input.worldName === 'string' ? input.worldName : '',
    characterIds: Array.isArray(input.characterIds) ? [...new Set(input.characterIds.filter(Boolean))] : [],
    userCardId: typeof input.userCardId === 'string' ? input.userCardId : '',
    mode: ['demo', 'live', 'script'].includes(input.mode) ? input.mode : 'demo',
    initialFlags: input.initialFlags && typeof input.initialFlags === 'object' ? clone(input.initialFlags) : {},
    aiFlags: input.aiFlags && typeof input.aiFlags === 'object' ? clone(input.aiFlags) : {},
    endings: Array.isArray(input.endings) ? clone(input.endings) : [],
    entryNodeId: nodes.some(n => n.id === entryNodeId) ? entryNodeId : nodes[0].id,
    nodes,
    currentNodeId: nodes[0].id,
    snapshot: null,
    updatedAt: new Date().toISOString()
  };
}

export function addStoryChildNode(story, parentId, opts = {}) {
  if (!story || !Array.isArray(story.nodes)) return null;
  const parent = story.nodes.find(n => n.id === parentId) || story.nodes[0];
  if (!parent) return null;

  let seq = story.nodes.length + 1;
  while (story.nodes.some(n => n.id === `node-${seq}`)) seq++;

  const nodeKind = STORY_NODE_KINDS.includes(opts.nodeKind)
    ? opts.nodeKind
    : (opts.isEnding ? 'ending' : (opts.asChoice ? 'choice' : 'dialogue'));

  const defaultsByKind = {
    dialogue: { title: `第 ${seq} 幕`, speaker: parent.speaker || '旁白', text: '新的剧情对话节点。' },
    choice: { title: `分支抉择 ${seq}`, speaker: parent.speaker || '旁白', text: '请选择接下来的行动方向。' },
    'player-free': { title: '主角自由插话', speaker: '主角', text: '（在此由主角自由回答，AI 将据此生成独立分支或接续）' },
    condition: { title: '数值条件判定', speaker: '系统', text: '根据当前好感度/数值自动判断走向。' },
    rejoin: { title: '汇回主线', speaker: parent.speaker || '旁白', text: '分支剧情在此收束并转回主线节点。' },
    ending: { title: '独立结局', speaker: parent.speaker || '旁白', text: '故事在此迎来专属结局。', endingTitle: '独立结局' }
  };
  const kd = defaultsByKind[nodeKind] || defaultsByKind.dialogue;

  const newNode = normalizeStoryNode({
    id: `node-${seq}`,
    nodeKind,
    title: opts.title || kd.title,
    chapter: opts.chapter || parent.chapter || story.chapter || '序章',
    scene: opts.scene || parent.scene || story.scene || '',
    speaker: opts.speaker || kd.speaker,
    text: opts.text || kd.text,
    mood: opts.mood || '',
    rejoinTargetId: nodeKind === 'rejoin' ? (opts.rejoinTargetId || '') : '',
    condition: opts.condition || undefined,
    isEnding: nodeKind === 'ending' || Boolean(opts.isEnding),
    endingTitle: opts.endingTitle || kd.endingTitle || ''
  }, story.scene);

  story.nodes.push(newNode);
  if (parent.isEnding || parent.nodeKind === 'condition' || parent.nodeKind === 'rejoin') {
    if (!parent.isEnding) connectStoryNodes(story, parent.id, newNode.id);
    story.updatedAt = new Date().toISOString();
    return newNode;
  }
  const wantChoice = Boolean(opts.asChoice || opts.choiceText || parent.choices?.length || (parent.nextNodeId && parent.id !== newNode.id));
  if (wantChoice && parent.nextNodeId !== newNode.id) {
    parent.choices ||= [];
    if (parent.nextNodeId && !parent.choices.length) {
      parent.choices.push(takeMainLinkAsChoice(parent));
    }
    const defaultBranchLabel = nodeKind === 'player-free' ? '自由插话分支' : `分支 ${parent.choices.length + 1}`;
    parent.choices.push({
      text: String(opts.choiceText || defaultBranchLabel).trim(),
      targetNodeId: newNode.id,
      effects: {}
    });
  } else {
    parent.nextNodeId = newNode.id;
  }
  story.updatedAt = new Date().toISOString();
  return newNode;
}

function takeMainLinkAsChoice(source) {
  const choice = { text: '主线继续', targetNodeId: source.nextNodeId, effects: {}, ...edgeLabelField('edgeLabel', source.nextEdgeLabel) };
  source.nextNodeId = null;
  delete source.nextEdgeLabel;
  return choice;
}

function restoreMainLink(source, choice) {
  source.nextNodeId = choice.targetNodeId;
  if (choice.edgeLabel) source.nextEdgeLabel = choice.edgeLabel;
  else delete source.nextEdgeLabel;
  source.choices = [];
}

export function connectStoryNodes(story, sourceId, targetId) {
  if (!story || !Array.isArray(story.nodes) || !sourceId || !targetId) {
    return { ok: false, reason: '连接节点无效' };
  }
  if (sourceId === targetId) return { ok: false, reason: '节点不能连接到自身' };
  const source = story.nodes.find(n => n.id === sourceId);
  const target = story.nodes.find(n => n.id === targetId);
  if (!source || !target) return { ok: false, reason: '节点不存在' };

  if (source.isEnding || source.nodeKind === 'ending') return { ok: false, reason: '结局节点没有后续连线' };
  if (source.nodeKind === 'condition') {
    const targets = conditionTargets(source);
    const slot = !targets.trueNodeId ? 'trueNodeId' : !targets.falseNodeId ? 'falseNodeId' : '';
    if (!slot) return { ok: false, reason: '请先断开一条判定连线，或在侧栏修改目标' };
    source.condition = { ...source.condition, ...targets, [slot]: targetId };
    delete source[conditionEdgeLabelKey[slot]];
  } else if (source.nodeKind === 'rejoin') {
    if (source.rejoinTargetId !== targetId) delete source.rejoinEdgeLabel;
    source.rejoinTargetId = targetId;
  } else if (source.nodeKind === 'choice' && !source.nextNodeId && !source.choices?.length) {
    source.choices = [{ text: target.title || '分支 1', targetNodeId: targetId, effects: {} }];
  } else if (Array.isArray(source.choices) && source.choices.length) {
    if (source.choices.some(c => c.targetNodeId === targetId)) {
      return { ok: false, reason: '这两个节点之间已存在分支连线' };
    }
    source.choices.push({
      text: target.title ? `前往：${target.title.slice(0, 10)}` : `分支 ${source.choices.length + 1}`,
      targetNodeId: targetId,
      effects: {}
    });
  } else if (!source.nextNodeId) {
    source.nextNodeId = targetId;
  } else if (source.nextNodeId === targetId) {
    return { ok: false, reason: '这两个节点已存在连接' };
  } else {
    source.choices = [
      takeMainLinkAsChoice(source),
      { text: target.title ? `分支：${target.title.slice(0, 10)}` : '新分支', targetNodeId: targetId, effects: {} }
    ];
  }
  story.updatedAt = new Date().toISOString();
  return { ok: true, reason: '' };
}

export function renameStoryEdge(story, edge, name) {
  const source = story?.nodes?.find(node => node.id === edge?.fromId);
  if (!source) return false;
  let owner = source;
  let key;
  switch (edge.kind) {
    case 'next':
      if (source.nextNodeId === edge.toId) key = 'nextEdgeLabel';
      break;
    case 'rejoin':
      if (source.rejoinTargetId === edge.toId) key = 'rejoinEdgeLabel';
      break;
    case 'condition':
      if (conditionTargets(source)[edge.outcome] === edge.toId) key = conditionEdgeLabelKey[edge.outcome];
      break;
    case 'choice':
      owner = source.choices?.[edge.choiceIndex];
      if (owner?.targetNodeId === edge.toId) key = 'edgeLabel';
      break;
  }
  if (!key) return false;
  const label = normalizeWorkflowEdgeLabel(name);
  if (label) owner[key] = label;
  else delete owner[key];
  story.updatedAt = new Date().toISOString();
  return true;
}

export function disconnectStoryNodes(story, sourceId, targetId, edge = null) {
  if (!story || !Array.isArray(story.nodes) || !sourceId || !targetId) return false;
  const source = story.nodes.find(n => n.id === sourceId);
  if (!source) return false;
  if (edge?.kind === 'condition') {
    const targets = conditionTargets(source);
    if (targets[edge.outcome] !== targetId) return false;
    source.condition = { ...source.condition, ...targets, [edge.outcome]: '' };
    delete source[conditionEdgeLabelKey[edge.outcome]];
    story.updatedAt = new Date().toISOString();
    return true;
  }
  let removed = false;
  if ((!edge || edge.kind === 'next') && source.nextNodeId === targetId) {
    source.nextNodeId = null;
    delete source.nextEdgeLabel;
    removed = true;
  }
  if ((!edge || edge.kind === 'rejoin') && source.rejoinTargetId === targetId) {
    source.rejoinTargetId = '';
    delete source.rejoinEdgeLabel;
    removed = true;
  }
  if ((!edge || edge.kind === 'choice') && Array.isArray(source.choices)) {
    const choices = source.choices.filter((choice, index) => choice.targetNodeId !== targetId || (edge && index !== edge.choiceIndex));
    const removedChoice = choices.length !== source.choices.length;
    removed ||= removedChoice;
    source.choices = choices;
    const [only] = choices;
    if (removedChoice && choices.length === 1 && !source.nextNodeId && only.text === '主线继续' && !Object.keys(only.effects || {}).length) {
      restoreMainLink(source, only);
    }
  }
  if (removed) story.updatedAt = new Date().toISOString();
  return removed;
}

export function deleteStoryNode(story, nodeId) {
  if (!story || !Array.isArray(story.nodes) || story.nodes.length <= 1 || nodeId === story.entryNodeId) return false;
  const before = story.nodes.length;
  const removed = story.nodes.find(node => node.id === nodeId);
  story.nodes = story.nodes.filter(n => n.id !== nodeId);
  if (story.nodes.length === before) return false;
  if (removed.canonNodeId) {
    story.removedCanonNodeIds = [...new Set([...(story.removedCanonNodeIds || []), removed.canonNodeId])];
  }
  for (const n of story.nodes) {
    if (n.nodeKind === 'condition') {
      const { trueNodeId, falseNodeId } = conditionTargets(n);
      n.condition = { ...n.condition, trueNodeId: trueNodeId === nodeId ? '' : trueNodeId, falseNodeId: falseNodeId === nodeId ? '' : falseNodeId };
      if (trueNodeId === nodeId) delete n.trueEdgeLabel;
      if (falseNodeId === nodeId) delete n.falseEdgeLabel;
    }
    if (n.nextNodeId === nodeId) {
      n.nextNodeId = null;
      delete n.nextEdgeLabel;
    }
    if (n.rejoinTargetId === nodeId) {
      n.rejoinTargetId = '';
      delete n.rejoinEdgeLabel;
    }
    if (Array.isArray(n.choices)) {
      n.choices = n.choices.filter(c => c.targetNodeId !== nodeId);
      if (n.choices.length === 1 && !n.nextNodeId && n.choices[0].text === '主线继续') {
        restoreMainLink(n, n.choices[0]);
      }
    }
  }
  if (story.currentNodeId === nodeId) story.currentNodeId = story.entryNodeId;
  story.updatedAt = new Date().toISOString();
  return true;
}

// Project committed AI messages only. Script lines and pre-fork context are not turns.
function generatedTurns(story) {
  const turns = [];
  for (const item of story?.history || []) {
    if (item.role !== 'assistant' || (!Object.hasOwn(item, 'timelineAnchor') && !item.at)) continue;
    try {
      const line = JSON.parse(item.content);
      if (typeof line?.text === 'string' && line.text.trim()) turns.push({
        speaker: line.speaker || '旁白', text: line.text, scene: line.scene || '',
        item, anchor: item.timelineAnchor || story.authoredNodeId
      });
    } catch { /* Legacy history may contain plain script text. */ }
  }
  return turns;
}

// Timeline records are projections. Keep dialogue and memory cursors intact.
export function deleteGeneratedNode(story, node) {
  if (!story || !node) return false;
  if (node.isHistoryTurn) {
    const turn = generatedTurns(story)[node.turnIndex];
    if (!turn || turn.item.timelineRemoved) return false;
    turn.item.timelineRemoved = true;
    // Hiding a projected node edits this timeline, including the common history
    // of its rollback points. Older manual saves remain independent snapshots.
    const index = story.history.indexOf(turn.item);
    for (const checkpoint of story.checkpoints || []) {
      const previous = checkpoint.history?.[index];
      if (previous?.role === 'assistant' && previous.at === turn.item.at && previous.content === turn.item.content)
        previous.timelineRemoved = true;
    }
    return true;
  }
  if (node.isForkEnding && story.fork) {
    Object.assign(story, { endingId: null, endingTitle: '', endingDescription: '' });
    Object.assign(story.fork, { endingTitle: '', endingDescription: '', status:
      story.fork.impactLevel === 'major' ? 'diverged' : 'active' });
    return true;
  }
  return false;
}

function attachTurn(nodes, parent, turn, id, number, label = '') {
  const node = { id, isFork: true, isHistoryTurn: true, turnIndex: number - 1, title: '第 ' + number + ' 轮',
    chapter: '剧情记录', speaker: turn.speaker, text: turn.text, scene: turn.scene, choices: [] };
  parent.extraBranches ||= [];
  parent.extraBranches.push({ targetNodeId: id, label, isFork: true });
  nodes.push(node);
  return node;
}

function attachTimelinesToTreeNodes(nodes, entryId, game, stepReal, allNodesMap, effectivePlayer = '') {
  if (!nodes.length || !Array.isArray(game?.timelines) || !game.timelines.length) return nodes;
  const nodeMap = new Map(nodes.map(n => [n.id, n]));
  const entryNode = nodeMap.get(entryId) || nodes[0];
  for (const tl of game.timelines) {
    if (!tl?.id) continue;
    const rawAnchorId = tl.nodeId || tl.story?.fork?.sourceNodeId || '';
    const mappedAnchorId = stepReal(rawAnchorId)?.id || rawAnchorId;
    let anchorNode = nodeMap.get(mappedAnchorId) || nodeMap.get(rawAnchorId);
    if (!anchorNode && mappedAnchorId && allNodesMap.has(mappedAnchorId)) {
      const raw = allNodesMap.get(mappedAnchorId);
      anchorNode = {
        id: raw.id,
        title: raw.sceneTitle || raw.chapter || raw.id,
        chapter: raw.chapter || '',
        scene: raw.sceneTitle || '',
        speaker: resolveProtagonistSpeaker(raw.speaker || '旁白', { game, playerName: effectivePlayer, isPlayer: Boolean(raw.isPlayer) }),
        text: replaceProtagonistNamesInText(raw.text || '', { game, playerName: effectivePlayer }),
        choices: [],
        nextNodeId: null,
        isEnding: false
      };
      nodes.push(anchorNode);
      nodeMap.set(anchorNode.id, anchorNode);
    }
    anchorNode ||= entryNode;

    const fork = tl.story?.fork || {};
    const hasForkEnding = Boolean(tl.story?.endingId || fork.endingTitle || fork.status === 'ended');
    const forkStatus = hasForkEnding ? 'ended' : (fork.status || 'active');
    const rawRejoin = forkStatus === 'converged'
      ? (fork.rejoinedNodeId || '')
      : (forkStatus === 'converging' ? (fork.pendingRejoinNodeId || fork.resumeNodeId || '') : '');
    const resolvedRejoin = rawRejoin ? (stepReal(rawRejoin)?.id || rawRejoin) : '';
    const validRejoin = resolvedRejoin && nodeMap.has(resolvedRejoin) ? resolvedRejoin : null;
    const chapterLabel = forkStatus === 'ended'
      ? '独立分支 · 已完结'
      : forkStatus === 'converged'
        ? '已转回原作'
        : forkStatus === 'diverged'
          ? '独立分支'
          : forkStatus === 'converging'
            ? '收束回原作中'
            : 'AI 对话分支';
    const branchId = `fork:${tl.id}`;
    const branchNode = {
      id: branchId,
      isFork: true,
      timelineId: tl.id,
      anchorNodeId: anchorNode.id,
      forkStatus,
      impactLevel: fork.impactLevel || 'undecided',
      rejoinedNodeId: forkStatus === 'converged' ? validRejoin : null,
      convergingTargetId: forkStatus === 'converging' ? validRejoin : null,
      title: tl.name || fork.name || 'AI 对话分支',
      chapter: chapterLabel,
      scene: tl.story?.scene || anchorNode.scene || '',
      speaker: resolveProtagonistSpeaker(tl.story?.line?.speaker || 'AI', { game, playerName: effectivePlayer }),
      text: replaceProtagonistNamesInText(tl.story?.line?.text || fork.instruction || '', { game, playerName: effectivePlayer }),
      instruction: replaceProtagonistNamesInText(fork.instruction || '', { game, playerName: effectivePlayer }),
      turnCount: Number(tl.story?.turn || 0),
      badgeColor: sanitizeTimelineBadgeColor(tl.badgeColor),
      choices: [],
      nextNodeId: forkStatus === 'converged' ? validRejoin : null,
      isEnding: false
    };
    // Keep the branch control on the latest turn, including its ending/rejoin links.
    const history = generatedTurns(tl.story);
    let tail = anchorNode;
    for (const [index, turn] of history.slice(0, -1).entries()) {
      const id = 'history:' + tl.id + ':' + index;
      if (turn.item.timelineRemoved || nodeMap.has(id)) continue;
      tail = attachTurn(nodes, tail, {
        ...turn, speaker: resolveProtagonistSpeaker(turn.speaker, { game, playerName: effectivePlayer }),
        text: replaceProtagonistNamesInText(turn.text, { game, playerName: effectivePlayer })
      }, id, index + 1, tail !== anchorNode ? '' : branchNode.title.slice(0, 12));
      tail.historyBranchId = tl.id;
      nodeMap.set(id, tail);
    }
    tail.extraBranches ||= [];
    tail.extraBranches.push({
      targetNodeId: branchId,
      label: tail === anchorNode ? (branchNode.title || 'AI 对话分支').slice(0, 12) : '',
      isFork: true
    });
    nodes.push(branchNode);
    nodeMap.set(branchId, branchNode);

    if (hasForkEnding) {
      const endingId = `fork-ending:${tl.id}`;
      const endingNode = {
        id: endingId,
        isForkEnding: true,
        isEnding: true,
        timelineId: tl.id,
        branchNodeId: branchId,
        title: fork.endingTitle || tl.story?.endingTitle || '独立结局',
        chapter: '独立结局',
        scene: tl.story?.scene || branchNode.scene || '',
        speaker: branchNode.speaker || '旁白',
        text: replaceProtagonistNamesInText(
          fork.endingDescription || tl.story?.endingDescription || tl.story?.line?.text || '',
          { game, playerName: effectivePlayer }
        ),
        badgeColor: sanitizeTimelineBadgeColor(tl.endingBadgeColor),
        choices: [],
        nextNodeId: null
      };
      branchNode.extraBranches ||= [];
      branchNode.extraBranches.push({
        targetNodeId: endingId,
        label: '独立结局',
        isFork: true,
        isForkEnding: true
      });
      nodes.push(endingNode);
      nodeMap.set(endingId, endingNode);
    }
  }
  return nodes;
}

/**
 * Compact very large imported game graphs into milestone + branch keyframes so the
 * visual tree renders smoothly while retaining every branch, choice, chapter change, and ending.
 */
export function compactGameGraphForTree(game, { maxNodes = 140, playerName = '', includeForks = true } = {}) {
  const all = (game?.graph?.nodes || []).filter(n => !n.internal);
  if (!all.length) return { nodes: [], entryNodeId: '', summarized: false };
  const rawPlayer = String(playerName || '').trim();
  const effectivePlayer = rawPlayer && rawPlayer !== '旅人' ? rawPlayer : '';
  const direct = new Map(game.graph.nodes.map(n => [n.id, n]));
  const allById = new Map(all.map(n => [n.id, n]));
  const stepReal = id => {
    const seen = new Set();
    let cur = direct.get(id);
    while (cur?.internal && !seen.has(cur.id)) {
      seen.add(cur.id);
      const nextId = cur.callNodeId || cur.branches?.[0]?.targetNodeId || cur.nextNodeId;
      cur = direct.get(nextId);
    }
    return cur || null;
  };
  // A return command gets its destination from the runtime call stack.
  // Preserve the raw jump even when the diagram has no static node for it.
  const projectChoices = node => (node.choices || []).map((choice, canonChoiceIndex) => {
    const targetNodeId = stepReal(choice.targetNodeId)?.id || choice.targetNodeId;
    return { ...choice, text: replaceProtagonistNamesInText(choice.text, { game, playerName: effectivePlayer }),
      targetNodeId, canonTargetId: targetNodeId, canonChoiceIndex };
  });
  const entry = stepReal(game.manifest?.entryNodeId) || all[0];

  if (all.length <= maxNodes) {
    const nodes = all.map(n => {
      const next = n.nextNodeId ? stepReal(n.nextNodeId) : null;
      const choices = projectChoices(n);
      const isEnding = !n.nextNodeId && !n.choices?.length;
      return {
        id: n.id,
        nodeKind: isEnding ? 'ending' : (choices.length ? 'choice' : 'dialogue'),
        title: n.sceneTitle || n.chapter || '',
        chapter: n.chapter || '',
        scene: n.sceneTitle || '',
        speaker: resolveProtagonistSpeaker(n.speaker || '旁白', { game, playerName: effectivePlayer, isPlayer: Boolean(n.isPlayer) }),
        text: replaceProtagonistNamesInText(n.text || '', { game, playerName: effectivePlayer }),
        badgeColor: '',
        choices,
        ...(choices.length && { canonChoicesComplete: true }),
        nextNodeId: next?.id || null,
        canonNextId: next?.id || null,
        isEnding,
        ...(isEnding ? { isCanonEnding: true } : {}),
        canonNodeId: n.id
      };
    });
    if (includeForks) attachTimelinesToTreeNodes(nodes, entry.id, game, stepReal, allById, effectivePlayer);
    return { nodes, entryNodeId: entry.id, summarized: false };
  }

  // Keep priority anchors first (entry, active node, AI branch anchors/rejoin targets), then branch points & transitions
  const endingsSet = new Set((game.manifest?.endings || []).map(e => e.nodeId));
  const currentId = stepReal(game.replay?.nodeId)?.id || game.replay?.nodeId || '';
  const priorityIds = new Set([entry.id]);
  if (currentId && allById.has(currentId)) priorityIds.add(currentId);
  for (const tl of game.timelines || []) {
    const rawAnchor = tl?.nodeId || tl?.story?.fork?.sourceNodeId;
    const anchor = rawAnchor ? (stepReal(rawAnchor)?.id || rawAnchor) : '';
    if (anchor && allById.has(anchor)) priorityIds.add(anchor);
    const f = tl?.story?.fork;
    const rawRejoin = f?.status === 'converged'
      ? f?.rejoinedNodeId
      : (f?.status === 'converging' ? (f?.pendingRejoinNodeId || f?.resumeNodeId) : '');
    const rejoin = rawRejoin ? (stepReal(rawRejoin)?.id || rawRejoin) : '';
    if (rejoin && allById.has(rejoin)) priorityIds.add(rejoin);
  }

  const keySet = new Set(priorityIds);
  let lastCh = '';
  for (const n of all) {
    if (!n.nextNodeId || endingsSet.has(n.id) || n.endingTitle || n.choices?.length) keySet.add(n.id);
    if ((n.chapter || '') !== lastCh) {
      keySet.add(n.id);
      lastCh = n.chapter || '';
    }
    for (const c of n.choices || []) {
      const tgt = stepReal(c.targetNodeId);
      if (tgt) keySet.add(tgt.id);
    }
  }
  const compact = [];
  const added = new Set();
  const bfsNextKey = startId => {
    const seen = new Set();
    let cur = stepReal(startId);
    while (cur && !seen.has(cur.id)) {
      if (keySet.has(cur.id)) return cur.id;
      seen.add(cur.id);
      cur = cur.nextNodeId ? stepReal(cur.nextNodeId) : null;
    }
    return null;
  };
  const orderedKeys = [...priorityIds, ...keySet];
  for (const id of orderedKeys) {
    if (added.has(id)) continue;
    const n = allById.get(id);
    if (!n) continue;
    added.add(id);
    const choices = projectChoices(n);
    const nextId = n.nextNodeId ? bfsNextKey(n.nextNodeId) : null;
    const isEnding = !n.nextNodeId && !n.choices?.length;
    compact.push({
      id: n.id,
      nodeKind: isEnding ? 'ending' : (choices.length ? 'choice' : 'dialogue'),
      title: n.sceneTitle || n.chapter || (n.id === entry.id ? '序章入口' : ''),
      chapter: n.chapter || '',
      scene: n.sceneTitle || '',
      speaker: resolveProtagonistSpeaker(n.speaker || '旁白', { game, playerName: effectivePlayer, isPlayer: Boolean(n.isPlayer) }),
      text: replaceProtagonistNamesInText(n.text || '', { game, playerName: effectivePlayer }),
      badgeColor: '',
      choices,
      ...(choices.length && { canonChoicesComplete: true }),
      nextNodeId: nextId && nextId !== n.id ? nextId : null,
      canonNextId: nextId && nextId !== n.id ? nextId : null,
      isEnding,
      ...(isEnding ? { isCanonEnding: true } : {}),
      canonNodeId: n.id
    });
    if (compact.length >= maxNodes) break;
  }
  if (includeForks) attachTimelinesToTreeNodes(compact, entry.id, game, stepReal, allById, effectivePlayer);
  return { nodes: compact, entryNodeId: entry.id, summarized: true, totalNodes: all.length };
}

/**
 * Compute tidy horizontal tree coordinates (depth = column, row = vertical lane)
 * for visual ReactFlow flowchart rendering: root -> branch splits -> endings / rejoin.
 */
export function buildStoryTreeLayout(nodes = [], entryNodeId = '') {
  if (!Array.isArray(nodes) || !nodes.length) return { items: [], edges: [], cols: 0, rows: 0, orphans: [] };
  const map = new Map(nodes.map(n => [n.id, n]));
  const rootId = map.has(entryNodeId) ? entryNodeId : nodes[0].id;

  const placed = new Set();
  const childrenMap = new Map();
  const extraEdges = [];
  const roots = [];
  const traverse = startId => {
    roots.push(startId);
    const queue = [startId];
    placed.add(startId);
    for (const id of queue) {
      const node = map.get(id);
      if (!node) continue;
      const out = [];
      if (node.nodeKind === 'condition') {
        for (const [outcome, targetId] of Object.entries(conditionTargets(node))) {
          if (map.has(targetId)) out.push({ targetId, label: outcome === 'trueNodeId' ? '满足' : '不满足',
            customLabel: node[conditionEdgeLabelKey[outcome]], kind: 'condition', outcome });
        }
      } else if ((!node.isEnding || node.isCanonEnding) && node.nodeKind !== 'rejoin' && Array.isArray(node.choices) && node.choices.length) {
        for (const [choiceIndex, c] of node.choices.entries()) {
          if (map.has(c.targetNodeId)) out.push({ targetId: c.targetNodeId, label: c.text || '',
            customLabel: c.edgeLabel, kind: 'choice', choiceIndex });
        }
      } else if ((!node.isEnding || node.isCanonEnding) && node.nodeKind !== 'rejoin' && node.nextNodeId && map.has(node.nextNodeId)) {
        const isRejoin = Boolean(node.isFork && node.nextNodeId === node.rejoinedNodeId);
        out.push({
          targetId: node.nextNodeId,
          kind: isRejoin ? 'generated' : 'next',
          label: isRejoin ? '转回原作' : '',
          customLabel: isRejoin ? undefined : node.nextEdgeLabel,
          isFork: false,
          isRejoin,
          rejoinState: isRejoin ? 'converged' : ''
        });
      }
      if (node.isFork && node.convergingTargetId && map.has(node.convergingTargetId)) {
        out.push({
          targetId: node.convergingTargetId,
          kind: 'generated',
          label: '收束回原作',
          isFork: false,
          isRejoin: true,
          rejoinState: 'converging'
        });
      }
      for (const b of node.extraBranches || []) {
        if (map.has(b.targetNodeId)) {
          out.push({
            targetId: b.targetNodeId,
            kind: 'generated',
            label: b.label || '',
            isFork: Boolean(b.isFork),
            isForkEnding: Boolean(b.isForkEnding)
          });
        }
      }
      if (node.rejoinTargetId && map.has(node.rejoinTargetId) && node.rejoinTargetId !== id) {
        out.push({
          targetId: node.rejoinTargetId,
          kind: 'rejoin',
          label: '汇回主线',
          customLabel: node.rejoinEdgeLabel,
          isFork: false,
          isRejoin: true
        });
      }
      const treeChildren = [];
      for (const edge of out) {
        if (!edge.isRejoin && !placed.has(edge.targetId)) {
          placed.add(edge.targetId);
          treeChildren.push(edge);
          queue.push(edge.targetId);
        } else {
          extraEdges.push({ fromId: id, ...edge });
        }
      }
      childrenMap.set(id, treeChildren);
    }
  };
  traverse(rootId);
  const orphans = nodes.filter(n => !placed.has(n.id));
  // Start detached chains at their upstream nodes, even when stored out of order.
  const detachedTargets = new Set(orphans.flatMap(node =>
    node.choices?.length ? node.choices.map(choice => choice.targetNodeId) : [node.nextNodeId]));
  for (const node of orphans) if (!detachedTargets.has(node.id) && !placed.has(node.id)) traverse(node.id);
  for (const node of orphans) if (!placed.has(node.id)) traverse(node.id);

  let nextRow = 0;
  let maxDepth = 0;
  const coords = new Map();
  const assign = (id, depth, parentId = null, viaLabel = '') => {
    if (depth > maxDepth) maxDepth = depth;
    const kids = childrenMap.get(id) || [];
    if (!kids.length) {
      const row = nextRow++;
      coords.set(id, { id, node: map.get(id), depth, row, parentId, viaLabel });
      return row;
    }
    const kidRows = kids.map(k => assign(k.targetId, depth + 1, id, k.customLabel || k.label));
    const row = kidRows[0];
    coords.set(id, { id, node: map.get(id), depth, row, parentId, viaLabel });
    return row;
  };
  for (const id of roots) assign(id, 0);

  const items = [...coords.values()].sort((a, b) => a.row - b.row || a.depth - b.depth);
  const edges = [];
  const addEdge = (fromId, { targetId: toId, ...edge }, isMerge) => {
    const from = coords.get(fromId);
    const to = coords.get(toId);
    edges.push({
      ...edge, defaultLabel: edge.label, label: edge.customLabel || edge.label,
      id: JSON.stringify([fromId, toId, edge.kind, edge.choiceIndex ?? edge.outcome ?? null]),
      fromId, toId, isMerge,
      fromDepth: from.depth, fromRow: from.row, toDepth: to.depth, toRow: to.row
    });
  };
  for (const [fromId, kids] of childrenMap) for (const edge of kids) addEdge(fromId, edge, false);
  for (const { fromId, ...edge } of extraEdges) addEdge(fromId, edge, true);
  return { entryNodeId: rootId, items, edges, cols: maxDepth + 1, rows: Math.max(1, nextRow), orphans };
}

export function resolveProjectCharacters(project, library = []) {
  const byKey = new Map(library.map(card => [characterIdentityKey(card), card]));
  // Existing projects stored bare IDs and used the first matching library card.
  const legacy = new Map();
  for (const card of library) if (!legacy.has(card.id)) legacy.set(card.id, card);
  return [...new Set((project.characterIds || []).map(id => byKey.get(id) || legacy.get(id)).filter(Boolean))];
}

export function resolveStoryWorkspaceConfig(project, state) {
  const worldLib = state.worldLibrary || [];
  const matchedWorld = project.worldId
    ? worldLib.find(w => w.id === project.worldId)
    : project.worldName
      ? worldLib.find(w => w.name === project.worldName)
      : null;
  const baseWorld = matchedWorld ? clone(matchedWorld) : { ...clone(defaultWorld), name: project.title };
  const world = validateWorld({
    ...baseWorld,
    initialFlags: clone(project.initialFlags || baseWorld.initialFlags || {}),
    ...(project.aiFlags || baseWorld.aiFlags ? { aiFlags: clone(project.aiFlags || baseWorld.aiFlags || {}) } : {}),
    endings: Array.isArray(project.endings) ? clone(project.endings) : []
  });
  const worldFactions = Array.isArray(matchedWorld?.factions) ? clone(matchedWorld.factions) : null;
  const characters = resolveProjectCharacters(project, state.characterLibrary).map(c => validateCharacter(clone(c)));
  return { world, worldFactions, characters };
}

export function normalizeTimelinePreset(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const kind = raw.kind === 'story' ? 'story' : 'game';
  const nodes = Array.isArray(raw.nodes) ? raw.nodes.map(n => normalizeStoryNode(n)) : [];
  const positions = raw.timelineLayout?.positions && typeof raw.timelineLayout.positions === 'object'
    ? clone(raw.timelineLayout.positions)
    : {};
  const viewport = raw.timelineLayout?.viewport && typeof raw.timelineLayout.viewport === 'object'
    ? clone(raw.timelineLayout.viewport)
    : { x: 0, y: 0, zoom: 1 };
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : `tlpreset-${nextId().slice(0, 8)}`,
    name: String(raw.name || '时间轴预设').trim().slice(0, 60) || '时间轴预设',
    kind,
    createdAt: typeof raw.createdAt === 'string' && raw.createdAt ? raw.createdAt : new Date().toISOString(),
    defaultBadgeColor: sanitizeTimelineBadgeColor(raw.defaultBadgeColor),
    entryNodeId: typeof raw.entryNodeId === 'string' ? raw.entryNodeId : (nodes[0]?.id || ''),
    nodes,
    removedCanonNodeIds: Array.isArray(raw.removedCanonNodeIds) ? raw.removedCanonNodeIds.filter(id => typeof id === 'string') : [],
    timelineLayout: { positions, viewport }
  };
}

export function createCustomTimelinePreset({ name, kind = 'story', nodes = [], entryNodeId = '', defaultBadgeColor = '', timelineLayout = null, removedCanonNodeIds = [] } = {}) {
  const cleanNodes = Array.isArray(nodes)
    ? nodes.filter(n => n && !n.isFork && !n.isForkEnding).map(n => normalizeStoryNode(n))
    : [];
  return normalizeTimelinePreset({
    id: `tlpreset-${nextId().slice(0, 8)}`,
    name: String(name || '自定义时间轴预设').trim().slice(0, 60) || '自定义时间轴预设',
    kind,
    createdAt: new Date().toISOString(),
    defaultBadgeColor: sanitizeTimelineBadgeColor(defaultBadgeColor),
    entryNodeId,
    nodes: cleanNodes,
    removedCanonNodeIds,
    timelineLayout: timelineLayout ? clone(timelineLayout) : { positions: {}, viewport: { x: 0, y: 0, zoom: 1 } }
  });
}

export function syncActiveTimelineToStoryProject(proj, wf) {
  if (!proj || !wf) return proj;
  proj.nodes = clone(wf.nodes || []);
  proj.entryNodeId = proj.nodes.some(n => n.id === wf.entryNodeId) ? wf.entryNodeId : (proj.nodes[0]?.id || '');
  if (!proj.nodes.some(n => n.id === proj.currentNodeId)) proj.currentNodeId = proj.entryNodeId;
  proj.timelineLayout = clone(wf.timelineLayout || { positions: {}, viewport: { x: 0, y: 0, zoom: 1 } });
  proj.updatedAt = new Date().toISOString();
  return proj;
}

export function buildDefaultTimelineSnapshot(obj, { kind = 'story', playerName = '' } = {}) {
  if (!obj) return { nodes: [], entryNodeId: '', summarized: false, totalNodes: 0 };
  if (kind === 'story') {
    const nodes = Array.isArray(obj.nodes) && obj.nodes.length
      ? obj.nodes.map(n => normalizeStoryNode(n, obj.scene || ''))
      : [normalizeStoryNode({ id: 'node-1', title: '开篇', chapter: obj.chapter || '序章', scene: obj.scene || '', text: obj.summary || '序幕拉开。' }, obj.scene || '')];
    const entryNodeId = nodes.some(n => n.id === obj.entryNodeId) ? obj.entryNodeId : nodes[0].id;
    return { nodes, entryNodeId, summarized: false, totalNodes: nodes.length };
  }
  return compactGameGraphForTree(obj, { includeForks: false });
}

function normalizeTimelineWorkflow(raw, fallback = {}) {
  const nodes = Array.isArray(raw?.nodes) && raw.nodes.length
    ? raw.nodes.filter(n => n && !n.isFork && !n.isForkEnding).map(n => normalizeStoryNode(n))
    : (Array.isArray(fallback.nodes) ? fallback.nodes.map(n => normalizeStoryNode(n)) : []);
  const entryNodeId = nodes.some(n => n.id === raw?.entryNodeId)
    ? raw.entryNodeId
    : (nodes.some(n => n.id === fallback.entryNodeId) ? fallback.entryNodeId : (nodes[0]?.id || ''));
  const tl = raw?.timelineLayout && typeof raw.timelineLayout === 'object'
    ? raw.timelineLayout
    : (fallback.timelineLayout || {});
  return {
    id: typeof raw?.id === 'string' && raw.id ? raw.id : `tlwf-${nextId().slice(0, 8)}`,
    name: String(raw?.name || fallback.name || '自定义时间轴').trim().slice(0, 60) || '自定义时间轴',
    isDefault: Boolean(raw?.isDefault || raw?.id === DEFAULT_TIMELINE_WORKFLOW_ID),
    defaultBadgeColor: sanitizeTimelineBadgeColor(raw?.defaultBadgeColor),
    entryNodeId,
    nodes,
    removedCanonNodeIds: Array.isArray(raw?.removedCanonNodeIds) ? raw.removedCanonNodeIds.filter(id => typeof id === 'string') : [],
    summarized: Boolean(raw?.summarized ?? fallback.summarized),
    totalNodes: Number(raw?.totalNodes || fallback.totalNodes || nodes.length),
    timelineLayout: {
      positions: tl.positions && typeof tl.positions === 'object' ? clone(tl.positions) : {},
      viewport: tl.viewport && typeof tl.viewport === 'object' ? clone(tl.viewport) : { x: 0, y: 0, zoom: 1 }
    },
    updatedAt: typeof raw?.updatedAt === 'string' && raw.updatedAt ? raw.updatedAt : new Date().toISOString()
  };
}

export function ensureStoryTimelineWorkflows(obj, { kind = 'story', playerName = '' } = {}) {
  if (!obj || typeof obj !== 'object') return [];
  const defaultName = kind === 'game' ? '默认原作流程' : '默认主线流程';
  const rawList = Array.isArray(obj.timelineWorkflows) ? obj.timelineWorkflows : [];
  const isDefault = workflow => workflow?.id === DEFAULT_TIMELINE_WORKFLOW_ID || workflow?.isDefault;
  const syncStoryDefault = kind === 'story' && !rawList.some(workflow => !isDefault(workflow))
    && (!obj.activeTimelineWorkflowId || obj.activeTimelineWorkflowId === DEFAULT_TIMELINE_WORKFLOW_ID);
  const needsSource = syncStoryDefault || !rawList.some(isDefault) || rawList.some(workflow => !workflow?.nodes?.length);
  const snap = needsSource ? buildDefaultTimelineSnapshot(obj, { kind, playerName }) : null;
  const list = rawList.map(w => normalizeTimelineWorkflow(w, { ...snap, name: defaultName }));

  let def = list.find(isDefault);
  if (!def) {
    def = normalizeTimelineWorkflow({
      id: DEFAULT_TIMELINE_WORKFLOW_ID,
      name: defaultName,
      isDefault: true,
      entryNodeId: snap.entryNodeId,
      nodes: clone(snap.nodes),
      summarized: snap.summarized,
      totalNodes: snap.totalNodes,
      timelineLayout: obj.timelineLayout ? clone(obj.timelineLayout) : undefined
    });
    list.unshift(def);
  } else {
    def.id = DEFAULT_TIMELINE_WORKFLOW_ID;
    def.isDefault = true;
    if (syncStoryDefault) {
      def.nodes = clone(snap.nodes);
      def.entryNodeId = snap.entryNodeId;
      def.totalNodes = snap.nodes.length;
      if (obj.timelineLayout) def.timelineLayout = clone(obj.timelineLayout);
    }
  }

  obj.timelineWorkflows = list;
  if (!obj.activeTimelineWorkflowId || !list.some(w => w.id === obj.activeTimelineWorkflowId)) {
    obj.activeTimelineWorkflowId = DEFAULT_TIMELINE_WORKFLOW_ID;
  }
  return list;
}

export function getActiveTimelineWorkflow(obj, opts = {}) {
  const list = ensureStoryTimelineWorkflows(obj, opts);
  return list.find(w => w.id === obj?.activeTimelineWorkflowId) || list[0] || null;
}

export function createTimelineWorkflow(obj, { kind = 'story', name = '', fromWorkflow = null, playerName = '' } = {}) {
  const list = ensureStoryTimelineWorkflows(obj, { kind, playerName });
  // ensureStoryTimelineWorkflows replaces the list when normalizing it.
  // Do not normalize a second time and then append to the detached list.
  const src = fromWorkflow || list.find(w => w.id === obj.activeTimelineWorkflowId) || list[0];
  const cleanName = String(name || `自定义流程 ${list.length + 1}`).trim().slice(0, 60) || `自定义流程 ${list.length + 1}`;
  const created = normalizeTimelineWorkflow({
    id: `tlwf-${nextId().slice(0, 8)}`,
    name: cleanName,
    isDefault: false,
    defaultBadgeColor: src?.defaultBadgeColor || '',
    entryNodeId: src?.entryNodeId || '',
    nodes: clone(src?.nodes || []),
    removedCanonNodeIds: src?.removedCanonNodeIds,
    summarized: src?.summarized,
    totalNodes: src?.totalNodes || src?.nodes?.length || 0,
    timelineLayout: clone(src?.timelineLayout || { positions: {}, viewport: { x: 0, y: 0, zoom: 1 } })
  });
  list.push(created);
  obj.activeTimelineWorkflowId = created.id;
  if (kind === 'story') syncActiveTimelineToStoryProject(obj, created);
  return created;
}

export function deleteTimelineWorkflow(obj, workflowId, { kind = 'story', playerName = '' } = {}) {
  const list = ensureStoryTimelineWorkflows(obj, { kind, playerName });
  if (!workflowId || workflowId === DEFAULT_TIMELINE_WORKFLOW_ID) return false;
  const idx = list.findIndex(w => w.id === workflowId);
  if (idx < 0) return false;
  list.splice(idx, 1);
  if (obj.activeTimelineWorkflowId === workflowId) {
    obj.activeTimelineWorkflowId = DEFAULT_TIMELINE_WORKFLOW_ID;
  }
  // Restore the active flow before the project can seed a single default
  // from the just-deleted custom projection.
  const active = list.find(w => w.id === obj.activeTimelineWorkflowId) || list[0];
  if (kind === 'story' && active) syncActiveTimelineToStoryProject(obj, active);
  return true;
}

export function resetTimelineWorkflowToDefault(obj, wf, { kind = 'story', playerName = '' } = {}) {
  if (!obj || !wf) return wf;
  if (kind === 'story') {
    const first = normalizeStoryNode({
      id: 'node-1',
      title: '开篇',
      chapter: obj.chapter || '序章',
      scene: obj.scene || '初始场景',
      speaker: '旁白',
      text: obj.summary || `${obj.title || '新故事'}的序幕缓缓拉开。`,
      mood: '序幕'
    }, obj.scene || '');
    wf.nodes = [first];
    wf.entryNodeId = first.id;
    wf.defaultBadgeColor = '';
    wf.timelineLayout = { positions: {}, viewport: { x: 0, y: 0, zoom: 1 } };
    wf.updatedAt = new Date().toISOString();
    syncActiveTimelineToStoryProject(obj, wf);
    return wf;
  }
  const snap = compactGameGraphForTree(obj, { includeForks: false });
  wf.nodes = clone(snap.nodes);
  wf.removedCanonNodeIds = [];
  wf.entryNodeId = snap.entryNodeId;
  wf.summarized = snap.summarized;
  wf.totalNodes = snap.totalNodes || snap.nodes.length;
  wf.defaultBadgeColor = '';
  wf.timelineLayout = { positions: {}, viewport: { x: 0, y: 0, zoom: 1 } };
  wf.updatedAt = new Date().toISOString();
  return wf;
}

export function resolveTimelineRenderTree(obj, wf, { kind = 'story', playerName = '', story = null } = {}) {
  if (!wf) return { nodes: [], entryNodeId: '', summarized: false, totalNodes: 0 };
  const entryNodeId = wf.entryNodeId || wf.nodes?.[0]?.id || '';
  const session = story || obj.snapshot?.story;
  const showTurns = session && (!session.timelineWorkflowId || session.timelineWorkflowId === wf.id)
    && (kind === 'story' || session.mode === 'timeline');
  const turns = showTurns ? generatedTurns(session) : [];
  const nodes = turns.length ? clone(wf.nodes || []) : wf.nodes || [];
  if (turns.length) {
    const anchors = new Map(nodes.map(node => [node.id, node]));
    const tails = new Map();
    for (const [index, turn] of turns.entries()) {
      const anchor = turn.anchor || entryNodeId;
      const parent = tails.get(anchor) || anchors.get(anchor);
      const id = 'history:' + session.id + ':' + index;
      if (turn.item.timelineRemoved || !parent || anchors.has(id)) continue;
      tails.set(anchor, attachTurn(nodes, parent, turn, id, index + 1));
    }
  }
  if (kind === 'story') return { nodes, entryNodeId, summarized: false, totalNodes: nodes.length };
  const baseNodes = turns.length ? nodes : clone(nodes);
  // Keep the authored source reusable when the player switches user cards.
  const rawPlayer = String(playerName || '').trim();
  const effectivePlayer = rawPlayer && rawPlayer !== '旅人' ? rawPlayer : '';
  if (effectivePlayer) for (const node of baseNodes) {
    if (!node.canonNodeId) continue;
    node.speaker = resolveProtagonistSpeaker(node.speaker, { game: obj, playerName: effectivePlayer });
    node.text = replaceProtagonistNamesInText(node.text, { game: obj, playerName: effectivePlayer });
    for (const choice of node.choices || []) choice.text = replaceProtagonistNamesInText(choice.text, { game: obj, playerName: effectivePlayer });
  }
  const entryId = wf.entryNodeId || baseNodes[0]?.id || '';
  if (Array.isArray(obj?.timelines) && obj.timelines.length && baseNodes.length) {
    const direct = new Map((obj.graph?.nodes || []).map(n => [n.id, n]));
    const allById = new Map((obj.graph?.nodes || []).filter(n => !n.internal).map(n => [n.id, n]));
    const stepReal = id => {
      const seen = new Set();
      let cur = direct.get(id);
      while (cur?.internal && !seen.has(cur.id)) {
        seen.add(cur.id);
        const nextId = cur.callNodeId || cur.branches?.[0]?.targetNodeId || cur.nextNodeId;
        cur = direct.get(nextId);
      }
      return cur || null;
    };
    attachTimelinesToTreeNodes(baseNodes, entryId, obj, stepReal, allById, effectivePlayer);
  }
  return {
    nodes: baseNodes,
    entryNodeId: entryId,
    summarized: Boolean(wf.summarized),
    totalNodes: Number(wf.totalNodes || nodes.length) + baseNodes.length - nodes.length
  };
}

export function applyCustomTimelinePresetToWorkflow(wf, preset) {
  if (!wf || !preset) return wf;
  const norm = normalizeTimelinePreset(preset);
  if (!norm) return wf;
  wf.defaultBadgeColor = norm.defaultBadgeColor || '';
  wf.removedCanonNodeIds = [...norm.removedCanonNodeIds];
  if (norm.nodes.length) {
    wf.nodes = clone(norm.nodes);
    wf.entryNodeId = wf.nodes.some(n => n.id === norm.entryNodeId) ? norm.entryNodeId : wf.nodes[0].id;
  }
  if (norm.timelineLayout) {
    wf.timelineLayout = clone(norm.timelineLayout);
  }
  wf.updatedAt = new Date().toISOString();
  return wf;
}

export function applyCustomTimelinePresetToStory(proj, preset) {
  if (!proj || !preset) return proj;
  const norm = normalizeTimelinePreset(preset);
  if (!norm) return proj;
  if (norm.kind === 'story' && norm.nodes.length) {
    proj.nodes = clone(norm.nodes);
    proj.entryNodeId = proj.nodes.some(n => n.id === norm.entryNodeId) ? norm.entryNodeId : proj.nodes[0].id;
    proj.currentNodeId = proj.entryNodeId;
  }
  if (norm.timelineLayout) {
    proj.timelineLayout = clone(norm.timelineLayout);
  }
  const active = Array.isArray(proj.timelineWorkflows)
    ? (proj.timelineWorkflows.find(w => w.id === proj.activeTimelineWorkflowId) || proj.timelineWorkflows[0])
    : null;
  if (active) applyCustomTimelinePresetToWorkflow(active, norm);
  proj.updatedAt = new Date().toISOString();
  return proj;
}
