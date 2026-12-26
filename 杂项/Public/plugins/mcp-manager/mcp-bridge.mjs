import { rootOffset, extensions, unpacked } from '../../src/host-paths.js';
import crypto from 'node:crypto';
import path from 'node:path';
import { mkdir, readFile, readdir, realpath, stat, writeFile } from 'node:fs/promises';
import { callMcpTool, listMcpTools, reserveToolName } from '../../src/providers.js';
import { callStdioMcpTool, listStdioMcpTools } from './stdio-client.mjs';
import { packGameZip, unpackGameZip, validateGame } from '../../src/story-graph.js';
import { packPluginZip, validatePluginManifest } from '../../src/plugins.js';

const SUPPORTED_VERSIONS = ['2025-03-26', '2024-11-05'];
const LOOPBACK_IPS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const CONTEXT_TTL_MS = 5 * 60 * 1000;
const ARCHIVE_FILE_RE = /\.(?:xp3|arc|pfs|rpa|nsa|sar|ns2|001)$/i;
const DB_FILE_RE = /^(?:script\.db|db_.*\.bin)$/i;
const SCRIPT_FILE_RE = /\.(?:ks|tjs|ast|asb|spt|scr|rpyc?|txt|scn|000)$/i;
const IMAGE_FILE_RE = /\.(?:png|jpe?g|webp|bmp|tga|dds|tlg|gif)$/i;
const AUDIO_FILE_RE = /\.(?:ogg|mp3|wav|flac|m4a|opus|aac|wma|adx)$/i;

const TOOLS = [
  {
    name: 'galgame_status',
    description: '获取 gAlgame 本地 MCP Bridge 状态、活跃会话、项目工具与当前等待外部 Agent 接手的剧情对话队列。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'galgame_list_pending_turns',
    description: '列出当前正在等待外部 Agent 回复的 gAlgame 对话任务及其完整 messages 上下文。',
    inputSchema: {
      type: 'object',
      properties: {
        channel: { type: 'string', description: '可选：按频道名称过滤（默认为全部或 default）' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'galgame_wait_for_turn',
    description: '长轮询等待下一条 gAlgame 对话请求；收到后可使用自身套餐模型额度生成回复，再调用 galgame_submit_reply 提交。',
    inputSchema: {
      type: 'object',
      properties: {
        channel: { type: 'string', description: '可选：只等待指定频道的任务；留空则接收任意频道' },
        timeoutSeconds: { type: 'number', minimum: 1, maximum: 240, description: '最长等待秒数（默认 60）' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'galgame_stream_chunk',
    description: '可选：向 gAlgame 舞台实时推送一段增量输出文本（支持流式打字演出）。完成后仍需调用 galgame_submit_reply 结束该轮。',
    inputSchema: {
      type: 'object',
      properties: {
        requestId: { type: 'string', description: '待处理任务的 requestId' },
        delta: { type: 'string', description: '增量文本片段' }
      },
      required: ['requestId', 'delta'],
      additionalProperties: false
    }
  },
  {
    name: 'galgame_submit_reply',
    description: '提交外部 Agent 使用套餐模型生成的最终回复并结束本轮对话。可直接传 replyText，也可传入结构化剧情字段（speaker / text / mood / choices 等）。',
    inputSchema: {
      type: 'object',
      properties: {
        requestId: { type: 'string', description: '待处理任务的 requestId' },
        replyText: { type: 'string', description: '原始回复文本或完整 JSON 字符串（优先使用）' },
        speaker: { type: 'string', description: '发言角色名或「旁白」' },
        text: { type: 'string', description: '结构化剧情正文（当未提供 replyText 时用于组装 JSON）' },
        mood: { type: 'string', description: '角色表情 / 情绪标签' },
        action: { type: 'string', description: '角色动作或状态标签' },
        chapter: { type: 'string', description: '当前章节' },
        scene: { type: 'string', description: '当前场景名' },
        present: { type: 'array', items: { type: 'string' }, maxItems: 3, description: '在场角色姓名' },
        witnesses: { type: 'array', items: { type: 'string' }, maxItems: 12, description: '实际见证者 ID' },
        branchImpact: { type: 'string', enum: ['minor', 'major'], description: '普通插话用 minor，改变因果的分支用 major' },
        decisionPoint: { type: 'boolean', description: '仅在必须由玩家决定的关键分歧上设为 true' },
        newFlags: { type: 'array', items: { type: 'object' }, maxItems: 2, description: '需要跟踪的新数值' },
        newEndings: { type: 'array', items: { type: 'object' }, maxItems: 1, description: '新路线的未来结局条件' },
        independentEnding: { type: ['object', 'null'], properties: { title: { type: 'string' }, description: { type: 'string' } },
          description: '只在已登记的独立结局确实达成时提交准确名称' },
        bg: { type: 'string', description: '建议切换的背景名称或引用' },
        choices: { type: 'array', description: '后续分支选项数组（每项可为字符串或 { text, delta }）', items: {} },
        delta: { type: 'object', description: '世界书数值变量变化量' },
        memory: { type: 'string', description: '更新后的长期记忆摘要' },
        endingId: { type: 'string', description: '触发的结局 ID（如适用）' },
        rejoinCanonNodeId: { type: 'string', description: '分支收束目标节点 ID 或 resume' }
      },
      required: ['requestId'],
      additionalProperties: false
    }
  },
  {
    name: 'galgame_reject_turn',
    description: '拒绝并中止一条待处理的 gAlgame 对话任务（例如当前无法处理或需要取消）。',
    inputSchema: {
      type: 'object',
      properties: {
        requestId: { type: 'string', description: '待处理任务的 requestId' },
        reason: { type: 'string', description: '取消或拒绝原因' }
      },
      required: ['requestId'],
      additionalProperties: false
    }
  },
  {
    name: 'galgame_unpack_list_tools',
    description: '查看当前项目可用的本机解包与转码工具（GARbro-Mod 等外部工具路径及内置 XP3/Escude/PFS/BGI/NSA 支持情况）。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'galgame_unpack_inspect_directory',
    description: '扫描指定本地游戏目录的文件构成，识别归档、数据库、脚本与媒体资源，并给出推荐解包工具与路径汇总。',
    inputSchema: {
      type: 'object',
      properties: {
        directory: { type: 'string', description: '本机游戏目录绝对路径' }
      },
      required: ['directory'],
      additionalProperties: false
    }
  },
  {
    name: 'galgame_unpack_game',
    description: `对本地 Galgame 游戏目录执行解包并打包为标准 .zip（保存至 ${unpacked}/）。需显式传入 authorized=true 确认权限。`,
    inputSchema: {
      type: 'object',
      properties: {
        source: { type: 'string', description: '本地游戏目录绝对路径' },
        tool: { type: 'string', description: '可选工具：auto / xp3 / escude-db / archive / resources / scripts / compiled / images / convert' },
        title: { type: 'string', description: '输出作品标题与包名前缀（可选）' },
        authorized: { type: 'boolean', description: '必须为 true，确认有权对目标文件运行本地解包工具' },
        saveToDisk: { type: 'boolean', description: `是否将成品包写入 ${unpacked}/（默认 true）` },
        scriptTool: { type: 'string', description: '可选后续脚本提取工具：scripts / compiled' },
        toolPath: { type: 'string', description: '可选自定义桌面工具可执行文件路径' },
        scriptToolPath: { type: 'string', description: '可选自定义后续脚本工具路径' },
        imageConverterPath: { type: 'string', description: '可选图像转换工具路径' }
      },
      required: ['source', 'authorized'],
      additionalProperties: false
    }
  },
  {
    name: 'galgame_list_unpacked_packages',
    description: `列出项目 ${unpacked}/ 目录下所有已解包/已打包的标准 .zip 成品包。`,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'galgame_inspect_game_package',
    description: `读取并检视标准 gAlgame 作品 .zip（支持 ${unpacked}/ 文件名或绝对路径），返回 manifest、剧情节点统计、角色与设定摘要。`,
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: `${unpacked}/ 下的 .zip 文件名` },
        filePath: { type: 'string', description: '或指定本地 .zip 文件绝对路径' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'galgame_pack_game_package',
    description: `将已整理或翻译的工作目录（标准 manifest.json+script/graph.json 目录，或原始素材脚本目录）校验并打包成标准 gAlgame .zip，保存至 ${unpacked}/。`,
    inputSchema: {
      type: 'object',
      properties: {
        sourceDir: { type: 'string', description: '待打包目录的绝对路径' },
        title: { type: 'string', description: '作品标题（可选）' },
        outputName: { type: 'string', description: '输出 .zip 标题前缀（可选，默认取 title）' },
        manifestOverrides: { type: 'object', description: '可选：覆盖标准 manifest.json 的部分元数据字段（如 title / description / cover）' }
      },
      required: ['sourceDir'],
      additionalProperties: false
    }
  },
  {
    name: 'galgame_manage_unpacked_package',
    description: `管理 ${unpacked}/ 目录下的本地作品包（支持 rename 重命名与 delete 删除）。`,
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['rename', 'delete'], description: '操作类型：rename 或 delete' },
        name: { type: 'string', description: '原 .zip 文件名' },
        nextName: { type: 'string', description: 'action=rename 时的新文件名' }
      },
      required: ['action', 'name'],
      additionalProperties: false
    }
  },
  {
    name: 'galgame_list_plugins',
    description: `列出项目中 plugins/ 下的源码插件与 ${extensions}/ 下已打包的插件 .zip。`,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'galgame_pack_plugin',
    description: `将 plugins/<pluginDir>/ 下的插件打包为可分发的 .zip，输出到 ${extensions}/。`,
    inputSchema: {
      type: 'object',
      properties: {
        pluginDir: { type: 'string', description: 'plugins/ 下的子目录名（如 galgame-unpacker 或 mcp-manager）' }
      },
      required: ['pluginDir'],
      additionalProperties: false
    }
  },
  {
    name: 'galgame_list_external_mcp_servers',
    description: '列出在 gAlgame「MCP 服务管理」中登记的外部 MCP 服务（例如天气、位置、搜索、日历等）及已发现工具（已自动脱敏密钥）。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'galgame_call_external_mcp_tool',
    description: '代为调用已登记或指定的外部 MCP Server 工具（如获取天气、当前位置、实时时间或搜索结果）。',
    inputSchema: {
      type: 'object',
      properties: {
        serverId: { type: 'string', description: '可选：已登记的外部 MCP Server ID 或名称' },
        serverUrl: { type: 'string', description: '可选：直接指定外部 Streamable HTTP MCP URL' },
        toolName: { type: 'string', description: '要调用的外部 MCP 工具名' },
        arguments: { type: 'object', description: '传递给工具的参数对象' }
      },
      required: ['toolName'],
      additionalProperties: false
    }
  }
];

const PROJECT_TOOL_COUNT = 11;

async function loadUnpackerDesktop() {
  try {
    return await import('../galgame-unpacker/desktop-unpack.mjs');
  } catch {
    throw new Error('尚未安装或加载桌面解包模块（plugins/galgame-unpacker/desktop-unpack.mjs）');
  }
}

async function loadUnpackerClient() {
  try {
    return await import('../galgame-unpacker/unpacker.js');
  } catch {
    throw new Error('尚未安装或加载内置解包模块（plugins/galgame-unpacker/unpacker.js）');
  }
}

async function validateAbsoluteDir(rawDir, label = '目录路径') {
  if (typeof rawDir !== 'string' || !path.isAbsolute(rawDir) || /^[\\/]{2}/.test(rawDir)) {
    throw new Error(`请提供有效的本机${label}（绝对路径）`);
  }
  const resolved = await realpath(rawDir);
  const st = await stat(resolved);
  if (!st.isDirectory()) throw new Error(`指定${label}不是文件夹`);
  return resolved;
}

async function walkDirectory(baseDir, { maxFiles = 8000, maxDepth = 6 } = {}) {
  const out = [];
  async function visit(relPrefix, depth) {
    if (out.length >= maxFiles || depth > maxDepth) return;
    const entries = await readdir(path.join(baseDir, relPrefix), { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (out.length >= maxFiles) break;
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        await visit(rel, depth + 1);
      } else if (entry.isFile()) {
        const full = path.join(baseDir, rel);
        const st = await stat(full).catch(() => null);
        out.push({ rel, full, size: st?.size || 0 });
      }
    }
  }
  await visit('', 0);
  return out;
}

function summarizeDirectory(files) {
  const archives = [];
  const databases = [];
  const scripts = [];
  const images = [];
  const audio = [];
  for (const f of files) {
    const base = path.posix.basename(f.rel);
    if (ARCHIVE_FILE_RE.test(f.rel)) archives.push({ path: f.rel, size: f.size });
    else if (DB_FILE_RE.test(base)) databases.push({ path: f.rel, size: f.size });
    else if (SCRIPT_FILE_RE.test(f.rel)) scripts.push(f.rel);
    else if (IMAGE_FILE_RE.test(f.rel)) images.push(f.rel);
    else if (AUDIO_FILE_RE.test(f.rel)) audio.push(f.rel);
  }
  let recommendedTool = 'archive';
  if (archives.some(a => /\.xp3$/i.test(a.path)) && archives.every(a => /\.xp3$/i.test(a.path))) {
    recommendedTool = 'xp3';
  } else if (databases.some(d => /^db_.*\.bin$/i.test(path.posix.basename(d.path))) || archives.some(a => /\.001$/i.test(a.path))) {
    recommendedTool = 'escude-db';
  } else if (archives.length) {
    recommendedTool = 'resources';
  }
  return {
    totalFiles: files.length,
    recommendedTool,
    archives: archives.slice(0, 40),
    databases: databases.slice(0, 40),
    scriptCount: scripts.length,
    imageCount: images.length,
    audioCount: audio.length,
    sampleScripts: scripts.slice(0, 15)
  };
}

function serializePendingTurn(turn, includeMessages = false) {
  const userPreview = [...(turn.messages || [])].reverse().find(m => m.role === 'user')?.content
    || turn.messages?.[0]?.content
    || '';
  const summary = {
    requestId: turn.id,
    channel: turn.channel,
    kind: turn.kind,
    createdAt: turn.createdAt,
    waitingMs: Math.max(0, Date.now() - turn.createdAt),
    preview: String(userPreview).replace(/\s+/g, ' ').slice(0, 120)
  };
  if (!includeMessages) return summary;
  return {
    ...summary,
    options: turn.options,
    messages: turn.messages,
    hint: '请严格遵循 messages 中的系统提示与格式要求生成回复，并调用 galgame_submit_reply 提交（或先调用 galgame_stream_chunk 推送流式片段）。'
  };
}

function extractSamplingText(result) {
  if (!result || typeof result !== 'object') return '';
  if (typeof result.text === 'string') return result.text;
  const content = result.content;
  if (content && typeof content === 'object' && !Array.isArray(content)) {
    if (content.type === 'text' && typeof content.text === 'string') return content.text;
    if (typeof content.text === 'string') return content.text;
  }
  if (Array.isArray(content)) {
    return content
      .filter(p => p && typeof p.text === 'string' && (!p.type || p.type === 'text'))
      .map(p => p.text)
      .join('');
  }
  return '';
}

function buildFinalReplyText(args = {}) {
  if (typeof args.replyText === 'string' && args.replyText.trim()) {
    return args.replyText;
  }
  if (typeof args.text === 'string') {
    const payload = {
      speaker: typeof args.speaker === 'string' ? args.speaker : '',
      text: args.text
    };
    for (const key of ['mood','action','scene','bg','chapter','memory','endingId','rejoinCanonNodeId']) {
      if (typeof args[key] === 'string' && args[key]) payload[key] = args[key];
    }
    for (const key of ['present','witnesses','newFlags','newEndings']) {
      if (Array.isArray(args[key])) payload[key] = args[key];
    }
    if (Array.isArray(args.choices)) payload.choices = args.choices.map(c => typeof c === 'string' ? { text:c } : c);
    if (args.delta && typeof args.delta === 'object' && !Array.isArray(args.delta)) payload.delta = args.delta;
    if (['minor','major'].includes(args.branchImpact)) payload.branchImpact = args.branchImpact;
    if (typeof args.decisionPoint === 'boolean') payload.decisionPoint = args.decisionPoint;
    if (typeof args.independentEnding === 'object' && !Array.isArray(args.independentEnding)) payload.independentEnding = args.independentEnding;
    return JSON.stringify(payload);
  }
  throw new Error('请提供 replyText 或 text 字段作为对话回复内容');
}

function normalizeExternalServer(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const transport = raw.type === 'stdio' || (!raw.url && !raw.baseUrl && typeof raw.command === 'string' && raw.command.trim())
    ? 'stdio'
    : 'http';
  const url = String(raw.url || raw.baseUrl || '').trim();
  const command = String(raw.command || '').trim();
  if (transport === 'http' && !url) return null;
  if (transport === 'stdio' && !command) return null;
  const id = String(raw.id || '').trim() || `ext-${crypto.randomUUID().slice(0, 8)}`;
  const name = String(raw.name || '外部 MCP 服务').trim().slice(0, 60);
  const args = Array.isArray(raw.args) ? raw.args.map(a => String(a)) : [];
  const env = raw.env && typeof raw.env === 'object' && !Array.isArray(raw.env)
    ? Object.fromEntries(Object.entries(raw.env).map(([k, v]) => [k, String(v ?? '')]))
    : {};
  const headers = raw.headers && typeof raw.headers === 'object' && !Array.isArray(raw.headers)
    ? Object.fromEntries(Object.entries(raw.headers).map(([k, v]) => [k, String(v ?? '')]))
    : {};
  const discoveredTools = Array.isArray(raw.discoveredTools)
    ? raw.discoveredTools
        .filter(t => t && typeof t.name === 'string' && t.name.trim())
        .map(t => ({
          name: String(t.name).trim(),
          description: typeof t.description === 'string' ? t.description : '',
          inputSchema: t.inputSchema && typeof t.inputSchema === 'object' ? t.inputSchema : null
        }))
    : [];
  const disabledTools = Array.isArray(raw.disabledTools)
    ? [...new Set(raw.disabledTools.map(x => String(x || '').trim()).filter(Boolean))]
    : [];
  const contextTools = Array.isArray(raw.contextTools)
    ? raw.contextTools
        .filter(ct => ct && typeof ct.toolName === 'string' && ct.toolName.trim())
        .map(ct => ({
          toolName: String(ct.toolName).trim(),
          label: typeof ct.label === 'string' ? ct.label.trim().slice(0, 40) : '',
          args: ct.args && typeof ct.args === 'object' && !Array.isArray(ct.args) ? ct.args : {},
          enabled: ct.enabled !== false
        }))
    : [];
  const enabled = raw.disabled === true ? false : raw.enabled !== false;
  return {
    id,
    name,
    type: transport,
    url,
    headers,
    command,
    args,
    env,
    description: typeof raw.description === 'string' ? raw.description : '',
    apiKey: typeof raw.apiKey === 'string' ? raw.apiKey.trim() : '',
    enabled,
    allowAiCall: raw.allowAiCall !== false,
    autoContext: raw.autoContext !== false,
    mcpTimeout: Number.isFinite(Number(raw.mcpTimeout || raw.timeout)) ? Math.min(120, Math.max(5, Number(raw.mcpTimeout || raw.timeout))) : 15,
    discoveredTools,
    disabledTools,
    contextTools,
    lastError: typeof raw.lastError === 'string' ? raw.lastError : '',
    lastLog: typeof raw.lastLog === 'string' ? raw.lastLog : '',
    lastCheckedAt: typeof raw.lastCheckedAt === 'string' ? raw.lastCheckedAt : ''
  };
}

async function listExternalServerTools(rawServer, signal = null) {
  const srv = normalizeExternalServer(rawServer);
  if (!srv) throw new Error('请先配置有效的 MCP 服务地址 (url) 或启动命令 (command)');
  if (srv.type === 'stdio') return listStdioMcpTools(srv, signal);
  return listMcpTools({
    baseUrl: srv.url,
    apiKey: srv.apiKey || '',
    headers: srv.headers,
    mcpTimeout: srv.mcpTimeout
  }, signal);
}

async function callExternalServerTool(rawServer, toolName, args = {}, signal = null) {
  const srv = normalizeExternalServer(rawServer);
  if (!srv) throw new Error('请先配置有效的 MCP 服务地址 (url) 或启动命令 (command)');
  if (srv.type === 'stdio') return callStdioMcpTool(srv, toolName, args, signal);
  return callMcpTool({
    baseUrl: srv.url,
    apiKey: srv.apiKey || '',
    headers: srv.headers,
    mcpTimeout: srv.mcpTimeout
  }, toolName, args, signal);
}

export function createMcpBridge({ rootDir, stdioDir = rootDir, getPort }) {
  const pendingTurns = new Map();
  const waiters = new Set();
  const sessions = new Map();
  const samplingRequests = new Map();
  const recentHistory = [];
  const contextCache = new Map();
  let authToken = String(process.env.GALGAME_MCP_TOKEN || '').trim();
  let externalServers = [];

  function recordHistory(entry) {
    recentHistory.unshift(entry);
    if (recentHistory.length > 20) recentHistory.length = 20;
  }

  function setAuthToken(token = '') {
    authToken = String(token || '').trim();
  }

  function setExternalServers(list = []) {
    externalServers = (Array.isArray(list) ? list : [])
      .map(normalizeExternalServer)
      .filter(Boolean);
    contextCache.clear();
  }

  function getExternalServers({ includeSecrets = false } = {}) {
    return externalServers.map(srv => ({
      ...srv,
      hasApiKey: Boolean(srv.apiKey),
      apiKey: includeSecrets ? srv.apiKey : ''
    }));
  }

  function getActiveDynamicTools() {
    const out = [];
    const used = new Set();
    for (const srv of externalServers) {
      if (!srv.enabled || !srv.allowAiCall) continue;
      const disabled = new Set(srv.disabledTools || []);
      for (const t of srv.discoveredTools || []) {
        if (disabled.has(t.name)) continue;
        if (out.length >= 24) return out;
        const prefix = String(srv.id || 'ext').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 16);
        const safeName = reserveToolName(`ext_${prefix}_${t.name}`, used);
        out.push({
          safeName,
          serverId: srv.id,
          serverName: srv.name,
          toolName: t.name,
          description: `[${srv.name}] ${t.description || t.name}`.slice(0, 480),
          parameters: t.inputSchema && typeof t.inputSchema === 'object'
            ? t.inputSchema
            : { type: 'object', properties: {} },
          serverConfig: {
            baseUrl: srv.url,
            apiKey: srv.apiKey,
            headers: srv.headers,
            mcpTimeout: srv.mcpTimeout
          },
          invoke: (args, sig) => callExternalServerTool(srv, t.name, args, sig)
        });
      }
    }
    return out;
  }

  async function collectAutoContext(signal = null, forceRefresh = false) {
    const items = [];
    const now = Date.now();
    for (const srv of externalServers) {
      if (!srv.enabled || !srv.autoContext) continue;
      const disabled = new Set(srv.disabledTools || []);
      for (const ct of srv.contextTools || []) {
        if (!ct.enabled || !ct.toolName || disabled.has(ct.toolName)) continue;
        const argsJson = JSON.stringify(ct.args || {});
        const cacheKey = `${srv.type}:${srv.url || srv.command}|${ct.toolName}|${argsJson}`;
        const cached = !forceRefresh && contextCache.get(cacheKey);
        if (cached && now - cached.fetchedAt < CONTEXT_TTL_MS) {
          if (cached.text) items.push({ serverName: srv.name, toolName: ct.toolName, label: ct.label || ct.toolName, text: cached.text, cached: true });
          continue;
        }
        try {
          const timeoutSignal = signal
            ? AbortSignal.any([signal, AbortSignal.timeout(5000)])
            : AbortSignal.timeout(5000);
          const rawText = await callExternalServerTool(
            { ...srv, mcpTimeout: 5 },
            ct.toolName,
            ct.args || {},
            timeoutSignal
          );
          const cleaned = String(rawText || '').trim().slice(0, 1200);
          contextCache.set(cacheKey, { text: cleaned, fetchedAt: Date.now() });
          if (cleaned) items.push({ serverName: srv.name, toolName: ct.toolName, label: ct.label || ct.toolName, text: cleaned, cached: false });
        } catch (err) {
          if (err?.name === 'AbortError' && signal?.aborted) throw err;
        }
      }
    }
    const context = items.length
      ? `[实时外部环境参考（外部 MCP 工具）]\n${items.map(i => `- ${i.serverName} / ${i.label}: ${i.text}`).join('\n')}`
      : '';
    return { context, items };
  }

  function checkAuth(req) {
    const ip = req.socket?.remoteAddress || '';
    if (!LOOPBACK_IPS.has(ip)) {
      return { ok: false, status: 403, error: 'MCP Bridge 仅允许本机回环地址访问' };
    }
    if (authToken) {
      const header = String(req.headers?.authorization || '');
      if (header !== `Bearer ${authToken}`) {
        return { ok: false, status: 401, error: 'MCP 鉴权失败，请检查 Bearer Token 或本地访问限制' };
      }
    }
    return { ok: true };
  }

  function isAuthorized(req) {
    return checkAuth(req).ok;
  }

  function getStatus() {
    const port = typeof getPort === 'function' ? getPort() : 721;
    let samplingClients = 0;
    const sessionList = [];
    for (const s of sessions.values()) {
      const hasSampling = Boolean(s.capabilities?.sampling && s.sseRes && !s.sseRes.writableEnded && !s.sseRes.destroyed);
      if (hasSampling) samplingClients++;
      sessionList.push({
        id: s.id,
        clientName: s.clientInfo?.name || 'MCP Client',
        clientVersion: s.clientInfo?.version || '',
        sampling: hasSampling,
        createdAt: s.createdAt
      });
    }
    return {
      ok: true,
      endpoint: `http://127.0.0.1:${port}/mcp`,
      nodePath: process.execPath, stdioScript: path.join(stdioDir, 'mcp-server.mjs'),
      authRequired: Boolean(authToken),
      pendingCount: pendingTurns.size,
      activeSessions: sessions.size,
      waitingAgents: waiters.size,
      samplingClients,
      sessions: sessionList,
      recentCompletedCount: recentHistory.length,
      projectToolsCount: PROJECT_TOOL_COUNT,
      externalServersCount: externalServers.filter(s => s.enabled).length,
      pendingTurns: [...pendingTurns.values()].map(t => serializePendingTurn(t, false))
    };
  }

  function wakeMatchingWaiter(turn) {
    for (const w of waiters) {
      if (w.channel && w.channel !== turn.channel) continue;
      waiters.delete(w);
      clearTimeout(w.timer);
      w.cleanup?.();
      w.resolve({
        status: 'ready',
        ...serializePendingTurn(turn, true)
      });
      return true;
    }
    return false;
  }

  async function trySamplingFastPath(messages, options, signal, timeoutMs, onDelta) {
    let targetSession = null;
    for (const s of sessions.values()) {
      if (s.capabilities?.sampling && s.sseRes && !s.sseRes.writableEnded && !s.sseRes.destroyed) {
        targetSession = s;
        break;
      }
    }
    if (!targetSession) return null;

    const systemPrompt = messages.filter(m => m.role === 'system').map(m => m.content).join('\n\n');
    const nonSystem = messages.filter(m => m.role !== 'system');
    const samplingMessages = (nonSystem.length ? nonSystem : [{ role: 'user', content: systemPrompt }]).map(m => ({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: { type: 'text', text: m.content }
    }));

    const rpcId = `sampling-${crypto.randomUUID()}`;
    const rpcPayload = {
      jsonrpc: '2.0',
      id: rpcId,
      method: 'sampling/createMessage',
      params: {
        messages: samplingMessages,
        ...(systemPrompt ? { systemPrompt } : {}),
        maxTokens: Math.min(8192, Math.max(256, Number(options.maxTokens) || 1800)),
        temperature: Math.min(2, Math.max(0, Number(options.temperature) || 0.8))
      }
    };

    return await new Promise((resolve, reject) => {
      const cleanup = () => {
        samplingRequests.delete(rpcId);
        clearTimeout(timer);
        if (signal && onAbort) signal.removeEventListener('abort', onAbort);
      };
      const onAbort = () => {
        cleanup();
        reject(new DOMException('Aborted', 'AbortError'));
      };
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error('MCP Sampling 响应超时'));
      }, timeoutMs);
      timer.unref?.();

      if (signal) {
        if (signal.aborted) {
          cleanup();
          reject(new DOMException('Aborted', 'AbortError'));
          return;
        }
        signal.addEventListener('abort', onAbort, { once: true });
      }

      samplingRequests.set(rpcId, {
        sessionId: targetSession.id,
        timer,
        resolve: msg => {
          cleanup();
          if (msg.error) {
            reject(new Error(msg.error.message || 'MCP Sampling 返回错误'));
            return;
          }
          const text = extractSamplingText(msg.result);
          if (!text.trim()) {
            reject(new Error('MCP Sampling 未返回文本内容'));
            return;
          }
          onDelta?.(text);
          resolve(text);
        },
        reject: err => {
          cleanup();
          reject(err);
        }
      });

      try {
        targetSession.sseRes.write(`event: message\ndata: ${JSON.stringify(rpcPayload)}\n\n`);
      } catch (err) {
        cleanup();
        reject(err);
      }
    });
  }

  async function enqueueTurn(config, messages, options = {}, signal, onDelta = null, kind = 'chat') {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const channel = String(config?.mcpChannel || config?.model || 'default').trim() || 'default';
    const timeoutMs = Math.min(600, Math.max(15, Number(config?.mcpTimeout) || 180)) * 1000;

    try {
      const sampled = await trySamplingFastPath(messages, options, signal, timeoutMs, onDelta);
      if (typeof sampled === 'string' && sampled.trim()) {
        recordHistory({ id: `sampling-${Date.now()}`, channel, kind, via: 'sampling', completedAt: Date.now() });
        return sampled;
      }
    } catch (err) {
      if (err?.name === 'AbortError' || signal?.aborted) throw err;
    }

    return await new Promise((resolve, reject) => {
      const requestId = crypto.randomUUID();
      const cleanup = () => {
        clearTimeout(timer);
        if (signal && onAbort) signal.removeEventListener('abort', onAbort);
        pendingTurns.delete(requestId);
      };
      const onAbort = () => {
        cleanup();
        reject(new DOMException('Aborted', 'AbortError'));
      };
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error(`等待外部 MCP Agent 接手超时（${Math.round(timeoutMs / 1000)} 秒）。请确认已在外部 Agent 工具调用 galgame_wait_for_turn 与 galgame_submit_reply。`));
      }, timeoutMs);
      timer.unref?.();

      if (signal) {
        if (signal.aborted) {
          clearTimeout(timer);
          reject(new DOMException('Aborted', 'AbortError'));
          return;
        }
        signal.addEventListener('abort', onAbort, { once: true });
      }

      const turn = {
        id: requestId,
        channel,
        kind,
        messages,
        options,
        createdAt: Date.now(),
        onDelta,
        streamedAny: false,
        cleanup,
        resolve: value => {
          cleanup();
          resolve(value);
        },
        reject: err => {
          cleanup();
          reject(err);
        }
      };

      pendingTurns.set(requestId, turn);
      wakeMatchingWaiter(turn);
    });
  }

  function cancelPendingTurn(requestId, reason = '请求已取消') {
    const turn = pendingTurns.get(requestId);
    if (!turn) return false;
    turn.reject(new Error(reason || '请求已取消'));
    return true;
  }

  function waitForTurn(args = {}, req = null) {
    const channel = typeof args.channel === 'string' && args.channel.trim() ? args.channel.trim() : '';
    for (const turn of pendingTurns.values()) {
      if (!channel || turn.channel === channel) {
        return Promise.resolve({
          status: 'ready',
          ...serializePendingTurn(turn, true)
        });
      }
    }
    const waitMs = Math.min(240, Math.max(1, Number(args.timeoutSeconds) || 60)) * 1000;
    return new Promise(resolve => {
      const onClose = () => {
        waiters.delete(waiter);
        clearTimeout(waiter.timer);
        resolve({ status: 'closed', pendingCount: pendingTurns.size });
      };
      const cleanup = () => {
        if (req) req.off?.('close', onClose);
      };
      const waiter = {
        channel,
        resolve,
        cleanup,
        timer: null
      };
      waiter.timer = setTimeout(() => {
        waiters.delete(waiter);
        cleanup();
        resolve({
          status: 'timeout',
          pendingCount: pendingTurns.size,
          message: '当前暂无新的剧情对话等待接手，可继续调用 galgame_wait_for_turn 等待。'
        });
      }, waitMs);
      waiter.timer.unref?.();
      waiters.add(waiter);
      if (req) req.on?.('close', onClose);
    });
  }

  async function listProjectPlugins() {
    const pluginsRoot = path.join(rootDir, 'plugins');
    const distPluginsDir = path.join(rootDir, rootOffset, extensions);
    const sourcePlugins = [];
    for (const entry of await readdir(pluginsRoot, { withFileTypes: true }).catch(() => [])) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      try {
        const raw = JSON.parse(await readFile(path.join(pluginsRoot, entry.name, 'manifest.json'), 'utf8'));
        const validated = validatePluginManifest(raw);
        sourcePlugins.push({
          dir: entry.name,
          id: validated.id,
          name: validated.name,
          version: validated.version,
          tools: (validated.tools || []).map(t => t.id)
        });
      } catch {}
    }
    const packedZips = [];
    for (const entry of await readdir(distPluginsDir, { withFileTypes: true }).catch(() => [])) {
      if (!entry.isFile() || !/\.zip$/i.test(entry.name)) continue;
      const st = await stat(path.join(distPluginsDir, entry.name)).catch(() => null);
      packedZips.push({ name: entry.name, size: st?.size || 0 });
    }
    return { sourcePlugins, packedZips };
  }

  async function packStandardOrRawDir(args = {}) {
    const { saveUnpackedZip } = await loadUnpackerDesktop();
    const sourceDir = await validateAbsoluteDir(args.sourceDir, '打包目录');
    const files = await walkDirectory(sourceDir, { maxFiles: 25000, maxDepth: 10 });
    if (!files.length) throw new Error('指定目录为空，无法打包');

    const byRel = new Map(files.map(f => [f.rel, f]));
    const graphRel = byRel.has('script/graph.json') ? 'script/graph.json' : byRel.has('graph.json') ? 'graph.json' : '';
    const hasStandard = byRel.has('manifest.json') && Boolean(graphRel);

    let gameObj;
    if (hasStandard) {
      const rawManifest = JSON.parse(await readFile(byRel.get('manifest.json').full, 'utf8'));
      const rawGraph = JSON.parse(await readFile(byRel.get(graphRel).full, 'utf8'));
      const mergedManifest = {
        ...rawManifest,
        ...(args.manifestOverrides && typeof args.manifestOverrides === 'object' && !Array.isArray(args.manifestOverrides)
          ? args.manifestOverrides
          : {})
      };
      if (typeof args.title === 'string' && args.title.trim()) mergedManifest.title = args.title.trim();
      const validated = validateGame(mergedManifest, rawGraph);
      const media = new Map();
      for (const assetRel of new Set(Object.values(validated.manifest.assets || {}))) {
        const hit = byRel.get(assetRel);
        if (!hit) throw new Error(`打包失败：缺少清单引用的素材文件 ${assetRel}`);
        media.set(assetRel, await readFile(hit.full));
      }
      const lore = {};
      for (const k of ['world', 'subworlds', 'characters', 'protagonist']) {
        const hit = byRel.get(`lore/${k}.json`);
        if (hit) lore[k] = JSON.parse(await readFile(hit.full, 'utf8'));
      }
      let timeline;
      if (byRel.has('script/timeline.json')) {
        timeline = JSON.parse(await readFile(byRel.get('script/timeline.json').full, 'utf8'));
      }
      gameObj = { manifest: validated.manifest, graph: validated.graph, media, lore, timeline };
    } else {
      const { importGame } = await loadUnpackerClient();
      const entries = new Map();
      for (const f of files) entries.set(f.rel, await readFile(f.full));
      const title = String(args.title || path.basename(sourceDir) || 'PackedGame').trim();
      const imported = await importGame(entries, { title });
      gameObj = {
        manifest: imported.manifest,
        graph: imported.graph,
        media: imported.media,
        lore: imported.lore,
        timeline: imported.timeline
      };
    }

    const zipBytes = await packGameZip(gameObj);
    const saveTitle = String(args.outputName || args.title || gameObj.manifest.title || path.basename(sourceDir)).trim();
    const savedPath = await saveUnpackedZip(saveTitle, zipBytes);
    return {
      ok: true,
      mode: hasStandard ? 'standard' : 'import',
      title: gameObj.manifest.title,
      savedPath,
      nodeCount: gameObj.graph.nodes.length,
      assetCount: Object.keys(gameObj.manifest.assets || {}).length,
      characterCount: (gameObj.lore?.characters || gameObj.manifest.characters || []).length,
      zipBytes: zipBytes.byteLength
    };
  }

  async function callTool(name, args = {}, req = null) {
    if (name === 'galgame_status') {
      return { content: [{ type: 'text', text: JSON.stringify(getStatus(), null, 2) }] };
    }
    if (name === 'galgame_list_pending_turns') {
      const ch = typeof args.channel === 'string' && args.channel.trim() ? args.channel.trim() : '';
      const list = [...pendingTurns.values()]
        .filter(t => !ch || t.channel === ch)
        .map(t => serializePendingTurn(t, true));
      return { content: [{ type: 'text', text: JSON.stringify({ pendingCount: list.length, turns: list }, null, 2) }] };
    }
    if (name === 'galgame_wait_for_turn') {
      const waited = await waitForTurn(args, req);
      return { content: [{ type: 'text', text: JSON.stringify(waited, null, 2) }] };
    }
    if (name === 'galgame_stream_chunk') {
      const turn = pendingTurns.get(args.requestId);
      if (!turn) {
        return { isError: true, content: [{ type: 'text', text: `未找到待处理任务 ${args.requestId}（可能已超时或完成）` }] };
      }
      const delta = typeof args.delta === 'string' ? args.delta : '';
      if (delta) {
        turn.streamedAny = true;
        turn.onDelta?.(delta);
      }
      return { content: [{ type: 'text', text: JSON.stringify({ ok: true, requestId: turn.id, streamed: delta.length }) }] };
    }
    if (name === 'galgame_submit_reply') {
      const turn = pendingTurns.get(args.requestId);
      if (!turn) {
        return { isError: true, content: [{ type: 'text', text: `未找到待处理任务 ${args.requestId}（可能已超时或已提交）` }] };
      }
      const finalText = buildFinalReplyText(args);
      if (!turn.streamedAny) turn.onDelta?.(finalText);
      recordHistory({ id: turn.id, channel: turn.channel, kind: turn.kind, via: 'tool', completedAt: Date.now() });
      turn.resolve(finalText);
      return { content: [{ type: 'text', text: JSON.stringify({ ok: true, requestId: turn.id, length: finalText.length }) }] };
    }
    if (name === 'galgame_reject_turn') {
      const ok = cancelPendingTurn(args.requestId, args.reason || '外部 Agent 已拒绝对话任务');
      if (!ok) {
        return { isError: true, content: [{ type: 'text', text: `未找到待处理任务 ${args.requestId}` }] };
      }
      return { content: [{ type: 'text', text: JSON.stringify({ ok: true, requestId: args.requestId, rejected: true }) }] };
    }

    if (name === 'galgame_unpack_list_tools') {
      const { listDesktopTools } = await loadUnpackerDesktop();
      const desktopTools = await listDesktopTools();
      return {
        content: [{
          type: 'text',
          text: JSON.stringify({
            desktopTools,
            builtinFormats: ['xp3', 'rpa', 'pfs', 'bgi-arc', 'nsa', 'sar', 'ns2', 'escude-db', 'script.db', 'auto']
          }, null, 2)
        }]
      };
    }
    if (name === 'galgame_unpack_inspect_directory') {
      const dir = await validateAbsoluteDir(args.directory, '游戏目录');
      const files = await walkDirectory(dir);
      const summary = summarizeDirectory(files);
      return { content: [{ type: 'text', text: JSON.stringify({ directory: dir, ...summary }, null, 2) }] };
    }
    if (name === 'galgame_unpack_game') {
      if (args.authorized !== true) {
        return { isError: true, content: [{ type: 'text', text: '需要显式设置 authorized=true 确认有权运行本机解包工具' }] };
      }
      const { unpackDesktop } = await loadUnpackerDesktop();
      const dir = await validateAbsoluteDir(args.source, '游戏目录');
      let resolvedTool = String(args.tool || 'auto').trim() || 'auto';
      if (resolvedTool === 'auto') {
        const files = await walkDirectory(dir, { maxFiles: 4000, maxDepth: 5 });
        resolvedTool = summarizeDirectory(files).recommendedTool;
      }
      const res = await unpackDesktop({
        ...args,
        source: dir,
        tool: resolvedTool,
        saveToDisk: args.saveToDisk !== false
      });
      return {
        content: [{
          type: 'text',
          text: JSON.stringify({
            ok: true,
            tool: resolvedTool,
            savedPath: res.savedPath || '',
            zipBytes: res.bytes?.length || 0,
            log: res.log || [],
            reports: res.reports || null
          }, null, 2)
        }]
      };
    }
    if (name === 'galgame_list_unpacked_packages') {
      const { listUnpackedZips } = await loadUnpackerDesktop();
      const files = await listUnpackedZips();
      return { content: [{ type: 'text', text: JSON.stringify({ count: files.length, dir: unpacked, files }, null, 2) }] };
    }
    if (name === 'galgame_inspect_game_package') {
      const { readUnpackedZip } = await loadUnpackerDesktop();
      let bytes;
      if (args.name) {
        bytes = await readUnpackedZip(args.name);
      } else if (typeof args.filePath === 'string' && path.isAbsolute(args.filePath) && !/^[\\/]{2}/.test(args.filePath)) {
        const resolved = await realpath(args.filePath);
        if (!/\.zip$/i.test(resolved)) throw new Error('仅支持检视 .zip 作品包');
        bytes = await readFile(resolved);
      } else {
        throw new Error(`请提供 ${unpacked}/ 下的文件名 name，或本地 .zip 文件的绝对路径 filePath`);
      }
      const game = await unpackGameZip(bytes);
      return {
        content: [{
          type: 'text',
          text: JSON.stringify({
            title: game.manifest.title,
            chapters: game.manifest.chapters || [],
            characters: (game.lore?.characters || game.manifest.characters || []).map(c => typeof c === 'string' ? c : c.name),
            endings: game.manifest.endings || [],
            assetCount: Object.keys(game.manifest.assets || {}).length,
            catalogCount: Object.keys(game.manifest.mediaCatalog || {}).length,
            issueCount: Object.keys(game.manifest.mediaIssues || {}).length,
            nodeCount: game.graph.nodes.length,
            loreWorldName: game.lore?.world?.name || '',
            subWorldsCount: Array.isArray(game.lore?.subworlds) ? game.lore.subworlds.length : 0,
            dialogueSamples: game.graph.nodes.filter(n => n.text).slice(0, 5).map(n => ({ id: n.id, speaker: n.speaker || '旁白', text: n.text.slice(0, 120) }))
          }, null, 2)
        }]
      };
    }
    if (name === 'galgame_pack_game_package') {
      const packed = await packStandardOrRawDir(args);
      return { content: [{ type: 'text', text: JSON.stringify(packed, null, 2) }] };
    }
    if (name === 'galgame_manage_unpacked_package') {
      const { deleteUnpackedZip, renameUnpackedZip } = await loadUnpackerDesktop();
      if (args.action === 'rename') {
        const res = await renameUnpackedZip(args.name, args.nextName);
        return { content: [{ type: 'text', text: JSON.stringify({ ok: true, action: 'rename', ...res }, null, 2) }] };
      }
      if (args.action === 'delete') {
        const res = await deleteUnpackedZip(args.name);
        return { content: [{ type: 'text', text: JSON.stringify({ ok: true, action: 'delete', ...res }, null, 2) }] };
      }
      return { isError: true, content: [{ type: 'text', text: 'action 仅支持 rename 或 delete' }] };
    }
    if (name === 'galgame_list_plugins') {
      return { content: [{ type: 'text', text: JSON.stringify(await listProjectPlugins(), null, 2) }] };
    }
    if (name === 'galgame_pack_plugin') {
      const rawDir = String(args.pluginDir || '').trim();
      if (!rawDir || rawDir !== path.basename(rawDir) || rawDir.includes('..')) {
        throw new Error('请指定 plugins/ 下的单级插件目录名');
      }
      const pluginDir = path.join(rootDir, 'plugins', rawDir);
      const st = await stat(pluginDir).catch(() => null);
      if (!st?.isDirectory()) throw new Error(`找不到插件目录 plugins/${rawDir}`);
      const manifest = JSON.parse(await readFile(path.join(pluginDir, 'manifest.json'), 'utf8'));
      const IGNORED = new Set(['.DS_Store', 'Thumbs.db', 'manifest.json']);
      const walked = await walkDirectory(pluginDir, { maxFiles: 2000, maxDepth: 8 });
      const extraFiles = {};
      for (const item of walked) {
        if (IGNORED.has(path.posix.basename(item.rel))) continue;
        extraFiles[item.rel] = await readFile(item.full);
      }
      const zipBytes = await packPluginZip(manifest, extraFiles);
      const outDir = path.join(rootDir, rootOffset, extensions);
      await mkdir(outDir, { recursive: true });
      const fileName = `${manifest.id}-v${manifest.version}.zip`;
      const outPath = path.join(outDir, fileName);
      await writeFile(outPath, zipBytes);
      return {
        content: [{
          type: 'text',
          text: JSON.stringify({
            ok: true,
            id: manifest.id,
            version: manifest.version,
            outputPath: path.relative(path.resolve(rootDir, rootOffset), outPath).replace(/\\/g, '/'),
            zipBytes: zipBytes.byteLength,
            fileCount: Object.keys(extraFiles).length + 1
          }, null, 2)
        }]
      };
    }
    if (name === 'galgame_list_external_mcp_servers') {
      const list = getExternalServers({ includeSecrets: false }).map(srv => ({
        id: srv.id,
        name: srv.name,
        url: srv.url,
        enabled: srv.enabled,
        allowAiCall: srv.allowAiCall,
        autoContext: srv.autoContext,
        discoveredTools: srv.discoveredTools.map(t => ({ name: t.name, description: t.description })),
        contextTools: srv.contextTools
      }));
      return { content: [{ type: 'text', text: JSON.stringify({ count: list.length, servers: list }, null, 2) }] };
    }
    if (name === 'galgame_call_external_mcp_tool') {
      const target = externalServers.find(s => s.id === args.serverId || s.name === args.serverId)
        || (args.serverUrl ? { url: String(args.serverUrl).trim(), apiKey: '', mcpTimeout: 20 } : null);
      if (!target) throw new Error('未找到指定的外部 MCP Server，请提供有效的 serverId 或 serverUrl');
      const output = await callExternalServerTool(
        target,
        args.toolName,
        args.arguments || {}
      );
      return { content: [{ type: 'text', text: String(output) }] };
    }

    return { isError: true, content: [{ type: 'text', text: `未知 MCP 工具：${name}` }] };
  }

  function closeSession(sid) {
    const s = sessions.get(sid);
    if (!s) return;
    clearInterval(s.pingTimer);
    sessions.delete(sid);
    for (const [rpcId, reqSlot] of samplingRequests.entries()) {
      if (reqSlot.sessionId === sid) {
        reqSlot.reject(new Error('MCP 会话已关闭'));
        samplingRequests.delete(rpcId);
      }
    }
    if (s.sseRes && !s.sseRes.writableEnded && !s.sseRes.destroyed) {
      try { s.sseRes.end(); } catch {}
    }
  }

  async function handleJsonRpc(msg, sessionId, req) {
    const { id, method, params = {} } = msg;
    const ok = result => ({ jsonrpc: '2.0', id, result });
    const err = (code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });

    try {
      if (method === 'initialize') {
        const version = SUPPORTED_VERSIONS.includes(params?.protocolVersion) ? params.protocolVersion : '2024-11-05';
        const sid = sessionId && sessions.has(sessionId) ? sessionId : (sessionId || crypto.randomUUID());
        const existing = sessions.get(sid);
        sessions.set(sid, {
          id: sid,
          createdAt: existing?.createdAt || Date.now(),
          protocolVersion: version,
          clientInfo: params?.clientInfo || {},
          capabilities: params?.capabilities || {},
          sseRes: existing?.sseRes || null,
          pingTimer: existing?.pingTimer || null
        });
        return {
          sessionId: sid,
          response: ok({
            protocolVersion: version,
            capabilities: {
              tools: { listChanged: false },
              resources: { subscribe: false, listChanged: false },
              prompts: { listChanged: false }
            },
            serverInfo: { name: 'galgame-mcp', version: '1.0.0' },
            instructions: '当用户在「MCP 服务管理」启用接手或连接本服务时，可循环调用 galgame_wait_for_turn + galgame_submit_reply 在 WebUI 中直接响应玩家对话；也可随时调用 galgame_unpack_* / galgame_pack_* 工具协助完成游戏解包、作品检查与打包工作。'
          })
        };
      }
      if (method === 'ping') {
        return { sessionId, response: ok({}) };
      }
      if (method === 'tools/list') {
        return { sessionId, response: ok({ tools: TOOLS }) };
      }
      if (method === 'tools/call') {
        if (!params?.name) return { sessionId, response: err(-32602, '缺少工具名称 params.name') };
        const result = await callTool(params.name, params.arguments || {}, req);
        return { sessionId, response: ok(result) };
      }
      if (method === 'resources/list') {
        return {
          sessionId,
          response: ok({
            resources: [
              {
                uri: 'galgame://pending-turns',
                name: '待处理剧情对话队列',
                description: '查看当前正在等待外部 MCP Agent 接手的 gAlgame 对话任务列表',
                mimeType: 'application/json'
              },
              {
                uri: 'galgame://unpacked-packages',
                name: '本机已解包/打包作品包列表',
                description: `查看 ${unpacked}/ 中的标准 .zip 作品包`,
                mimeType: 'application/json'
              },
              {
                uri: 'galgame://plugins',
                name: '项目插件列表',
                description: `查看 plugins/ 源码插件与 ${extensions}/ 插件压缩包`,
                mimeType: 'application/json'
              }
            ]
          })
        };
      }
      if (method === 'resources/read') {
        if (params?.uri === 'galgame://pending-turns') {
          const turns = [...pendingTurns.values()].map(t => serializePendingTurn(t, true));
          return {
            sessionId,
            response: ok({
              contents: [{ uri: 'galgame://pending-turns', mimeType: 'application/json', text: JSON.stringify({ pendingCount: turns.length, turns }, null, 2) }]
            })
          };
        }
        if (params?.uri === 'galgame://unpacked-packages') {
          const { listUnpackedZips } = await loadUnpackerDesktop();
          const files = await listUnpackedZips();
          return {
            sessionId,
            response: ok({
              contents: [{ uri: 'galgame://unpacked-packages', mimeType: 'application/json', text: JSON.stringify({ count: files.length, files }, null, 2) }]
            })
          };
        }
        if (params?.uri === 'galgame://plugins') {
          return {
            sessionId,
            response: ok({
              contents: [{ uri: 'galgame://plugins', mimeType: 'application/json', text: JSON.stringify(await listProjectPlugins(), null, 2) }]
            })
          };
        }
        return { sessionId, response: err(-32602, `未知资源 URI：${params?.uri || ''}`) };
      }
      if (method === 'prompts/list') {
        return {
          sessionId,
          response: ok({
            prompts: [
              {
                name: 'galgame_takeover_guide',
                description: '指导外部 Agent 接手 gAlgame 视觉小说导演与角色扮演循环',
                arguments: [
                  { name: 'channel', description: '可选：指定接手频道（默认 default）', required: false }
                ]
              },
              {
                name: 'galgame_unpack_pack_guide',
                description: '指导外部 Agent 使用 gAlgame MCP 工具完成游戏解包、剧本整理与重新打包',
                arguments: [
                  { name: 'sourceDir', description: '游戏源目录或工作目录绝对路径', required: false }
                ]
              }
            ]
          })
        };
      }
      if (method === 'prompts/get') {
        if (params?.name === 'galgame_takeover_guide') {
          const channel = params?.arguments?.channel ? `，channel="${params.arguments.channel}"` : '';
          return {
            sessionId,
            response: ok({
              description: 'gAlgame MCP 对话接手工作流',
              messages: [
                {
                  role: 'user',
                  content: {
                    type: 'text',
                    text: `你正在作为 gAlgame AI 视觉小说的叙事引擎接管玩家对话。请循环执行：\n1. 调用 galgame_wait_for_turn（timeoutSeconds=60${channel}）等待下一幕剧情请求。\n2. 收到请求中的 messages 与要求后，直接使用你当前的模型生成符合系统格式（通常为包含 speaker、text、mood、choices 等字段的 JSON）的剧情回复。\n3. 可先调用 galgame_stream_chunk 推送增量片段，最终调用 galgame_submit_reply（传入 requestId 与 replyText 或结构化字段）完成本轮。\n4. 完成后继续等待下一轮。`
                  }
                }
              ]
            })
          };
        }
        if (params?.name === 'galgame_unpack_pack_guide') {
          const srcHint = params?.arguments?.sourceDir ? `目标路径：${params.arguments.sourceDir}\n` : '';
          return {
            sessionId,
            response: ok({
              description: 'gAlgame MCP 解包与打包工作流',
              messages: [
                {
                  role: 'user',
                  content: {
                    type: 'text',
                    text: `${srcHint}请按以下顺序调用 gAlgame MCP 项目工具：\n1. 调用 galgame_unpack_inspect_directory 分析目录结构并获取推荐解包工具。\n2. 调用 galgame_unpack_game（传入 authorized=true）完成解包，产物将保存至 ${unpacked}/。\n3. 使用 galgame_inspect_game_package 检视作品包的 manifest / graph / lore。\n4. 修改或汉化后调用 galgame_pack_game_package 重新校验并打包成标准 .zip。`
                  }
                }
              ]
            })
          };
        }
        return { sessionId, response: err(-32602, `未知提示模板：${params?.name || ''}`) };
      }
      return { sessionId, response: err(-32601, `不支持的 MCP 方法：${method}`) };
    } catch (error) {
      return { sessionId, response: err(-32000, error.message || 'MCP 请求处理失败') };
    }
  }

  async function handleMcpHttp(req, res, { rawBody, json }) {
    const auth = checkAuth(req);
    if (!auth.ok) return json(res, auth.status, { error: auth.error });

    const reqSessionId = String(req.headers['mcp-session-id'] || '').trim();

    if (req.method === 'DELETE') {
      if (reqSessionId) closeSession(reqSessionId);
      res.writeHead(204, { 'Cache-Control': 'no-store' });
      res.end();
      return;
    }

    if (req.method === 'GET') {
      const sid = reqSessionId || crypto.randomUUID();
      const existing = sessions.get(sid);
      if (existing?.pingTimer) clearInterval(existing.pingTimer);
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store',
        Connection: 'keep-alive',
        'Mcp-Session-Id': sid
      });
      res.write(': connected\n\n');
      const pingTimer = setInterval(() => {
        if (!res.destroyed && !res.writableEnded) {
          try { res.write(': ping\n\n'); } catch {}
        }
      }, 25000);
      pingTimer.unref?.();
      sessions.set(sid, {
        id: sid,
        createdAt: existing?.createdAt || Date.now(),
        protocolVersion: existing?.protocolVersion || '2024-11-05',
        clientInfo: existing?.clientInfo || {},
        capabilities: existing?.capabilities || {},
        sseRes: res,
        pingTimer
      });
      req.on('close', () => {
        const current = sessions.get(sid);
        if (current && current.sseRes === res) {
          clearInterval(current.pingTimer);
          current.sseRes = null;
          current.pingTimer = null;
        }
      });
      return;
    }

    if (req.method !== 'POST') {
      return json(res, 405, { error: 'MCP 仅支持 GET / POST / DELETE' });
    }

    const raw = await rawBody(req, 8 * 1024 * 1024);
    let parsed;
    try {
      parsed = JSON.parse(raw.toString('utf8'));
    } catch {
      return json(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: '无效 JSON' } });
    }

    const items = Array.isArray(parsed) ? parsed : [parsed];
    if (!items.length) {
      return json(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32600, message: '空批处理请求' } });
    }

    const results = [];
    let outSessionId = reqSessionId;
    for (const msg of items) {
      if (!msg || typeof msg !== 'object') {
        results.push({ jsonrpc: '2.0', id: null, error: { code: -32600, message: '无效 JSON-RPC 请求' } });
        continue;
      }
      if (msg.id !== undefined && !msg.method && ('result' in msg || 'error' in msg)) {
        const slot = samplingRequests.get(msg.id);
        if (slot) slot.resolve(msg);
        continue;
      }
      if (msg.id === undefined) {
        continue;
      }
      const handled = await handleJsonRpc(msg, outSessionId, req);
      if (handled.sessionId) outSessionId = handled.sessionId;
      if (handled.response) results.push(handled.response);
    }

    if (!results.length) {
      if (outSessionId) res.setHeader('Mcp-Session-Id', outSessionId);
      res.writeHead(202, { 'Cache-Control': 'no-store' });
      res.end();
      return;
    }

    if (outSessionId) res.setHeader('Mcp-Session-Id', outSessionId);
    return json(res, 200, Array.isArray(parsed) ? results : results[0]);
  }

  function close() {
    for (const sid of [...sessions.keys()]) closeSession(sid);
    for (const w of [...waiters]) {
      waiters.delete(w);
      clearTimeout(w.timer);
      w.cleanup?.();
      w.resolve({ status: 'closed', pendingCount: 0 });
    }
    for (const [id] of [...pendingTurns.entries()]) {
      cancelPendingTurn(id, '服务已关闭');
    }
    contextCache.clear();
  }

  return {
    setAuthToken,
    setExternalServers,
    getExternalServers,
    listExternalServerTools,
    callExternalServerTool,
    getActiveDynamicTools,
    collectAutoContext,
    isAuthorized,
    getStatus,
    enqueueTurn,
    cancelPendingTurn,
    handleMcpHttp,
    close
  };
}
