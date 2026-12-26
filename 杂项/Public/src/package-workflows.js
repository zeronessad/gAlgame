import { bindPackageConnection } from './local-config.js';
import { characterIdentityKey, matchesWorkflowTarget } from './card-identity.js';
import {createDedicatedImageWorkflow,createWorkflowNode,defaultImageParamsNodeData,sanitizeBadgeColor,IMAGE_NODE_TYPES,topologicalSortWorkflow} from './image-workflow.js';
import {createDedicatedTtsWorkflow,createTtsWorkflowNode,normalizeTtsPlayback,TTS_NODE_TYPES,topologicalSortTtsWorkflow} from './tts-workflow.js';
import {createMemoryWorkflow,memoryServiceSettings,compileMemoryWorkflow,MEMORY_WORKFLOW_NODE_TYPES} from '../plugins/memory-services/workflow.js';

const host = 'https://token-plan.cn-beijing.maas.aliyuncs.com';
export const endpoints = {
  image: host + '/api/v1/services/aigc/multimodal-generation/generation',
  tts: host + '/api/v1/services/audio/tts/SpeechSynthesizer',
  'memory-services/decision': host + '/compatible-mode/v1/systemone'
};
const remote = endpointUrl => ({protocol:'custom-http', endpointUrl, baseUrl:endpointUrl, aiAutoAdapt:false});
export function characterFlows(card, voice, style) {
  const binding = {kind:'character', targetId:card.id, targetName:card.name};
  const image = createDedicatedImageWorkflow({name:card.name+' · 事件插画',binding,
    legacyImageCfg:{...remote(endpoints.image),model:'wan2.7-image',referenceMode:'optional',count:1,width:1344,height:768}});
  const prompt = createWorkflowNode('prompt-process',{id:'scene',x:80,y:165,data:{
    mode:'template',prefix:card.name+'，'+style,suffix:'日系视觉小说事件插画，柔和光影，保持参考人物的服饰与发色，不加文字。'}});
  for(const node of image.nodes) node.x+=290;
  image.edges.unshift({id:'scene-input',source:prompt.id,target:image.nodes[0].id});
  image.nodes.unshift(prompt);
  const tts = createDedicatedTtsWorkflow({name:card.name+' · 台词',binding,defaultVoice:voice,
    legacyTtsCfg:{...remote(endpoints.tts),model:'qwen-audio-3.0-tts-plus',localFallback:false,format:'wav'}});
  const decision = createMemoryWorkflow('decision');
  decision.name=card.name+' · 互动判断';
  decision.nodes.find(n=>n.type==='state').data.text=card.name+'邀请我在咖啡厅打烊后一起散步，我答应了。';
  decision.nodes.find(n=>n.type==='question').data.instructions='仅根据本段已发生的行动，玩家是否积极回应了'+card.name+'的邀请或请求？';
  return {image,tts,decision};
}

export const portableSchema = 'galgame.workflows.v2';

// Names and creative parameters travel with a work. Connections, request
// templates, local files and inline reference material stay on this device.
const portableFields = new Set(('mode prefix suffix negative referenceRole referenceStrength sdMode controlnetModule ' +
  'aspectRatio width height sampler scheduler steps cfg seed modelOverride protocol model referenceMode count size ' +
  'format quality voice voiceOverride language speed pitch emotion temperature topP topK text instructions options kind ' +
  'playbackRate volume styleMode controlnetModel brightness contrast saturation upscaler scale autoSaveMode downloadFormat ' +
  'stripBrackets stripMarkdown replacements llmInstruction lang voiceId stability similarityBoost promptLang promptText ' +
  'threshold targetPeak strength').split(' '));
const safeText = value => typeof value === 'string' && !/(?:https?|file|blob|data):(?:\/|[^\s]*,)|bearer\s|sk-[\w.-]{10}/i.test(value) ? value : '';
const coordinates = p => ({ x: Number.isFinite(p?.x) ? p.x : 0, y: Number.isFinite(p?.y) ? p.y : 0 });
const roleKinds = ['image', 'tts', 'decision'];

function portableNodeData(node, packId) {
  const raw = node.data || {};
  const data = Object.fromEntries(Object.entries(raw).filter(([k, v]) =>
    portableFields.has(k) && (Number.isFinite(v) || typeof v === 'boolean' || typeof v === 'string' && safeText(v) === v)));
  if (node.type === 'image-params' && Array.isArray(raw.loras)) {
    data.loras = defaultImageParamsNodeData(raw).loras.filter(l => safeText(l.name)).map(l => ({ ...l, id: safeText(l.id) }));
  }
  if (node.type === 'audio-output' && raw.playback) {
    data.playback = normalizeTtsPlayback(raw.playback);
    data.playback.rules = data.playback.rules.filter(r => safeText(r.pattern) === r.pattern)
      .map(r => ({ ...r, name: safeText(r.name), id: safeText(r.id) }));
  }
  if (node.type === 'image-output' && (raw.targetPackId === '@this' || (packId && raw.targetPackId === packId))) {
    const dest = safeText(raw.targetDestination).replace('folder:v:' + raw.targetPackId + ':', 'folder:v:@this:');
    if (/^category:(bg|portrait|custom)$|^folder:v:@this:(bg|portrait):[^/\\]+$/.test(dest)) {
      data.targetPackId = '@this';
      data.targetDestination = dest;
    }
  }
  return data;
}

export function portableGraph(flow, kind, packId) {
  const allowed = kind === 'image' ? IMAGE_NODE_TYPES : kind === 'tts' ? TTS_NODE_TYPES : MEMORY_WORKFLOW_NODE_TYPES[kind];
  if (!Array.isArray(flow?.nodes) || !flow.nodes.length || flow.nodes.length > 64 ||
      !Array.isArray(flow.edges) || flow.edges.length > 256) throw new Error('作品包工作流规模无效');
  const ids = new Set();
  const nodes = flow.nodes.map(n => {
    if (!allowed?.includes(n?.type) || !safeText(n.id) || !/^[a-z0-9_:-]+$/i.test(n.id) || ids.has(n.id)) throw new Error('作品包节点无效');
    ids.add(n.id);
    return { id: n.id, type: n.type, label: safeText(n.label), badgeColor: sanitizeBadgeColor(n.badgeColor),
      ...coordinates(n), data: portableNodeData(n, packId) };
  });
  const edges = flow.edges.map(({source,target,label},i) => {
    if (!ids.has(source) || !ids.has(target)) throw new Error('作品包工作流连线缺少节点');
    return {id:'edge-'+i,source,target,label:safeText(label)};
  });
  const graph = { kind, name: safeText(flow.name), nodes, edges, defaultBadgeColor: sanitizeBadgeColor(flow.defaultBadgeColor) };
  if (flow.layout?.positions) {
    graph.layout = { positions: Object.fromEntries(nodes.filter(n => Object.hasOwn(flow.layout.positions, n.id))
      .map(n => [n.id, coordinates(flow.layout.positions[n.id])])) };
  }
  if (kind === 'image' || kind === 'tts') {
    (kind === 'image' ? topologicalSortWorkflow : topologicalSortTtsWorkflow)(graph);
  } else compileMemoryWorkflow(graph, nodes.find(n=>n.type==='preview')?.id);
  return graph;
}

function hydrate(flow, kind, game, card) {
  const graph = portableGraph(flow,kind);
  if (kind === 'image' || kind === 'tts') {
    graph.binding = { kind: 'character', targetId: card.id, targetName: card.name };
    const create = kind === 'image' ? createWorkflowNode : createTtsWorkflowNode;
    graph.nodes = graph.nodes.map(node => {
      const item = create(node.type,node);
      for (const key of ['apiKey','baseUrl','endpointUrl']) if (key in item.data) item.data[key]='';
      if (item.data.targetPackId === '@this') {
        item.data.targetPackId = 'game:' + game.id;
        item.data.targetDestination = item.data.targetDestination.replace('folder:v:@this:', 'folder:v:game:' + game.id + ':');
      }
      if (['image-generate','tts-synthesize'].includes(node.type)) {
        item.data.aiAutoAdapt=false;
        item.data.localFallback=false;
      }
      return item;
    });
  }
  return graph;
}

const packageCards = game => [...(game.lore?.characters || []), game.lore?.protagonist].filter(c => c?.id);
const packageFlowId = (game, card, kind) => 'pack-' + game.id + '-' + (card ? card.id + '-' : '') + kind;

// Missing IDs allow old workflows to be found by their binding. null records
// an explicit "恢复全局", keeping the dedicated graph available for later use.
export function setCardWorkflow(state, card, kind, id, persona = false) {
  const key = kind + 'WorkflowId';
  const game = state.games?.[card.gameMediaId];
  const targets = new Set([card]);
  if (persona) {
    const role = game?.lore?.protagonist;
    if (role && role.id === (card.packageRoleId || card.id)) targets.add(role);
    if (!state.story?.loadedSaveId && state.story?.player?.id === card.id) targets.add(state.story.player);
  } else {
    const identity = characterIdentityKey(card);
    for (const item of [...(state.characterLibrary || []), ...(state.characters || [])]) {
      if (characterIdentityKey(item) === identity) targets.add(item);
    }
    const role = game?.lore?.characters?.find(item => item.id === card.id);
    if (role) targets.add(role);
  }
  for (const target of targets) target[key] = id;
}

export function clearDeletedWorkflow(state, kind, workflow) {
  const key = kind + 'WorkflowId';
  const cards = [...(state.characters || []), ...(state.characterLibrary || []), ...(state.userCards || []),
    state.story?.player, ...Object.values(state.games || {}).flatMap(packageCards)];
  for (const card of cards) {
    if (card && (card[key] === workflow.id || (card[key] === undefined &&
      matchesWorkflowTarget(workflow, 'character', card.id, card.gameMediaId)))) card[key] = null;
  }
}

function linkedCards(state, game, card) {
  const list = card === game.lore?.protagonist ? state.userCards : state.characterLibrary;
  const current = state.story?.gameId === game.id && card !== game.lore?.protagonist ? state.characters : [];
  return [...(list || []).filter(c => c.gameMediaId === game.id && (c.id === card.id ||
    card === game.lore?.protagonist && c.packageRoleId === card.id)),
    ...(current || []).filter(c => c.id === card.id && (!c.gameMediaId || c.gameMediaId === game.id)), card];
}

export function exportCharacterFlows(settings, game, state = {}) {
  const pack = game.manifest.characterWorkflows;
  const memory = memoryServiceSettings(settings);
  const lookup = (kind, id) => id && (kind === 'image' || kind === 'tts' ? settings[kind+'Workflows'] : memory.workflows)
    ?.find(w => w.id === id && (kind === 'image' || kind === 'tts' || w.kind === kind));
  const roles = [];
  for (const card of packageCards(game)) {
    const role = pack?.roles?.find(r => r?.id === card.id);
    const targets = linkedCards(state, game, card);
    const graphs = {};
    const followGlobal = [];
    for (const kind of roleKinds) {
      const key = kind + 'WorkflowId';
      const detached = targets.find(c => c[key] !== undefined)?.[key] === null;
      const bound = !detached && targets.map(c => lookup(kind, c[key])).find(Boolean);
      // A graph created in the card editor has a local ID. Its scoped binding
      // survives switching to global and disappears when the graph is deleted.
      const flow = bound || lookup(kind, packageFlowId(game,card,kind))
        || (kind !== 'decision' && settings[kind + 'Workflows']?.find(wf =>
          targets.some(c => matchesWorkflowTarget(wf, 'character', c.id, game.id))))
        || (!detached && role?.graphs?.[kind]);
      if (flow) {
        graphs[kind] = portableGraph(flow,kind,'game:'+game.id);
        if (detached) followGlobal.push(kind);
      }
    }
    if (Object.keys(graphs).length) roles.push({ id: card.id, name: safeText(card.name), style: safeText(role?.style), voice: safeText(role?.voice), graphs,
      ...(followGlobal.length && { followGlobal }) });
  }
  const vector = lookup('vector', packageFlowId(game,null,'vector')) || pack?.vector ||
    (roles.length && lookup('vector', memory.stageOutput?.workflowId));
  if (!roles.length && !vector) return;
  return { schema: portableSchema, roles, ...(vector && { vector: portableGraph(vector,'vector') }) };
}

// Prepare all graphs before writing media or changing the active workspace.
// An invalid later role must not leave half of a package installed.
export function prepareCharacterFlows(game) {
  const pack = game.manifest.characterWorkflows;
  const portable = pack?.schema === portableSchema;
  if ((!portable && pack?.schema !== 'galgame.token-plan.v1') || !Array.isArray(pack.roles)) return [];
  const result = [];
  for (const card of packageCards(game)) {
    const role = pack.roles.find(r => r?.id === card.id);
    if (!role || (!portable && (!/^long[a-z0-9_.-]{1,50}$/.test(role.voice) || typeof role.style !== 'string'))) continue;
    const flows = portable ? role.graphs : characterFlows(card, role.voice, role.style.slice(0,120));
    for (const kind of roleKinds) {
      if (flows?.[kind]) result.push({ card, kind, flow: portable ? hydrate(flows[kind],kind,game,card) : flows[kind],
        followGlobal: portable && kind !== 'decision' && Array.isArray(role.followGlobal) && role.followGlobal.includes(kind) });
    }
  }
  if (portable && pack.vector) result.push({ kind: 'vector', flow: hydrate(pack.vector,'vector',game) });
  return result;
}

export function installCharacterFlows(state, game, prepared = prepareCharacterFlows(game)) {
  if (!prepared.length) return;
  const portable = game.manifest.characterWorkflows.schema === portableSchema;
  const settings = state.settings;
  const memory = memoryServiceSettings(settings);
  for (const { card, kind, flow, followGlobal } of prepared) {
    const media = kind === 'image' || kind === 'tts';
    if (portable && media) bindPackageConnection(settings,kind,flow);
    flow.id = packageFlowId(game,card,kind);
    if (media) flow.binding.gameMediaId = game.id;
    const list = media ? (settings[kind+'Workflows'] ||= []) : memory.workflows;
    if (!list.some(w => w.id === flow.id)) list.push(flow);
    if (media || kind === 'decision') {
      const key = kind+'WorkflowId';
      for (const target of linkedCards(state,game,card)) {
        if (target[key] !== null && !list.some(w => w.id === target[key])) target[key] = followGlobal ? null : flow.id;
      }
    }
    if (kind === 'vector' && !settings.memoryServices?.vector?.model && !settings.memoryServices?.vector?.enabled) {
      Object.assign(memory.vector,{ localLexical:true, enabled:true, baseUrl:'' });
      memory.stageOutput = { workflowId: flow.id, nodeId: flow.nodes.find(n => n.type === 'preview').id };
      memory.activeWorkflowIds.vector = flow.id;
    } else if (kind === 'decision' && !memory.decision.model) {
      if (portable) Object.assign(memory.decision, { model:'decision-model' });
      else if (!memory.decision.baseUrl || memory.decision.baseUrl === 'https://system-one.dev/v1/systemone') {
        Object.assign(memory.decision, { baseUrl:endpoints['memory-services/decision'], model:'decision-model' });
      }
    }
  }
  settings.memoryServices = memory;
}
