import { E } from './ui-elements.js';
import { poseControls } from './live-parameters.js';
import { normalizeLiveBinding, liveCue } from './live-bindings.js';
import { createLivePlayers } from './live-stage.js';

export const liveCardPanel = `
  <details class="tavern-fields-fold" data-live-card>
    <summary>Live2D 立绘与差分</summary>
    <div class="tavern-fields-inner">
      <label class="field"><span>动态模型</span><select data-live-model></select></label>
      <small data-live-hint></small>
      <div class="live-settings" hidden>
        <div class="live-fields">
          <div class="field-grid">
            <label class="field"><span>待机动作</span><select data-idle></select></label>
            <label class="field"><span>默认表情</span><select data-face></select></label>
          </div>
          <label class="field"><span>编辑差分</span><select data-rule></select></label>
          <button type="button" class="btn quiet compact" data-pose-add hidden>＋ 新建参数表情</button>
          <div data-rule-fields hidden>
            <label class="field"><span>差分名称</span><input data-cue-name maxlength="40"></label>
            <label class="field"><span>触发标签</span><input data-cue-tags maxlength="400" placeholder="如 开心、喜悦、微笑"></label>
            <label class="field"><span>对应原作差分</span><select data-cue-source></select></label>
            <label class="check-row"><input type="checkbox" data-cue-enabled>启用此差分</label>
            <div class="live-pose" hidden></div>
          </div>
        </div>
        <div class="live-preview-wrap">
          <div class="live-preview"></div>
          <small data-live-status role="status"></small>
        </div>
      </div>
    </div>
  </details>`;

// No form names. Changes stay in the open card's draft until 保存角色.
const drafts = new WeakMap();
export const readLiveCard = form => normalizeLiveBinding(drafts.get(form)?.());
export function initLiveCard(form, character, assets, readModel, assigned) {
  const panel = form.querySelector('[data-live-card]');
  if (!panel) return;
  const el = s => panel.querySelector(s), model = el('[data-live-model]'), selector = el('[data-rule]');
  const idle = el('[data-idle]'), face = el('[data-face]'), name = el('[data-cue-name]'), tags = el('[data-cue-tags]');
  const source = el('[data-cue-source]'), enabled = el('[data-cue-enabled]'), hint = el('[data-live-hint]');
  const status = el('[data-live-status]'), host = el('.live-preview');
  const profiles = new Map();
  for (const a of assets) if (a.live2d?.id) profiles.set(a.live2d.id,a.live2d);
  if (character.live2d) profiles.set(character.live2d.id,character.live2d);
  const working = new Map();
  const players = createLivePlayers(readModel, e => { status.textContent = e.message; });
  let current, rule, sequence = 0;
  drafts.set(form, () => current);
  model.replaceChildren(new Option('沿用普通立绘',''), ...[...profiles.values()].map(a => new Option(a.name,a.id)));
  model.value = assigned?.id || character.live2d?.id || '';
  const option = r => new Option(r.name + (r.name === r.label ? '' : ' · ' + r.label), r.index);
  function preview() {
    if (!current || !panel.open) { players.clear(); return; }
    const expression = rule?.kind === 'expression' ? rule.index : +face.value;
    const motion = rule?.kind === 'action' ? rule.index : +idle.value;
    status.textContent = rule ? '预览 · ' + rule.name : '待机预览';
    players.sync([{key:'preview',host,cue:{...liveCue(current,motion,expression),idle:+idle.value,event:++sequence,preview:true}}]);
  }
  function showRule() {
    rule = current?.rules.find(r => r.index === +selector.value);
    el('[data-rule-fields]').hidden = !rule;
    if (rule) {
      name.value = rule.name;
      tags.value = rule.tags.join('、');
      enabled.checked = rule.enabled;
      const list = rule.kind === 'action' ? character.actions : character.expressions;
      source.replaceChildren(new Option('自动匹配名称和标签',''),
        ...(list || []).map(v => new Option(v.name,v.id)));
      source.value = rule.sourceId;
      if (source.selectedIndex < 0) source.value = '';
      const grid = el('.live-pose');
      grid.hidden = !rule.pose;
      if (rule.pose) {
        grid.innerHTML = poseControls(current.controls).map(c =>
          `<label class="field"><span>${E(c.title)}</span><input type="range" min="-100" max="100" step="1" data-axis="${c.id}" value="${Math.round((rule.pose[c.id] || 0)*100)}"></label>`
        ).join('') + '<button type="button" class="btn quiet compact" data-pose-delete>删除参数表情</button>';
        grid.oninput = event => {
          const id = event.target.dataset.axis;
          if (!id) return;
          rule.pose[id] = Number(event.target.value) / 100;
          preview();
        };
        el('[data-pose-delete]').onclick = () => {
          current.rules = current.rules.filter(r => r !== rule);
          selectModel();
        };
      }
    }
    preview();
  }
  function defaults() {
    for (const [kind,select,prop] of [['action',idle,'idle'],['expression',face,'face']]) {
      const list = current.rules.filter(r => r.kind === kind && r.enabled);
      select.replaceChildren(new Option(kind === 'action' ? '自然待机' : '自然表情',-1), ...list.map(option));
      select.value = current[prop];
      if (select.selectedIndex < 0) select.value = current[prop] = -1;
    }
  }
  function selectModel() {
    if (!working.has(model.value)) working.set(model.value,normalizeLiveBinding(profiles.get(model.value)));
    current = working.get(model.value);
    el('.live-settings').hidden = !current;
    if (!current) {
      hint.textContent = '在素材库导入动态立绘后，可为角色选择模型。';
      players.clear();
      return;
    }
    defaults();
    el('[data-pose-add]').hidden = !current.controls.length || current.rules.filter(r=>r.pose).length >= 64;
    const groups = [];
    for (const [kind,label] of [['expression','表情'],['action','动作']]) {
      const group = document.createElement('optgroup');
      group.label = label;
      for (const r of current.rules) if (r.kind === kind) {
        const item = option(r);
        if (r.pose || r.gesture) item.textContent += ' · 参数';
        group.append(item);
      }
      if (group.children.length) groups.push(group);
    }
    selector.replaceChildren(new Option('待机预览',-1),...groups);
    const count = current.rules.filter(r => r.kind === 'expression').length;
    hint.textContent = current.rules.length
      ? count + ' 个表情 · ' + (current.rules.length-count) + ' 个动作。AI 按名称和标签调用，原作优先使用指定差分。'
      : '此模型没有内置表情或动作，将使用自然待机。';
    showRule();
  }
  el('[data-pose-add]').onclick = () => {
    let index=4300;
    while (current.rules.some(r=>r.index === index)) index++;
    const label='自定义表情 ' + (index-4299);
    current.rules.push({index,label,kind:'expression',name:label,tags:[],pose:{},sourceId:'',enabled:true});
    selectModel();
    selector.value = index;
    showRule();
    name.select();
  };
  model.onchange = selectModel;
  selector.onchange = showRule;
  idle.onchange = face.onchange = () => {
    current.idle = +idle.value;
    current.face = +face.value;
    selector.value = '-1';
    showRule();
  };
  name.oninput = () => { rule.name = name.value.trim() || rule.label; };
  name.onchange = () => {
    selector.selectedOptions[0].textContent = option(rule).textContent + (rule.pose || rule.gesture ? ' · 参数' : '');
    defaults();
  };
  tags.oninput = () => { rule.tags = tags.value.split(/[,，、；;]/).map(t=>t.trim()).filter(Boolean); };
  enabled.onchange = () => { rule.enabled = enabled.checked; defaults(); };
  source.onchange = () => {
    if (source.value) for (const r of current.rules) if (r.kind === rule.kind && r.sourceId === source.value) r.sourceId = '';
    rule.sourceId = source.value;
  };
  panel.ontoggle = preview;
  const modal = form.closest('dialog');
  const observer = new MutationObserver(() => { if (!form.isConnected) dispose(); });
  function dispose(event) {
    if (event && modal.open && form.isConnected) return;
    observer.disconnect();
    modal.removeEventListener('close',dispose);
    panel.ontoggle = null;
    players.clear();
  }
  observer.observe(modal,{childList:true});
  modal.addEventListener('close',dispose);
  selectModel();
  if (assigned) {
    panel.open = true;
    requestAnimationFrame(() => panel.scrollIntoView({block:'start'}));
  }
}

export function liveAssetTargets(items, index) {
  if (!items.length) return '<small>请先在角色库创建角色。</small>';
  return `<div class="live-bind-target">
    <label class="field"><span>分配模型与全部差分</span>
      <select data-live-target>${items.map(t=>`<option value="${t.scope}:${t.index}">${E(t.character.name)} · ${t.scope === 'story' ? '当前舞台' : '角色库'}</option>`).join('')}</select>
    </label>
    <button class="btn primary" type="button" data-action="assign-live" data-index="${index}">分配差分</button>
  </div>`;
}
