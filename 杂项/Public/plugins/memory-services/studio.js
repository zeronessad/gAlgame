import { mountStoryTimelineCanvas } from '../../src/story-timeline-canvas.js';
import { renderBadgeColorPickerHtml, renderWorkflowEdgeNameForm, sanitizeHexColor } from '../../src/workflow-diagnostics.js';
import { normalizeWorkflowEdgeLabel } from '../../src/workflow-layout.js';
import {
  MAX_WORKFLOW_NODES, MEMORY_NODES, MEMORY_WORKFLOW_NODE_TYPES, MEMORY_WORKFLOW_TITLES, VECTOR_WORKFLOW_ID,
  applyMemoryPreset, compileMemoryWorkflow, createMemoryNode, createMemoryPreset, createMemoryWorkflow,
  defaultMemoryWorkflowId, layoutMemoryWorkflow, memoryConnectionError, memoryEdge
} from './workflow.js';

const questionTypes = [['noul', '成立概率'], ['choice', '选择选项'], ['score', '分档评分']];
const apiType = type => type === 'embeddings' ? 'vector' : type === 'decision' ? 'decision' : '';
const textInput = (rows, maxlength, placeholder) => ({ textarea: true, rows, maxlength, placeholder });

export function mountMemoryWorkflowStudio(container, hooks) {
  const { E, I, field, select, toast, confirmAction, promptTextModal, copySnippetText, read, update, kind } = hooks;
  const defaultId = defaultMemoryWorkflowId(kind);
  const nodeTypes = MEMORY_WORKFLOW_NODE_TYPES[kind];
  const palette = nodeTypes.map(type => [type, MEMORY_NODES[type].label]);
  let workflowId = read().activeWorkflowIds[kind];
  let selectedId = '';
  let selectedEdge = '';
  let canvas;
  let destroyed = false;
  let job;
  let result;
  let resultNodeId = '';
  let failure = '';
  let savingNode = false;
  let presetMenuOpen = false;
  const statuses = new Map();
  const workflows = () => read().workflows.filter(workflow => workflow.kind === kind);
  const current = () => {
    const items = workflows();
    return items.find(workflow => workflow.id === workflowId) || items.find(workflow => workflow.id === defaultId);
  };
  const presets = () => read().presets.filter(preset => preset.kind === kind);
  const selected = () => current().nodes.find(node => node.id === selectedId);
  const usableOutput = () => {
    const node = selected();
    return node?.type === 'preview' ? node : current().nodes.find(item => item.type === 'preview');
  };
  const actionButton = (action, label, style = 'quiet') =>
    `<button type="button" class="btn ${style} compact" data-memory-action="${action}">${label}</button>`;

  function cancelRun() {
    job?.abort();
    job = undefined;
    result = undefined;
    resultNodeId = '';
    failure = '';
    for (const id of statuses.keys()) canvas?.setNodeStatus(id);
    statuses.clear();
  }

  function subtitle(node) {
    const service = apiType(node.type);
    if (service) return read()[service].model || '待配置连接';
    if (node.type === 'rank') return `召回 ${node.data.topK} 条记忆`;
    if (node.type === 'question') return questionTypes.find(([id]) => id === node.data.kind)?.[1];
    return (node.data.text || '').trim().slice(0, 28) || (node.type === 'preview' ? '查看运行结果' : '待填写内容');
  }

  function renderPresets() {
    const toggle = container.querySelector('[data-memory-action="toggle-presets"]');
    const menu = container.querySelector('[data-memory-presets]');
    toggle.setAttribute('aria-expanded', String(presetMenuOpen));
    if (!presetMenuOpen) {
      menu.replaceChildren();
      return;
    }
    const items = presets();
    menu.innerHTML = `
      <div class="rf-preset-menu">
        <button type="button" class="rf-preset-item rf-preset-save" data-memory-action="save-preset">+ 将当前工作流保存为预设</button>
        ${items.length ? items.map(preset => `
          <div class="rf-preset-row">
            <button type="button" class="rf-preset-item" data-memory-action="apply-preset" data-preset-id="${E(preset.id)}" title="${E(preset.name)}">${E(preset.name)}</button>
            <button type="button" class="rf-preset-del" data-memory-action="delete-preset" data-preset-id="${E(preset.id)}" aria-label="删除预设 ${E(preset.name)}" title="删除预设">${I('trash')}</button>
          </div>`).join('') : '<div class="rf-preset-empty">暂无自定义预设</div>'}
      </div>`;
  }

  function closePresets() {
    if (!presetMenuOpen) return;
    presetMenuOpen = false;
    renderPresets();
  }

  function draw() {
    if (destroyed) return;
    const workflow = current();
    workflowId = workflow.id;
    canvas?.destroy();
    container.innerHTML = `
      <div class="rf-studio memory-workflow-studio">
        <div class="rf-studio-bar">
          <div class="rf-studio-bar-left">
            <div class="rf-wf-picker">
              <select class="rf-wf-select" data-memory-workflow aria-label="选择${MEMORY_WORKFLOW_TITLES[kind]}">
                ${workflows().map(item => `<option value="${E(item.id)}"${item.id === workflow.id ? ' selected' : ''}>${E(item.name)}</option>`).join('')}
              </select>
            </div>
          </div>
          <div class="rf-studio-bar-actions">
            ${actionButton('new', '+ 新建')}
            ${actionButton('rename', '重命名')}
            ${actionButton('duplicate', '复制')}
            ${workflow.id === defaultId ? '' : actionButton('delete', '删除', 'quiet danger-text')}
            <div class="rf-preset-wrap">
              <button type="button" class="btn quiet compact" data-memory-action="toggle-presets" aria-controls="memory-workflow-presets">预设 ▾</button>
              <div id="memory-workflow-presets" data-memory-presets></div>
            </div>
            ${actionButton('run', '试运行', 'primary')}
          </div>
        </div>
        <div class="rf-studio-body">
          <div data-memory-canvas></div>
          <aside class="rf-inspector panel" aria-label="工作流检查器"></aside>
        </div>
      </div>`;
    canvas = mountStoryTimelineCanvas(container.querySelector('[data-memory-canvas]'), {
      layout: layoutMemoryWorkflow(workflow),
      savedLayout: workflow.layout,
      selectedId,
      selectedEdgeKey: selectedEdge,
      defaultBadgeColor: workflow.defaultBadgeColor,
      presentation: {
        label: `${MEMORY_WORKFLOW_TITLES[kind]}画布`,
        minZoom: 0.2,
        palette,
        node: node => ({
          label: MEMORY_NODES[node.type].label, title: node.label, snippet: subtitle(node),
          input: Boolean(MEMORY_NODES[node.type].inputs), output: node.type !== 'preview',
          status: statuses.get(node.id)
        }),
        canConnect: (source, target) => !memoryConnectionError(current(), source, target)
      },
      onLayoutChange: next => hooks.updateLayout(workflow.id, next),
      onAddNode: addNode,
      onSelectNode: selectNode,
      onSelectEdge: edge => { selectedEdge = edge.id; selectedId = ''; inspect(); },
      onClearSelection: () => selectNode(''),
      onConnectNodes: connect,
      onDisconnectNodes: edge => disconnect(edge?.id),
      onDeleteNode: deleteNode
    });
    inspect();
    renderPresets();
  }

  function selectNode(id) {
    selectedId = id;
    selectedEdge = '';
    canvas.setSelected(id);
    canvas.setSelectedEdge('');
    inspect();
  }

  function editGraph(change) {
    const id = current().id;
    cancelRun();
    return update(prefs => {
      const workflow = prefs.workflows.find(workflow => workflow.id === id);
      const ok = change(workflow, prefs);
      if (prefs.stageDecision?.workflowId === id) {
        try { compileMemoryWorkflow(workflow, prefs.stageDecision.nodeId, { stage: 'decision' }); }
        catch { prefs.stageDecision = null; }
      }
      return ok;
    }).then(success => {
      if (!destroyed) draw();
      return success;
    });
  }

  async function addNode(type) {
    if (savingNode || !nodeTypes.includes(type)) return;
    if (current().nodes.length >= MAX_WORKFLOW_NODES) return toast('已达到工作流节点上限', true);
    const node = createMemoryNode(type);
    // New nodes follow the graph layout until the user drags them.
    const success = await editGraph(workflow => { workflow.nodes.push(node); });
    if (!destroyed && success && current().nodes.some(item => item.id === node.id)) {
      selectNode(node.id);
      canvas.focusNode(node.id);
    }
  }

  function connect(source, target) {
    if (savingNode) return;
    const error = memoryConnectionError(current(), source, target);
    if (error) return toast(error, true);
    return editGraph(workflow => {
      if (!memoryConnectionError(workflow, source, target)) workflow.edges.push(memoryEdge(source, target));
    });
  }

  function disconnect(id) {
    if (savingNode || !id) return;
    selectedEdge = '';
    return editGraph(workflow => { workflow.edges = workflow.edges.filter(edge => edge.id !== id); });
  }

  function deleteNode(id) {
    if (savingNode || !current().nodes.some(node => node.id === id)) return;
    selectedId = '';
    return editGraph(workflow => {
      workflow.nodes = workflow.nodes.filter(node => node.id !== id);
      workflow.edges = workflow.edges.filter(edge => edge.source !== id && edge.target !== id);
      if (workflow.layout?.positions) delete workflow.layout.positions[id];
    });
  }

  function fieldsFor(node) {
    const { data, type } = node;
    if (type === 'query') return field('检索问题', 'text', data.text, textInput(3, 1800, '输入示例检索问题'));
    if (type === 'memory') return field('候选记忆', 'text', data.text, textInput(6, 16000, '每行一条候选记忆'));
    if (type === 'rank') return field('召回条数', 'topK', data.topK, { type: 'number', min: 1, max: 12, required: true });
    if (type === 'state') return field('判断内容', 'text', data.text, textInput(5, 12000, '输入文本、JSON 或连接相似度检索'));
    if (type === 'question') return `
      ${select('问题类型', 'kind', data.kind, questionTypes)}
      ${field('问题说明', 'instructions', data.instructions, { ...textInput(3, 1000), required: true })}
      <div data-memory-options ${data.kind === 'noul' ? 'hidden' : ''}>
        ${field('选项或评分档位', 'options', data.options, textInput(4, 8000, '每行一项，评分档位从低到高'))}
      </div>`;
    const service = apiType(type);
    if (!service) return '';
    const config = hooks.draftConnection(service);
    return `
      ${field(service === 'vector' ? 'API 基础地址或 /embeddings 地址' : '完整 API 地址', 'baseUrl', config.baseUrl, { type: 'url', required: true, maxlength: 1600 })}
      ${field('模型 ID', 'model', config.model, { required: service !== 'vector', maxlength: 128 })}
      ${field('API Key', 'apiKey', config.apiKey, { type: 'password', maxlength: 2048, placeholder: '保存在本机，清空后保存即可删除' })}
      ${field('超时秒数', 'timeoutSeconds', config.timeoutSeconds, { type: 'number', required: true, min: 5, max: 120 })}
      ${service === 'vector' ? `
        <label class="toggle-row"><input type="checkbox" name="localLexical" ${config.localLexical ? 'checked' : ''}>本地字词检索</label>
        <small class="muted">开启后按相同字词匹配，无需密钥，不调用向量 API。近义词召回能力有限。</small>
        <label class="toggle-row"><input type="checkbox" name="enabled" ${config.enabled ? 'checked' : ''}>启用舞台向量召回</label>
        <small class="muted">对话模型使用「按相关度选取」时，仅在使用远程向量 API 时发送查询与当前角色可见的记忆。</small>` : ''}
      <small class="muted">同类型 API 节点共用连接配置。</small>`;
  }

  function answerText({ answer, question }) {
    if (answer.type === 'noul') return `成立概率 ${(answer.noul * 100).toFixed(1)}%`;
    if (answer.type === 'choice') return `选择 ${question.criteria[answer.choice]}`;
    if (answer.type === 'score') return `评分 ${Number(answer.score.toFixed(2))} / ${question.criteria.length - 1}`;
    return '模型未给出判断';
  }

  function resultText() {
    if (result?.type === 'rank') return result.text;
    if (result?.type === 'decision') return result.answers.map(row => `${row.label}　${answerText(row)}`).join('\n');
    if (result?.type === 'embeddings') return `${result.model} · ${result.dimensions} 维 · ${result.count} 条候选`;
    return '';
  }

  function resultMarkup() {
    if (job) return '<p class="muted" role="status">正在运行工作流…</p>';
    if (failure) return `<p class="danger-text" role="alert">${E(failure)}</p>`;
    if (result?.type === 'rank') {
      return `<ol class="memory-results">${result.matches.map(match => `
        <li><div>${E(match.text)}</div><small class="muted">相似度 ${match.score.toFixed(3)}</small></li>`).join('')}</ol>`;
    }
    if (result?.type === 'decision') {
      return `<small class="muted">${E(result.model)}</small><ol class="memory-results">${result.answers.map(row =>
        `<li><strong>${E(row.label)}</strong><div>${E(answerText(row))}</div></li>`).join('')}</ol>`;
    }
    return result?.type === 'embeddings' ? `<p>${E(resultText())}</p>` : '<p class="muted">点击「试运行」查看此节点的输出。</p>';
  }

  function inspect() {
    if (destroyed) return;
    const inspector = container.querySelector('.rf-inspector');
    const node = selected();
    const workflow = current();
    const edge = workflow.edges.find(item => item.id === selectedEdge);
    const labelOf = id => workflow.nodes.find(item => item.id === id)?.label || '';
    const stageOutput = kind === 'vector' ? read().stageOutput : read().stageDecision;
    const isStageOutput = stageOutput?.workflowId === workflow.id && stageOutput.nodeId === node?.id;
    const canUseOnStage = node?.type === 'preview' && workflow.edges.some(link =>
      link.target === node.id && workflow.nodes.some(item => item.id === link.source && item.type === (kind === 'vector' ? 'rank' : 'decision')));
    const destinations = node ? workflow.nodes.filter(item => !memoryConnectionError(workflow, node.id, item.id)) : [];
    const header = (title, subtitle) => `<div class="rf-inspector-head"><div><h3>${E(title)}</h3><small>${E(subtitle)}</small></div></div>`;
    if (edge) {
      inspector.innerHTML = `${header('节点连线', workflow.name)}
        <div class="rf-summary-box">${E(labelOf(edge.source))} → ${E(labelOf(edge.target))}</div>
        <div class="inline-actions">${actionButton('disconnect', `${I('close')}<span>断开连线</span>`, 'quiet danger-text rf-disconnect-btn')}</div>
        ${renderWorkflowEdgeNameForm(edge.id, edge.label)}`;
      return;
    }
    if (!node) {
      inspector.innerHTML = `${header(workflow.name, `${workflow.nodes.length} 个节点 · ${workflow.edges.length} 条连线`)}
        ${renderBadgeColorPickerHtml({ label: '画布默认标签色', value: workflow.defaultBadgeColor, scope: 'memory-canvas' })}
        <p class="muted">选择节点编辑参数，拖动端点连接节点。</p>`;
      return;
    }
    inspector.innerHTML = `${header(MEMORY_NODES[node.type].label, workflow.name)}
      <form data-memory-node-form class="settings-form">
        ${field('节点名称', 'label', node.label, { maxlength: 60, required: true })}
        ${renderBadgeColorPickerHtml({ value: node.badgeColor, scope: 'memory-node' })}
        ${fieldsFor(node)}
        <div class="inline-actions">
          <button type="submit" value="save" class="btn primary compact">保存节点</button>
          ${apiType(node.type) ? '<button type="submit" value="test" class="btn quiet compact">测试连接</button>' : ''}
          ${actionButton('delete-node', '删除节点', 'quiet danger-text')}
        </div>
        <output data-memory-status class="muted" aria-live="polite"></output>
      </form>
      ${destinations.length ? `<div class="memory-connect-row">
        ${select('连接到', 'target', '', [['', '选择节点'], ...destinations.map(item => [item.id, E(item.label)])])}
        ${actionButton('connect', '连接')}
      </div>` : ''}
      ${node.type === 'preview' ? `<section class="rf-summary-box">
        <div class="inline-actions">
          ${kind === 'decision' && (isStageOutput || canUseOnStage)
            ? actionButton('stage-output', isStageOutput ? '停用舞台决策' : '用于舞台决策')
            : isStageOutput ? '<span class="rf-binding-pill is-global">舞台召回</span>' : canUseOnStage ? actionButton('stage-output', '用于舞台召回') : ''}
          ${result && resultNodeId === node.id && !job ? actionButton('copy', '复制结果') : ''}
        </div>
        ${kind === 'decision' ? '<small>启用后，当前场景、上一句台词和本轮输入将发送至决策 API，结果仅供叙事参考。</small>' : ''}
        <div role="region" aria-label="运行结果" data-memory-result>${resultNodeId === node.id ? resultMarkup() : '<p class="muted">点击「试运行」查看此节点的输出。</p>'}</div>
      </section>` : ''}`;
  }

  async function testRun() {
    if (job) {
      cancelRun();
      inspect();
      updateRunButton();
      return;
    }
    if (savingNode) return;
    const output = usableOutput();
    if (!output) return toast('请添加结果预览节点', true);
    cancelRun();
    const run = new AbortController();
    job = run;
    resultNodeId = output.id;
    selectNode(output.id);
    updateRunButton();
    try {
      const value = await hooks.run(current(), output.id, run.signal, (id, status) => {
        if (run.signal.aborted) return;
        statuses.set(id, status);
        canvas?.setNodeStatus(id, status);
      });
      if (job === run) result = value;
    } catch (error) {
      if (job !== run) return;
      failure = error.message || '工作流运行失败';
      if (selectedId !== output.id) toast(failure, true);
      if (error.nodeId) {
        statuses.set(error.nodeId, 'error');
        canvas.setNodeStatus(error.nodeId, 'error');
      }
    } finally {
      if (job === run) {
        job = undefined;
        updateRunButton();
        if (selectedId === output.id) inspect();
      }
    }
  }

  function updateRunButton() {
    const button = container.querySelector('[data-memory-action="run"]');
    if (button) button.textContent = job ? '停止运行' : '试运行';
  }

  async function switchWorkflow(id) {
    if (id === current().id || savingNode || !workflows().some(item => item.id === id)) return;
    closePresets();
    cancelRun();
    if (await update(prefs => { prefs.activeWorkflowIds[kind] = id; }) && !destroyed) {
      workflowId = id;
      selectedId = '';
      selectedEdge = '';
    }
    draw();
  }

  async function editWorkflow(action) {
    const workflow = current();
    const title = { new: '新建工作流', rename: '重命名工作流', duplicate: '复制工作流' }[action];
    const name = await promptTextModal({
      title, label: '工作流名称', value: action === 'duplicate' ? `${workflow.name} 副本` : action === 'rename' ? workflow.name : '',
      placeholder: '输入工作流名称', confirmLabel: action === 'rename' ? '保存名称' : '创建'
    });
    if (!name || destroyed) return;
    if (action === 'rename') return editGraph(target => { target.name = name.slice(0, 60); });
    const next = action === 'new' ? createMemoryWorkflow(kind) : structuredClone(workflow);
    next.name = name.slice(0, 60);
    next.id = crypto.randomUUID();
    cancelRun();
    if (await update(prefs => { prefs.workflows.push(next); prefs.activeWorkflowIds[kind] = next.id; }) && !destroyed) {
      workflowId = next.id;
      selectedId = '';
      selectedEdge = '';
      draw();
    }
  }

  function deleteWorkflow() {
    const workflow = current();
    if (workflow.id === defaultId) return;
    confirmAction({
      title: '删除工作流', message: `确定删除「${workflow.name}」吗？`, confirmLabel: '删除',
      onConfirm: async () => {
        cancelRun();
        if (await update(prefs => {
          prefs.workflows = prefs.workflows.filter(item => item.id !== workflow.id);
          prefs.activeWorkflowIds[kind] = defaultId;
          if (prefs.stageDecision?.workflowId === workflow.id) prefs.stageDecision = null;
          if (prefs.stageOutput.workflowId === workflow.id) prefs.stageOutput = { workflowId: VECTOR_WORKFLOW_ID, nodeId: 'preview' };
        }) && !destroyed) {
          workflowId = defaultId;
          selectedId = '';
          selectedEdge = '';
          draw();
        }
      }
    });
  }

  async function assignStageOutput() {
    const workflow = current();
    const nodeId = selectedId;
    const decision = kind === 'decision';
    const key = decision ? 'stageDecision' : 'stageOutput';
    const currentBinding = read()[key];
    const remove = decision && currentBinding?.workflowId === workflow.id && currentBinding.nodeId === nodeId;
    if (!remove) {
      try { compileMemoryWorkflow(workflow, nodeId, { stage: decision ? 'decision' : true }); }
      catch (error) { return toast(error.message, true); }
    }
    if (await update(prefs => { prefs[key] = remove ? null : { workflowId: workflow.id, nodeId }; }) && !destroyed) {
      toast(remove ? '已停用舞台决策' : decision ? '已设为舞台决策流程' : '已设为舞台召回流程');
      inspect();
    }
  }

  async function savePreset() {
    const workflow = current();
    closePresets();
    const name = await promptTextModal({
      title: '保存工作流预设', label: '预设名称', value: `${workflow.name} 预设`, confirmLabel: '保存预设'
    });
    if (!name || destroyed) return;
    const ok = await update(prefs => {
      const source = prefs.workflows.find(item => item.id === workflow.id);
      if (!source) return false;
      prefs.presets.unshift(createMemoryPreset(source, name.slice(0, 60)));
    });
    if (ok && !destroyed) toast('已保存工作流预设');
  }

  async function applyPreset(id) {
    if (!presets().some(preset => preset.id === id)) return;
    const target = current().id;
    closePresets();
    cancelRun();
    if (await update(prefs => applyMemoryPreset(prefs, target, id)) && !destroyed) {
      selectedId = '';
      selectedEdge = '';
      draw();
      toast('已应用工作流预设');
    }
  }

  async function deletePreset(id) {
    const ok = await update(prefs => {
      prefs.presets = prefs.presets.filter(preset => preset.kind !== kind || preset.id !== id);
    });
    if (ok && !destroyed) {
      renderPresets();
      toast('已删除工作流预设');
    }
  }

  function applyColor(scope, raw) {
    const color = sanitizeHexColor(raw);
    const node = selected();
    if (scope === 'memory-canvas') return editGraph(workflow => { workflow.defaultBadgeColor = color; });
    if (!node) return;
    const row = container.querySelector('[data-memory-node-form] .rf-color-picker-row');
    if (!row) return;
    const wrapper = row.closest('.field');
    wrapper.outerHTML = renderBadgeColorPickerHtml({ value: color, scope: 'memory-node' });
    const form = container.querySelector('[data-memory-node-form]');
    form.dataset.badgeColor = color;
    canvas.updateNodeBadgeColor(node.id, color);
  }

  async function submitNode(event) {
    const form = event.target;
    if (form.matches('[data-workflow-edge-name]')) {
      event.preventDefault();
      event.stopPropagation();
      if (savingNode || form.dataset.edgeId !== selectedEdge) return;
      const id = selectedEdge;
      const label = normalizeWorkflowEdgeLabel(form.elements.edgeLabel.value);
      await editGraph(workflow => {
        const edge = workflow.edges.find(item => item.id === id);
        if (!edge) return;
        if (label) edge.label = label;
        else delete edge.label;
      });
      container.querySelector('.rf-canvas-shell')?.focus({ preventScroll: true });
      return;
    }
    if (!form.matches('[data-memory-node-form]')) return;
    event.preventDefault();
    event.stopPropagation();
    if (savingNode) return;
    const node = selected();
    if (!node) return;
    const status = form.querySelector('output');
    const formData = new FormData(form);
    const service = apiType(node.type);
    const config = service && {
      baseUrl: formData.get('baseUrl').trim(), model: formData.get('model').trim(),
      apiKey: formData.get('apiKey').trim(), timeoutSeconds: Number(formData.get('timeoutSeconds')),
      ...(service === 'vector' && { enabled: formData.has('enabled'), localLexical: formData.has('localLexical') })
    };
    const buttons = [...form.querySelectorAll('[type=submit]')];
    savingNode = true;
    buttons.forEach(button => { button.disabled = true; });
    const testing = event.submitter?.value === 'test';
    try {
      if (testing) {
        status.textContent = '正在测试连接…';
        status.textContent = await hooks.testConnection(service, config, listeners.signal);
        return;
      }
      const label = formData.get('label').trim();
      if (!label) throw new Error('请填写节点名称');
      if (service) hooks.validateConnection(config);
      const data = { ...node.data };
      for (const name of ['text', 'kind', 'instructions', 'options']) {
        if (formData.has(name)) data[name] = formData.get(name).trim();
      }
      if (formData.has('topK')) data.topK = Number(formData.get('topK'));
      const badgeColor = form.dataset.badgeColor ?? node.badgeColor;
      const id = current().id;
      cancelRun();
      const ok = await update(prefs => {
        const active = prefs.workflows.find(workflow => workflow.id === id);
        const target = active?.nodes.find(item => item.id === node.id);
        if (target) Object.assign(target, { label, data, badgeColor });
        if (service) {
          const { apiKey, ...publicConfig } = config;
          Object.assign(prefs[service], publicConfig);
        }
      }, service && { service, key: config.apiKey });
      if (ok && !destroyed) {
        draw();
        const nextStatus = container.querySelector('[data-memory-status]');
        if (selectedId === node.id && nextStatus) nextStatus.textContent = '已保存';
      }
    } catch (error) {
      if (!destroyed) status.textContent = error.message || '操作失败';
    } finally {
      savingNode = false;
      buttons.forEach(button => { button.disabled = false; });
    }
  }

  function onClick(event) {
    const swatch = event.target.closest('[data-pick-badge-color]');
    if (swatch) return applyColor(swatch.dataset.colorScope, swatch.dataset.pickBadgeColor);
    const button = event.target.closest('[data-memory-action]');
    const action = button?.dataset.memoryAction;
    if (!action || action !== 'run' && savingNode) return;
    if (['new', 'rename', 'duplicate'].includes(action)) return editWorkflow(action);
    if (action === 'delete') return deleteWorkflow();
    if (action === 'run') return testRun();
    if (action === 'toggle-presets') {
      presetMenuOpen = !presetMenuOpen;
      return renderPresets();
    }
    if (action === 'save-preset') return savePreset();
    if (action === 'apply-preset') return applyPreset(button.dataset.presetId);
    if (action === 'delete-preset') return deletePreset(button.dataset.presetId);
    if (action === 'stage-output') return assignStageOutput();
    if (action === 'copy') return copySnippetText(resultText());
    if (action === 'disconnect') return disconnect(selectedEdge);
    if (action === 'connect') {
      const target = container.querySelector('.memory-connect-row select').value;
      if (target) return connect(selectedId, target);
    }
    if (action === 'delete-node') return deleteNode(selectedId);
  }

  function onChange({ target }) {
    if (target.matches('[data-memory-workflow]')) return switchWorkflow(target.value);
    if (target.dataset.badgeColorInput) return applyColor(target.dataset.badgeColorInput, target.value);
    if (target.name === 'kind' && target.form?.matches('[data-memory-node-form]')) {
      target.form.querySelector('[data-memory-options]').hidden = target.value === 'noul';
    }
  }

  const listeners = new AbortController();
  container.addEventListener('click', onClick, { signal: listeners.signal });
  container.addEventListener('change', onChange, { signal: listeners.signal });
  container.addEventListener('submit', submitNode, { signal: listeners.signal });
  document.addEventListener('click', event => {
    if (!event.target.closest('.memory-workflow-studio .rf-preset-wrap')) closePresets();
  }, { signal: listeners.signal });
  container.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !presetMenuOpen) return;
    closePresets();
    container.querySelector('[data-memory-action="toggle-presets"]').focus();
  }, { signal: listeners.signal });
  draw();
  return {
    destroy() {
      destroyed = true;
      listeners.abort();
      cancelRun();
      canvas.destroy();
    }
  };
}
