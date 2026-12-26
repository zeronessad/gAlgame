import { buildMessages, turnCharacter } from './engine.js';
import { dialogueTemplateContext } from './dialogue-settings.js';
import { memoryTimelineId, readableStageMemory } from './story-memory.js';

export const MEMORY_SERVICES_PLUGIN_ID = 'galgame-memory-services';

// Project only visible facts. Never serialize cards, config, the graph, future
// choices or private memories to the independent decision endpoint.
export function decisionFacts(story, input) {
  const text = value => String(value ?? '').slice(0, 4000);
  return { scene: text(story.scene), speaker: text(story.line?.speaker),
    line: text(story.line?.text), input: text(input) };
}

export async function dialogueServices(state, input, signal, { getPluginRuntime, toast }) {
  const { story, settings } = state;
  const prefs = settings.memoryServices;
  const vector = settings.dialogueMemory?.enabled !== false && settings.dialogueMemory?.strategy === 'relevant'
    && prefs?.vector?.enabled === true;
  const decision = story.mode !== 'chat' && prefs?.stageDecision?.workflowId && prefs.stageDecision.nodeId;
  if (!(vector || decision) || !state.plugins?.some(p => p.id === MEMORY_SERVICES_PLUGIN_ID && p.enabled !== false)) return {};
  signal?.throwIfAborted();
  const runtime = getPluginRuntime(MEMORY_SERVICES_PLUGIN_ID);
  async function attempt(task, message) {
    try { return await task(await runtime); }
    catch (error) {
      if (signal?.aborted) throw error;
      toast(message, true);
    }
  }
  async function recall(plugin) {
    const actor = turnCharacter(state, input);
    const memory = readableStageMemory(story, actor);
    if (!memory.trim()) return;
    const context = dialogueTemplateContext(state, actor, input);
    const scope = [story.mode, memoryTimelineId(story) || '', actor?.gameMediaId || '', actor?.id || ''];
    return plugin.recallMemory(scope, memory, [input, context.scene, context.lastCharMessage].filter(Boolean).join('\n'), signal);
  }
  const [recalled, advice] = await Promise.all([
    vector ? attempt(recall, '向量召回未完成，本轮使用关键词检索') : undefined,
    decision ? attempt(plugin => plugin.evaluateStage(decisionFacts(story, input), signal),
      '决策服务未完成，本轮按正常剧情继续') : undefined
  ]);
  signal?.throwIfAborted();
  return { recalled, advice };
}

export function createLiveDialogue(host) {
  return async (state, input, stageContext, variables, signal) => {
    const { recalled, advice } = await dialogueServices(state, input, signal, host);
    signal?.throwIfAborted();
    return buildMessages(state, input, host.activePluginCaps(), stageContext, variables, recalled, advice);
  };
}
