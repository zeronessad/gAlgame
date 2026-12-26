import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMessages, commitTurn, extractPartialTurn, firstDialogueSentence, initialState, makeSave, restoreSave, validateCharacter } from '../src/engine.js';
import {
  activeDialoguePreset, createDefaultDialoguePreset, defaultMemory, DEFAULT_DIALOGUE_PRESET_ID,
  dialogueSceneRules, parseDialoguePreset, samplingOptions, STAGE_OUTPUT_RULE_ID, updateDialogueMemory
} from '../src/dialogue-settings.js';
import { createPromptRenderer } from '../src/prompt-template.js';
import { generateText } from '../src/providers.js';
import { filterSpokenText, voiceRuleExamples } from '../src/voice-rules.js';

test('templates support nested macro guards, scoped variables, EJS loops and markup escaping', () => {
  const p = createPromptRenderer({ char: 'Kim', charName: 'Kim', user: 'Alex', persona: '{{user}} is here', now: '2026-12-04T01:02:00Z' });
  assert.equal(p.render('{{#if persona}}{{persona}} {{#if char}}{{char}}{{/if}}{{/if}}'), 'Alex is here Kim');
  assert.equal(p.render(String.raw`\{\{char\}\} {{time::UTC+9}}`), '{{char}} 10:02');
  assert.equal(p.render('<% setvar("stats.hp", 10); setvar("score", 2, {scope:"global"}) %>{{getvar::stats.hp}}/{{getglobalvar::score}}'), '10/2');
  assert.equal(p.render('<% if (getvar("stats.hp", 0) > 2) { %><% for (let i=0; i<3; i++) { %><%= i %><% } %><% } else { %>missing<% } %>'), '012');
  assert.equal(p.render('<%= "<b>" %> <%- "{{char}}" %>'), '&lt;b&gt; Kim');
  assert.equal(p.render('<% for (const name of ["a", "b"]) { %><%- name %><% } %>'), 'ab');
  assert.equal(p.render('<%# comment %><%% raw %%>'), '<% raw %>');
  assert.equal(p.render('<%- _.get({a:[7]}, "a[0]", 1) %>'), '7');
  assert.equal(p.render('<% setvar("score", 22); unknownFunction() %>'), '<% setvar("score", 22); unknownFunction() %>');
  assert.equal(p.render('{{getvar::score}}/{{getglobalvar::score}}'), '/2');
});

test('preset order and depth affect actual messages without adding disabled history or leaking another actor', () => {
  const state = initialState();
  state.characters = [validateCharacter({ id: 'one', name: 'Kim', description: 'Owned by {{user}}', system_prompt: 'Actor override' }),
    validateCharacter({ id: 'two', name: 'Other', description: 'Private Other' })];
  state.story.player.name = 'Alex';
  state.story.memory = 'Past event';
  state.story.history = [{ role: 'user', content: 'First' }, { role: 'assistant', content: 'Second' }];
  state.settings.dialogueMemory = { position: 'depth', depth: 1, role: 'user' };
  const preset = parseDialoguePreset({
    prompts: [
      { identifier: 'main', content: 'Main {{char}}', forbid_overrides: true },
      { identifier: 'charDescription', marker: true },
      { identifier: 'chatHistory', marker: true },
      { identifier: 'before', content: '<%- charName %> rule', injection_position: 1, injection_depth: 1, role: 'assistant', injection_order: 10 },
      { identifier: 'ignore', content: 'ignore-me' },
      { identifier: 'post', content: 'Post', role: 'user' }
    ],
    prompt_order: [{ character_id: 100001, order: [
      { identifier: 'main' }, { identifier: 'charDescription' }, { identifier: 'chatHistory' },
      { identifier: 'before' }, { identifier: 'ignore', enabled: false }, { identifier: 'post' }
    ] }]
  });
  state.settings.dialoguePresets = [{ ...preset, id: 'preset' }];
  state.settings.activeDialoguePresetId = 'preset';
  const messages = buildMessages(state, '@Kim hi');
  assert.deepEqual(messages.slice(1).map(message => message.content), [
    'Main Kim', 'Kim · Owned by Alex', 'First', 'Kim rule', '已发生的关键事实：\nPast event', 'Second', 'Post', '@Kim hi'
  ]);
  assert.ok(!JSON.stringify(messages).includes('Private Other'));
  state.settings.dialoguePresets[0].prompt_order[0].order[2].enabled = false;
  assert.ok(!buildMessages(state, '@Kim hi').some(message => message.content === 'First'));
});

test('marker prompts expand locally and can accompany history without changing the saved messages', () => {
  const state = initialState();
  state.story.player.name = '阿岚';
  state.story.history = [{ role: 'user', content: '昨天见过。' }, { role: 'assistant', content: '我记得。' }];
  state.characters = [validateCharacter({ id: 'one', name: '小夏', description: '会照顾花草。' })];
  const preset = parseDialoguePreset({ prompts: [
    { identifier: 'charDescription', marker: true, content: '角色资料 {{char}}' },
    { identifier: 'chatHistory', marker: true, content: '<% if (user) { %>回顾 {{user}} 的对话。<% } %>' }
  ] });
  const [profile] = preset.prompt_order;
  const historyRule = preset.prompts.find(rule => rule.identifier === 'chatHistory');
  state.settings.dialoguePresets = [{ ...preset, id: 'markers' }];
  state.settings.activeDialoguePresetId = 'markers';
  const messages = () => buildMessages(state, '现在继续。').slice(1, -1);
  assert.deepEqual(messages(), [
    { role: 'system', content: '角色资料 小夏\n小夏 · 会照顾花草。' },
    { role: 'system', content: '回顾 阿岚 的对话。' },
    ...state.story.history
  ]);
  Object.assign(historyRule, { role: 'assistant', injection_position: 1, injection_depth: 1 });
  assert.deepEqual(messages().slice(1), [
    state.story.history[0], { role: 'assistant', content: '回顾 阿岚 的对话。' }, state.story.history[1]
  ]);
  profile.order.find(rule => rule.identifier === 'chatHistory').enabled = false;
  assert.equal(messages().length, 1);
});

test('memory summary and compression use separate requests and cap the resulting entry count', async () => {
  const calls = [];
  const ask = async (prompt, content) => { calls.push({ prompt, content }); return calls.length === 1 ? '- New A\n- New B' : '- Combined'; };
  const memory = { ...defaultMemory, strategy: 'compress', interval: 2, limit: 2, target: 50 };
  const history = [{ role: 'user', content: 'Message one' }, { role: 'assistant', content: 'Message two' }];
  assert.deepEqual(await updateDialogueMemory('Old', history, 0, memory, ask), { text: 'Combined', cursor: 2 });
  assert.ok(calls[0].content.includes('Message two'));
  assert.ok(calls[1].content.includes('Old'));
  assert.ok(calls[1].prompt.includes('1 条'));
});

test('long memory batches preserve the start and the end and commit only after every batch succeeds', async () => {
  const history = [{ role: 'user', content: '最早事件\n' + 'a'.repeat(44985) + '🌙' },
    { role: 'assistant', content: 'b'.repeat(45000) + '最后事件' }];
  const config = { ...defaultMemory, strategy: 'rolling', interval: 2 };
  const sent = [];
  const result = await updateDialogueMemory('', history, 0, config, (_, segment) => {
    assert.ok(segment.length <= 45000);
    sent.push(segment);
    return '- 摘要 ' + sent.length;
  });
  assert.equal(sent.join(''), history.map(message => message.role + ': ' + message.content).join('\n'));
  assert.equal(result.cursor, 2);
  assert.match(result.text, /摘要 1/);
  assert.match(result.text, /摘要 3/);
  let attempts = 0;
  await assert.rejects(updateDialogueMemory('', history, 0, config, () => {
    if (++attempts > 1) throw new Error('网络失败');
    return '- 第一次摘要';
  }), /网络失败/);
});

test('preset macros, EJS and automatic memory injection share the related memory limit', () => {
  const state = initialState();
  state.settings.dialogueMemory = { strategy: 'relevant' };
  state.story.memory = ['omitted-first', ...Array.from({ length: 12 }, (_, i) => `anchor line ${i}`)].join('\n');
  const preset = parseDialoguePreset({ prompts: [{ identifier: 'main', content: '宏 {{memories}}\n别名 {{summary}}\n模板 <%- memories %>' }] });
  state.settings.dialoguePresets = [{ ...preset, id: 'fixture' }];
  state.settings.activeDialoguePresetId = 'fixture';
  const messages = buildMessages(state, 'anchor').map(message => message.content).join('\n');
  assert.doesNotMatch(messages, /omitted-first/);
  for (const prefix of ['宏', '别名', '模板']) assert.match(messages, new RegExp(prefix + ' anchor line 0'));
  assert.match(messages, /已发生的关键事实：\nanchor line 0/);
});

test('private summaries follow the selected character after loading and stay out of disabled or unrelated contexts', async () => {
  const state = initialState();
  state.characters = ['甲', '乙'].map(name => validateCharacter({ id: name, name }));
  state.story.memory = '公共信息';
  commitTurn(state, { speaker: '甲', text: '单独告诉你这个计划。', choices: [], delta: {}, memory: '甲的私有摘要' }, '@甲 私聊');
  const snapshot = makeSave(state, '第一条路线');
  commitTurn(state, { speaker: '乙', text: '第二条路线。', choices: [], delta: {}, memory: '乙的另一份摘要' }, '@乙 私聊');
  restoreSave(state, snapshot);
  const request = input => buildMessages(state, input).map(message => message.content).join('\n');
  assert.match(request('@甲 继续'), /甲的私有摘要/);
  assert.doesNotMatch(request('@乙 继续'), /甲的私有摘要|单独告诉你这个计划|乙的另一份摘要/);
  assert.match(request('@乙 继续'), /公共信息/);

  state.story.history.push({ role: 'assistant', content: JSON.stringify({ text: '旧档中的台词', memory: '旧版夹带的摘要' }) });
  state.settings.dialogueMemory = { enabled: false };
  assert.doesNotMatch(request('@甲 继续'), /甲的私有摘要|公共信息|旧版夹带的摘要/);
  assert.match(request('@甲 继续'), /旧档中的台词/);
  const recovered = await updateDialogueMemory('', [{ role: 'user', content: '新记录' }], 40,
    { ...defaultMemory, strategy: 'rolling', interval: 1 }, () => '- 新摘要');
  assert.deepEqual(recovered, { text: '新摘要', cursor: 1 });
});

test('default narrative edits stay with that preset, can apply to several scenes, and reset independently', () => {
  const state = initialState();
  state.settings.persona = 'old narrative customization';
  const defaults = activeDialoguePreset(state.settings, { edit: true });
  const style = defaults.prompts.find(rule => rule.identifier === 'narrativeStyle');
  assert.equal(style.content, 'old narrative customization');
  style.content = 'edited default style';
  style.injection_trigger = ['normal', 'continue', 'quiet'];
  defaults.temperature = 0.65;
  const contents = input => buildMessages(state, input).map(message => message.content).join('\n');
  assert.match(contents('继续调查'), /edited default style/);
  assert.match(contents(''), /edited default style/);
  assert.equal(dialogueSceneRules(state, 'quiet')[0].content, 'edited default style');
  assert.deepEqual(dialogueSceneRules(state, 'impersonate'), []);
  const imported = { ...parseDialoguePreset({
    temperature: 0.95, prompts: [{ identifier: 'main', content: 'imported style' }]
  }), id: 'imported' };
  state.settings.dialoguePresets = [imported];
  state.settings.activeDialoguePresetId = imported.id;
  assert.match(contents('继续调查'), /imported style/);
  assert.doesNotMatch(contents('继续调查'), /edited default style|old narrative customization/);
  assert.equal(samplingOptions(state.settings).temperature, 0.95);
  state.settings.activeDialoguePresetId = DEFAULT_DIALOGUE_PRESET_ID;
  assert.equal(samplingOptions(state.settings).temperature, 0.65);
  state.settings.defaultDialoguePreset = createDefaultDialoguePreset();
  assert.doesNotMatch(contents(''), /edited default style|old narrative customization/);
  assert.equal(samplingOptions(state.settings).temperature, 0.85);
  assert.equal(state.settings.dialoguePresets[0], imported);
});

test('updated default rules are scoped to the active scene and the output contract comes from the editable rule', () => {
  const state = initialState();
  state.characters = [validateCharacter({ id: 'one', name: 'Kim' })];
  const preset = activeDialoguePreset(state.settings, { edit: true });
  assert.equal(preset.prompts.length, 14);
  const output = preset.prompts.find(rule => rule.identifier === STAGE_OUTPUT_RULE_ID);
  const request = () => buildMessages(state, '继续').map(message => message.content).join('\n');
  let prompt = request();
  assert.match(prompt, /观察或回应的小事/);
  assert.match(prompt, /共通线/);
  assert.match(prompt, /"newFlags":\[\]/);
  assert.doesNotMatch(prompt, /日常小变动|\{\{stageExtraFields\}\}/);

  state.story.mode = 'chat';
  state.story.chatCharacterId = 'one';
  prompt = request();
  assert.match(prompt, /直接回应玩家/);
  assert.doesNotMatch(prompt, /观察或回应的小事|若作品提供共通线|2 至 3 个简短选项|"newFlags"/);

  state.story.mode = 'hijack';
  state.story.fork = { summary: 'Prior scene', recent: 'Prior line', instruction: 'Change course', upcomingCanon: [{ id: 'later' }] };
  prompt = request();
  assert.match(prompt, /日常小变动/);
  assert.match(prompt, /"rejoinCanonNodeId":""/);
  assert.doesNotMatch(prompt, /观察或回应的小事|若作品提供共通线/);
  output.content = 'My edited stage contract: {"text":"demo"}';
  assert.match(request(), /My edited stage contract/);
  assert.doesNotMatch(request(), /字段示例|只能增减已定义数值|每回合最多2项/);
  const order = preset.prompt_order[0].order;
  order.find(item => item.identifier === STAGE_OUTPUT_RULE_ID).enabled = false;
  assert.doesNotMatch(request(), /My edited stage contract|字段示例/);
});

test('upgrading an older default preset retains edited content, order, and sampling and is idempotent', () => {
  const settings = initialState().settings;
  settings.defaultDialoguePreset = {
    ...parseDialoguePreset({ prompts: [
      { identifier: 'main', name: '叙事身份', content: '你是交互式视觉小说导演。用简体中文叙事。' },
      { identifier: 'narrativeStyle', name: '自己的风格', content: 'my style', enabled: false },
      { identifier: 'chatHistory', name: '聊天记录', marker: true },
      { identifier: 'custom', name: 'My rule', content: 'my rule', injection_trigger: ['normal', 'continue'] }
    ] }),
    id: DEFAULT_DIALOGUE_PRESET_ID, temperature: 0.64
  };
  const upgraded = activeDialoguePreset(settings, { edit: true });
  assert.equal(upgraded.temperature, 0.64);
  assert.equal(upgraded.prompts.find(rule => rule.identifier === 'narrativeStyle').content, 'my style');
  assert.equal(upgraded.prompt_order[0].order.find(rule => rule.identifier === 'narrativeStyle').enabled, false);
  assert.equal(upgraded.prompt_order[0].order.at(-1).identifier, 'custom');
  assert.match(upgraded.prompts.find(rule => rule.identifier === 'main').content, /互动视觉小说/);
  assert.ok(upgraded.prompts.some(rule => rule.identifier === STAGE_OUTPUT_RULE_ID));
  assert.equal(upgraded.prompts.some(rule => rule.identifier === 'storyDirection'), false);
  assert.equal(activeDialoguePreset(settings, { edit: true }), upgraded);
});

test('stage prompts request one Galgame line and the streaming display keeps one sentence', () => {
  const state = initialState();
  const preset = activeDialoguePreset(state.settings, { edit: true });
  assert.match(preset.prompts.find(rule => rule.identifier === STAGE_OUTPUT_RULE_ID).content, /后续反应留到玩家下一次推进/);
  assert.match(buildMessages(state, '继续').map(message => message.content).join('\n'), /每轮只写一句简短的角色台词或一句旁白/);
  assert.equal(firstDialogueSentence(extractPartialTurn('{"text":"「你来了？！」她慢慢放下书。').text), '「你来了？！」');
  assert.equal(firstDialogueSentence('版本是 2.5。再试一次吧。'), '版本是 2.5。');
  assert.equal(firstDialogueSentence('你回来了\n她合上书。'), '你回来了');
});

test('adapters carry working sampling parameters and preserve positional instructions', async () => {
  const config = { model: 'example', apiKey: 'fixture', baseUrl: 'https://example.test/v1' };
  const messages = [{ role: 'system', content: 'Lead' }, { role: 'user', content: 'Past' }, { role: 'system', content: 'Injected' }, { role: 'user', content: 'Now' }];
  const options = { temperature: 0.8, maxTokens: 500, topP: 0.91, topK: 30 };
  const cases = [
    ['openai', { choices: [{ message: { content: 'ok' } }] }, body => {
      assert.equal(body.top_p, 0.91); assert.equal(body.top_k, 30); assert.deepEqual(body.messages, messages);
    }],
    ['openai-responses', { output_text: 'ok' }, body => {
      assert.equal(body.top_p, 0.91); assert.equal(body.top_k, undefined); assert.equal(body.input[1].role, 'system');
    }],
    ['anthropic', { content: [{ type: 'text', text: 'ok' }] }, body => {
      assert.equal(body.top_p, 0.91); assert.equal(body.top_k, 30); assert.equal(body.temperature, undefined);
      assert.match(body.messages[1].content, /Injected/); assert.equal(body.system, 'Lead');
    }],
    ['gemini', { candidates: [{ content: { parts: [{ text: 'ok' }] } }] }, body => {
      assert.equal(body.generationConfig.topP, 0.91); assert.equal(body.generationConfig.topK, 30);
      assert.match(body.contents[1].parts[0].text, /Injected/);
    }]
  ];
  for (const [protocol, result, verify] of cases) {
    await generateText({ ...config, protocol }, messages, options, undefined, async (_, request) => {
      verify(JSON.parse(request.body));
      return Response.json(result);
    });
  }
});

test('voice rules filter matching roles and play only captured quotation content when enabled', () => {
  assert.equal(filterSpokenText('Narration', 'narrator', voiceRuleExamples), '');
  assert.equal(filterSpokenText('<tag>Before: “Hello”</tag>', 'assistant', voiceRuleExamples), 'Hello');
  assert.equal(filterSpokenText('Plain user text', 'user', voiceRuleExamples.slice(0, 3)), 'Plain user text');
});
