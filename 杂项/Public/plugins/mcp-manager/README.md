# MCP 服务管理插件

为 **gAlgame** 提供完整的双向 Model Context Protocol (MCP) 能力：

1. **被外部 Agent 连接（外部 Agent 接手对话 + 调用项目工具）**
   - 外部 Agent（Claude Code / Codex CLI / Cursor / Antigravity / Claude Desktop）通过 `/mcp` (Streamable HTTP) 或 `mcp-server.mjs` (Stdio) 连入后，可在 WebUI 对话框中无缝接手剧情对话生成，直接消耗外部 Agent 的订阅额度。
   - 同时可调用项目内置工具：扫描游戏目录、调用桌面/内置解包引擎、检视 `杂项/Public/dist/unpacked/` 成品包、校验并重新打包 `.zip`、打包插件等。
2. **连接外部 MCP Server（辅助项目工具调用与实时环境感知）**
   - 可添加天气、地理位置、实时时间、搜索等外部 MCP Server；对话时支持**自动环境上下文注入**与 **原生 Function/Tool Calling**。
