import { mountMemoryWorkflowStudio } from './studio.js';
import {
  DECISION_PATH, embedTexts, MEMORY_WORKFLOW_TITLES, createVectorRecall, memoryServiceSettings,
  runMemoryWorkflow, validateMemoryConnection
} from './workflow.js';

export { createVectorRecall } from './workflow.js';

export function createPluginRuntime(host) {
  const { getState, openMemoryWorkflow, save, api } = host;
  const vector = createVectorRecall(api);
  const read = () => memoryServiceSettings(getState().settings);
  const draftConnection = (service, prefs = read()) => ({ ...prefs[service], apiKey: prefs[service].apiKey || '' });
  let queue = Promise.resolve();

  function update(change, credentials) {
    const task = queue.then(async () => {
      const settings = getState().settings;
      const previous = settings.memoryServices;
      const next = structuredClone(read());
      if (change(next) === false) return false;
      for (const name of ['vector','decision']) {
        next[name].apiKey = credentials?.service === name ? credentials.key : previous?.[name]?.apiKey || '';
      }
      settings.memoryServices = next;
      if (!await save()) {
        if (settings.memoryServices === next) settings.memoryServices = previous;
        return false;
      }
      if (credentials) {
        if (credentials.service === 'vector') vector.clear();
      }
      return true;
    });
    queue = task.catch(error => { host.toast(error.message || '工作流保存失败', true); });
    return task.catch(() => false);
  }

  // Make the current layout visible to exit, duplication and preset export
  // synchronously. Only the host's disk write needs to be deferred.
  function updateLayout(id, layout) {
    const change = prefs => {
      const workflow = prefs.workflows.find(item => item.id === id);
      if (!workflow) return false;
      workflow.layout = layout;
      return true;
    };
    if (!host.scheduleWorkflowSave) return update(change);
    const prefs = read();
    if (!change(prefs)) return;
    const settings = getState().settings;
    settings.memoryServices = { ...settings.memoryServices, workflows: prefs.workflows };
    host.scheduleWorkflowSave();
  }

  async function testConnection(service, config, signal) {
    validateMemoryConnection(config);
    if (service === 'vector') {
      const result = await embedTexts(api, config, ['向量连接测试。'], signal);
      return config.localLexical ? "本地检索可用" : `连接成功 · ${result.vectors[0].length} 维`;
    }
    await api(DECISION_PATH, {
      config, state: '明天下午去图书馆。', questions: { check: { type: 'noul', instructions: '是否提到图书馆？' } }
    }, signal);
    return '连接成功 · 已收到决策结果';
  }

  function run(workflow, outputId, signal, onStatus, stage) {
    const prefs = read();
    const configs = { vector: draftConnection('vector', prefs), decision: draftConnection('decision', prefs) };
    const connection = service => validateMemoryConnection(configs[service]);
    return runMemoryWorkflow(workflow, outputId, { api, vector, connection, stage, signal, onStatus });
  }

  return {
    runTool(id) {
      const kind = id === 'decision-workflow' || id === 'evaluate' ? 'decision' : 'vector';
      if (!['vector-workflow', 'decision-workflow', 'workflow', 'settings', 'evaluate'].includes(id)) return;
      openMemoryWorkflow(MEMORY_WORKFLOW_TITLES[kind], container => mountMemoryWorkflowStudio(container, {
        ...host, kind, read, update, updateLayout, draftConnection, testConnection, run, validateConnection: validateMemoryConnection
      }));
    },
    async recallMemory(scope, memory, query, signal) {
      const prefs = read();
      const { workflowId, nodeId } = prefs.stageOutput;
      if (!workflowId || !nodeId) return undefined;
      const workflow = prefs.workflows.find(item => item.id === workflowId);
      const result = await run(workflow, nodeId, signal, undefined, { scope, memory, query });
      return result?.text;
    },
    async evaluateStage(facts, signal) {
      const prefs = read();
      const binding = prefs.stageDecision;
      if (!binding?.workflowId || !binding.nodeId) return [];
      const workflow = prefs.workflows.find(item => item.kind === 'decision' && item.id === binding.workflowId);
      const result = await run(workflow, binding.nodeId, signal, undefined, { kind: 'decision', facts });
      return result.answers.flatMap(({question, answer}) => {
        if (!answer || answer.type === 'refusal') return [];
        const value = answer.type === 'choice' ? question.criteria[answer.choice]
          : answer.type === 'score' ? { score: answer.score, scale: question.criteria } : answer.noul;
        return [{ question: question.instructions, value }];
      });
    },
    clearRecallCache() { vector.clear(); }
  };
}
