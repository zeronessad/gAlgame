import test from 'node:test';
import assert from 'node:assert/strict';
import { readZip } from '../src/zip.js';
import * as imageWorkflowMod from '../src/image-workflow.js';
import { buildWorkflowErrorLogZip, WorkflowConflictError } from '../src/workflow-diagnostics.js';

const {
  DEFAULT_IMAGE_WORKFLOW_ID,
  IMAGE_PROTOCOLS,
  applyCustomImagePreset,
  autoLayoutWorkflow,
  canConnectNodes,
  createCustomImagePreset,
  createDedicatedImageWorkflow,
  createDefaultImageWorkflow,
  createWorkflowNode,
  ensureImageWorkflowsState,
  executeImageWorkflow,
  findBoundImageWorkflow,
  getNodeSubtitle,
  resolveImageWorkflowForTask,
  scrubImagePresetSecrets,
  scrubImageWorkflowSecrets,
  summarizeWorkflow,
  syncLegacyImageFromDefaultWorkflow,
  topologicalSortWorkflow
} = imageWorkflowMod;

const png1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const png2 = 'data:image/png;base64,aGVsbG8=';

test('an unresolved legacy library reference stops the workflow before the generation request', async () => {
  const wf = createDefaultImageWorkflow();
  const ref = createWorkflowNode('reference-image', {
    id: 'ref-missing',
    data: { imageDataUrl: 'game-media:removed:media/sprites/reference.png' }
  });
  wf.nodes.unshift(ref);
  wf.edges.push({ id: 'ref-to-gen', source: ref.id, target: 'gen-1' });
  assert.equal(getNodeSubtitle(ref), '参考图无法读取');
  let requests = 0;
  await assert.rejects(executeImageWorkflow(wf, {
    prompt: '咖啡馆',
    apiCall: async () => { requests++; return { images: [png1] }; }
  }), /请从素材库重新选择或上传/);
  assert.equal(requests, 0);
});

test('IMAGE_PROTOCOLS exposes exact 3 options and removes built-in WORKFLOW_PRESETS', () => {
  assert.deepEqual(IMAGE_PROTOCOLS, [
    ['openai', 'OpenAI（可自定义）'],
    ['gemini', 'Google Gemini'],
    ['custom-http', '自定义 API']
  ]);
  assert.equal('WORKFLOW_PRESETS' in imageWorkflowMod, false);
  assert.equal('CUSTOM_IMAGE_API_TEMPLATES' in imageWorkflowMod, false);
});

test('default image workflow creates 3-node chain and migrates legacy sdwebui config into custom-http', () => {
  const settings = {
    image: {
      protocol: 'sdwebui',
      baseUrl: 'http://127.0.0.1:7860',
      model: '',
      apiKey: 'mem-secret',
      width: 1024,
      height: 1536,
      referenceMode: 'optional'
    }
  };
  const workflows = ensureImageWorkflowsState(settings);
  assert.equal(workflows.length, 1);
  assert.equal(settings.activeImageWorkflowId, DEFAULT_IMAGE_WORKFLOW_ID);
  assert.deepEqual(settings.imageWorkflowPresets, []);

  const def = workflows[0];
  assert.equal(def.nodes.length, 3);
  assert.equal(def.edges.length, 2);
  assert.equal(def.nodes[0].label, '图像生成');
  assert.equal(def.nodes[0].data.protocol, 'custom-http');
  assert.equal(def.nodes[0].data.gatewayHint, 'sdwebui');
  assert.equal(def.nodes[0].data.endpointUrl, 'http://127.0.0.1:7860');
  assert.equal(def.nodes[1].label, '图像处理');
  assert.equal(def.nodes[2].label, '结果预览');
  assert.equal(summarizeWorkflow(def), '图像生成 (SD WebUI · 1 张) → 图像处理 (不处理) → 结果预览 (预览 · 可保留/下载)');

  def.nodes[0].data.protocol = 'gemini';
  def.nodes[0].data.model = 'gemini-2.5-flash-image';
  syncLegacyImageFromDefaultWorkflow(settings);
  assert.equal(settings.image.protocol, 'gemini');
  assert.equal(settings.image.model, 'gemini-2.5-flash-image');
});

test('dedicated character & asset workflows name, bind, resolve, and migrate legacy character imageOverride', () => {
  const settings = {
    image: { protocol: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-image-2.5-sunburst' },
    imageWorkflows: [createDefaultImageWorkflow()]
  };
  ensureImageWorkflowsState(settings);

  const char = {
    id: 'char-chieri',
    name: '千绘莉',
    modelOverrides: {
      image: {
        enabled: true,
        protocol: 'gemini',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
        model: 'gemini-2.5-flash-image',
        apiKey: 'char-secret'
      }
    }
  };

  const charWf = createDedicatedImageWorkflow({
    name: char.name,
    binding: { kind: 'character', targetId: char.id, targetName: char.name },
    baseWorkflow: settings.imageWorkflows[0],
    legacyOverride: char.modelOverrides.image
  });
  settings.imageWorkflows.push(charWf);
  char.imageWorkflowId = charWf.id;

  const assetWf = createDedicatedImageWorkflow({
    name: '巧克甜恋·素材包',
    binding: { kind: 'asset-pack', targetId: 'pack:pack-1', targetName: '巧克甜恋·素材包' },
    baseWorkflow: settings.imageWorkflows[0]
  });
  settings.imageWorkflows.push(assetWf);
  settings.assetWorkflowBindings['pack:pack-1'] = assetWf.id;

  assert.equal(charWf.name, '千绘莉');
  assert.equal(charWf.nodes[0].data.protocol, 'gemini');
  assert.equal(charWf.nodes[0].data.model, 'gemini-2.5-flash-image');

  assert.equal(findBoundImageWorkflow(settings.imageWorkflows, 'character', 'char-chieri')?.id, charWf.id);
  assert.equal(resolveImageWorkflowForTask(settings, { kind: 'portrait', character: char }).workflow.id, charWf.id);
  assert.equal(resolveImageWorkflowForTask(settings, { kind: 'background', packId: 'pack:pack-1' }).workflow.id, assetWf.id);
  assert.equal(resolveImageWorkflowForTask(settings, { kind: 'cg' }).workflow.id, DEFAULT_IMAGE_WORKFLOW_ID);
});

test('canConnectNodes prevents self-loops, duplicates, and cycles; topologicalSortWorkflow orders DAG', () => {
  const wf = createDefaultImageWorkflow();
  const promptNode = createWorkflowNode('prompt-process', { id: 'p-1', x: 20, y: 120 });
  wf.nodes.push(promptNode);
  wf.edges.push({ id: 'e-p-g', source: 'p-1', target: 'gen-1' });

  assert.equal(canConnectNodes(wf, 'gen-1', 'gen-1').ok, false);
  assert.equal(canConnectNodes(wf, 'gen-1', 'proc-1').ok, false);
  assert.equal(canConnectNodes(wf, 'proc-1', 'p-1').ok, false);
  assert.equal(canConnectNodes(wf, 'p-1', 'proc-1').ok, true);

  const ordered = topologicalSortWorkflow(wf);
  assert.deepEqual(ordered.map(n => n.id), ['p-1', 'gen-1', 'proc-1', 'out-1']);

  wf.edges.push({ id: 'bad-cycle', source: 'proc-1', target: 'p-1' });
  assert.throws(() => topologicalSortWorkflow(wf), /循环/);

  wf.edges = wf.edges.filter(e => e.id !== 'bad-cycle');
  autoLayoutWorkflow(wf);
  assert.ok(wf.nodes[0].x !== wf.nodes[1].x);
  assert.equal(new Set(wf.nodes.map(node => node.y)).size, 1);
});

test('executeImageWorkflow runs reference-image + prompt + image-params (LoRA/sampler) -> generate -> process -> image-output', async () => {
  const calls = [];
  const ref = createWorkflowNode('reference-image', {
    id: 'ref-1',
    label: '参考图',
    data: { imageDataUrl: png1, imageName: 'chieri-ref.png', referenceStrength: 0.85, referenceRole: 'img2img' }
  });
  const p = createWorkflowNode('prompt-process', {
    id: 'prompt-1',
    label: '提示词',
    data: { mode: 'template', prefix: 'masterpiece', suffix: 'anime vn', negative: 'watermark' }
  });
  const params = createWorkflowNode('image-params', {
    id: 'params-1',
    label: '生图参数',
    data: {
      aspectRatio: '16:9',
      width: 1344,
      height: 768,
      sampler: 'Euler a',
      steps: 32,
      cfg: 7,
      modelOverride: 'animagine-xl-3.1',
      loras: [{ name: 'setaria_style', weight: 0.75, enabled: true }]
    }
  });
  const g1 = createWorkflowNode('image-generate', {
    id: 'gen-1',
    label: '初稿',
    data: { protocol: 'custom-http', endpointUrl: 'http://127.0.0.1:7860', count: 2, referenceMode: 'optional', negative: 'blurry' }
  });
  const proc = createWorkflowNode('image-process', {
    id: 'proc-1',
    label: '放大',
    data: { mode: 'sdwebui-upscale', baseUrl: 'http://127.0.0.1:7860', scale: 2 }
  });
  const out = createWorkflowNode('image-output', {
    id: 'out-1',
    label: '结果预览',
    data: { targetLibrary: 'assets' }
  });
  assert.equal(proc.data.mode, 'custom-http');
  assert.equal(proc.data.endpointUrl, 'http://127.0.0.1:7860/sdapi/v1/extra-single-image');

  const wf = {
    id: 'wf-chain',
    name: '全节点链式测试',
    nodes: [ref, p, params, g1, proc, out],
    edges: [
      { id: 'e0', source: 'ref-1', target: 'gen-1' },
      { id: 'e1', source: 'prompt-1', target: 'gen-1' },
      { id: 'e2', source: 'params-1', target: 'gen-1' },
      { id: 'e3', source: 'gen-1', target: 'proc-1' },
      { id: 'e4', source: 'proc-1', target: 'out-1' }
    ]
  };

  const statuses = [];
  const res = await executeImageWorkflow(wf, {
    prompt: 'forest shrine',
    references: [],
    kind: 'background',
    apiCall: async (path, payload) => {
      calls.push({ path, payload });
      if (path === 'image') return { image: png1, images: [png1, png2] };
      if (path === 'image-process') return { image: payload.image };
      throw new Error(`unexpected api ${path}`);
    },
    onNodeStatus: (id, state) => statuses.push(`${id}:${state}`)
  });

  assert.equal(res.images.length, 2);
  assert.equal(res.outputNodeIds[0], 'out-1');
  assert.equal(calls[0].path, 'image');
  assert.equal(calls[0].payload.prompt, 'masterpiece, forest shrine, anime vn');
  assert.equal(calls[0].payload.references[0], png1);
  assert.equal(calls[0].payload.config.negative, 'watermark, blurry');
  assert.equal(calls[0].payload.config.sampler, 'Euler a');
  assert.equal(calls[0].payload.config.model, 'animagine-xl-3.1');
  assert.equal(calls[0].payload.config.loras[0].name, 'setaria_style');
  assert.equal(calls[0].payload.config.sdMode, 'img2img');
  assert.ok(statuses.includes('ref-1:done'));
  assert.ok(statuses.includes('params-1:done'));
  assert.ok(statuses.includes('out-1:done'));
});

test('custom presets save, apply cleanly, and scrub apiKey secrets', () => {
  const wf = createDefaultImageWorkflow({ protocol: 'custom-http', apiKey: 'secret-123', endpointUrl: 'http://127.0.0.1:7860' });
  wf.nodes.push(createWorkflowNode('image-params', { id: 'p-1', data: { steps: 35, loras: [{ name: 'cute', weight: 0.8, enabled: true }] } }));
  wf.edges.push({ id: 'e-p-g', source: 'p-1', target: 'gen-1' });

  const preset = createCustomImagePreset(wf, '我的二次元配置');
  assert.equal(preset.name, '我的二次元配置');
  assert.equal(preset.nodes.find(n => n.id === 'gen-1').data.apiKey, '');
  assert.equal(wf.nodes[0].data.apiKey, 'secret-123');

  const target = createDefaultImageWorkflow();
  applyCustomImagePreset(target, preset);
  assert.equal(target.nodes.length, 4);
  assert.equal(target.nodes.find(n => n.id === 'p-1').data.steps, 35);

  const scrubbed = scrubImagePresetSecrets([preset]);
  assert.equal(scrubbed[0].nodes[0].data.apiKey, '');
});

test('conflict detection aborts immediately when image-params connects to ComfyUI external-workflow and packs scrubbed .zip log', async () => {
  const wf = {
    id: 'wf-conflict',
    name: 'ComfyUI 冲突测试',
    nodes: [
      createWorkflowNode('image-params', { id: 'params-1', label: '生图参数', data: { sampler: 'Euler a', steps: 25 } }),
      createWorkflowNode('image-generate', {
        id: 'gen-1',
        label: 'ComfyUI 节点',
        data: {
          protocol: 'custom-http',
          executionMode: 'external-workflow',
          endpointUrl: 'http://127.0.0.1:8188/prompt',
          apiKey: 'secret-token-should-not-leak'
        }
      })
    ],
    edges: [{ id: 'e-p-g', source: 'params-1', target: 'gen-1' }]
  };

  let apiCalled = false;
  let caught = null;
  try {
    await executeImageWorkflow(wf, {
      prompt: 'test',
      apiCall: async () => {
        apiCalled = true;
        return { images: [png1] };
      }
    });
  } catch (err) {
    caught = err;
  }

  assert.equal(apiCalled, false);
  assert.ok(caught instanceof WorkflowConflictError);
  assert.equal(caught.isWorkflowConflict, true);
  assert.equal(caught.conflicts[0].code, 'EXTERNAL_WORKFLOW_PARAM_CONFLICT');

  const pkg = await buildWorkflowErrorLogZip({ error: caught, workflow: wf, workflowKind: 'image' });
  assert.match(pkg.filename, /^gAlgame-workflow-error-.*\.zip$/);
  const unzipped = await readZip(pkg.bytes, { asMap: true });
  const names = [...unzipped.keys()];
  assert.ok(names.includes('README-报错摘要.md'));
  assert.ok(names.includes('conflict-report.json'));
  assert.ok(names.includes('workflow-snapshot.json'));
  const snapshotStr = new TextDecoder().decode(unzipped.get('workflow-snapshot.json'));
  assert.equal(snapshotStr.includes('secret-token-should-not-leak'), false);
  assert.ok(snapshotStr.includes('[REDACTED]'));
});

test('scrubImageWorkflowSecrets clears apiKey and hardcoded auth headers while preserving {{apiKey}} placeholder', () => {
  const wf = createDefaultImageWorkflow({ protocol: 'custom-http', apiKey: 'secret-123' });
  wf.nodes[0].data.headersJson = JSON.stringify({
    Authorization: 'Bearer hardcoded-token',
    'X-API-Key': 'raw-key',
    'X-Template-Auth': 'Bearer {{apiKey}}'
  });
  wf.nodes[1].data.apiKey = 'proc-secret';

  const clean = scrubImageWorkflowSecrets([wf]);
  assert.equal(clean[0].nodes[0].data.apiKey, '');
  assert.equal(clean[0].nodes[1].data.apiKey, '');
  const hdr = JSON.parse(clean[0].nodes[0].data.headersJson);
  assert.equal(hdr.Authorization, '');
  assert.equal(hdr['X-API-Key'], '');
  assert.equal(wf.nodes[0].data.apiKey, 'secret-123');
});

test('image workflow preserves valid badgeColor and defaultBadgeColor across normalization and presets', () => {
  const wf = createDefaultImageWorkflow({ defaultBadgeColor: '#7C3AED' });
  assert.equal(wf.defaultBadgeColor, '#7c3aed');
  wf.nodes[0].badgeColor = '#DB2777';
  const badNode = createWorkflowNode('image-params', { badgeColor: 'not-a-color' });
  assert.equal(badNode.badgeColor, '');
  wf.nodes.push(badNode);

  const preset = createCustomImagePreset(wf, '粉色徽标预设');
  assert.equal(preset.defaultBadgeColor, '#7c3aed');
  assert.equal(preset.nodes[0].badgeColor, '#db2777');

  const target = createDefaultImageWorkflow();
  applyCustomImagePreset(target, preset);
  assert.equal(target.defaultBadgeColor, '#7c3aed');
  assert.equal(target.nodes[0].badgeColor, '#db2777');
});

test('image output keeps the selected asset location and clears legacy gallery targets', () => {
  const wf = createDefaultImageWorkflow();
  const output = wf.nodes.find(n => n.type === 'image-output');
  output.data = { targetLibrary: 'gallery' };
  const readOutput = () => imageWorkflowMod.normalizeImageWorkflow(structuredClone(wf)).nodes.find(n => n.type === 'image-output').data;
  assert.equal(readOutput().targetDestination, '');
  assert.equal(readOutput().targetPackId, '');
  output.data = { targetPackId: 'game:abc', targetDestination: 'folder:xyz' };
  assert.equal(readOutput().targetDestination, 'folder:xyz');
  assert.equal(readOutput().targetPackId, 'game:abc');
});
