import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateDecision, generateEmbeddings } from '../src/providers.js';
import { createVectorRecall } from '../plugins/memory-services/client.js';
import {
  DECISION_PATH, DECISION_WORKFLOW_ID, VECTOR_WORKFLOW_ID, applyMemoryPreset, createMemoryNode, createMemoryPreset,
  compileMemoryWorkflow, memoryConnectionError, memoryEdge, memoryServiceSettings, runMemoryWorkflow
} from '../plugins/memory-services/workflow.js';
import { buildMessages, initialState } from '../src/engine.js';

test('embedding requests support compatible bases and restore indexed responses to input order', async () => {
  const config = { baseUrl: 'https://example.test/v1', model: 'fixture', apiKey: 'test-key' };
  const mock = async (url, request) => {
    assert.equal(url, 'https://example.test/v1/embeddings');
    assert.equal(request.headers.Authorization, 'Bearer test-key');
    assert.deepEqual(JSON.parse(request.body), { model: 'fixture', input: ['甲', '乙'], encoding_format: 'float' });
    return Response.json({ data: [{ index: 1, embedding: [0, 1] }, { index: 0, embedding: [1, 0] }] });
  };
  assert.deepEqual(await generateEmbeddings(config, ['甲', '乙'], undefined, mock), { model: 'fixture', vectors: [[1, 0], [0, 1]] });
  await assert.rejects(generateEmbeddings({ ...config, baseUrl: config.baseUrl + '/embeddings' }, ['甲', '乙'], undefined, async url => {
    assert.equal(url, 'https://example.test/v1/embeddings');
    return Response.json({ data: [{ index: 0, embedding: [1] }, { index: 0, embedding: [1] }] });
  }), /无效的索引或向量/);
});

test('decision requests keep named probability, choice, score and refusal results', async () => {
  const config = { baseUrl: 'https://example.test/v1/systemone', model: 'fixture' };
  const questions = {
    entry: { type: 'noul', instructions: '是否进屋' },
    route: { type: 'choice', instructions: '选路线', criteria: { left: '左路', right: '右路' } },
    score: { type: 'score', instructions: '评分', criteria: ['低', '中', '高'] },
    missing: { type: 'noul', instructions: '信息是否充足' }
  };
  const answers = { entry: { type: 'noul', noul: 0.8 }, route: { type: 'choice', choice: 'right' },
    score: { type: 'score', score: 1.5 }, missing: { type: 'refusal' } };
  const state = { action: '往右走' };
  assert.deepEqual(await evaluateDecision(config, state, questions, undefined, async (url, request) => {
    assert.equal(url, config.baseUrl);
    assert.deepEqual(JSON.parse(request.body), { model: 'fixture', state, questions });
    return Response.json({ model: 'resolved', answers });
  }), { model: 'resolved', answers });
  await assert.rejects(evaluateDecision(config, state, { score: { ...questions.score, criteria: ['低'] } }), /评分题需要/);
  await assert.rejects(evaluateDecision(config, state, { route: questions.route }, undefined, async () =>
    Response.json({ answers: { route: { type: 'choice', choice: 'unknown' } } })), /未返回有效答案/);
});

test('vector recall reuses the scoped cache and its selection is shared by autos and prompt macros', async () => {
  const requests = [];
  const service = createVectorRecall(async (_, { input }) => {
    requests.push(input);
    return { model: 'fixture', vectors: input.map(text => text === '问路' || text === '港口靠岸' ? [1, 0] : [0, 1]) };
  });
  const config = { model: 'fixture', baseUrl: 'https://example.test/v1', timeoutSeconds: 15, topK: 1 };
  const memory = '港口靠岸\n蛋糕配方';
  assert.equal(await service.recall(config, ['story', 'actor-1'], memory, '问路'), '港口靠岸');
  assert.equal(await service.recall(config, ['story', 'actor-1'], memory, '问路'), '港口靠岸');
  assert.deepEqual(requests, [['问路'], ['港口靠岸', '蛋糕配方'], ['问路']]);
  assert.equal(await service.recall(config, ['story', 'actor-2'], '蛋糕配方', '问路'), '蛋糕配方');
  assert.deepEqual(requests.at(-1), ['蛋糕配方']);
  assert.equal(await service.recall(config, ['story', 'actor-1'], '蛋糕配方', '问路'), '蛋糕配方');

  const state = initialState();
  state.story.memory = memory;
  state.settings.dialogueMemory = { strategy: 'relevant' };
  state.settings.dialoguePresets = [{
    id: 'recall', prompts: [{ identifier: 'main', role: 'system', content: '检索 {{memories}}' }],
    prompt_order: [{ character_id: '100001', order: [{ identifier: 'main', enabled: true }] }]
  }];
  state.settings.activeDialoguePresetId = 'recall';
  const messages = buildMessages(state, '问路', null, null, null, '港口靠岸').map(message => message.content).join('\n');
  assert.match(messages, /检索 港口靠岸/);
  assert.match(messages, /已发生的关键事实：\n港口靠岸/);
  assert.doesNotMatch(messages, /蛋糕配方/);
});

test('the stage workflow migrates legacy top-k and uses live inputs, with disconnected decision nodes ignored', async () => {
  const prefs = memoryServiceSettings({ memoryServices: { vector: { model: 'old-model', topK: 1, enabled: true } } });
  const [flow] = prefs.workflows;
  assert.equal(flow.id, VECTOR_WORKFLOW_ID);
  assert.equal(prefs.vector.model, 'old-model');
  assert.equal(flow.nodes.find(node => node.type === 'rank').data.topK, 1);
  flow.nodes.push(createMemoryNode('decision', 'unused'));
  const requests = [];
  const api = async (path, { input }) => {
    requests.push({ path, input });
    return { model: 'fixture', vectors: input.map(text => text === '不相关' ? [0, 1] : [1, 0]) };
  };
  const config = { baseUrl: 'https://fixture.test', model: 'fixture' };
  const options = { api, vector: createVectorRecall(api), connection: () => config,
    stage: { query: '舞台提问', memory: '港口\n不相关', scope: ['branch', 'actor'] } };
  const result = await runMemoryWorkflow(flow, prefs.stageOutput.nodeId, options);
  assert.equal(result.text, '港口');
  assert.deepEqual(requests.map(request => request.input), [['舞台提问'], ['港口', '不相关']]);
  flow.edges = flow.edges.filter(edge => edge.source !== 'rank');
  await assert.rejects(runMemoryWorkflow(flow, 'preview', options), /才能用于舞台召回/);
  assert.equal(requests.length, 2);
});

test('a preview can combine vector context with multiple questions without running other outputs', async () => {
  const [vectorFlow, decisionFlow] = memoryServiceSettings({}).workflows;
  const flow = { ...decisionFlow,
    nodes: [...vectorFlow.nodes.filter(node => node.type !== 'preview'), ...decisionFlow.nodes, createMemoryNode('question', 'other-question', {
      kind: 'choice', instructions: '去哪', options: '左路\n右路'
    }), createMemoryNode('preview', 'unused-preview')],
    edges: [...vectorFlow.edges.filter(edge => edge.target !== 'preview'), ...decisionFlow.edges,
      memoryEdge('rank', 'state'), memoryEdge('other-question', 'decision')]
  };
  assert.match(memoryConnectionError(flow, 'decision', 'state'), /无法连接/);
  assert.match(memoryConnectionError(flow, 'rank', 'preview'), /输入已连接/);
  assert.throws(() => compileMemoryWorkflow(flow, 'preview', { stage: true }), /才能用于舞台召回/);
  const outcomes = [];
  const calls = [];
  const result = await runMemoryWorkflow(flow, 'preview', {
    vector: { embed: async () => ({ queryVector: [1, 0], entries: new Map([['从右路出发', [1, 0]]]) }) },
    connection: () => ({}),
    onStatus: (id, status) => { if (status === 'done') outcomes.push(id); },
    api: async (path, { state, questions }) => {
      calls.push(path);
      assert.equal(path, DECISION_PATH);
      assert.deepEqual(state, { input: '明天下午去图书馆。', memories: ['从右路出发'] });
      assert.deepEqual(questions.question_2.criteria, { option_1: '左路', option_2: '右路' });
      return { model: 'fixture', answers: { question_1: { type: 'noul', noul: 0.7 }, question_2: { type: 'choice', choice: 'option_2' } } };
    }
  });
  assert.deepEqual(calls, [DECISION_PATH]);
  assert.equal(result.answers.length, 2);
  assert.equal(result.answers[1].answer.choice, 'option_2');
  assert.equal(outcomes.at(-1), 'preview');
  assert.ok(!outcomes.includes('unused-preview'));
});

test('old memory workflows keep their graph and restore the last selection in its own workspace', () => {
  const [, decision] = memoryServiceSettings({}).workflows;
  const legacy = { ...decision, id: 'legacy-mixed', name: '旧流程', nodes: [...decision.nodes, createMemoryNode('rank', 'old-rank')] };
  const prefs = memoryServiceSettings({ memoryServices: {
    workflows: [legacy], activeWorkflowId: legacy.id, stageOutput: { workflowId: legacy.id, nodeId: 'preview' }
  } });
  assert.deepEqual(prefs.activeWorkflowIds, { vector: VECTOR_WORKFLOW_ID, decision: legacy.id });
  assert.equal(prefs.workflows.find(item => item.id === legacy.id).nodes.at(-1).type, 'rank');
  assert.deepEqual(prefs.stageOutput, { workflowId: legacy.id, nodeId: 'preview' });
  assert.equal(prefs.workflows.filter(item => item.id === DECISION_WORKFLOW_ID).length, 1);
});

test('memory presets snapshot a single workflow family without touching API settings', () => {
  const prefs = memoryServiceSettings({ memoryServices: { vector: { model: 'existing-vector' }, decision: { model: 'existing-decision' } } });
  const [vector, decision] = prefs.workflows;
  vector.defaultBadgeColor = '#008800';
  vector.layout = { positions: { rank: { x: 10, y: 20 } } };
  const rank = vector.nodes.find(node => node.type === 'rank');
  rank.data.topK = 3;
  rank.data.apiKey = 'fixture-secret';
  vector.nodes.find(node => node.type === 'preview').id = 'alternate';
  vector.edges = vector.edges.filter(edge => edge.target !== 'preview')
    .concat({ ...memoryEdge('rank', 'alternate'), label: '召回结果' });
  const preset = createMemoryPreset(vector, '召回');
  prefs.presets.push(preset);
  assert.doesNotMatch(JSON.stringify(preset), /fixture-secret/);
  assert.equal(applyMemoryPreset(prefs, decision.id, preset.id), false);
  rank.data.topK = 9;
  vector.layout.positions.rank.x = 55;
  assert.equal(applyMemoryPreset(prefs, vector.id, preset.id), true);
  assert.equal(vector.name, '向量记忆召回');
  assert.equal(vector.nodes.find(node => node.type === 'rank').data.topK, 3);
  assert.equal(vector.layout.positions.rank.x, 10);
  assert.equal(vector.edges.find(edge => edge.target === 'alternate').label, '召回结果');
  assert.deepEqual(prefs.stageOutput, { workflowId: vector.id, nodeId: 'alternate' });
  assert.equal(prefs.vector.model, 'existing-vector');
  assert.equal(prefs.decision.model, 'existing-decision');
  vector.edges = [];
  const emptyPreset = createMemoryPreset(vector, '未连线');
  prefs.presets.push(emptyPreset);
  assert.equal(applyMemoryPreset(prefs, vector.id, emptyPreset.id), true);
  assert.equal(prefs.stageOutput.workflowId, '');
});

test('local lexical recall ranks Chinese text without external calls', async () => {
  const recall = createVectorRecall(()=>assert.fail('network'));
  const result = await recall.recall({localLexical:true,topK:1},'stage','喜欢音乐。\n周末在桥头散步。','桥头散步');
  assert.match(result,/桥头/);
  assert.doesNotMatch(result,/音乐/);
});

test('missing plan embedding model explains how to configure independent API',async()=>{
  const baseUrl = 'https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1';
  await assert.rejects(generateEmbeddings({baseUrl,model:'test'},['hi'],null,async()=>Response.json({}, {status:404})),/向量 API/);
});
