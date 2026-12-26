import { executeSteps, indexWorkflow } from '../../src/workflow-graph.js';
import { layoutWorkflowNodes, normalizeWorkflowEdgeLabel } from '../../src/workflow-layout.js';
import { signalWithTimeout } from '../../src/request-signal.js';

export const EMBEDDINGS_PATH = 'memory-services/embeddings';
export const DECISION_PATH = 'memory-services/decision';
export const DEFAULT_VECTOR = { baseUrl: 'https://api.openai.com/v1', model: '', timeoutSeconds: 15, enabled: false, topK: 6 };
export const DEFAULT_DECISION = { baseUrl: 'https://system-one.dev/v1/systemone', model: '', timeoutSeconds: 30 };
export const VECTOR_WORKFLOW_ID = 'memory-vector';
export const DECISION_WORKFLOW_ID = 'memory-decision';
export const MEMORY_WORKFLOW_TITLES = { vector: '向量工作流', decision: '决策工作流' };
export const MAX_WORKFLOW_NODES = 64;

export const MEMORY_NODES = {
  query: { label: '检索输入', data: { text: '晚餐约在什么地方？' } },
  memory: { label: '记忆来源', data: { text: '晚餐约在港口边的咖啡厅。\n钥匙放在书桌抽屉里。' } },
  embeddings: { label: '向量 API', inputs: { query: [1, 1], memory: [1, 1] } },
  rank: { label: '相似度检索', inputs: { embeddings: [1, 1] }, data: { topK: 6 } },
  state: { label: '判断内容', inputs: { rank: [0, 1] }, data: { text: '明天下午去图书馆。' } },
  question: { label: '决策问题', data: { kind: 'noul', instructions: '内容是否提到图书馆？', options: '' } },
  decision: { label: '决策 API', inputs: { state: [1, 1], question: [1, 32] } },
  preview: { label: '结果预览', inputs: { rank: [0, 1], embeddings: [0, 1], decision: [0, 1] }, maxInputs: 1 }
};

export const MEMORY_WORKFLOW_NODE_TYPES = {
  vector: ['query', 'memory', 'embeddings', 'rank', 'preview'],
  decision: ['state', 'question', 'decision', 'preview']
};

export const defaultMemoryWorkflowId = kind => kind === 'vector' ? VECTOR_WORKFLOW_ID : DECISION_WORKFLOW_ID;

export function createMemoryNode(type, id = crypto.randomUUID(), data = {}) {
  const spec = MEMORY_NODES[type];
  return { id, type, label: spec.label, data: { ...spec.data, ...data } };
}

export function createMemoryWorkflow(kind, topK = DEFAULT_VECTOR.topK) {
  const vector = kind === 'vector';
  const types = MEMORY_WORKFLOW_NODE_TYPES[kind];
  const pairs = vector ? [['query', 'embeddings'], ['memory', 'embeddings'], ['embeddings', 'rank'], ['rank', 'preview']]
    : [['state', 'decision'], ['question', 'decision'], ['decision', 'preview']];
  return {
    id: defaultMemoryWorkflowId(kind),
    name: vector ? '向量记忆召回' : '结构化决策',
    kind,
    nodes: types.map(type => createMemoryNode(type, type, type === 'rank' ? { topK } : {})),
    edges: pairs.map(([source, target]) => memoryEdge(source, target))
  };
}

export const memoryEdge = (source, target) => ({ id: `${source}>${target}`, source, target });

export function memoryServiceSettings(settings) {
  const saved = settings.memoryServices || {};
  const vector = { ...DEFAULT_VECTOR, ...saved.vector };
  const workflows = Array.isArray(saved.workflows) ? [...saved.workflows] : [];
  const activeWorkflowIds = {};
  for (const kind of Object.keys(MEMORY_WORKFLOW_NODE_TYPES)) {
    const defaultId = defaultMemoryWorkflowId(kind);
    if (!workflows.some(workflow => workflow.id === defaultId)) {
      workflows.push(createMemoryWorkflow(kind, vector.topK));
    }
    const remembered = saved.activeWorkflowIds?.[kind] ?? saved.activeWorkflowId;
    activeWorkflowIds[kind] = workflows.some(workflow => workflow.id === remembered && workflow.kind === kind)
      ? remembered : defaultId;
  }
  return {
    vector,
    decision: { ...DEFAULT_DECISION, ...saved.decision },
    workflows,
    presets: Array.isArray(saved.presets) ? saved.presets : [],
    stageDecision: saved.stageDecision || null,
    stageOutput: saved.stageOutput || { workflowId: VECTOR_WORKFLOW_ID, nodeId: 'preview' },
    activeWorkflowIds
  };
}

function memoryPresetGraph(workflow) {
  const nodes = workflow.nodes.map(({ id, type, label, badgeColor, data }) => ({
    id, type, label, badgeColor, data: Object.fromEntries(
      Object.entries(MEMORY_NODES[type]?.data || {}).map(([key, fallback]) => [
        key, typeof data?.[key] === typeof fallback ? data[key] : fallback
      ])
    )
  }));
  const edges = workflow.edges.map(edge => {
    const { id, source, target } = edge;
    const label = normalizeWorkflowEdgeLabel(edge.label);
    return { id, source, target, ...(label && { label }) };
  });
  return {
    nodes, edges,
    defaultBadgeColor: workflow.defaultBadgeColor || '',
    layout: workflow.layout ? structuredClone(workflow.layout) : undefined
  };
}

export function createMemoryPreset(workflow, name) {
  return { id: crypto.randomUUID(), kind: workflow.kind, name, ...memoryPresetGraph(workflow) };
}

export function applyMemoryPreset(prefs, workflowId, presetId) {
  const workflow = prefs.workflows.find(item => item.id === workflowId);
  const preset = prefs.presets.find(item => item.id === presetId);
  if (!workflow || !preset || workflow.kind !== preset.kind) return false;
  Object.assign(workflow, memoryPresetGraph(preset));
  // Changed questions require an explicit stage binding.
  if (prefs.stageDecision?.workflowId === workflowId) prefs.stageDecision = null;
  const binding = prefs.stageOutput;
  if (binding.workflowId !== workflowId) return true;

  const outputs = workflow.nodes.filter(node => {
    if (node.type !== 'preview') return false;
    try { return Boolean(compileMemoryWorkflow(workflow, node.id, { stage: true }).length); }
    catch { return false; }
  });
  if (!outputs.some(node => node.id === binding.nodeId)) {
    prefs.stageOutput = outputs.length === 1 ? { workflowId, nodeId: outputs[0].id } : { workflowId: '', nodeId: '' };
  }
  return true;
}

export function memoryConnectionError(workflow, source, target) {
  const from = workflow.nodes.find(node => node.id === source);
  const to = workflow.nodes.find(node => node.id === target);
  const spec = MEMORY_NODES[to?.type];
  const limit = spec?.inputs?.[from?.type]?.[1];
  if (!limit) return '这两类节点无法连接';
  const incoming = workflow.edges.filter(edge => edge.target === target);
  if (incoming.some(edge => edge.source === source)) return '这两个节点已经连接';
  if (incoming.length >= (spec.maxInputs ?? Infinity)
    || incoming.filter(edge => workflow.nodes.find(node => node.id === edge.source)?.type === from.type).length >= limit) {
    return '该输入已连接至上限，请先断开原有连线';
  }
  return '';
}

export function layoutMemoryWorkflow(workflow) {
  const ids = new Set(workflow.nodes.map(node => node.id));
  return {
    items: layoutWorkflowNodes(workflow.nodes, workflow.edges),
    edges: workflow.edges.filter(edge => ids.has(edge.source) && ids.has(edge.target))
      .map(edge => ({ id: edge.id, fromId: edge.source, toId: edge.target, label: edge.label }))
  };
}

export function compileMemoryWorkflow(workflow, outputId, { stage = false } = {}) {
  const output = workflow?.nodes.find(node => node.id === outputId && node.type === 'preview');
  if (!output) throw new Error('请选择一个结果预览节点');
  const { nodes, incoming } = indexWorkflow(workflow, { strict: true });
  const visited = new Set();
  const visiting = new Set();
  const steps = [];
  function visit(node) {
    if (visited.has(node.id)) return;
    const invalid = message => Object.assign(new Error(`「${node.label}」${message}`), { nodeId: node.id });
    if (visiting.has(node.id)) throw invalid('的连线形成了循环');
    visiting.add(node.id);
    const spec = MEMORY_NODES[node.type];
    const sources = incoming.get(node.id).map(id => nodes.get(id));
    if (!spec || sources.some(source => !spec.inputs?.[source?.type]) || new Set(sources).size !== sources.length) {
      throw invalid('存在无效连线');
    }
    if (stage === 'decision' && (node.type === 'preview' && sources[0]?.type !== 'decision' ||
        !MEMORY_WORKFLOW_NODE_TYPES.decision.includes(node.type))) throw invalid('舞台决策仅接受独立决策流程');
    if (node.type === 'preview' && (sources.length !== 1 || stage && stage !== 'decision' && sources[0].type !== 'rank')) {
      throw invalid(stage ? '须连接相似度检索节点，才能用于舞台召回' : '需要连接一个输出来源');
    }
    for (const [type, [min, max]] of Object.entries(spec.inputs || {})) {
      const count = sources.filter(source => source.type === type).length;
      if (count < min || count > max) throw invalid(`需要连接 ${min === max ? min : `${min}–${max}`} 个「${MEMORY_NODES[type].label}」节点`);
    }
    sources.forEach(visit);
    visiting.delete(node.id);
    visited.add(node.id);
    steps.push({ node, sources });
  }
  visit(output);
  return steps;
}

export function validateMemoryConnection(config) {
  if (config.localLexical === true) return config;
  let url;
  try { url = new URL(config.baseUrl); } catch { throw new Error('请输入有效的 API 地址'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('API 地址须为不带登录信息和查询参数的 HTTP(S) URL');
  }
  if (!config.model) throw new Error('请填写模型 ID');
  return config;
}

function memoryCandidates(memory) {
  const lines = String(memory).split(/\r?\n/).map(line => line.trim().replace(/^[-*•]\s+|^\d+[.)、]\s*/, '')).filter(Boolean);
  const snippets = lines.flatMap(line => {
    const chars = Array.from(line);
    const chunks = [];
    for (let start = 0; start < chars.length; start += 1000) chunks.push(chars.slice(start, start + 1000).join(''));
    return chunks;
  });
  return [...new Set(snippets)].slice(-96);
}

function unitVector(values) {
  const length = Math.hypot(...values);
  if (!Number.isFinite(length) || length === 0) throw new Error('向量 API 返回了无法检索的零向量');
  return Float32Array.from(values, value => value / length);
}

function rankResults({ queryVector, entries }, topK) {
  return [...entries].map(([text, vector], index) => ({
    text, index, score: Math.max(-1, Math.min(1, vector.reduce((sum, value, i) => sum + value * queryVector[i], 0)))
  })).sort((a, b) => b.score - a.score || b.index - a.index)
    .slice(0, Math.min(12, Math.max(1, Number(topK) || DEFAULT_VECTOR.topK)));
}

const memoryText = results => [...results].sort((a, b) => a.index - b.index).map(entry => entry.text).join('\n');

// Hash single characters and adjacent pairs to support Chinese without a dictionary.
export function embedTexts(api, config, input, signal) {
  if (config.localLexical !== true) return api(EMBEDDINGS_PATH, { config, input }, signal);
  signal?.throwIfAborted();
  const vectors = input.map(text => {
    const bins = new Array(1024).fill(0);
    let prev = 0;
    for (const c of text.normalize('NFKC').toLowerCase()) {
      if (!/[\p{L}\p{N}]/u.test(c)) { prev = 0; continue; }
      const n = c.codePointAt(0);
      bins[n % 1024]++;
      if (prev) bins[(prev * 131 + n) % 1024] += 2;
      prev = n;
    }
    if (!bins.some(Boolean)) bins[0] = 1;
    return bins;
  });
  return { model: 'local-lexical-v1', vectors };
}

export function createVectorRecall(api) {
  const cache = new Map();
  let revision = 0;
  async function embed(config, scope, memory, query, signal) {
    const texts = memoryCandidates(memory);
    const search = query.trim().slice(0, 1800);
    if (!texts.length || !search) return undefined;
    const started = revision;
    const timeoutMs = Math.min(120, Math.max(5, Number(config.timeoutSeconds) || 15)) * 1000;
    const activeSignal = signalWithTimeout(signal, timeoutMs);
    const key = JSON.stringify([scope, config.baseUrl, config.model, !!config.localLexical]);
    const { vectors: [queryValues], model } = await embedTexts(api, config, [search], activeSignal);
    const queryVector = unitVector(queryValues);
    const previous = cache.get(key);
    const known = previous?.model === model && previous.dimensions === queryVector.length ? previous.entries : new Map();
    const pending = texts.filter(text => !known.has(text));
    const current = new Map();
    for (let offset = 0; offset < pending.length; offset += 16) {
      const input = pending.slice(offset, offset + 16);
      const response = await embedTexts(api, config, input, activeSignal);
      if (response.model !== model || response.vectors.some(vector => vector.length !== queryVector.length)) {
        cache.delete(key);
        throw new Error('向量 API 在一次召回中返回了不同模型或维度');
      }
      input.forEach((text, index) => current.set(text, unitVector(response.vectors[index])));
    }
    activeSignal.throwIfAborted();
    const entries = new Map(texts.map(text => [text, known.get(text) || current.get(text)]));
    if (started === revision) {
      cache.delete(key);
      cache.set(key, { model, dimensions: queryVector.length, entries });
      if (cache.size > 6) cache.delete(cache.keys().next().value);
    }
    return { model, queryVector, entries };
  }
  return {
    embed,
    clear() { revision++; cache.clear(); },
    async recall(config, scope, memory, query, signal) {
      const vectors = await embed(config, scope, memory, query, signal);
      return vectors && memoryText(rankResults(vectors, config.topK));
    }
  };
}

function decisionState(text, context) {
  const source = text.trim();
  let state = source;
  if (/^[{\[]/.test(source)) {
    try { state = JSON.parse(source); } catch { throw new Error('判断内容的 JSON 格式无效'); }
  }
  if (!source && !context) throw new Error('请填写判断内容或连接相似度检索');
  return context ? { ...(source && { input: state }), memories: context } : state;
}

function decisionQuestion(node) {
  const { kind, instructions, options } = node.data;
  if (!instructions?.trim()) throw new Error('请填写问题说明');
  const labels = (options || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (kind !== 'noul' && (labels.length < 2 || labels.length > (kind === 'score' ? 10 : 255))) {
    throw new Error(kind === 'score' ? '请填写 2–10 个评分档位' : '请填写 2–255 个选项');
  }
  const criteria = kind === 'choice' ? Object.fromEntries(labels.map((label, index) => [`option_${index + 1}`, label])) : labels;
  return { type: kind, instructions: instructions.trim(), ...(kind !== 'noul' && { criteria }) };
}

export async function runMemoryWorkflow(workflow, outputId, { api, vector, connection, stage, signal, onStatus }) {
  const steps = compileMemoryWorkflow(workflow, outputId, { stage: stage?.kind === 'decision' ? 'decision' : Boolean(stage) });
  const results = new Map();
  await executeSteps(steps, async ({node, sources}) => {
    const read = type => results.get(sources.find(source => source.type === type)?.id);
    let value;
    switch (node.type) {
      case 'query':
      case 'memory':
        value = (stage ? stage[node.type] : node.data.text)?.trim();
        if (!value) throw new Error(node.type === 'query' ? '请填写检索问题' : '请填写候选记忆');
        break;
      case 'embeddings': {
        const scope = stage ? ['stage', stage.scope] : ['preview', workflow.id];
        value = await vector.embed(connection('vector'), scope, read('memory'), read('query'), signal);
        if (!value) throw new Error('没有可检索的记忆');
        break;
      }
      case 'rank':
        value = rankResults(read('embeddings'), node.data.topK);
        break;
      case 'state':
        value = stage?.kind === 'decision' ? stage.facts : decisionState(node.data.text || '', read('rank')?.map(entry => entry.text));
        break;
      case 'question':
        value = decisionQuestion(node);
        break;
      case 'decision': {
        const questions = sources.filter(source => source.type === 'question');
        const payload = Object.fromEntries(questions.map((source, index) => [`question_${index + 1}`, results.get(source.id)]));
        const config = connection('decision');
        const timeout = Math.min(120, Math.max(1, Number(config.timeoutSeconds) || DEFAULT_DECISION.timeoutSeconds));
        const response = await api(DECISION_PATH, { config, state: read('state'), questions: payload },
          signalWithTimeout(signal, timeout * 1000));
        value = { model: response.model, answers: questions.map((source, index) => {
          const key = `question_${index + 1}`;
          return { label: source.label, answer: response.answers[key], question: payload[key] };
        }) };
        break;
      }
      case 'preview': {
        const type = sources[0].type;
        const result = results.get(sources[0].id);
        value = type === 'embeddings' ? { type, model: result.model, dimensions: result.queryVector.length, count: result.entries.size }
          : type === 'rank' ? { type, matches: result, text: memoryText(result) } : { type, ...result };
        break;
      }
    }
    results.set(node.id, value);
  }, { signal, onStatus });
  return results.get(outputId);
}
