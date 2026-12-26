import { icon as I } from './icons.js';

const E = v => String(v ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));

const button = (action, label, icon, cls = '', extra = '') =>
  `<button type="button" class="btn ${cls}" data-action="${action}" ${extra}>${icon ? I(icon) : ''}<span>${label}</span></button>`;

const iconButton = (action, label, icon, extra = '', cls = '') =>
  `<button type="button" class="icon-btn ${cls}" data-action="${action}" aria-label="${label}" title="${label}" ${extra}>${I(icon)}</button>`;

const field = (label, name, value, opts = {}) => {
  const isPwd = opts.type === 'password';
  const inputHtml = opts.textarea
    ? `<textarea name="${name}" rows="${opts.rows || 3}" ${opts.required ? 'required' : ''} ${opts.maxlength ? `maxlength="${opts.maxlength}"` : ''} ${opts.placeholder ? `placeholder="${E(opts.placeholder)}"` : ''}>${E(value)}</textarea>`
    : `<input name="${name}" type="${opts.type || 'text'}" value="${E(value)}" ${opts.required ? 'required' : ''} ${opts.min != null ? `min="${opts.min}"` : ''} ${opts.max != null ? `max="${opts.max}"` : ''} ${opts.step ? `step="${opts.step}"` : ''} ${opts.maxlength ? `maxlength="${opts.maxlength}"` : ''} ${opts.placeholder ? `placeholder="${E(opts.placeholder)}"` : ''} autocomplete="off" />`;
  const control = ['model','memoryModel','llmOverrideModel'].includes(name)
    ? `<model-picker>${inputHtml}</model-picker>` : inputHtml;
  return `<label class="field ${opts.full ? 'full' : ''}"><span>${label}</span>${isPwd ? `<div class="password-wrap">${inputHtml}<button type="button" class="password-toggle" data-action="toggle-secret" aria-label="显示或隐藏密钥">${I('eye')}</button></div>` : control}${opts.hint ? `<small>${opts.hint}</small>` : ''}</label>`;
};

const select = (label, name, value, options) =>
  `<label class="field"><span>${label}</span><select name="${name}">${options.map(([v, t]) => `<option value="${E(v)}" ${value === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>`;

function filePicker({ name, label = '选择文件', accept = '', multiple = false, directory = false, description = '' }) {
  const statusId = `file-status-${name}`;
  const describedBy = [description, statusId].filter(Boolean).join(' ');
  return `<div class="file-picker">
    <label class="file-picker-control">
      <input class="file-picker-input" type="file" name="${E(name)}" ${accept ? `accept="${E(accept)}"` : ''}
        ${multiple || directory ? 'multiple' : ''} ${directory ? 'webkitdirectory' : ''} aria-describedby="${E(describedBy)}">
      <span class="btn quiet file-picker-button">${I(directory ? 'folder' : 'upload')}<span>${E(label)}</span></span>
    </label>
    <span id="${E(statusId)}" class="file-picker-status" role="status">${directory ? '未选择目录' : '未选择文件'}</span>
  </div>`;
}

function updateFilePickerStatus(input) {
  const status = input.closest('.file-picker')?.querySelector('.file-picker-status');
  if (!status) return;
  const { files } = input;
  const directory = input.hasAttribute('webkitdirectory');
  if (!files.length) {
    status.textContent = directory ? '未选择目录' : '未选择文件';
    status.removeAttribute('title');
    return;
  }
  const name = directory ? files[0].webkitRelativePath.split('/')[0] : files[0].name;
  status.textContent = directory
    ? (name ? `${name} · ${files.length} 个文件` : `${files.length} 个文件`)
    : files.length === 1 ? name : `已选择 ${files.length} 个文件`;
  status.title = status.textContent;
}

const empty = (title, desc, icon = 'folder') =>
  `<div class="empty-state">${I(icon)}<h3>${title}</h3><p>${desc}</p></div>`;

function pageTitle(title, desc, actions = '') {
  return `<div class="page-heading"><div><h1>${title}</h1>${desc ? `<p>${desc}</p>` : ''}</div><div class="heading-actions">${actions}</div></div>`;
}

export { E, button, iconButton, field, select, filePicker, updateFilePickerStatus, empty, pageTitle };
