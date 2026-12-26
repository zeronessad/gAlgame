import { icon as I } from './icons.js';
import { E, button, pageTitle } from './ui-elements.js';
import { fontChoices } from './fonts.js';
import { motionEnabled } from './motion.js';

export function presetButtons(theme, presets) {
  return presets.map((t, i) => `
    <button type="button" class="preset-dot ${theme.name === t.name ? 'selected' : ''}" data-action="preset" data-index="${i}" style="--swatch:${t.dark ? '#181a22' : t.accent};${t.dark ? 'border-color:#3186ff' : ''}" aria-label="${E(t.name)}" title="${E(t.name)}">
      ${theme.name === t.name ? I('check') : t.dark ? I('moon') : ''}
    </button>
  `).join('');
}

function themeEditor(theme, presets, customFont) {
  return `
    <div class="theme-editor">
      <div class="section-label">主题预设 <span>${E(theme.name)}</span></div>
      <div class="preset-dots">${presetButtons(theme, presets)}</div>
      <div class="color-grid">
        ${[['accent', '强调色'], ['ground', '工作台'], ['surface', '表面'], ['ink', '正文'], ['dialogue', '对话框'], ['dialogueInk', '台词']]
          .map(([k, label]) => `
            <label class="color-field">
              <span>${label}</span>
              <span class="color-input">
                <input type="color" value="${E(theme[k])}" data-theme="${k}" aria-label="${label}" />
                <code>${E(theme[k])}</code>
              </span>
            </label>
          `).join('')}
      </div>
      ${[
        ['opacity', '对话框不透明度', 0, 100, '%'],
        ['radius', '对话框圆角', 0, 36, 'px'],
        ['fontSize', '台词字号', 14, 28, 'px'],
        ['textSpeed', '打字间隔', 0, 80, 'ms']
      ].map(([k, name, min, max, unit]) => `
        <label class="theme-range">
          <span>${name}<output id="theme-${k}">${theme[k]} ${unit}</output></span>
          <input type="range" aria-label="${name}" min="${min}" max="${max}" value="${theme[k]}" data-theme="${k}" data-unit="${unit}" />
        </label>
      `).join('')}
      <div class="theme-font-controls">
        <label class="field">
          <span>字体</span>
          <select data-font-setting="family">
            ${[...fontChoices, ...(customFont ? [['custom', customFont.name]] : [])].map(([value, label]) =>
              `<option value="${value}" ${theme.fontFamily === value ? 'selected' : ''}>${E(label)}</option>`).join('')}
          </select>
        </label>
          <label class="field">
            <span>应用范围</span>
            <select data-font-setting="scope">
              <option value="all" ${theme.fontScope === 'all' ? 'selected' : ''}>界面与台词</option>
              <option value="dialogue" ${theme.fontScope === 'dialogue' ? 'selected' : ''}>仅台词</option>
            </select>
          </label>
        <div class="inline-actions">
          ${button('import-font', customFont ? '替换自定义字体' : '导入字体', 'upload', 'quiet compact')}
          ${customFont ? button('remove-font', '移除自定义字体', 'trash', 'text-btn') : ''}
        </div>
      </div>
      <div class="inline-actions">
        ${button('export-theme', '导出主题', 'download', 'quiet compact')}
        ${button('import-theme', '导入', 'upload', 'quiet compact')}
        ${button('reset-theme', '重置默认', null, 'text-btn')}
      </div>
    </div>
  `;
}

const THEME_PREVIEW_LINE = '窗外的雨渐渐停了。';
export function themeView(theme, presets, customFont) {
  return `
    ${pageTitle('外观与主题', '')}
    <div class="theme-page">
      <section class="panel theme-page-editor" aria-label="自定义主题" tabindex="0">${themeEditor(theme, presets, customFont)}</section>
      <section class="theme-preview" aria-labelledby="theme-preview-title">
        <div class="theme-preview-header">
          <h2 id="theme-preview-title">实时预览</h2>
        </div>
        <div class="theme-preview-scene">
          <div class="dialogue-box">
            <div class="speaker-row">
              <span class="speaker-name"><span class="speaker-dot" aria-hidden="true"></span>发言者</span>
            </div>
            <p id="theme-preview-line">${THEME_PREVIEW_LINE}</p>
          </div>
        </div>
      </section>
    </div>
  `;
}

let themePreviewFrame = 0;
export function previewThemeTyping(root, theme) {
  cancelAnimationFrame(themePreviewFrame);
  const line = root.querySelector('#theme-preview-line');
  const delay = Number(theme.textSpeed);
  if (!line) return;
  const sample = Array.from(THEME_PREVIEW_LINE);
  if (!delay || !motionEnabled()) {
    line.textContent = sample.join('');
    return;
  }
  line.textContent = sample[0];
  const started = performance.now();
  let shown = 1;
  const tick = now => {
    if (!line.isConnected) return;
    const count = Math.min(sample.length, 1 + Math.floor((now - started) / delay));
    if (count !== shown) {
      line.textContent = sample.slice(0, count).join('');
      shown = count;
    }
    if (count < sample.length) themePreviewFrame = requestAnimationFrame(tick);
  };
  themePreviewFrame = requestAnimationFrame(tick);
}

