export function createPluginRuntime(host) {
  const {
    getState, showModal, getModal,
    button, iconButton, field, select, confirmAction,
    setMarkup, api, save, syncChrome, toast, render, copySnippetText,
    getMcpBridgeStatus, setMcpBridgeStatus, refreshMcpBridgeStatus, syncMcpBridgeConfig,
    I, E
  } = host;

  const MONOGRAM_COLORS = ['#ea580c', '#16a34a', '#2563eb', '#7c3aed', '#db2777', '#0d9488'];
  const BUILTIN_LOCAL_TOOLS = [
    ['galgame_status', '查看本地 MCP 状态与待接手队列'],
    ['galgame_list_pending_turns', '列出待接手的 WebUI 对话任务'],
    ['galgame_wait_for_turn', '挂起等待玩家发言并接手处理'],
    ['galgame_stream_chunk', '向 WebUI 推送流式对白文本'],
    ['galgame_submit_reply', '提交对白回复与舞台指令（Mood/Action/CG）'],
    ['galgame_reject_turn', '拒接或取消指定对话任务'],
    ['galgame_unpack_list_tools', '列出可用的本机与内置解包引擎'],
    ['galgame_unpack_inspect_directory', '扫描游戏安装目录结构与封包格式'],
    ['galgame_unpack_game', '执行解包引擎提取脚本、立绘、背景与音频'],
    ['galgame_list_unpacked_packages', '列出已解包的本机作品'],
    ['galgame_inspect_game_package', '检视指定作品包的脚本剧情、人物与目录'],
    ['galgame_pack_game_package', '校验并打包目录为标准 .zip 作品包'],
    ['galgame_manage_unpacked_package', '重命名或清理暂存的解包目录'],
    ['galgame_list_plugins', '列出工作区可用插件模块'],
    ['galgame_pack_plugin', '打包插件目录为可分发 .zip 插件'],
    ['galgame_list_external_mcp_servers', '查看已配置的外部 MCP 服务及工具'],
    ['galgame_call_external_mcp_tool', '代调用外部 MCP 工具（天气/位置等）']
  ];

  let activeTab = 'external';
  let jsonEditorOpen = false;
  let jsonDraft = '';
  let jsonError = '';
  let localAccordionOpen = false;
  const expandedServers = new Set();
  const guideVisibleServers = new Set();
  let inspectedTool = null; // { serverId, toolName }
  let testArgsText = '{}';
  let testOutput = '';
  let contextPreview = '';
  let gutterBoundEl = null;

  const DEFAULT_MCP = {
    takeoverMode: 'auto',
    channel: 'default',
    timeout: 180,
    token: '',
    externalServers: []
  };

  function ensureMcpSettings() {
    const S = getState();
    S.settings.mcp = {
      ...DEFAULT_MCP,
      ...(S.settings.mcp || {}),
      externalServers: Array.isArray(S.settings.mcp?.externalServers) ? S.settings.mcp.externalServers : []
    };
    return S.settings.mcp;
  }

  function monogramColor(name = '') {
    let hash = 0;
    for (let i = 0; i < name.length; i++) hash = ((hash << 5) - hash + name.charCodeAt(i)) | 0;
    return MONOGRAM_COLORS[Math.abs(hash) % MONOGRAM_COLORS.length];
  }

  function monogramLetter(name = '') {
    const ch = String(name || 'M').trim().charAt(0).toUpperCase();
    return /[A-Z0-9\u4e00-\u9fa5]/.test(ch) ? ch : 'M';
  }

  function serversToMcpJson(servers = []) {
    const mcpServers = {};
    for (const srv of servers) {
      if (!srv || !srv.name) continue;
      let key = String(srv.name).trim() || srv.id;
      while (Object.prototype.hasOwnProperty.call(mcpServers, key)) key = `${key}_${Object.keys(mcpServers).length + 1}`;
      const entry = {};
      if (srv.type === 'stdio' || (!srv.url && srv.command)) {
        entry.type = 'stdio';
        entry.command = srv.command || '';
        entry.args = Array.isArray(srv.args) ? srv.args : [];
        if (srv.env && Object.keys(srv.env).length) entry.env = srv.env;
      } else {
        entry.type = 'http';
        entry.url = srv.url || '';
        const hdrs = { ...(srv.headers || {}) };
        if (srv.apiKey && !Object.keys(hdrs).some(k => k.toLowerCase() === 'authorization')) {
          hdrs.Authorization = `Bearer ${srv.apiKey}`;
        }
        if (Object.keys(hdrs).length) entry.headers = hdrs;
      }
      if (srv.description) entry.description = srv.description;
      if (Number.isFinite(Number(srv.mcpTimeout)) && Number(srv.mcpTimeout) !== 15) entry.timeout = Number(srv.mcpTimeout);
      if (srv.enabled === false) entry.disabled = true;
      mcpServers[key] = entry;
    }
    return JSON.stringify({ mcpServers }, null, 2);
  }

  function parseMcpJsonToServers(rawText, previousServers = []) {
    let parsed;
    try { parsed = JSON.parse(rawText); } catch (err) { throw new Error(`JSON 语法错误：${err.message}`); }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('配置根节点必须是 JSON 对象，例如 { "mcpServers": { ... } }');
    }
    const mapObj = (parsed.mcpServers && typeof parsed.mcpServers === 'object' && !Array.isArray(parsed.mcpServers))
      ? parsed.mcpServers
      : parsed;

    const prevByName = new Map(previousServers.map(s => [String(s.name || '').trim(), s]));
    const nextList = [];

    for (const [name, cfg] of Object.entries(mapObj)) {
      const cleanName = String(name || '').trim();
      if (!cleanName || !cfg || typeof cfg !== 'object' || Array.isArray(cfg)) continue;
      const isStdio = cfg.type === 'stdio' || (!cfg.url && !cfg.baseUrl && typeof cfg.command === 'string' && cfg.command.trim());
      const url = String(cfg.url || cfg.baseUrl || '').trim();
      const command = String(cfg.command || '').trim();

      if (isStdio) {
        if (window.AndroidBridge) throw new Error('Android MCP 仅支持 HTTP(S) 地址');
        if (!command) throw new Error(`服务「${cleanName}」类型为 stdio，必须填写 command`);
      } else {
        if (!url) throw new Error(`服务「${cleanName}」必须填写有效的 url 或 command`);
        let u;
        try { u = new URL(url); } catch { throw new Error(`服务「${cleanName}」的 url 格式无效：${url}`); }
        if (!['http:', 'https:'].includes(u.protocol)) throw new Error(`服务「${cleanName}」仅支持 HTTP/HTTPS 地址`);
      }

      const prev = prevByName.get(cleanName);
      const headers = cfg.headers && typeof cfg.headers === 'object' && !Array.isArray(cfg.headers)
        ? Object.fromEntries(Object.entries(cfg.headers).map(([k, v]) => [k, String(v ?? '')]))
        : {};
      const authHdrKey = Object.keys(headers).find(k => k.toLowerCase() === 'authorization');
      let apiKey = typeof cfg.apiKey === 'string' ? cfg.apiKey.trim() : '';
      if (!apiKey && authHdrKey && /^Bearer\s+(.+)$/i.test(headers[authHdrKey])) {
        apiKey = headers[authHdrKey].replace(/^Bearer\s+/i, '').trim();
      }
      if (!apiKey && prev?.apiKey) apiKey = prev.apiKey;

      const args = Array.isArray(cfg.args) ? cfg.args.map(a => String(a)) : [];
      const env = cfg.env && typeof cfg.env === 'object' && !Array.isArray(cfg.env)
        ? Object.fromEntries(Object.entries(cfg.env).map(([k, v]) => [k, String(v ?? '')]))
        : {};

      const endpointChanged = prev
        ? (prev.type !== (isStdio ? 'stdio' : 'http') || prev.url !== url || prev.command !== command || JSON.stringify(prev.args || []) !== JSON.stringify(args))
        : true;

      nextList.push({
        id: prev?.id || `ext-${crypto.randomUUID().slice(0, 8)}`,
        name: cleanName.slice(0, 60),
        type: isStdio ? 'stdio' : 'http',
        url,
        headers,
        command,
        args,
        env,
        description: typeof cfg.description === 'string' ? cfg.description : (prev?.description || ''),
        apiKey,
        mcpTimeout: Math.min(120, Math.max(5, Number(cfg.timeout || cfg.mcpTimeout || prev?.mcpTimeout || 15))),
        enabled: cfg.disabled === true ? false : cfg.enabled !== false,
        allowAiCall: prev?.allowAiCall ?? true,
        autoContext: prev?.autoContext ?? true,
        discoveredTools: endpointChanged ? [] : (prev?.discoveredTools || []),
        disabledTools: endpointChanged ? [] : (prev?.disabledTools || []),
        contextTools: endpointChanged ? [] : (prev?.contextTools || []),
        lastError: endpointChanged ? '' : (prev?.lastError || ''),
        lastLog: endpointChanged ? '' : (prev?.lastLog || ''),
        lastCheckedAt: endpointChanged ? '' : (prev?.lastCheckedAt || '')
      });
    }
    return nextList;
  }

  function syncJsonGutter() {
    const modal = getModal();
    const ta = modal?.querySelector('#mcp-json-editor-textarea');
    const gutter = modal?.querySelector('.mcp-json-gutter');
    if (!ta || !gutter) return;
    const lineCount = Math.max(1, (ta.value || '').split('\n').length);
    const lines = [];
    for (let i = 1; i <= lineCount; i++) lines.push(i);
    gutter.textContent = lines.join('\n');
    gutter.scrollTop = ta.scrollTop;
    if (gutterBoundEl !== ta) {
      gutterBoundEl = ta;
      ta.addEventListener('input', () => {
        jsonDraft = ta.value;
        syncJsonGutter();
      });
      ta.addEventListener('scroll', () => {
        const g = modal?.querySelector('.mcp-json-gutter');
        if (g) g.scrollTop = ta.scrollTop;
      });
    }
  }

  function renderModalInPlace() {
    const modal = getModal();
    const container = modal?.open ? modal.querySelector('#mcp-manager-root') : null;
    if (!container) return;
    setMarkup(container, managerBodyHtml());
    if (jsonEditorOpen) syncJsonGutter();
  }

  async function probeExternalServer(srv) {
    try {
      const res = await api('mcp/external/list-tools', { server: srv });
      srv.discoveredTools = Array.isArray(res.tools) ? res.tools : [];
      srv.lastError = '';
      srv.lastLog = '';
      srv.lastCheckedAt = new Date().toISOString();
      return { ok: true, count: srv.discoveredTools.length };
    } catch (err) {
      srv.lastError = err?.message || 'MCP 服务连接失败';
      srv.lastLog = `[${new Date().toISOString()}] ${srv.name} (${srv.type === 'stdio' ? `${srv.command} ${(srv.args || []).join(' ')}` : srv.url})\n${srv.lastError}`;
      srv.lastCheckedAt = new Date().toISOString();
      return { ok: false, error: srv.lastError };
    }
  }

  function serverTabHtml() {
    const mcp = ensureMcpSettings();
    const status = getMcpBridgeStatus?.();
    const origin = typeof location !== 'undefined' && location.origin?.startsWith('http') ? location.origin : 'http://127.0.0.1:721';
    const endpoint = status?.endpoint || `${origin}/mcp`;
    const stdioScript = status?.stdioScript || 'mcp-server.mjs';
    const token = String(mcp.token || '').trim();
    const channel = String(mcp.channel || 'default').trim() || 'default';

    const httpConfig = {
      mcpServers: {
        galgame: {
          url: endpoint,
          ...(token ? { headers: { Authorization: `Bearer ${token}` } } : {})
        }
      }
    };
    const stdioConfig = {
      mcpServers: {
        galgame: {
          command: status?.nodePath || 'node',
          args: [stdioScript, '--url', endpoint],
          ...(token ? { env: { GALGAME_MCP_TOKEN: token } } : {})
        }
      }
    };
    const agentPromptTemplate = [
      '请先连接 gAlgame 本机 MCP 服务（以下 Streamable HTTP 与 Stdio 两种方式任选其一配置到你的 mcpServers 中）：',
      '',
      '【方式 A · Streamable HTTP（推荐）】',
      JSON.stringify(httpConfig, null, 2),
      '',
      '【方式 B · Stdio 启动器（桌面 CLI）】',
      JSON.stringify(stdioConfig, null, 2),
      '',
      '连接成功后，请按以下流程协作：',
      `1. 接手 WebUI 玩家对话：循环调用 galgame_wait_for_turn（channel="${channel}"）等待玩家输入；使用你自身的模型额度按返回的 messages 创作视觉小说台词/分支，流式片段可通过 galgame_stream_chunk 推送，最终调用 galgame_submit_reply 提交（或 galgame_reject_turn 拒接）。`,
      '2. 作品解包与打包：可调用 galgame_unpack_list_tools / galgame_unpack_inspect_directory / galgame_unpack_game 提取脚本与立绘/背景素材，并用 galgame_inspect_game_package / galgame_pack_game_package 检视或校验打包标准 .zip。',
      '3. 外部环境能力：如需天气、位置等实时环境要素，可先用 galgame_list_external_mcp_servers 查看再调用 galgame_call_external_mcp_tool。'
    ].join('\n');
    const sessions = status?.sessions || [];
    const pending = status?.pendingTurns || [];
    const agentOnline = (status?.waitingAgents || 0) > 0 || (status?.samplingClients || 0) > 0;

    return `
      <div class="mcp-local-hero">
        <div class="mcp-local-hero-info">
          <span class="mcp-dot ${agentOnline ? 'is-ok' : 'is-idle'}"></span>
          <strong>本机 MCP 端点</strong>
          <code>${E(endpoint)}</code>
          <span class="mcp-local-metrics">${agentOnline ? '外部 Agent 在线' : '等待接入'} · 会话 ${status?.activeSessions ?? 0} · 等待 ${status?.waitingAgents ?? 0}</span>
        </div>
        <div class="inline-actions" style="margin-top:0">
          ${button('mcp-mgr-copy-json', '复制 HTTP 配置', 'copy', 'quiet compact', `data-snippet="${E(JSON.stringify(httpConfig, null, 2))}"`)}
          ${button('mcp-mgr-copy-json', '复制 Stdio 配置', 'copy', 'quiet compact', `data-snippet="${E(JSON.stringify(stdioConfig, null, 2))}"`)}
          ${button('mcp-mgr-copy-json', '复制接手提示词', 'copy', 'quiet compact', `data-snippet="${E(agentPromptTemplate)}"`)}
          ${iconButton('mcp-mgr-refresh', '刷新状态', 'refresh')}
        </div>
      </div>

      ${sessions.length ? `
        <div class="mcp-session-list" style="margin-bottom:10px">
          ${sessions.map(s => `<span class="char-spec-badge">${E(s.clientName)}${s.clientVersion ? ` v${E(s.clientVersion)}` : ''}${s.sampling ? ' · Sampling' : ''}</span>`).join('')}
        </div>
      ` : ''}

      ${window.AndroidBridge ? `
        <div class="settings-note" style="margin-bottom:12px">${I('info')}<span>Android 端不支持托管桌面本机 MCP Server，请在电脑桌面端启动，或切换到「我的 MCP」使用外部服务。</span></div>
      ` : `
        <form id="mcp-server-settings-form" class="panel mcp-local-form">
          <div class="mcp-local-grid">
            ${select('对话接手策略', 'takeoverMode', mcp.takeoverMode || 'auto', [
              ['auto', '自动接手（外部在线时）'],
              ['always', '始终由外部接手'],
              ['off', '仅开放工具（不接手对话）']
            ])}
            ${field('接手频道', 'channel', channel, { placeholder: 'default' })}
            ${field('等待超时（秒）', 'timeout', mcp.timeout ?? 180, { type: 'number', min: 15, max: 600 })}
            ${field('Bearer Token（可选）', 'token', token, { full: true, type: 'password', placeholder: '留空则仅允许 127.0.0.1 本机访问（建议连接外部 Agent 时按需填写）' })}
          </div>
          <div class="inline-actions" style="margin-top:10px">
            <button type="submit" class="btn primary compact">${I('check')}<span>保存配置</span></button>
            ${button('mcp-mgr-test-turn', '发送测试对话任务', 'play', 'quiet compact')}
          </div>
        </form>

        <article class="mcp-acc-card ${localAccordionOpen ? 'is-open' : ''}" style="margin-bottom:10px">
          <div class="mcp-acc-head">
            <button type="button" class="mcp-acc-trigger" data-action="mcp-local-toggle-tools">
              <span class="mcp-chevron">${localAccordionOpen ? '▾' : '▸'}</span>
              <span class="mcp-monogram" style="background:#16a34a">G</span>
              <span class="mcp-acc-title-wrap">
                <span class="mcp-acc-name-row">
                  <strong>galgame</strong>
                  <span class="mcp-dot is-ok"></span>
                </span>
                <small>内置服务（对话接手 / 解包打包 / 外部代调） · ${BUILTIN_LOCAL_TOOLS.length}/${BUILTIN_LOCAL_TOOLS.length} 个工具已启用</small>
              </span>
            </button>
          </div>
          ${localAccordionOpen ? `
            <div class="mcp-acc-body">
              <div class="mcp-tool-pills">
                ${BUILTIN_LOCAL_TOOLS.map(([name, desc]) => `
                  <span class="mcp-tool-pill is-readonly" title="${E(desc)}">${E(name)}</span>
                `).join('')}
              </div>
            </div>
          ` : ''}
        </article>

        <details class="mcp-tools-fold">
          <summary>Agent 一键接入提示词模板（复制粘贴给外部 Agent 即可连接并调用）</summary>
          <div class="mcp-snippet-card" style="margin-top:10px">
            <div class="mcp-snippet-head">
              <strong>可直接粘贴给 Claude Code / Codex CLI / Cursor / Antigravity</strong>
              ${button('mcp-mgr-copy-json', '复制完整模板', 'copy', 'primary compact', `data-snippet="${E(agentPromptTemplate)}"`)}
            </div>
            <pre class="mcp-code mcp-unified-prompt">${E(agentPromptTemplate)}</pre>
          </div>
        </details>

        ${pending.length ? `
          <div class="mcp-pending-list">
            <strong style="font-size:12.5px">等待外部 Agent 回复的任务：</strong>
            ${pending.map(item => `
              <div class="mcp-pending-item">
                <span><code>${E(item.channel)}</code> · ${E(item.preview || '等待回复…')}</span>
                ${button('mcp-mgr-cancel-turn', '取消', 'close', 'quiet compact danger-text', `data-request-id="${E(item.requestId)}"`)}
              </div>
            `).join('')}
          </div>
        ` : ''}
      `}
    `;
  }

  function externalJsonEditorHtml() {
    const httpExample = {
      type: 'http',
      url: 'http://127.0.0.1:3001/mcp',
      headers: { Authorization: 'Bearer your-token' }
    };
    const stdioExample = {
      type: 'stdio',
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-everything'],
      env: {},
      disabled: false
    };
    return `
      <div class="mcp-json-editor-bar">
        <button type="button" class="btn quiet compact" data-action="mcp-ext-close-json">‹ 返回 MCP 列表</button>
        <div class="inline-actions" style="margin-top:0">
          <button type="button" class="btn quiet compact" data-action="mcp-ext-insert-sample" data-sample="http" data-json="${E(JSON.stringify(httpExample))}">+ HTTP 示例</button>
          ${window.AndroidBridge ? '' : `<button type="button" class="btn quiet compact" data-action="mcp-ext-insert-sample" data-sample="stdio" data-json="${E(JSON.stringify(stdioExample))}">+ Stdio 示例</button>`}
          <button type="button" class="btn quiet compact" data-action="mcp-ext-close-json">取消</button>
          <button type="button" class="btn primary compact" data-action="mcp-ext-save-json">${I('check')}<span>保存</span></button>
        </div>
      </div>
      <div class="mcp-json-path-bar">
        <span>配置格式：<code>mcpServers JSON</code>（支持 Streamable HTTP 与本机 Stdio 命令，保存后自动刷新工具）</span>
      </div>
      <div class="mcp-json-editor-wrap">
        <pre class="mcp-json-gutter" aria-hidden="true">1</pre>
        <textarea id="mcp-json-editor-textarea" class="mcp-json-textarea" spellcheck="false" aria-label="MCP mcpServers JSON 编辑器">${E(jsonDraft)}</textarea>
      </div>
      ${jsonError ? `<p class="form-error" role="alert" style="margin-top:8px">${E(jsonError)}</p>` : ''}
    `;
  }

  function externalTabHtml() {
    if (jsonEditorOpen) return externalJsonEditorHtml();

    const mcp = ensureMcpSettings();
    const servers = mcp.externalServers || [];
    const enabledServersCount = servers.filter(s => s.enabled !== false).length;

    return `
      <div class="mcp-list-head">
        <strong>我的 MCP (${servers.length})</strong>
        <div class="mcp-list-head-right">
          <span class="muted">${enabledServersCount} 启用</span>
          ${button('mcp-ext-open-json', '编辑 JSON', 'edit', 'quiet compact')}
          ${button('mcp-ext-preview-context', '环境预览', 'refresh', 'quiet compact')}
        </div>
      </div>

      ${contextPreview ? `<pre class="mcp-code" style="margin-bottom:12px">${E(contextPreview)}</pre>` : ''}

      ${servers.length ? `
        <div class="mcp-acc-list">
          ${servers.map(srv => {
            const tools = srv.discoveredTools || [];
            const disabledSet = new Set(srv.disabledTools || []);
            const pinned = new Map((srv.contextTools || []).map(ct => [ct.toolName, ct]));
            const enabledToolsCount = tools.filter(t => !disabledSet.has(t.name)).length;
            const isOpen = expandedServers.has(srv.id) || Boolean(srv.lastError && !tools.length);
            const hasErr = Boolean(srv.lastError);
            const dotCls = srv.enabled === false ? 'is-idle' : (hasErr ? 'is-err' : (tools.length || srv.lastCheckedAt ? 'is-ok' : 'is-idle'));
            const activeInspection = inspectedTool?.serverId === srv.id
              ? tools.find(t => t.name === inspectedTool.toolName) || null
              : null;

            return `
              <article class="mcp-acc-card ${isOpen ? 'is-open' : ''} ${srv.enabled === false ? 'is-disabled' : ''}">
                <div class="mcp-acc-head">
                  <button type="button" class="mcp-acc-trigger" data-action="mcp-ext-expand" data-server-id="${E(srv.id)}">
                    <span class="mcp-chevron">${isOpen ? '▾' : '▸'}</span>
                    <span class="mcp-monogram" style="background:${monogramColor(srv.name)}">${E(monogramLetter(srv.name))}</span>
                    <span class="mcp-acc-title-wrap">
                      <span class="mcp-acc-name-row">
                        <strong>${E(srv.name)}</strong>
                        <span class="mcp-dot ${dotCls}"></span>
                        <span class="mcp-transport-tag">${srv.type === 'stdio' ? 'STDIO' : 'HTTP'}</span>
                      </span>
                      <small>${tools.length ? `${enabledToolsCount}/${tools.length} 个工具已启用` : (hasErr ? '连接异常 · 点击展开查看日志' : '尚未拉取工具 · 点击右侧重连')}</small>
                    </span>
                  </button>
                  <div class="mcp-acc-actions">
                    ${iconButton('mcp-ext-fetch-tools', '重新连接并拉取工具', 'refresh', `data-server-id="${E(srv.id)}"`)}
                    ${iconButton('mcp-ext-delete', '删除此 MCP', 'trash', `data-server-id="${E(srv.id)}"`, 'danger')}
                    <label class="mcp-switch" title="${srv.enabled === false ? '启用服务' : '停用服务'}">
                      <input type="checkbox" role="switch" data-mcp-srv-toggle="1" data-server-id="${E(srv.id)}" ${srv.enabled !== false ? 'checked' : ''} />
                    </label>
                  </div>
                </div>

                ${isOpen ? `
                  <div class="mcp-acc-body">
                    ${hasErr ? `
                      <div class="mcp-err-box">
                        <div class="mcp-err-text">${E(srv.lastError)}</div>
                        <div class="mcp-err-actions">
                          <button type="button" class="text-btn" data-action="mcp-ext-fetch-tools" data-server-id="${E(srv.id)}">↻ 重连</button>
                          <button type="button" class="text-btn" data-action="mcp-ext-toggle-guide" data-server-id="${E(srv.id)}">↗ 操作指引</button>
                          <button type="button" class="text-btn" data-action="mcp-ext-copy-log" data-server-id="${E(srv.id)}">📋 复制日志</button>
                        </div>
                        ${guideVisibleServers.has(srv.id) ? `
                          <div class="mcp-guide-note">
                            ${srv.type === 'stdio'
                              ? `检查启动命令 <code>${E(srv.command)}</code> 与参数路径是否存在；Node/Python 服务请确保能在当前桌面环境正常执行并输出 JSON-RPC。`
                              : `检查 Streamable HTTP 地址 <code>${E(srv.url)}</code> 是否已启动，以及 <code>headers.Authorization</code> 鉴权令牌是否正确。`}
                          </div>
                        ` : ''}
                      </div>
                    ` : ''}

                    <div class="mcp-policy-row">
                      ${window.AndroidBridge ? '' : `<label class="mcp-policy-check">
                        <input type="checkbox" data-mcp-policy="allowAiCall" data-server-id="${E(srv.id)}" ${srv.allowAiCall !== false ? 'checked' : ''} />
                        <span>允许对话 AI 自主调用工具</span>
                      </label>`}
                      <label class="mcp-policy-check">
                        <input type="checkbox" data-mcp-policy="autoContext" data-server-id="${E(srv.id)}" ${srv.autoContext !== false ? 'checked' : ''} />
                        <span>对话前自动注入环境要素</span>
                      </label>
                      <button type="button" class="btn quiet compact" data-action="mcp-ext-open-json" data-server-id="${E(srv.id)}">编辑 JSON</button>
                    </div>

                    ${tools.length ? `
                      <div class="mcp-tools-toolbar">
                        <small class="muted">点击任意工具芯片查看说明、启停或在线测试调用：</small>
                        <div class="inline-actions" style="margin-top:0">
                          <button type="button" class="text-btn" data-action="mcp-ext-tools-all" data-server-id="${E(srv.id)}">全选</button>
                          <button type="button" class="text-btn" data-action="mcp-ext-tools-none" data-server-id="${E(srv.id)}">全禁</button>
                        </div>
                      </div>
                      <div class="mcp-tool-pills">
                        ${tools.map(t => {
                          const off = disabledSet.has(t.name);
                          const selected = activeInspection?.name === t.name;
                          const ctxEntry = pinned.get(t.name);
                          const hasCtx = Boolean(ctxEntry && ctxEntry.enabled !== false);
                          return `
                            <button type="button"
                                    class="mcp-tool-pill ${off ? 'is-off' : ''} ${selected ? 'is-selected' : ''} ${hasCtx ? 'has-ctx' : ''}"
                                    data-action="mcp-ext-inspect-tool"
                                    data-server-id="${E(srv.id)}"
                                    data-tool-name="${E(t.name)}"
                                    title="${E(t.description || t.name)}">
                              ${hasCtx ? '<span class="mcp-pill-ctx-dot" title="已启用自动注入上下文"></span>' : ''}
                              <span>${E(t.name)}</span>
                            </button>
                          `;
                        }).join('')}
                      </div>

                      ${activeInspection ? (() => {
                        const ct = pinned.get(activeInspection.name);
                        const ctxChecked = Boolean(ct && ct.enabled !== false);
                        const toolEnabled = !disabledSet.has(activeInspection.name);
                        const props = activeInspection.inputSchema?.properties ? Object.keys(activeInspection.inputSchema.properties) : [];
                        return `
                          <div class="mcp-tool-inspector">
                            <div class="mcp-tool-inspector-head">
                              <div>
                                <code>${E(activeInspection.name)}</code>
                                <small class="muted">${E(activeInspection.description || '无描述')}${props.length ? ` · 参数：${E(props.join(', '))}` : ''}</small>
                              </div>
                              <button type="button" class="btn quiet compact" data-action="mcp-ext-close-inspect">收起</button>
                            </div>
                            <div class="mcp-tool-inspector-toggles">
                              <label class="mcp-policy-check">
                                <input type="checkbox" data-mcp-tool-enable="1" data-server-id="${E(srv.id)}" data-tool-name="${E(activeInspection.name)}" ${toolEnabled ? 'checked' : ''} />
                                <span>启用此工具</span>
                              </label>
                              <label class="mcp-policy-check">
                                <input type="checkbox" data-mcp-ctx-toggle="1" data-server-id="${E(srv.id)}" data-tool-name="${E(activeInspection.name)}" ${ctxChecked ? 'checked' : ''} />
                                <span>对话前自动调用并注入环境上下文</span>
                              </label>
                            </div>
                            <div class="mcp-tool-inspector-run">
                              <input type="text" class="mcp-args-input" data-mcp-ctx-args="1" data-server-id="${E(srv.id)}" data-tool-name="${E(activeInspection.name)}" value="${E(testArgsText)}" placeholder='参数 JSON，如 {"city":"Tokyo"}' />
                              ${button('mcp-ext-run-tool', '测试调用', 'play', 'primary compact', `data-server-id="${E(srv.id)}" data-tool-name="${E(activeInspection.name)}"`)}
                            </div>
                            ${testOutput ? `<pre class="mcp-code mcp-test-output">${E(testOutput)}</pre>` : ''}
                          </div>
                        `;
                      })() : ''}
                    ` : `<p class="muted" style="font-size:12px;margin:6px 0 0">暂无已拉取的工具，可点击右上角刷新图标测试连接并获取工具列表。</p>`}
                  </div>
                ` : ''}
              </article>
            `;
          }).join('')}
        </div>
      ` : `
        <div class="panel mcp-empty-box">
          <p class="muted" style="margin:0 0 12px">尚未配置外部 MCP 服务。支持通过标准 <code>mcpServers JSON</code> 添加 Streamable HTTP 或本地 Stdio 工具服务（天气、位置、时间、搜索等）。</p>
          ${button('mcp-ext-open-json', '添加 MCP（编辑 JSON）', 'plus', 'primary compact')}
        </div>
      `}
    `;
  }

  function managerBodyHtml() {
    const mcp = ensureMcpSettings();
    const servers = mcp.externalServers || [];
    return `
      <div id="mcp-manager-root" class="game-workbench">
        <div class="mcp-topbar">
          <div class="settings-tabs mcp-manager-tabs" role="tablist" style="margin-bottom:0">
            <button type="button" role="tab" aria-selected="${activeTab === 'external'}" class="${activeTab === 'external' ? 'active' : ''}" data-action="mcp-mgr-tab" data-tab="external">${I('globe')}<span>外部 MCP 工具 (${servers.length})</span></button>
            <button type="button" role="tab" aria-selected="${activeTab === 'server'}" class="${activeTab === 'server' ? 'active' : ''}" data-action="mcp-mgr-tab" data-tab="server">${I('link')}<span>本机 MCP 服务</span></button>
          </div>
          ${activeTab === 'external' && !jsonEditorOpen ? button('mcp-ext-open-json', '添加 MCP', 'plus', 'primary compact') : ''}
        </div>
        ${activeTab === 'external' ? externalTabHtml() : serverTabHtml()}
      </div>
    `;
  }

  function openManagerModal(tab = 'external') {
    activeTab = tab === 'server' ? 'server' : 'external';
    jsonEditorOpen = false;
    jsonError = '';
    gutterBoundEl = null;
    showModal('MCP 服务管理', managerBodyHtml(), true);
    if (!window.AndroidBridge && activeTab === 'server') {
      void refreshMcpBridgeStatus?.(true).then(() => renderModalInPlace());
    }
  }

  async function syncAndSave() {
    await save?.();
    await syncMcpBridgeConfig?.();
    syncChrome?.();
  }

  return {
    async runTool(toolId) {
      if (toolId === 'open-external-mcp') {
        openManagerModal('external');
        return;
      }
      openManagerModal('external');
    },
    async handleAction(action, el) {
      if (action === 'mcp-mgr-tab') {
        activeTab = el.dataset.tab === 'server' ? 'server' : 'external';
        jsonEditorOpen = false;
        renderModalInPlace();
        if (activeTab === 'server' && !window.AndroidBridge) {
          void refreshMcpBridgeStatus?.(true).then(() => renderModalInPlace());
        }
        return true;
      }
      if (action === 'mcp-local-toggle-tools') {
        localAccordionOpen = !localAccordionOpen;
        renderModalInPlace();
        return true;
      }
      if (action === 'mcp-mgr-copy-json') {
        await copySnippetText?.(el.dataset.snippet || '');
        return true;
      }
      if (action === 'mcp-mgr-refresh') {
        await refreshMcpBridgeStatus?.(false);
        renderModalInPlace();
        syncChrome?.();
        toast('已刷新本机 MCP 服务状态');
        return true;
      }
      if (action === 'mcp-mgr-cancel-turn') {
        const requestId = el.dataset.requestId;
        if (requestId) {
          const nextStatus = await api('mcp/cancel', { requestId, reason: '用户已在 MCP 服务管理取消该任务' });
          setMcpBridgeStatus?.(nextStatus);
          renderModalInPlace();
          toast('已取消等待中的任务');
        }
        return true;
      }
      if (action === 'mcp-mgr-test-turn') {
        const form = document.querySelector('#mcp-server-settings-form');
        const mcp = ensureMcpSettings();
        if (form) {
          const fd = Object.fromEntries(new FormData(form));
          mcp.takeoverMode = fd.takeoverMode || mcp.takeoverMode;
          mcp.channel = String(fd.channel || 'default').trim() || 'default';
          mcp.timeout = Math.min(600, Math.max(15, Number(fd.timeout) || 180));
          mcp.token = String(fd.token || '');
          await syncAndSave();
        }
        el.disabled = true;
        const orig = el.innerHTML;
        el.textContent = '等待外部 Agent 接手…';
        const pollTimer = setTimeout(() => { void refreshMcpBridgeStatus?.(true).then(() => renderModalInPlace()); }, 250);
        try {
          const r = await api('chat', {
            config: {
              protocol: 'mcp',
              mcpMode: 'bridge',
              mcpChannel: mcp.channel || 'default',
              mcpTimeout: mcp.timeout || 180,
              apiKey: mcp.token || ''
            },
            messages: [{ role: 'user', content: '请只回复：外部 Agent MCP 接手成功' }],
            options: { maxTokens: 256, temperature: 0 }
          });
          toast(String(r.text || '测试成功').slice(0, 120));
        } finally {
          clearTimeout(pollTimer);
          if (el.isConnected) {
            el.disabled = false;
            el.innerHTML = orig;
          }
          await refreshMcpBridgeStatus?.(true);
          renderModalInPlace();
        }
        return true;
      }

      if (action === 'mcp-ext-open-json') {
        const mcp = ensureMcpSettings();
        jsonDraft = serversToMcpJson(mcp.externalServers);
        if (!mcp.externalServers.length) {
          jsonDraft = JSON.stringify({
            mcpServers: {
              weather: {
                type: 'http',
                url: 'http://127.0.0.1:3001/mcp'
              }
            }
          }, null, 2);
        }
        jsonError = '';
        jsonEditorOpen = true;
        gutterBoundEl = null;
        renderModalInPlace();
        return true;
      }
      if (action === 'mcp-ext-close-json') {
        jsonEditorOpen = false;
        jsonError = '';
        gutterBoundEl = null;
        renderModalInPlace();
        return true;
      }
      if (action === 'mcp-ext-insert-sample') {
        const sampleKind = el.dataset.sample || 'http';
        let obj = { mcpServers: {} };
        try {
          const parsed = JSON.parse(jsonDraft || '{}');
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            obj = parsed.mcpServers && typeof parsed.mcpServers === 'object' ? parsed : { mcpServers: parsed };
          }
        } catch {}
        const baseName = sampleKind === 'stdio' ? 'stdio-example' : 'http-example';
        let key = baseName;
        while (Object.prototype.hasOwnProperty.call(obj.mcpServers, key)) key = `${baseName}-${Object.keys(obj.mcpServers).length + 1}`;
        obj.mcpServers[key] = JSON.parse(el.dataset.json || '{}');
        jsonDraft = JSON.stringify(obj, null, 2);
        jsonError = '';
        const ta = getModal()?.querySelector('#mcp-json-editor-textarea');
        if (ta) {
          ta.value = jsonDraft;
          syncJsonGutter();
        } else {
          renderModalInPlace();
        }
        return true;
      }
      if (action === 'mcp-ext-save-json') {
        const modal = getModal();
        const raw = modal?.querySelector('#mcp-json-editor-textarea')?.value ?? jsonDraft;
        jsonDraft = raw;
        const mcp = ensureMcpSettings();
        let nextServers;
        try {
          nextServers = parseMcpJsonToServers(raw, mcp.externalServers);
        } catch (err) {
          jsonError = err.message;
          renderModalInPlace();
          return true;
        }
        mcp.externalServers = nextServers;
        jsonError = '';
        jsonEditorOpen = false;
        gutterBoundEl = null;
        await syncAndSave();
        renderModalInPlace();

        // Probe newly added or unchecked enabled servers
        const toProbe = mcp.externalServers.filter(s => s.enabled !== false && (!s.discoveredTools?.length && !s.lastCheckedAt));
        if (toProbe.length) {
          await Promise.all(toProbe.map(probeExternalServer));
          await syncAndSave();
          renderModalInPlace();
        }
        toast(`已保存 ${nextServers.length} 个 MCP 服务配置`);
        return true;
      }

      if (action === 'mcp-ext-expand') {
        const sid = el.dataset.serverId;
        if (!sid) return true;
        if (expandedServers.has(sid)) expandedServers.delete(sid);
        else expandedServers.add(sid);
        renderModalInPlace();
        return true;
      }
      if (action === 'mcp-ext-fetch-tools') {
        const sid = el.dataset.serverId;
        const mcp = ensureMcpSettings();
        const srv = mcp.externalServers.find(s => s.id === sid);
        if (!srv) return true;
        el.disabled = true;
        const result = await probeExternalServer(srv);
        if (result.ok) expandedServers.add(srv.id);
        await syncAndSave();
        renderModalInPlace();
        toast(result.ok ? `连接成功，已拉取 ${result.count} 个工具` : `连接失败：${result.error}`, !result.ok);
        return true;
      }
      if (action === 'mcp-ext-toggle-guide') {
        const sid = el.dataset.serverId;
        if (guideVisibleServers.has(sid)) guideVisibleServers.delete(sid);
        else guideVisibleServers.add(sid);
        renderModalInPlace();
        return true;
      }
      if (action === 'mcp-ext-copy-log') {
        const sid = el.dataset.serverId;
        const srv = ensureMcpSettings().externalServers.find(s => s.id === sid);
        const logText = srv?.lastLog || srv?.lastError || '暂无错误日志';
        await copySnippetText?.(logText);
        return true;
      }
      if (action === 'mcp-ext-delete') {
        const sid = el.dataset.serverId;
        const mcp = ensureMcpSettings();
        const target = mcp.externalServers.find(s => s.id === sid);
        if (!target) return true;
        confirmAction({
          title: '删除 MCP 服务',
          message: `确定移除 MCP 服务「${target.name}」吗？`,
          confirmLabel: '确认删除',
          onConfirm: async () => {
            mcp.externalServers = mcp.externalServers.filter(s => s.id !== sid);
            expandedServers.delete(sid);
            if (inspectedTool?.serverId === sid) inspectedTool = null;
            await syncAndSave();
            openManagerModal('external');
            toast(`已删除「${target.name}」`);
          }
        });
        return true;
      }
      if (action === 'mcp-ext-tools-all' || action === 'mcp-ext-tools-none') {
        const sid = el.dataset.serverId;
        const srv = ensureMcpSettings().externalServers.find(s => s.id === sid);
        if (!srv) return true;
        srv.disabledTools = action === 'mcp-ext-tools-all'
          ? []
          : (srv.discoveredTools || []).map(t => t.name);
        await syncAndSave();
        renderModalInPlace();
        return true;
      }
      if (action === 'mcp-ext-inspect-tool') {
        const sid = el.dataset.serverId;
        const toolName = el.dataset.toolName;
        if (inspectedTool?.serverId === sid && inspectedTool?.toolName === toolName) {
          inspectedTool = null;
        } else {
          inspectedTool = { serverId: sid, toolName };
          const srv = ensureMcpSettings().externalServers.find(s => s.id === sid);
          const ct = srv?.contextTools?.find(item => item.toolName === toolName);
          testArgsText = ct?.args ? JSON.stringify(ct.args) : '{}';
          testOutput = '';
        }
        renderModalInPlace();
        return true;
      }
      if (action === 'mcp-ext-close-inspect') {
        inspectedTool = null;
        testOutput = '';
        renderModalInPlace();
        return true;
      }
      if (action === 'mcp-ext-run-tool') {
        const sid = el.dataset.serverId;
        const toolName = el.dataset.toolName;
        const srv = ensureMcpSettings().externalServers.find(s => s.id === sid);
        if (!srv || !toolName) return true;
        const argsInput = getModal()?.querySelector(`.mcp-tool-inspector [data-mcp-ctx-args="1"]`);
        const rawArgs = (argsInput?.value ?? testArgsText ?? '{}').trim();
        testArgsText = rawArgs || '{}';
        let parsedArgs = {};
        if (rawArgs) {
          try { parsedArgs = JSON.parse(rawArgs); } catch { throw new Error('调用参数不是有效 JSON 对象'); }
        }
        el.disabled = true;
        const orig = el.innerHTML;
        el.textContent = '调用中…';
        try {
          const res = await api('mcp/external/call-tool', { server: srv, toolName, arguments: parsedArgs });
          testOutput = String(res.result || '');
        } catch (err) {
          testOutput = `调用失败：${err?.message || '未知错误'}`;
        } finally {
          if (el.isConnected) {
            el.disabled = false;
            el.innerHTML = orig;
          }
          renderModalInPlace();
        }
        return true;
      }
      if (action === 'mcp-ext-preview-context') {
        const mcp = ensureMcpSettings();
        const res = await api('mcp/external/context', { externalServers: mcp.externalServers, forceRefresh: true });
        contextPreview = res.context || '（当前未启用任何自动环境注入工具，或外部服务暂未返回内容）';
        renderModalInPlace();
        toast(res.items?.length ? `已抓取 ${res.items.length} 项环境信息` : '暂无可用环境信息');
        return true;
      }
      return false;
    },
    async handleSubmit(form, data) {
      if (form.id === 'mcp-server-settings-form') {
        const mcp = ensureMcpSettings();
        mcp.takeoverMode = ['auto', 'always', 'off'].includes(data.takeoverMode) ? data.takeoverMode : 'auto';
        mcp.channel = String(data.channel || 'default').trim() || 'default';
        mcp.timeout = Math.min(600, Math.max(15, Number(data.timeout) || 180));
        mcp.token = String(data.token || '').trim();
        await syncAndSave();
        await refreshMcpBridgeStatus?.(true);
        renderModalInPlace();
        render?.();
        toast('本机 MCP 服务配置已保存');
        return true;
      }
      return false;
    },
    async handleChange(el) {
      if (el.dataset.mcpSrvToggle) {
        const sid = el.dataset.serverId;
        const srv = ensureMcpSettings().externalServers.find(s => s.id === sid);
        if (!srv) return false;
        srv.enabled = el.checked;
        await syncAndSave();
        if (srv.enabled && !srv.discoveredTools?.length) {
          await probeExternalServer(srv);
          await syncAndSave();
        }
        renderModalInPlace();
        return true;
      }
      if (el.dataset.mcpPolicy) {
        const sid = el.dataset.serverId;
        const srv = ensureMcpSettings().externalServers.find(s => s.id === sid);
        if (!srv) return false;
        srv[el.dataset.mcpPolicy] = el.checked;
        await syncAndSave();
        return true;
      }
      if (el.dataset.mcpToolEnable) {
        const sid = el.dataset.serverId;
        const toolName = el.dataset.toolName;
        const srv = ensureMcpSettings().externalServers.find(s => s.id === sid);
        if (!srv || !toolName) return false;
        srv.disabledTools = Array.isArray(srv.disabledTools) ? srv.disabledTools : [];
        if (el.checked) srv.disabledTools = srv.disabledTools.filter(n => n !== toolName);
        else if (!srv.disabledTools.includes(toolName)) srv.disabledTools.push(toolName);
        await syncAndSave();
        renderModalInPlace();
        return true;
      }
      if (el.dataset.mcpCtxToggle || el.dataset.mcpCtxArgs) {
        const sid = el.dataset.serverId;
        const toolName = el.dataset.toolName;
        const srv = ensureMcpSettings().externalServers.find(s => s.id === sid);
        if (!srv || !toolName) return false;
        srv.contextTools ||= [];
        let entry = srv.contextTools.find(ct => ct.toolName === toolName);
        if (!entry) {
          entry = { toolName, label: toolName, args: {}, enabled: false };
          srv.contextTools.push(entry);
        }
        if (el.dataset.mcpCtxToggle) {
          entry.enabled = el.checked;
        }
        if (el.dataset.mcpCtxArgs) {
          const raw = el.value.trim();
          testArgsText = raw || '{}';
          try {
            entry.args = raw ? JSON.parse(raw) : {};
          } catch {
            toast('工具参数不是有效 JSON，请检查格式', true);
            return true;
          }
        }
        await syncAndSave();
        if (el.dataset.mcpCtxToggle) renderModalInPlace();
        return true;
      }
      return false;
    }
  };
}
