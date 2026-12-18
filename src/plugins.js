import { clone, uid } from './engine.js';
import { createZip, readZip } from './zip.js';
import { normalizeRegexScript } from './tavern.js';

export const PLUGIN_SCHEMA = 'galgame-plugin/1';

const safeRelFile = rel => {
  if (typeof rel !== 'string') return '';
  const s = rel.replace(/\\/g, '/').trim();
  if (!s || s.startsWith('/') || /[:\x00-\x1f]/.test(s) || s.split('/').some(seg => !seg || seg === '.' || seg === '..')) return '';
  return s;
};

/**
 * Native tooling (GARbro .exe/.dll under bin/) ships inside the distributable .zip so the
 * plugin can be placed into plugins/ by hand, but it is never extracted into the workspace:
 * the installer only restores manifest-level capabilities.
 */
const portablePluginFile = name => !/^bin\//i.test(name) && !/\.(?:exe|dll|dat|idx|lst|pdb|so|dylib)$/i.test(name);

const safeEntryModule = val => {
  if (typeof val !== 'string') return '';
  const s = val.trim();
  if (!s || !/^\/plugins\/[a-zA-Z0-9_./-]+\.js$/.test(s) || s.includes('..')) return '';
  return s;
};

export function validatePluginManifest(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('插件 manifest.json 格式无效');
  }
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!name) throw new Error('插件 manifest.json 缺少有效的 name 字段');
  const id = typeof raw.id === 'string' && raw.id.trim()
    ? raw.id.trim().replace(/[^a-zA-Z0-9._-]/g, '-')
    : `plugin-${uid().slice(0, 8)}`;

  const promptHooks = Array.isArray(raw.promptHooks)
    ? raw.promptHooks
        .filter(h => h && typeof h.content === 'string' && h.content.trim())
        .map(h => ({
          id: typeof h.id === 'string' && h.id ? h.id : uid(),
          name: typeof h.name === 'string' && h.name.trim() ? h.name.trim() : '提示词钩子',
          position: h.position === 'after_history' ? 'after_history' : 'system',
          content: h.content.trim()
        }))
    : [];

  if (typeof raw.promptAppend === 'string' && raw.promptAppend.trim()) {
    promptHooks.push({
      id: `${id}-append`,
      name: `${name} · 系统提示`,
      position: 'system',
      content: raw.promptAppend.trim()
    });
  }

  const widgets = Array.isArray(raw.widgets)
    ? raw.widgets
        .filter(w => w && typeof w.html === 'string' && w.html.trim())
        .map(w => ({
          id: typeof w.id === 'string' && w.id ? w.id : uid(),
          title: typeof w.title === 'string' && w.title.trim() ? w.title.trim() : `${name} 组件`,
          html: w.html.trim()
        }))
    : [];

  const stageActions = Array.isArray(raw.stageActions)
    ? raw.stageActions
        .filter(a => a && typeof a.label === 'string' && a.label.trim() && typeof a.prompt === 'string' && a.prompt.trim())
        .map(a => ({
          id: typeof a.id === 'string' && a.id ? a.id : uid(),
          label: a.label.trim().slice(0, 16),
          prompt: a.prompt.trim().slice(0, 500)
        }))
    : [];

  const regexScripts = Array.isArray(raw.regexScripts)
    ? raw.regexScripts.map(r => normalizeRegexScript(r, `plugin:${id}`)).filter(Boolean)
    : [];

  const themes = Array.isArray(raw.themes)
    ? raw.themes.filter(t => t && typeof t.name === 'string' && /^#[0-9a-f]{6}$/i.test(t.accent || ''))
    : [];

  const subWorlds = Array.isArray(raw.subWorlds)
    ? raw.subWorlds
        .filter(sw => sw && typeof sw.name === 'string' && Array.isArray(sw.entries))
        .map(sw => ({
          id: typeof sw.id === 'string' && sw.id ? sw.id : uid(),
          name: sw.name.trim(),
          description: typeof sw.description === 'string' ? sw.description.trim() : '',
          enabled: sw.enabled !== false,
          boundCharacterIds: Array.isArray(sw.boundCharacterIds) ? sw.boundCharacterIds.filter(Boolean) : [],
          boundUnitIds: Array.isArray(sw.boundUnitIds) ? sw.boundUnitIds.filter(id => typeof id === 'string' && id.trim()) : [],
          parentWorldId: typeof sw.parentWorldId === 'string' ? sw.parentWorldId : '',
          parentWorldName: typeof sw.parentWorldName === 'string' ? sw.parentWorldName : '',
          entries: sw.entries.filter(e => e && typeof e.content === 'string')
        }))
    : [];

  const characters = Array.isArray(raw.characters)
    ? raw.characters.filter(c => c && typeof c.name === 'string' && c.name.trim())
    : [];

  const entryModule = safeEntryModule(raw.entryModule);
  const bundleFiles = Array.isArray(raw.bundleFiles)
    ? [...new Set(raw.bundleFiles.map(safeRelFile).filter(Boolean))]
    : [];
  const binaryDirs = Array.isArray(raw.binaryDirs)
    ? [...new Set(raw.binaryDirs.map(safeRelFile).filter(Boolean))]
    : [];
  const tools = Array.isArray(raw.tools)
    ? raw.tools
        .filter(t => t && typeof t.id === 'string' && t.id.trim() && typeof t.label === 'string' && t.label.trim())
        .map(t => ({
          id: t.id.trim().slice(0, 48),
          label: t.label.trim().slice(0, 24),
          icon: typeof t.icon === 'string' && t.icon.trim() ? t.icon.trim() : 'puzzle',
          primary: Boolean(t.primary),
          desktopOnly: Boolean(t.desktopOnly),
          description: typeof t.description === 'string' ? t.description.trim().slice(0, 200) : ''
        }))
    : [];
  const builtin = Boolean(raw.builtin);

  return {
    schema: PLUGIN_SCHEMA,
    id,
    name,
    version: typeof raw.version === 'string' && raw.version.trim() ? raw.version.trim() : '1.0.0',
    author: typeof raw.author === 'string' && raw.author.trim() ? raw.author.trim() : '社区插件',
    description: typeof raw.description === 'string' ? raw.description.trim() : '',
    enabled: raw.enabled !== false,
    installedAt: raw.installedAt || new Date().toISOString(),
    ...(builtin && { builtin: true }),
    ...(entryModule && { entryModule }),
    ...(bundleFiles.length && { bundleFiles }),
    ...(binaryDirs.length && { binaryDirs }),
    ...(tools.length && { tools }),
    promptHooks,
    widgets,
    stageActions,
    regexScripts,
    themes,
    subWorlds,
    characters
  };
}

/**
 * Unpack a standard .zip plugin archive into a validated plugin object.
 * Supports manifest.json at root or inside a single top-level directory,
 * plus external file references (widgets/*.html, regex.json, themes.json, subworlds.json, prompt.txt).
 */
export async function unpackPluginZip(zipBytes) {
  const files = await readZip(zipBytes, {
    maxEntries: 2000,
    maxBytes: 256 * 1024 * 1024,
    filter: portablePluginFile
  });
  const paths = Object.keys(files);
  const manifestPath = paths.find(p => p === 'manifest.json')
    || paths.find(p => /^[^/]+\/manifest\.json$/.test(p));

  if (!manifestPath) {
    throw new Error('ZIP 插件包根目录缺少 manifest.json');
  }

  const prefix = manifestPath.slice(0, manifestPath.length - 'manifest.json'.length);
  const dec = new TextDecoder('utf-8');
  const readText = rel => {
    const raw = files[prefix + rel];
    return raw ? dec.decode(raw) : null;
  };
  const readJson = rel => {
    const txt = readText(rel);
    if (!txt) return null;
    try { return JSON.parse(txt); } catch { throw new Error(`插件文件 ${rel} 不是有效 JSON`); }
  };

  let manifest;
  try {
    manifest = JSON.parse(dec.decode(files[manifestPath]));
  } catch {
    throw new Error('插件 manifest.json 不是有效 JSON');
  }

  const merged = clone(manifest);

  // Resolve external widget files (w.file) or auto-discover widgets/*.html
  if (Array.isArray(merged.widgets)) {
    merged.widgets = merged.widgets.map(w => {
      if (w && w.file && !w.html) {
        const html = readText(w.file);
        return html ? { ...w, html } : w;
      }
      return w;
    });
  } else {
    const widgetFiles = paths.filter(p => p.startsWith(`${prefix}widgets/`) && /\.html?$/i.test(p));
    if (widgetFiles.length) {
      merged.widgets = widgetFiles.map(p => ({
        id: p.slice(prefix.length).replace(/[^a-zA-Z0-9_-]/g, '_'),
        title: p.split('/').pop().replace(/\.html?$/i, ''),
        html: dec.decode(files[p])
      }));
    }
  }

  if (!merged.promptAppend) {
    const promptTxt = readText('prompt.txt');
    if (promptTxt) merged.promptAppend = promptTxt;
  }
  if (!merged.regexScripts?.length) {
    const rx = readJson('regex.json');
    if (Array.isArray(rx)) merged.regexScripts = rx;
  }
  if (!merged.themes?.length) {
    const th = readJson('themes.json');
    if (Array.isArray(th)) merged.themes = th;
  }
  if (!merged.subWorlds?.length) {
    const sw = readJson('subworlds.json');
    if (Array.isArray(sw)) merged.subWorlds = sw;
  }
  if (!merged.characters?.length) {
    const ch = readJson('characters.json');
    if (Array.isArray(ch)) merged.characters = ch;
  }

  return validatePluginManifest(merged);
}

/**
 * Pack a plugin object into a clean, shareable .zip archive with modular files.
 */
export async function packPluginZip(pluginInput, extraFiles = {}) {
  const plugin = validatePluginManifest(pluginInput);
  const files = {};

  const manifestOut = {
    schema: PLUGIN_SCHEMA,
    id: plugin.id,
    name: plugin.name,
    version: plugin.version,
    author: plugin.author,
    description: plugin.description,
    ...(plugin.builtin && { builtin: true }),
    ...(plugin.entryModule && { entryModule: plugin.entryModule }),
    ...(plugin.bundleFiles?.length && { bundleFiles: plugin.bundleFiles }),
    ...(plugin.binaryDirs?.length && { binaryDirs: plugin.binaryDirs }),
    ...(plugin.tools?.length && { tools: plugin.tools }),
    promptHooks: plugin.promptHooks,
    stageActions: plugin.stageActions,
    widgets: plugin.widgets.map((w, idx) => {
      const file = `widgets/widget-${idx + 1}.html`;
      files[file] = w.html;
      return { id: w.id, title: w.title, file };
    })
  };

  if (plugin.regexScripts.length) files['regex.json'] = JSON.stringify(plugin.regexScripts, null, 2);
  if (plugin.themes.length) files['themes.json'] = JSON.stringify(plugin.themes, null, 2);
  if (plugin.subWorlds.length) files['subworlds.json'] = JSON.stringify(plugin.subWorlds, null, 2);
  if (plugin.characters.length) files['characters.json'] = JSON.stringify(plugin.characters, null, 2);

  files['manifest.json'] = JSON.stringify(manifestOut, null, 2);
  files['README.md'] = `# ${plugin.name} (v${plugin.version})\n\n${plugin.description || 'gAlgame 插件包'}\n\n- 作者：${plugin.author}\n- 规范：\`${PLUGIN_SCHEMA}\`\n`;

  for (const [rel, content] of Object.entries(extraFiles || {})) {
    const safe = safeRelFile(rel);
    if (!safe || safe === 'manifest.json' || content == null) continue;
    files[safe] = content;
  }

  return createZip(files, { compress: true });
}

/**
 * Collect all capabilities contributed by enabled plugins.
 */
export function collectActivePluginCapabilities(plugins = []) {
  const active = (plugins || []).filter(p => p && p.enabled !== false);
  return {
    promptHooks: active.flatMap(p => (p.promptHooks || []).map(h => ({ ...h, pluginName: p.name }))),
    widgets: active.flatMap(p => (p.widgets || []).map(w => ({ ...w, pluginId: p.id, pluginName: p.name }))),
    stageActions: active.flatMap(p => (p.stageActions || []).map(a => ({ ...a, pluginId: p.id, pluginName: p.name }))),
    tools: active.flatMap(p => (p.tools || []).map(t => ({ ...t, pluginId: p.id, pluginName: p.name, entryModule: p.entryModule || '' }))),
    regexScripts: active.flatMap(p => p.regexScripts || []),
    themes: active.flatMap(p => p.themes || []),
    subWorlds: active.flatMap(p => (p.subWorlds || []).map(sw => ({ ...sw, pluginName: p.name })))
  };
}

/**
 * Follow-up notes surfaced after a plugin installs. A .zip carries the native tooling for a
 * manual plugins/ install, but the installer only restores manifest-level capabilities, so the
 * user has to be told where the executables actually come from.
 */
export function pluginInstallNotices(plugin) {
  const notices = [];
  if (plugin?.binaryDirs?.length) {
    notices.push(`本机工具（${plugin.binaryDirs.join('、')}）不会随插件库安装，需在 plugins/ 目录中保留对应可执行文件`);
  }
  return notices;
}

export function summarizePluginCapabilities(p) {
  const items = [];
  if (p.tools?.length) items.push(`工具扩展 ×${p.tools.length}`);
  if (p.promptHooks?.length) items.push(`提示词钩子 ×${p.promptHooks.length}`);
  if (p.widgets?.length) items.push(`前端组件 ×${p.widgets.length}`);
  if (p.stageActions?.length) items.push(`舞台指令 ×${p.stageActions.length}`);
  if (p.regexScripts?.length) items.push(`正则脚本 ×${p.regexScripts.length}`);
  if (p.themes?.length) items.push(`主题 ×${p.themes.length}`);
  if (p.subWorlds?.length) items.push(`子世界书 ×${p.subWorlds.length}`);
  if (p.characters?.length) items.push(`角色卡 ×${p.characters.length}`);
  return items.length ? items : ['轻量元数据插件'];
}
