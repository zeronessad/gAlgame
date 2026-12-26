import { createPromptRenderer } from './prompt-template.js';
import { historyVisibleTo, readableStageMemory } from './story-memory.js';

export const DEFAULT_DIALOGUE_PRESET_ID = 'default-dialogue';
const DEFAULT_PRESET_VERSION = 4;
const DEFAULT_SAMPLING = { temperature: 0.85, maxTokens: 1800, topP: null, topK: 0 };
const PREVIOUS_RULE_CONTENT = {
  main: '你是交互式视觉小说导演。用简体中文叙事。',
  narrativeStyle: '细腻克制的日系视觉小说叙事；情感通过动作和细节表达，保留玩家的选择权。',
  storyDirection: '<% if (isCharacterChat) { %>用该角色的口吻直接回应玩家。台词长度随对话自然变化，choices 可为空，也可以给出最多三条简短回复建议。<% } else { %>主动推动事件与人物对话，但不代替玩家做重大决定。每次仅输出一个可展示的情节，text 80至220字，choices 2至3个（每个text最多25字）。<% } %>',
  memoryNotes: 'memory 记录已经发生、未来仍有用的事实，例如承诺、关系进展、物件去向与未完成的约定。明确谁知道什么，保留发生的时间和地点，省略对人物动机的猜测。witnesses 只填实际看见或听见此事的角色 ID，没有则填空数组。'
};
export const STAGE_OUTPUT_RULE_ID = 'stageOutput';
export const DIALOGUE_OUTPUT_FORMAT = '{"speaker":"角色姓名或旁白","mood":"情绪","action":"可选动作标签","text":"台词或叙述","scene":"场景名称","chapter":"章节","bg":"可选背景编号或名称","present":["当前在场角色姓名"],"choices":[{"text":"选项","delta":{"信任度":1}}],"delta":{},"witnesses":[],"memory":"仅概括已经发生的事实，最多500字"}';
const PREVIOUS_STAGE_OUTPUT = `只输出一个合法 JSON 对象，text 为本轮可见台词或叙述。speaker 写发言者的现有姓名，纯叙述写旁白。当前场景与章节保持连续，只有剧情实际改变时才更新。choices 与 delta 分别描述可选动作和此轮已经发生的变化。字段示例：\n${DIALOGUE_OUTPUT_FORMAT.slice(0, -1)}{{stageExtraFields}}}\n{{stageStateRules}}`;
export const SINGLE_LINE_DIRECTION = '按视觉小说的对话框逐句推进。text 每轮只写一句简短的角色台词或一句旁白，通常不超过四十个汉字。说完一句就停下，后续反应留到玩家下一次推进。';

export function createDefaultDialoguePreset(legacySettings = {}) {
  const style = '用自然的简体中文写出细腻、克制的日式视觉小说节奏。把情绪落在动作、停顿、距离与对环境的反应上。日常段落可以轻松，转折让读者先看到异常或代价。紧张场面缩短句子，留白处允许沉默。避免重复交代刚发生的事或连续使用同一套动作和语气。';
  const prompts = [
    {
      identifier: 'main', name: '叙事身份', forbid_overrides: true,
      content: '你负责演出一部互动视觉小说。根据这一轮的玩家输入与已发生的剧情，给出可以直接展示的下一拍。作品已有的风格和人物设定优先。把舞台指令、内部数值与可见台词分开，不在正文中点评玩家或解释编剧安排。'
    },
    {
      identifier: 'narrativeStyle', name: '叙事风格',
      content: typeof legacySettings.persona === 'string' && legacySettings.persona !== PREVIOUS_RULE_CONTENT.narrativeStyle ? legacySettings.persona : style
    },
    {
      identifier: 'openingBeat', name: '开场与入景',
      content: '<% if (isOpening && !isCharacterChat) { %>从一件玩家当下能观察或回应的小事进入故事。用少量线索交代这是谁、身在何处、此刻要做什么。世界观随人物的行动逐步揭示，把下一次回应的空间留给玩家。<% } %>'
    },
    {
      identifier: 'storyDirection', name: '剧情推进与角色对话',
      content: '<% if (isCharacterChat) { %>用该角色的口吻直接回应玩家，台词长度随对话自然变化。延续对方刚说的话和当下的关系，不强行开启剧本事件。choices 可以为空。<% } else { %>先承接玩家刚做的动作、发言或选择，再推进一个可见的变化，例如人物反应、线索出现、距离改变或局势收紧。一轮关注一个戏剧节拍。无需为了推进而跳过应有的反应，也不要替玩家做重大决定。<% } %>'
    },
    {
      identifier: 'routes', name: '共通线、个人线与分歧',
      content: '<% if (!isCharacterChat && !isSourceFork) { %>若作品提供共通线，先建立共享情境、人物关系与待解决的问题，再让选择把注意力引向某个人或议题。已经进入个人线时，深化该路线独有的关系、矛盾与后果，保留进入分支前的共同经历。线性剧本按既定路径推进。只有分支已处理各自关键后果时才考虑汇合。<% } %>'
    },
    {
      identifier: 'voices', name: '角色口吻与人物关系',
      content: '以角色卡中的身份、语速、惯用表达、称呼和当前关系为依据。相同的事件可以让不同角色观察到不同细节。用措辞、回避或动作体现态度，不让所有人用同样的语气解释事件。一次回应以当前发言者为中心。'
    },
    {
      identifier: 'viewpoint', name: '视角、世界书与伏笔',
      content: '根据当前人物所处的时间点、路线和立场写台词。只给发言者使用本人适用的 roleInstructions 与世界条目，遵守 appliesTo；子世界书是其认知，旁白可依据主世界书描写共同可见的事实。传闻、隐瞒与事实应能区分。尚未发生或未被角色见证、告知的事件不能变成角色已知信息。需要埋线索时先给可观察证据，把解释留给合适的时机。'
    },
    {
      identifier: 'choices', name: '玩家选项与因果',
      content: '<% if (!isCharacterChat) { %>默认 choices 为空数组。只有改变路线、核心关系或关键事件的抉择才提供两个简短选项，接管时同时标记 decisionPoint=true。用玩家能理解的动作、提问或立场体现区别，例如当面确认、先观察、暂时搁置；同义换写不算分歧。选项只写将要做什么，等玩家选择后才呈现后果。过场或决定已经做出时可以留空。<% } %>'
    },
    {
      identifier: 'sceneDirection', name: '背景、立绘与演出节奏',
      content: '<% if (!isCharacterChat || hasStageMedia) { %>以当前地点、时段和在场者为基准。发生真实换景时才从可用背景中填入 bg，原地交谈保留原画面。mood 与 action 表现动作发生时的可见情绪或行为，优先使用已提供的角色差分标签；没把握时留空。present 写此刻应显示的在场角色，最多三人。适合做事件画面的时刻用一个具体动作完成重点，无需在正文宣告切换素材。<% } %>'
    },
    {
      identifier: 'canonBranch', name: '原作接管与汇回',
      content: '<% if (isSourceFork) { %>继承分叉前已成立的事实，先回应玩家插话。日常小变动设 branchImpact 为 minor，影响逐步收束后，只能用可用的原作节点 ID 填写 rejoinCanonNodeId；仍在展开时留空。关系、决策或因果发生重大改写时设为 major，先沿独立分支写下去。按剧情确认重新具备原作节点的前提后，才考虑有意回归，避免用原剧情把已发生的分支抹掉。<% } %>'
    },
    {
      identifier: 'ending', name: '结局条件与收束',
      content: '<% if (!isCharacterChat) { %>接近结局时，先兑现本路线已建立的承诺或代价，给核心矛盾一个可见结果。普通结局由系统条件判定，正文避免抢先宣称解锁。原作接管的独立路线确实完成高潮和收束时，且已满足事先登记的对应条件，才填写 independentEnding，标题必须完全一致。结尾以这一线人物的选择与结果为准。<% } %>'
    },
    {
      identifier: 'memoryNotes', name: '长期记忆与见证者',
      content: '有值得长期记住的新事实时，用 memory 更新当前发言视角的摘要。保留既有记忆中仍适用的承诺、关系变化、物件去向和未完成的约定。只写该视角已知的事实，明确谁在何时何地见证了事件。没有新增或纠正时，memory 留空。witnesses 只填实际看见或听见此事的角色 ID，没有则填空数组。'
    },
    {
      identifier: STAGE_OUTPUT_RULE_ID, name: '舞台输出约束',
      content: `${SINGLE_LINE_DIRECTION}\n${PREVIOUS_STAGE_OUTPUT}`
    },
    { identifier: 'chatHistory', name: '聊天记录', marker: true }
  ];
  const sampling = { ...DEFAULT_SAMPLING };
  for (const key of Object.keys(sampling)) if (Object.hasOwn(legacySettings, key)) sampling[key] = legacySettings[key];
  return { ...parseDialoguePreset({ name: '默认叙事', prompts }), ...sampling, id: DEFAULT_DIALOGUE_PRESET_ID, defaultVersion: DEFAULT_PRESET_VERSION };
}

function upgradeDefaultDialoguePreset(saved, settings) {
  if (!saved) return createDefaultDialoguePreset(settings);
  if (saved.defaultVersion >= DEFAULT_PRESET_VERSION) return saved;
  const fresh = createDefaultDialoguePreset();
  const catalogue = new Map(fresh.prompts.map(rule => [rule.identifier, rule]));
  const previousIds = new Set([...Object.keys(PREVIOUS_RULE_CONTENT).filter(id => id !== 'memoryNotes'), 'chatHistory']);
  const newRules = fresh.prompts.filter(rule => !previousIds.has(rule.identifier)
    && !saved.prompts.some(item => item.identifier === rule.identifier));
  const prompts = saved.prompts.map(rule => (rule.identifier === STAGE_OUTPUT_RULE_ID
    ? rule.content === PREVIOUS_STAGE_OUTPUT
    : Object.hasOwn(PREVIOUS_RULE_CONTENT, rule.identifier) && rule.content === PREVIOUS_RULE_CONTENT[rule.identifier])
    ? { ...rule, content: catalogue.get(rule.identifier).content }
    : rule);
  const prompt_order = saved.prompt_order.map(profile => {
    const order = [...profile.order];
    const historyIndex = order.findIndex(item => item.identifier === 'chatHistory');
    order.splice(historyIndex < 0 ? order.length : historyIndex, 0, ...newRules.map(rule => ({ identifier: rule.identifier, enabled: true })));
    return { ...profile, order };
  });
  return { ...saved, prompts: [...prompts, ...newRules], prompt_order, defaultVersion: DEFAULT_PRESET_VERSION };
}

export const memoryPositions = [
  ['after-main', '主提示词之后'], ['before-main', '主提示词之前'],
  ['before-history', '聊天记录之前'], ['after-history', '聊天记录之后'], ['depth', '按深度插入']
];
export const defaultMemory = {
  enabled: true, strategy: 'inline', interval: 10, limit: 100, target: 50, position: 'after-main', role: 'system', depth: 4,
  injection: '已发生的关键事实：\n{{memories}}',
  summary: '从本段对话提取有长期价值的已知事实。保留人物关系、关键事件、约定和未完成事项。辨别事实和计划。每行一条，保留原语言。',
  compression: '合并重复记忆，保留人物、时序、因果、约定和准确数值。最多 {{targetCount}} 条，每行一条，保留原语言。'
};
const roles = new Set(['system', 'user', 'assistant']);
const utilities = ['impersonation_prompt', 'new_chat_prompt', 'new_group_chat_prompt', 'new_example_chat_prompt', 'continue_nudge_prompt', 'scenario_format', 'personality_format', 'group_nudge_prompt', 'wi_format'];
const string = (value, limit = 12000) => typeof value === 'string' ? value.slice(0, limit) : '';
const integer = (value, min, max, fallback) => value !== '' && value != null && Number.isFinite(Number(value)) ? Math.min(max, Math.max(min, Math.round(Number(value)))) : fallback;
export function samplingOptions(settings) {
  const { temperature, maxTokens, topP, topK } = dialogueSamplingValues(settings);
  const options = { temperature, maxTokens };
  if (topP !== '' && topP != null && Number.isFinite(Number(topP)) && Number(topP) > 0) options.topP = Math.min(1, Number(topP));
  if (Number(topK) > 0) options.topK = integer(topK, 1, 1000, 1);
  return options;
}

export function dialogueSamplingValues(settings) {
  const defaults = settings.defaultDialoguePreset || settings;
  const preset = (settings.dialoguePresets || []).find(item => item.id === settings.activeDialoguePresetId);
  return Object.fromEntries(Object.entries(DEFAULT_SAMPLING).map(([key, fallback]) => [
    key, Object.hasOwn(preset || {}, key) ? preset[key] : Object.hasOwn(defaults, key) ? defaults[key] : fallback
  ]));
}

export function parseDialoguePreset(input, name = '') {
  const src = input?.preset && Array.isArray(input.preset.prompts) ? input.preset : input;
  if (!Array.isArray(src?.prompts) || src.prompts.length > 256 || !src.prompts.length) throw new Error('预设需要包含 1–256 条规则');
  const prompts = [];
  const seen = new Set();
  for (const prompt of src.prompts) {
    const identifier = string(prompt?.identifier, 128);
    if (!identifier || seen.has(identifier)) continue;
    seen.add(identifier);
    prompts.push({
      identifier, name: string(prompt.name, 100) || identifier, content: string(prompt.content, 100000),
      marker: prompt.marker === true, role: roles.has(prompt.role) ? prompt.role : 'system',
      system_prompt: prompt.system_prompt === true, forbid_overrides: prompt.forbid_overrides === true,
      injection_position: Number(prompt.injection_position) === 1 ? 1 : 0,
      injection_depth: integer(prompt.injection_depth, 0, 999, 4),
      injection_order: integer(prompt.injection_order, -9999, 9999, 100),
      enabled: prompt.enabled !== false,
      injection_trigger: Array.isArray(prompt.injection_trigger) ? prompt.injection_trigger.filter(x => typeof x === 'string').slice(0, 16) : []
    });
  }
  if (!prompts.length) throw new Error('预设里没有有效规则');
  const prompt_order = (Array.isArray(src.prompt_order) ? src.prompt_order.slice(0, 64) : []).flatMap(profile => {
    if (!Array.isArray(profile?.order)) return [];
    const unique = new Set();
    return [{
      character_id: string(String(profile.character_id ?? ''), 128),
      order: profile.order.slice(0, 256).flatMap(entry => {
        const identifier = entry?.identifier;
        if (!seen.has(identifier) || unique.has(identifier)) return [];
        unique.add(identifier);
        return [{ identifier, enabled: entry.enabled !== false }];
      })
    }];
  });
  if (!prompt_order.length) prompt_order.push({ character_id: '100001', order: prompts.map(p => ({ identifier: p.identifier, enabled: p.enabled })) });
  const sampling = {};
  for (const [key, value] of Object.entries({
    temperature: src.temperature ?? src.temp, topP: src.topP ?? src.top_p, topK: src.topK ?? src.top_k,
    maxTokens: src.maxTokens ?? src.openai_max_tokens ?? src.max_tokens
  })) {
    if (value === '' || value == null || !Number.isFinite(Number(value))) continue;
    sampling[key] = key === 'maxTokens' ? integer(value, 256, 8192) : key === 'topK' ? integer(value, 0, 1000)
      : Math.min(key === 'topP' ? 1 : 2, Math.max(0, Number(value)));
  }
  return { name: string(src.name, 100) || name || '对话预设', prompts, prompt_order,
    ...Object.fromEntries(utilities.map(key => [key, string(src[key])])), ...sampling };
}

export function activeDialoguePreset(settings, { edit = false } = {}) {
  const saved = (settings.dialoguePresets || []).find(preset => preset.id === settings.activeDialoguePresetId);
  if (saved) return saved;
  const defaults = upgradeDefaultDialoguePreset(settings.defaultDialoguePreset, settings);
  if (edit) settings.defaultDialoguePreset = defaults;
  return defaults;
}

export function ruleOrder(preset, actorId) {
  return (preset.prompt_order.find(order => String(order.character_id) === String(actorId))
    || preset.prompt_order.find(order => String(order.character_id) === '100001')
    || preset.prompt_order[0]).order;
}

function orderedSceneRules(preset, actorId, trigger, explicit = false) {
  const prompts = new Map(preset.prompts.map(rule => [rule.identifier, rule]));
  return ruleOrder(preset, actorId).filter(({ enabled }) => enabled).map(({ identifier }) => prompts.get(identifier))
    .filter(rule => rule && (rule.injection_trigger?.length ? rule.injection_trigger.includes(trigger) : !explicit));
}

export function dialogueTemplateContext(state, actor, input = '', recalledMemory) {
  const { story } = state;
  const char = actor || (state.characters?.length === 1 ? state.characters[0] : {});
  const player = story.player || {};
  const history = historyVisibleTo(story, char.id ? char : undefined);
  const messageText = message => {
    if (message?.role === 'assistant') {
      try { return JSON.parse(message.content).text || message.content; } catch {}
    }
    return message?.content || '';
  };
  const latest = story.history?.findLast(message => message.role === 'assistant');
  const lastCharMessage = messageText(history.findLast(m => m.role === 'assistant'))
    || (!Array.isArray(latest?.memoryAudience) ? story.line?.text : '') || '';
  const lastUserMessage = input || messageText(history.findLast(m => m.role === 'user'));
  const names = (state.characters || []).map(item => item.name).filter(Boolean);
  const memorySettings = state.settings?.dialogueMemory;
  let memory = memorySettings?.enabled === false ? '' : readableStageMemory(story, char.id ? char : undefined);
  if (memory && memorySettings?.strategy === 'relevant') {
    memory = typeof recalledMemory === 'string' ? recalledMemory
      : relevantMemories(groupMemories(memory), [input, story.scene, lastCharMessage].join(' ')).join('\n');
  }
  return {
    user: player.name || '旅人', userName: player.name || '旅人',
    char: char.name || '旁白', charName: char.name || '旁白', characterId: char.id || '',
    group: names.join(', '), groupNotMuted: names.join(', '), charIfNotGroup: names.length > 1 ? names.join(', ') : char.name || '',
    description: char.description || '', charDescription: char.description || '',
    personality: char.personality || '', charPersonality: char.personality || '',
    scenario: story.scene || char.scenario || '', charScenario: char.scenario || '',
    persona: player.description || player.identity || '', charPrompt: char.system_prompt || '',
    charInstruction: char.post_history_instructions || '', charJailbreak: char.post_history_instructions || '',
    mesExamples: char.mes_example || '', mesExamplesRaw: char.mes_example || '',
    charVersion: char.character_version || '', charCreatorNotes: char.creator_notes || '', creatorNotes: char.creator_notes || '',
    lastMessage: input || messageText(history.at(-1)), input, lastUserMessage, lastCharMessage,
    idleDuration: history.at(-1)?.at ? Math.max(0, Math.floor((Date.now() - new Date(history.at(-1).at)) / 60000)) + ' 分钟' : '',
    idle_duration: history.at(-1)?.at ? Math.max(0, Math.floor((Date.now() - new Date(history.at(-1).at)) / 60000)) + ' 分钟' : '',
    scene: story.scene || '', chapter: story.chapter || '', mood: story.line?.mood || '', turn: (story.turn || 0) + 1,
    flags: story.flags || {}, isCharacterChat: story.mode === 'chat' && Boolean(actor),
    isOpening: !story.turn && !history.length && !story.fork,
    isSourceFork: story.mode === 'hijack' && Boolean(story.fork),
    hasStageMedia: false, stageExtraFields: '', stageStateRules: '',
    memories: memory, summary: memory
  };
}

export function renderAuthoredDialogue(text, state, actor, input = '') {
  if (!state?.story || !text || !/[<{\\]/.test(text)) return text || '';
  const renderer = createPromptRenderer(dialogueTemplateContext(state, actor, input), {
    chat: state.story.promptVariables, global: state.settings?.promptVariables
  });
  return renderer.render(text);
}

export function dialogueSceneRules(state, trigger, actor = state.characters?.find(character => character.name === state.story.line?.speaker)) {
  const preset = activeDialoguePreset(state.settings);
  const rules = orderedSceneRules(preset, actor?.id, trigger, true);
  const utility = trigger === 'impersonate' ? [{ role: 'system', content: preset.impersonation_prompt }] : [];
  return [...utility, ...rules].map(rule => ({
    role: rule.role, content: renderAuthoredDialogue(rule.content, state, actor).trim()
  })).filter(rule => rule.content);
}

function atDepth(history, injections) {
  const buckets = new Map();
  for (const injection of injections.sort((a, b) => a.order - b.order || ['user', 'assistant', 'system'].indexOf(a.role) - ['user', 'assistant', 'system'].indexOf(b.role))) {
    const index = Math.max(0, history.length - injection.depth);
    const bucket = buckets.get(index) || [];
    bucket.push({ role: injection.role, content: injection.content });
    buckets.set(index, bucket);
  }
  return [...history.flatMap((message, i) => [...(buckets.get(i) || []), message]), ...(buckets.get(history.length) || [])];
}

function groupMemories(value) {
  return String(value || '').split(/\r?\n/).map(line => line.trim().replace(/^[-*•]\s+|^\d+[.)、]\s*/, '')).filter(Boolean);
}

function relevantMemories(memories, query) {
  const terms = query.toLowerCase().match(/[a-z0-9]{2,}|[\p{Script=Han}]/gu) || [];
  const keys = [...new Set(terms)].slice(0, 250);
  return memories.map((text, index) => ({ text, index, score: keys.reduce((total, key) => total + Number(text.toLowerCase().includes(key)), 0) }))
    .sort((a, b) => b.score - a.score || b.index - a.index).slice(0, 12).sort((a, b) => a.index - b.index).map(entry => entry.text);
}

export function composeDialogueMessages({ state, context, renderer, system, history, user, markers, variables, trigger = 'normal' }) {
  const preset = activeDialoguePreset(state.settings);
  const memory = { ...defaultMemory, ...state.settings.dialogueMemory };
  const contents = memory.enabled && context.memories
    ? createPromptRenderer(context, renderer).render(memory.injection || defaultMemory.injection).trim() : '';
  const memoryMsg = contents ? [{ role: roles.has(memory.role) && memory.position === 'depth' ? memory.role : 'system', content: contents }] : [];
  const rows = [{ role: 'system', content: system }];
  if (memory.position === 'before-main') rows.unshift(...memoryMsg);

  const depth = [];
  let historyInserted = false;
  const active = orderedSceneRules(preset, context.characterId, trigger);
  const suppressHistory = preset.prompts.some(rule => rule.identifier === 'chatHistory')
    && !active.some(rule => rule.identifier === 'chatHistory');
  const addHistory = () => {
    if (historyInserted) return;
    historyInserted = true;
    if (memory.position === 'before-history') rows.push(...memoryMsg);
    if (memory.position === 'depth' && memoryMsg.length) depth.push({ ...memoryMsg[0], depth: memory.depth, order: 100 });
    rows.push(...atDepth(suppressHistory ? [] : history, depth));
    if (memory.position === 'after-history') rows.push(...memoryMsg);
  };
  let mainMemoryInserted = memory.position !== 'after-main';
  const format = (id, value) => {
    if (!value) return '';
    if (id === 'worldInfoBefore' || id === 'worldInfoAfter') return renderer.render(preset.wi_format || '{0}').replaceAll('{0}', () => value);
    if (id === 'scenario') return renderer.render(preset.scenario_format || '{{scenario}}');
    if (id === 'charPersonality') return renderer.render(preset.personality_format || '{{personality}}');
    if (id === 'dialogueExamples' && preset.new_example_chat_prompt) return renderer.render(preset.new_example_chat_prompt) + '\n' + renderer.render(value);
    return renderer.render(value);
  };
  const relative = [];
  for (const rule of active) {
    const id = rule.identifier;
    const override = id === 'main' ? context.charPrompt : id === 'jailbreak' ? context.charInstruction : '';
    const authored = renderer.render(!rule.marker && !rule.forbid_overrides && override ? override : rule.content).trim();
    const marker = rule.marker && id !== 'chatHistory' ? format(id, markers[id]).trim() : '';
    const content = authored && marker ? authored + '\n' + marker : authored || marker;
    if (content) {
      const message = { role: rule.role, content };
      if (rule.injection_position === 1) depth.push({ ...message, depth: rule.injection_depth, order: rule.injection_order });
      else relative.push({ message, id });
    }
    if (id === 'chatHistory') relative.push({ history: true, id });
  }
  if (!relative.some(row => row.id === 'main') && !mainMemoryInserted) {
    rows.push(...memoryMsg);
    mainMemoryInserted = true;
  }
  for (const row of relative) {
    if (row.history) {
      if (!history.length) {
        const start = state.characters.length > 1 ? preset.new_group_chat_prompt || preset.new_chat_prompt : preset.new_chat_prompt;
        const content = renderer.render(start).trim();
        if (content) rows.push({ role: 'system', content });
      }
      addHistory();
    } else rows.push(row.message);
    if (row.id === 'main' && !mainMemoryInserted) {
      rows.push(...memoryMsg);
      mainMemoryInserted = true;
    }
  }
  if (!mainMemoryInserted) rows.push(...memoryMsg);
  addHistory();
  if (trigger === 'continue' && preset?.continue_nudge_prompt) {
    const content = renderer.render(preset.continue_nudge_prompt).trim();
    if (content) rows.push({ role: 'system', content });
  }
  if (state.characters.length > 1 && context.characterId && preset?.group_nudge_prompt) {
    const content = renderer.render(preset.group_nudge_prompt).trim();
    if (content) rows.push({ role: 'system', content });
  }
  if (variables) {
    variables.chat = renderer.chat;
    variables.global = renderer.global;
  }
  if (preset.id === DEFAULT_DIALOGUE_PRESET_ID) {
    const firstDialogue = rows.findIndex(row => row.role !== 'system');
    const boundary = firstDialogue < 0 ? rows.length : firstDialogue;
    if (boundary > 1) rows.splice(0, boundary, { role: 'system', content: rows.slice(0, boundary).map(row => row.content).join('\n') });
  }
  return [...rows, { role: 'user', content: user }];
}

function* memoryChunks(text, limit) {
  let start = 0;
  while (start < text.length) {
    let end = Math.min(start + limit, text.length);
    if (end < text.length) {
      const lineEnd = text.lastIndexOf('\n', end - 1);
      if (lineEnd >= start + limit / 2) end = lineEnd + 1;
      else if (/^[\uDC00-\uDFFF]$/.test(text[end])) end--;
    }
    yield text.slice(start, end);
    start = end;
  }
}

function parsedMemoryLines(value) {
  return groupMemories(value).filter(line => !line.startsWith('```'));
}

export async function updateDialogueMemory(current, history, cursor, config, ask, select = entries => entries) {
  if (!config.enabled || config.strategy === 'inline' || !config.interval) return null;
  const start = Number.isInteger(cursor) && cursor >= 0 && cursor <= history.length ? cursor : 0;
  const entries = select(history.slice(start));
  if (entries.length < config.interval) return null;
  const text = entries.map(message => message.role + ': ' + message.content).join('\n');
  const collected = new Set(groupMemories(current));
  for (const segment of memoryChunks(text, 45000)) {
    const prompt = createPromptRenderer({ messages: segment, history: segment, memories: current }).render(config.summary || defaultMemory.summary);
    const added = parsedMemoryLines(await ask(prompt, segment)).slice(0, config.limit);
    if (!added.length) return null;
    for (const line of added) collected.add(line);
  }
  let lines = [...collected];
  if (lines.length > config.limit) {
    if (config.strategy === 'compress') {
      const target = Math.max(1, Math.floor(config.limit * config.target / 100));
      const chunks = [...memoryChunks(lines.join('\n'), 55000)];
      const batchTarget = Math.ceil(target / chunks.length);
      const compressed = [];
      for (const memories of chunks) {
        const prompt = createPromptRenderer({ memories, targetCount: batchTarget }).render(config.compression || defaultMemory.compression);
        const batch = parsedMemoryLines(await ask(prompt, memories)).slice(0, batchTarget);
        if (!batch.length) return null;
        compressed.push(...batch);
      }
      lines = [...new Set(compressed)].slice(-target);
    }
    if (config.strategy !== 'relevant') lines = lines.slice(-config.limit);
  }
  return { text: lines.join('\n').slice(-160000), cursor: history.length };
}
