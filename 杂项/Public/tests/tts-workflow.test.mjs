import test from 'node:test';
import assert from 'node:assert/strict';
import * as ttsWorkflowMod from '../src/tts-workflow.js';
import { WorkflowConflictError } from '../src/workflow-diagnostics.js';

const {
  DEFAULT_TTS_WORKFLOW_ID,
  TTS_PROTOCOLS,
  applyCustomTtsPreset,
  applyTextProcess,
  autoLayoutTtsWorkflow,
  canConnectTtsNodes,
  createCustomTtsPreset,
  createDedicatedTtsWorkflow,
  createDefaultTtsWorkflow,
  createTtsWorkflowNode,
  ensureTtsWorkflowsState,
  executeTtsWorkflow,
  findBoundTtsWorkflow,
  getTtsNodeSubtitle,
  resolveTtsWorkflowForTask,
  scrubTtsPresetSecrets,
  scrubTtsWorkflowSecrets,
  summarizeTtsWorkflow,
  syncLegacyTtsFromDefaultWorkflow,
  topologicalSortTtsWorkflow,
  ttsPlaybackForWorkflow,
  ttsPlaybackOutput
} = ttsWorkflowMod;

test('legacy playback migrates into the global output and character outputs can inherit or override it', () => {
  const rule = { id: 'omit-tags', name: '跳过标签', enabled: true, action: 'exclude', role: 'all', pattern: '<[^>]+>' };
  const character = { id: 'actor' };
  const custom = createDedicatedTtsWorkflow({ name: '角色工作流', binding: { kind: 'character', targetId: character.id } });
  const settings = { autoVoice: true, voicePlayback: { background: true, autoOriginalVoice: false, rules: [rule] }, ttsWorkflows: [custom] };
  ensureTtsWorkflowsState(settings);
  const global = resolveTtsWorkflowForTask(settings).workflow;
  const workflow = resolveTtsWorkflowForTask(settings, { character }).workflow;
  const inherited = ttsPlaybackForWorkflow(settings, workflow);
  assert.equal(inherited, ttsPlaybackOutput(global).data.playback);
  assert.equal(inherited.autoVoice, true);
  assert.equal(inherited.background, true);
  assert.equal(inherited.autoOriginalVoice, false);
  assert.deepEqual(inherited.rules, [rule]);
  assert.equal(settings.voicePlayback, undefined);
  assert.equal(settings.autoVoice, undefined);

  ttsPlaybackOutput(workflow).data.playback = { ...structuredClone(inherited), autoVoice: false, rules: [] };
  const preset = createCustomTtsPreset(workflow);
  applyCustomTtsPreset(workflow, createCustomTtsPreset(createDefaultTtsWorkflow()));
  assert.equal(ttsPlaybackForWorkflow(settings, workflow).autoVoice, false);
  applyCustomTtsPreset(workflow, preset);
  const reloaded = { ttsWorkflows: scrubTtsWorkflowSecrets(settings.ttsWorkflows) };
  ensureTtsWorkflowsState(reloaded);
  assert.deepEqual(ttsPlaybackForWorkflow(reloaded, resolveTtsWorkflowForTask(reloaded, { character }).workflow).rules, []);
  assert.deepEqual(ttsPlaybackForWorkflow(reloaded).rules, [rule]);
});

test('TTS_PROTOCOLS exposes exact 3 options and removes built-in TTS_WORKFLOW_PRESETS', () => {
  assert.deepEqual(TTS_PROTOCOLS, [
    ['openai', 'OpenAI（可自定义）'],
    ['elevenlabs', 'ElevenLabs'],
    ['custom-http', '自定义 API']
  ]);
  assert.equal('TTS_WORKFLOW_PRESETS' in ttsWorkflowMod, false);
  assert.equal('CUSTOM_TTS_API_TEMPLATES' in ttsWorkflowMod, false);
});

test('default tts workflow creates 3-node chain and migrates legacy gptsovits & browser configs into custom-http', () => {
  const settings = {
    tts: {
      protocol: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'tts-1-hd',
      voice: 'nova',
      speed: 1.15,
      apiKey: 'secret-key'
    }
  };
  const list = ensureTtsWorkflowsState(settings);
  assert.equal(list.length, 1);
  assert.equal(settings.activeTtsWorkflowId, DEFAULT_TTS_WORKFLOW_ID);
  assert.deepEqual(settings.ttsWorkflowPresets, []);

  const def = list[0];
  assert.equal(def.nodes.length, 3);
  assert.equal(def.edges.length, 2);
  assert.equal(def.nodes[0].label, '语音合成');
  assert.equal(getTtsNodeSubtitle(def.nodes[0]), 'OpenAI · nova');
  assert.equal(def.nodes[1].label, '音频处理');
  assert.equal(def.nodes[2].label, '试听与保存');
  assert.equal(summarizeTtsWorkflow(def), '语音合成 (OpenAI · nova) → 音频处理 (不处理) → 试听与保存 (试听 · 可保留/下载 (WAV))');

  const gptsovitsNode = createTtsWorkflowNode('tts-synthesize', { data: { protocol: 'gptsovits', baseUrl: 'http://127.0.0.1:9880', language: 'ja' } });
  assert.equal(gptsovitsNode.data.protocol, 'custom-http');
  assert.equal(gptsovitsNode.data.gatewayHint, 'gptsovits');
  assert.equal(gptsovitsNode.data.endpointUrl, 'http://127.0.0.1:9880');

  def.nodes[0].data = gptsovitsNode.data;
  syncLegacyTtsFromDefaultWorkflow(settings);
  assert.equal(settings.tts.protocol, 'custom-http');
  assert.equal(settings.tts.gatewayHint, 'gptsovits');
  assert.equal(settings.tts.language, 'ja');
});

test('dedicated character tts workflow names after character, migrates legacy tts override, and resolves priority', () => {
  const settings = {
    tts: { protocol: 'browser', voice: 'alloy', speed: 1 },
    ttsWorkflows: [createDefaultTtsWorkflow({ protocol: 'browser', voice: 'alloy', speed: 1 })]
  };
  ensureTtsWorkflowsState(settings);
  assert.equal(settings.ttsWorkflows[0].nodes[0].data.protocol, 'custom-http');
  assert.equal(settings.ttsWorkflows[0].nodes[0].data.localFallback, true);

  const char = {
    id: 'char-shiori',
    name: '栞',
    voice: 'nova',
    modelOverrides: {
      tts: {
        enabled: true,
        protocol: 'elevenlabs',
        baseUrl: 'https://api.elevenlabs.io/v1',
        model: 'eleven_multilingual_v2',
        voice: 'voice-id-shiori',
        speed: 0.95,
        apiKey: 'el-secret'
      }
    }
  };

  const charWf = createDedicatedTtsWorkflow({
    name: char.name,
    binding: { kind: 'character', targetId: char.id, targetName: char.name },
    baseWorkflow: settings.ttsWorkflows[0],
    legacyOverride: char.modelOverrides.tts,
    defaultVoice: char.voice
  });
  settings.ttsWorkflows.push(charWf);
  char.ttsWorkflowId = charWf.id;

  assert.equal(charWf.name, '栞');
  assert.equal(charWf.nodes[0].data.protocol, 'elevenlabs');
  assert.equal(charWf.nodes[0].data.voice, 'voice-id-shiori');

  assert.equal(findBoundTtsWorkflow(settings.ttsWorkflows, 'character', 'char-shiori')?.id, charWf.id);
  assert.equal(resolveTtsWorkflowForTask(settings, { character: char }).workflow.id, charWf.id);
  assert.equal(resolveTtsWorkflowForTask(settings, {}).workflow.id, DEFAULT_TTS_WORKFLOW_ID);
});

test('tts workflow graph guards self-loops, duplicates, cycles and sorts DAG cleanly', () => {
  const wf = createDefaultTtsWorkflow();
  const txtNode = createTtsWorkflowNode('text-process', { id: 'text-1', x: 20, y: 120 });
  wf.nodes.push(txtNode);
  wf.edges.push({ id: 'e-t-s', source: 'text-1', target: 'tts-1' });

  assert.equal(canConnectTtsNodes(wf, 'tts-1', 'tts-1').ok, false);
  assert.equal(canConnectTtsNodes(wf, 'tts-1', 'audio-1').ok, false);
  assert.equal(canConnectTtsNodes(wf, 'audio-1', 'text-1').ok, false);
  assert.equal(canConnectTtsNodes(wf, 'text-1', 'audio-1').ok, true);

  const ordered = topologicalSortTtsWorkflow(wf);
  assert.deepEqual(ordered.map(n => n.id), ['text-1', 'tts-1', 'audio-1', 'out-1']);

  wf.edges.push({ id: 'cycle', source: 'audio-1', target: 'text-1' });
  assert.throws(() => topologicalSortTtsWorkflow(wf), /循环/);

  wf.edges = wf.edges.filter(e => e.id !== 'cycle');
  autoLayoutTtsWorkflow(wf);
  assert.ok(wf.nodes[0].x !== wf.nodes[1].x);
  assert.equal(new Set(wf.nodes.map(node => node.y)).size, 1);
});

test('executeTtsWorkflow supports reference-audio + text-process + tts-params -> synthesize -> process -> audio-output', async () => {
  const cleaned = applyTextProcess('（微笑）你好，*轻叹*欢迎【旁白】！', { mode: 'clean-stage' });
  assert.equal(cleaned, '你好，欢迎！');

  const dictOut = applyTextProcess('欢迎来到 Setaria 与 gAlgame', {
    mode: 'pronunciation',
    replacements: 'gAlgame=盖尔盖姆\n/Setaria/i=塞塔利亚'
  });
  assert.equal(dictOut, '欢迎来到 塞塔利亚 与 盖尔盖姆');

  const calls = [];
  const sampleBlob = new Blob([new Uint8Array([0x52, 0x49, 0x46, 0x46])], { type: 'audio/wav' });
  const processedBlob = new Blob([new Uint8Array([0x49, 0x44, 0x33])], { type: 'audio/mp3' });

  const wf = {
    id: 'wf-tts-e2e',
    name: '全节点配音链',
    binding: { kind: 'custom', targetId: '', targetName: '全节点配音链' },
    nodes: [
      createTtsWorkflowNode('reference-audio', { id: 'r1', data: { serverPath: '/voices/chieri.wav', promptText: '早上好呀' } }),
      createTtsWorkflowNode('text-process', { id: 't1', data: { mode: 'clean-stage' } }),
      createTtsWorkflowNode('tts-params', { id: 'p1', data: { language: 'ja', speed: 1.2, emotion: '开心' } }),
      createTtsWorkflowNode('tts-synthesize', { id: 's1', data: { protocol: 'custom-http', endpointUrl: 'http://127.0.0.1:9880/tts', voice: 'chieri' } }),
      createTtsWorkflowNode('audio-process', { id: 'a1', data: { mode: 'custom-http', endpointUrl: 'http://127.0.0.1:9880/post' } }),
      createTtsWorkflowNode('audio-output', { id: 'o1', data: { format: 'wav' } })
    ],
    edges: [
      { id: 'e0', source: 'r1', target: 's1' },
      { id: 'e1', source: 't1', target: 's1' },
      { id: 'e2', source: 'p1', target: 's1' },
      { id: 'e3', source: 's1', target: 'a1' },
      { id: 'e4', source: 'a1', target: 'o1' }
    ]
  };

  const out = await executeTtsWorkflow(wf, {
    text: '（轻轻点头）请多指教。',
    apiCall: async (path, payload) => {
      calls.push({ path, payload });
      if (path === 'tts') return sampleBlob;
      if (path === 'tts-process') return processedBlob;
      throw new Error(`unexpected ${path}`);
    }
  });

  assert.equal(calls.length, 2);
  assert.equal(calls[0].path, 'tts');
  assert.equal(calls[0].payload.text, '请多指教。');
  assert.equal(calls[0].payload.config.referenceAudio, '/voices/chieri.wav');
  assert.equal(calls[0].payload.config.language, 'ja');
  assert.equal(calls[0].payload.config.speed, 1.2);
  assert.equal(calls[1].path, 'tts-process');
  assert.equal(out.kind, 'blob');
  assert.equal(out.blob, processedBlob);
  assert.equal(out.outputNodeIds[0], 'o1');
});

test('tts custom presets & external workflow conflict detection work cleanly', async () => {
  const wf = createDefaultTtsWorkflow({ protocol: 'openai', apiKey: 'tts-secret' });
  wf.nodes.push(createTtsWorkflowNode('tts-params', { id: 'p1', data: { speed: 1.35, emotion: '温柔' } }));
  wf.edges.push({ id: 'e-p-s', source: 'p1', target: 'tts-1' });

  const preset = createCustomTtsPreset(wf, '温柔声线预设');
  assert.equal(preset.nodes.find(n => n.id === 'tts-1').data.apiKey, '');
  assert.equal(scrubTtsPresetSecrets([preset])[0].nodes[0].data.apiKey, '');

  const copy = createDefaultTtsWorkflow();
  applyCustomTtsPreset(copy, preset);
  assert.equal(copy.nodes.find(n => n.id === 'p1').data.speed, 1.35);

  const conflictWf = {
    id: 'wf-tts-conflict',
    name: '外部语音工作流冲突',
    nodes: [
      createTtsWorkflowNode('tts-params', { id: 'p1', label: '语音参数', data: { speed: 1.2 } }),
      createTtsWorkflowNode('tts-synthesize', { id: 's1', label: '外部语音节点', data: { protocol: 'custom-http', executionMode: 'external-workflow', endpointUrl: 'http://127.0.0.1:9999/tts' } })
    ],
    edges: [{ id: 'e1', source: 'p1', target: 's1' }]
  };

  let called = false;
  let caught = null;
  try {
    await executeTtsWorkflow(conflictWf, { text: '测试', apiCall: async () => { called = true; } });
  } catch (err) {
    caught = err;
  }
  assert.equal(called, false);
  assert.ok(caught instanceof WorkflowConflictError);
  assert.equal(caught.conflicts[0].code, 'EXTERNAL_WORKFLOW_PARAM_CONFLICT');
});

test('scrubTtsWorkflowSecrets wipes apiKey and raw auth headers while retaining {{apiKey}}', () => {
  const wf = createDefaultTtsWorkflow({ protocol: 'openai', apiKey: 'tts-secret' });
  wf.nodes[0].data.headersJson = JSON.stringify({
    Authorization: 'Bearer hardcoded',
    'xi-api-key': 'raw-eleven',
    'X-Safe-Template': 'Bearer {{apiKey}}'
  });
  wf.nodes[1].data.apiKey = 'audio-proc-secret';

  const clean = scrubTtsWorkflowSecrets([wf]);
  assert.equal(clean[0].nodes[0].data.apiKey, '');
  assert.equal(clean[0].nodes[1].data.apiKey, '');
  const hdr = JSON.parse(clean[0].nodes[0].data.headersJson);
  assert.equal(hdr.Authorization, '');
  assert.equal(hdr['xi-api-key'], '');
  assert.equal(hdr['X-Safe-Template'], 'Bearer {{apiKey}}');
  assert.equal(wf.nodes[0].data.apiKey, 'tts-secret');
});

test('tts workflow preserves valid badgeColor and defaultBadgeColor across normalization and presets', () => {
  const wf = createDefaultTtsWorkflow({ defaultBadgeColor: '#1E8E3E' });
  assert.equal(wf.defaultBadgeColor, '#1e8e3e');
  wf.nodes[0].badgeColor = '#D97706';
  const badNode = createTtsWorkflowNode('tts-params', { badgeColor: 'rgb(1,2,3)' });
  assert.equal(badNode.badgeColor, '');
  wf.nodes.push(badNode);

  const preset = createCustomTtsPreset(wf, '自定义色彩语音流');
  assert.equal(preset.defaultBadgeColor, '#1e8e3e');
  assert.equal(preset.nodes[0].badgeColor, '#d97706');

  const target = createDefaultTtsWorkflow();
  applyCustomTtsPreset(target, preset);
  assert.equal(target.defaultBadgeColor, '#1e8e3e');
  assert.equal(target.nodes[0].badgeColor, '#d97706');
});
