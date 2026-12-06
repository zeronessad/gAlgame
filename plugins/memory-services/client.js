import { mountMemoryWorkflowStudio } from './studio.js';
import {
  DECISION_PATH, EMBEDDINGS_PATH, MEMORY_WORKFLOW_TITLES, createVectorRecall, memoryServiceSettings,
  runMemoryWorkflow, validateMemoryConnection
} from './workflow.js';

export { createVectorRecall } from './workflow.js';

export function createPluginRuntime(host) {
  const { getState, openMemoryWorkflow, save, api } = host;
  const keys = { vector: '', decision: '' };
  const vector = createVectorRecall(api);
  const read = () => memoryServiceSettings(getState().settings);
  const draftConnection = (service, prefs = read()) => ({ ...prefs[service], apiKey: keys[service] });
  let queue = Promise.resolve();

  function update(change, credentials) {
    const task = queue.then(async () => {
      const settings = getState().settings;
      const previous = settings.memoryServices;
      const next = structuredClone(read());
      if (change(next) === false) return false;
      delete next.vector.apiKey;
      delete next.decision.apiKey;
      settings.memoryServices = next;
      if (!await save()) {
        if (settings.memoryServices === next) settings.memoryServices = previous;
        return false;
      }
      if (credentials) {
        keys[credentials.service] = credentials.key;
        if (credentials.service === 'vector') vector.clear();
      }
      return true;
    });
    queue = task.catch(error => { host.toast(error.message || '工作流保存失败', true); });
    return task.catch(() => false);
  }

  async function testConnection(service, config, signal) {
    validateMemoryConnection(config);
    if (service === 'vector') {
      const result = await api(EMBEDDINGS_PATH, { config, input: ['向量连接测试。'] }, signal);
      return `连接成功 · ${result.vectors[0].length} 维`;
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
        ...host, kind, read, update, draftConnection, testConnection, run, validateConnection: validateMemoryConnection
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
    clearRecallCache() { vector.clear(); }
  };
}
