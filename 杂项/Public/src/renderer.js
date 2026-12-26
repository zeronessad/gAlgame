import { storyFlagLabel, uid } from './engine.js';
import { renderAuthoredDialogue } from './dialogue-settings.js';

export const DEFAULT_RENDER_SETTINGS = {
  enabled: true,
  allowScripts: true,
  builtinHud: false
};

function escapeHtml(v) {
  return String(v ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

/**
 * Expand SillyTavern & gAlgame macros ({{user}}, {{char}}, {{scene}}, {{flag:x}}, etc.).
 */
export function replaceMacros(text, state = null) {
  if (typeof text !== 'string' || !text) return '';
  if (!state) return text;
  const user = state.story?.player?.name || '旅人';
  const char = state.story?.line?.speaker || state.characters?.[0]?.name || '角色';
  const scene = state.story?.scene || '';
  const chapter = state.story?.chapter || '';
  const mood = state.story?.line?.mood || '';
  const turn = String((state.story?.turn ?? 0) + 1);
  const flags = state.story?.flags || {};

  return text
    .replace(/\{\{user\}\}/gi, user)
    .replace(/\{\{char\}\}/gi, char)
    .replace(/\{\{scene\}\}/gi, scene)
    .replace(/\{\{chapter\}\}/gi, chapter)
    .replace(/\{\{mood\}\}/gi, mood)
    .replace(/\{\{turn\}\}/gi, turn)
    .replace(/\{\{flag:([\p{L}][\p{L}\p{N}_\-·]{0,63})\}\}/gu, (_, k) => (Object.hasOwn(flags, k) ? String(flags[k]) : '0'));
}

/**
 * Parse a SillyTavern regex string ("/pattern/flags" or raw pattern).
 */
export function compileRegex(pattern) {
  if (typeof pattern !== 'string' || !pattern.trim()) return null;
  const trimmed = pattern.trim();
  const slashMatch = trimmed.match(/^\/([\s\S]+)\/([gimsuy]*)$/);
  try {
    if (slashMatch) {
      const flags = slashMatch[2].includes('g') ? slashMatch[2] : `${slashMatch[2]}g`;
      return new RegExp(slashMatch[1], flags);
    }
    return new RegExp(trimmed, 'g');
  } catch {
    return null;
  }
}

/**
 * Apply SillyTavern-compatible regex_scripts in order.
 * @param {string} text
 * @param {Array} scripts
 * @param {{ placement?: 1|2, mode?: 'display'|'prompt', state?: object }} opts
 */
export function applyRegexScripts(text, scripts = [], { placement = 2, mode = 'display', state = null } = {}) {
  let out = String(text ?? '');
  if (!Array.isArray(scripts) || !scripts.length) return out;

  for (const script of scripts) {
    if (!script || script.disabled) continue;
    const placements = Array.isArray(script.placement) ? script.placement : [2];
    if (!placements.includes(placement)) continue;
    if (mode === 'display' && script.promptOnly && !script.markdownOnly) continue;
    if (mode === 'prompt' && script.markdownOnly && !script.promptOnly) continue;

    const actor = state?.characters?.find(character => character.name === state.story?.line?.speaker);
    const render = value => renderAuthoredDialogue(value, state, actor);
    const regex = compileRegex(render(script.findRegex));
    if (!regex) continue;

    const replacement = render(String(script.replaceString ?? ''));
    const trims = Array.isArray(script.trimStrings) ? script.trimStrings.map(render).filter(Boolean) : [];

    try {
      out = out.replace(regex, (...args) => {
        const fullMatch = args[0];
        const groups = args.slice(1, -2);
        let replaced = replacement
          .replace(/\{\{match\}\}/gi, fullMatch)
          .replace(/\$(\d+)/g, (_, idx) => {
            const g = groups[Number(idx) - 1];
            return g !== undefined ? g : '';
          });
        for (const t of trims) {
          replaced = replaced.split(t).join('');
        }
        return replaced;
      });
    } catch {
      // Isolate faulty user regex without breaking rendering
    }
  }
  return out;
}

/**
 * Extract Tavo / TavernHelper / JS-Slash-Runner HTML widget blocks so they can be
 * mounted inside isolated sandboxed iframes without leaking styles or scripts.
 */
export function extractFrontendWidgets(text) {
  const widgets = [];
  let cleanText = String(text ?? '');

  const pushWidget = (kind, html) => {
    const trimmed = String(html || '').trim();
    if (!trimmed) return '';
    widgets.push({ id: `w_${widgets.length + 1}`, kind, html: trimmed });
    return '';
  };

  // 1. Explicit interactive widget tags (<vn-card>, <widget>, <hud>, plus compatibility alias)
  cleanText = cleanText.replace(/<(vn-card|tavo-card|widget|hud)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_, tag, inner) => {
    return pushWidget(tag.toLowerCase(), inner);
  });

  // 2. Fenced ```html ... ``` code blocks
  cleanText = cleanText.replace(/```(?:html|htm)\s*\n([\s\S]*?)```/gi, (_, code) => {
    return pushWidget('html-block', code);
  });

  // 3. Full HTML documents (<!DOCTYPE html>...</html> or <html>...</html>)
  cleanText = cleanText.replace(/(?:<!DOCTYPE\s+html[^>]*>\s*)?<html\b[^>]*>[\s\S]*?<\/html>/gi, (doc) => {
    return pushWidget('html-doc', doc);
  });

  // 4. Bare <status>...</status> if not already transformed by a custom regex script
  cleanText = cleanText.replace(/<status\b[^>]*>([\s\S]*?)<\/status>/gi, (_, inner) => {
    const safeLines = escapeHtml(inner.trim());
    const html = `<div style="font-family:system-ui,sans-serif;padding:12px 14px;border-radius:14px;background:var(--vn-surface);border:1px solid var(--vn-border);color:var(--vn-ink)"><div style="font-size:11.5px;font-weight:600;color:var(--vn-accent);margin-bottom:6px;letter-spacing:.05em">状态栏</div><div style="font-size:13px;line-height:1.65;white-space:pre-wrap">${safeLines}</div></div>`;
    return pushWidget('status', html);
  });

  // 5. Styled HTML card blocks produced by Tavern regex scripts (<style>...</style> followed by HTML container)
  cleanText = cleanText.replace(/<style\b[^>]*>[\s\S]*?<\/style>\s*<(div|section|article|table)\b[^>]*>[\s\S]*?<\/\1>/gi, (block) => {
    return pushWidget('styled-card', block);
  });

  return {
    cleanText: cleanText.replace(/\n{3,}/g, '\n\n').trim(),
    widgets
  };
}

const ALLOWED_TAGS = new Set([
  'b', 'strong', 'i', 'em', 'u', 's', 'del', 'mark', 'code', 'pre', 'blockquote',
  'br', 'hr', 'p', 'div', 'span', 'small', 'sub', 'sup',
  'details', 'summary', 'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'progress'
]);

const SAFE_STYLE_PROPS = new Set([
  'color', 'background', 'background-color', 'font-weight', 'font-style', 'font-size',
  'text-align', 'letter-spacing', 'padding', 'margin', 'border', 'border-radius',
  'display', 'gap', 'align-items', 'justify-content', 'opacity', 'width', 'max-width'
]);

function sanitizeStyle(styleStr) {
  return String(styleStr || '')
    .split(';')
    .map(decl => {
      const idx = decl.indexOf(':');
      if (idx < 0) return '';
      const prop = decl.slice(0, idx).trim().toLowerCase();
      const val = decl.slice(idx + 1).trim();
      if (!SAFE_STYLE_PROPS.has(prop)) return '';
      if (/expression|url\s*\(|javascript:|import/i.test(val)) return '';
      return `${prop}:${val}`;
    })
    .filter(Boolean)
    .join(';');
}

/**
 * Sanitize inline HTML tags in dialogue text so only safe formatting elements survive.
 */
export function sanitizeInlineHtml(raw) {
  let text = String(raw ?? '');
  // Strip dangerous container tags with their content completely
  text = text.replace(/<(script|style|iframe|object|embed|form|link|meta)\b[^>]*>[\s\S]*?<\/\1>/gi, '');
  text = text.replace(/<(script|style|iframe|object|embed|form|link|meta)\b[^>]*\/?>/gi, '');

  // Tokenize HTML tags vs plain text
  return text.replace(/<\/?([a-zA-Z][\w-]*)([^>]*)>/g, (full, tagName, attrs) => {
    const tag = tagName.toLowerCase();
    if (!ALLOWED_TAGS.has(tag)) return escapeHtml(full);
    if (full.startsWith('</')) return `</${tag}>`;

    const safeAttrs = [];
    const attrRe = /([a-zA-Z][\w-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g;
    let m;
    while ((m = attrRe.exec(attrs))) {
      const name = m[1].toLowerCase();
      const val = m[2] ?? m[3] ?? m[4] ?? '';
      if (name.startsWith('on')) continue;
      if (name === 'class') {
        const cleanCls = val.replace(/[^a-zA-Z0-9_\-\s]/g, '').trim();
        if (cleanCls) safeAttrs.push(`class="${cleanCls}"`);
      } else if (name === 'style') {
        const cleanStyle = sanitizeStyle(val);
        if (cleanStyle) safeAttrs.push(`style="${escapeHtml(cleanStyle)}"`);
      } else if (tag === 'progress' && (name === 'value' || name === 'max')) {
        const n = Number(val);
        if (Number.isFinite(n)) safeAttrs.push(`${name}="${n}"`);
      } else if (tag === 'details' && name === 'open') {
        safeAttrs.push('open');
      }
    }
    const selfClose = tag === 'br' || tag === 'hr' ? ' /' : '';
    return `<${tag}${safeAttrs.length ? ' ' + safeAttrs.join(' ') : ''}${selfClose}>`;
  });
}

/**
 * Render safe Markdown + whitelisted inline HTML for dialogue display.
 */
export function renderRichDialogueHtml(raw) {
  const hasHtml = /<[a-zA-Z][\w-]*[\s>]/.test(raw);
  // Protect whitelisted HTML blocks while applying lightweight markdown to plain segments
  let html = hasHtml ? sanitizeInlineHtml(raw) : escapeHtml(raw);

  // Convert bare <think> / <thought> if user hasn't enabled the regex template
  html = html.replace(/&lt;(?:think|thought)&gt;([\s\S]*?)&lt;\/(?:think|thought)&gt;/gi,
    '<details class="vn-thought"><summary>内心独白 · 点击展开</summary><div class="vn-thought-body">$1</div></details>');

  // Lightweight inline Markdown (only outside HTML tag brackets)
  const parts = html.split(/(<[^>]+>)/g);
  for (let i = 0; i < parts.length; i += 2) {
    let seg = parts[i];
    if (!seg) continue;
    seg = seg
      .replace(/\*\*([^\n*]+?)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^\w*])\*([^\n*]+?)\*(?!\*)/g, '$1<em>$2</em>')
      .replace(/`([^`\n]+?)`/g, '<code>$1</code>')
      .replace(/^&gt;\s?(.+)$/gm, '<blockquote>$1</blockquote>');
    parts[i] = seg;
  }
  return parts.join('').replace(/\n/g, '<br />');
}

/**
 * Full Tavo-style display rendering pipeline for a single dialogue turn.
 */
export function processTurnForDisplay(rawText, { state, scripts = [], renderSettings = DEFAULT_RENDER_SETTINGS } = {}) {
  const expanded = replaceMacros(String(rawText ?? ''), state);
  if (!renderSettings?.enabled) {
    return {
      plainText: expanded,
      dialogueHtml: escapeHtml(expanded).replace(/\n/g, '<br />'),
      widgets: [],
      hasRichFormatting: false
    };
  }

  const afterRegex = applyRegexScripts(expanded, scripts, { placement: 2, mode: 'display', state });
  const { cleanText, widgets } = extractFrontendWidgets(afterRegex);
  const dialogueHtml = renderRichDialogueHtml(cleanText);
  const hasRichFormatting = widgets.length > 0 || /<(?:strong|em|code|blockquote|details|span|div|progress|table)\b/i.test(dialogueHtml);

  return {
    plainText: cleanText || expanded,
    dialogueHtml,
    widgets,
    hasRichFormatting
  };
}

/**
 * Build a sandboxed iframe srcdoc with Tavo / TavernHelper bridge API & live theme tokens.
 */
export function buildSandboxSrcdoc(widgetHtml, { state = null, theme = null, widgetId = uid(), allowScripts = true } = {}) {
  const dark = Boolean(theme?.dark);
  const accent = theme?.accent || '#1a73e8';
  const surface = dark ? '#181a22' : '#ffffff';
  const ground = dark ? '#111319' : '#f4f6fa';
  const ink = dark ? '#f2f4f8' : '#121317';
  const muted = dark ? '#9aa3b2' : '#5f6775';
  const border = dark ? 'rgba(255,255,255,0.12)' : 'rgba(18,19,23,0.1)';
  const accentSoft = dark ? 'rgba(77,158,255,0.16)' : 'rgba(26,115,232,0.1)';

  const snapshot = {
    title: state?.story?.title || '',
    scene: state?.story?.scene || '',
    chapter: state?.story?.chapter || '',
    turn: state?.story?.turn ?? 0,
    mood: state?.story?.line?.mood || '',
    speaker: state?.story?.line?.speaker || '',
    flags: state?.story?.flags || {},
    player: { name: state?.story?.player?.name || '旅人', identity: state?.story?.player?.identity || '' },
    character: state?.characters?.[0] ? { name: state.characters[0].name, subtitle: state.characters[0].subtitle || '' } : null,
    dark
  };

  // Strip script tags when scripts are disabled by user preference
  const content = allowScripts
    ? String(widgetHtml || '')
    : String(widgetHtml || '').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');

  const bridgeScript = allowScripts ? `<script>
(function(){
  var WIDGET_ID = ${JSON.stringify(widgetId)};
  var STATE = ${JSON.stringify(snapshot).replace(/<\/script/gi, '<\\/script')};
  function post(type, payload){
    try { parent.postMessage({ __galgameWidget: true, widgetId: WIDGET_ID, type: type, payload: payload }, '*'); } catch(e){}
  }
  var api = {
    version: '1.0',
    getState: function(){ return JSON.parse(JSON.stringify(STATE)); },
    getVariables: function(){ return Object.assign({}, STATE.flags); },
    setVariable: function(key, value){ post('set-flag', { key: String(key), value: Number(value) }); },
    send: function(text){ if (text) post('send', { text: String(text) }); },
    toast: function(message){ if (message) post('toast', { message: String(message) }); }
  };
  window.galgame = api;
  window.tavo = api;
  window.TavernHelper = {
    getVariables: api.getVariables,
    setVariable: api.setVariable,
    triggerSlash: function(cmd){
      var s = String(cmd || '').trim();
      if (s.indexOf('/send ') === 0) api.send(s.slice(6).trim());
      else if (s.indexOf('/echo ') === 0) api.toast(s.slice(6).trim());
      else if (s) api.send(s);
    }
  };
  window.triggerSlash = window.TavernHelper.triggerSlash;
  function reportHeight(){
    var h = Math.max(document.body ? document.body.scrollHeight : 0, document.documentElement ? document.documentElement.scrollHeight : 0);
    post('resize', { height: Math.min(Math.max(h, 48), 520) });
  }
  function observeBody(){
    reportHeight();
    if (typeof ResizeObserver === 'function' && document.body) {
      new ResizeObserver(reportHeight).observe(document.body);
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', observeBody);
  else observeBody();
  window.addEventListener('load', reportHeight);
  setTimeout(reportHeight, 80);
  setTimeout(reportHeight, 260);
})();
</script>` : '';

  const themeStyle = `<style>
:root{
  --vn-accent:${accent};--tavo-accent:${accent};
  --vn-accent-soft:${accentSoft};--tavo-accent-soft:${accentSoft};
  --vn-surface:${surface};--tavo-surface:${surface};
  --vn-ground:${ground};--tavo-ground:${ground};
  --vn-ink:${ink};--tavo-ink:${ink};
  --vn-muted:${muted};--tavo-muted:${muted};
  --vn-border:${border};--tavo-border:${border};
  color-scheme:${dark ? 'dark' : 'light'};
}
*{box-sizing:border-box}
html,body{margin:0;padding:0;background:transparent;color:var(--vn-ink);font-family:"Google Sans Flex","Noto Sans SC",system-ui,-apple-system,sans-serif;overflow-x:hidden}
</style>`;

  if (/<html\b/i.test(content)) {
    return content.replace(/<head\b[^>]*>/i, m => `${m}${themeStyle}${bridgeScript}`);
  }
  return `<!doctype html><html><head><meta charset="utf-8" />${themeStyle}${bridgeScript}</head><body>${content}</body></html>`;
}

/**
 * Generate a sleek built-in Tavo-style interactive status HUD widget from live story state.
 */
export function buildBuiltinHudWidget(state) {
  const flags = Object.entries(state?.story?.flags || {});
  const speaker = escapeHtml(state?.story?.line?.speaker || state?.characters?.[0]?.name || '旁白');
  const mood = escapeHtml(state?.story?.line?.mood || '平静');
  const scene = escapeHtml(state?.story?.scene || '未设置场景');
  const chapter = escapeHtml(state?.story?.chapter || '序章');
  const turn = (state?.story?.turn ?? 0) + 1;

  const metersHtml = flags.length
    ? flags.map(([k, v]) => {
        const pct = Math.max(4, Math.min(100, Math.round((Number(v) / 5) * 100)));
        return `<div class="m" data-flag="${escapeHtml(k)}"><div class="m-top"><span>${escapeHtml(storyFlagLabel(k))}</span><b>${Number(v)}</b></div><div class="bar"><i style="width:${pct}%"></i></div></div>`;
      }).join('')
    : '<div class="empty-m">当前世界暂无数值变量</div>';

  return {
    id: 'builtin-hud',
    kind: 'builtin-hud',
    html: `<style>
.wrap{padding:12px 14px;border-radius:14px;background:var(--vn-surface);border:1px solid var(--vn-border);display:flex;flex-direction:column;gap:10px}
.top{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap}
.who{display:flex;align-items:center;gap:8px;font-size:13px;font-weight:600}
.pill{font-size:11.5px;padding:2px 8px;border-radius:999px;background:var(--vn-accent-soft);color:var(--vn-accent);font-weight:500}
.loc{font-size:12px;color:var(--vn-muted)}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:8px 14px}
.m-top{display:flex;justify-content:space-between;font-size:12px;margin-bottom:4px;color:var(--vn-muted)}
.m-top b{color:var(--vn-ink);font-variant-numeric:tabular-nums}
.bar{height:6px;border-radius:999px;background:var(--vn-ground);overflow:hidden}
.bar i{display:block;height:100%;border-radius:999px;background:var(--vn-accent);transition:width .3s ease}
.empty-m{font-size:12px;color:var(--vn-muted)}
.acts{display:flex;gap:8px;flex-wrap:wrap}
.acts button{border:1px solid var(--vn-border);background:var(--vn-ground);color:var(--vn-ink);padding:5px 11px;border-radius:999px;font-size:12px;cursor:pointer}
.acts button:hover{border-color:var(--vn-accent);color:var(--vn-accent)}
</style>
<div class="wrap">
  <div class="top">
    <div class="who"><span>${speaker}</span><span class="pill">${mood}</span></div>
    <div class="loc">${chapter} · 第 ${turn} 幕 · ${scene}</div>
  </div>
  <div class="grid">${metersHtml}</div>
  <div class="acts">
    <button type="button" onclick="window.galgame && window.galgame.send('环顾四周，留意当前场景中的细节线索。')">观察场景</button>
    <button type="button" onclick="window.galgame && window.galgame.send('轻声询问对方此刻真实的想法。')">探询心意</button>
  </div>
</div>`
  };
}
