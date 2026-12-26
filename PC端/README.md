# gAlgame Windows 桌面版

## 安装和使用

1. 在 `PC端/dist` 中运行 `gAlgame-Setup-1.0.0-win-x64.exe`。安装范围为当前 Windows 用户，可以选择有写入权限的独立文件夹，例如 `E:\Apps\gAlgame`。不要选择源码根目录。
2. 从开始菜单、桌面快捷方式或安装目录中的 `gAlgame.exe` 启动。程序不需要手动启动服务器、打开浏览器或额外安装 Node.js。
3. 在「模型与连接」中设置服务。应用内帮助可以打开数据和配置目录。退出后再备份或替换文件。

目标环境为 Windows 10/11 x64、.NET Framework 4.8 及以上版本和 Microsoft Edge WebView2。缺少 WebView2 时，安装程序会尝试通过微软引导程序联网安装。已安装运行时的电脑可以离线安装。Windows 系统组件和共享运行时保留给其他应用使用。

关闭窗口时，程序会等待当前进度和自动存档写完。如果提示保存失败，选择“否”可留在当前页面。先检查磁盘空间和目录写入权限，再重新保存。

## 目录与备份

| 安装目录下的路径 | 内容 |
| --- | --- |
| `gAlgame.exe` | C# Windows Forms 主程序，图标来自 Android 启动图 |
| `卸载.exe` | 调用本次安装的卸载记录 |
| `data/userCards`、`data/characters`、`data/worldBooks` | 用户卡、角色、世界书 |
| `data/workflows` | 图像、语音、向量、决策工作流及预设 |
| `data/stories`、`data/saves`、`data/plugins`、`data/appearance` | 故事、存档、插件和外观 |
| `data/library` | 应用专用 WebView2 资料库，含事务索引、脚本图、舞台进度、媒体和自定义字体 |
| `data/unpacked`、`data/exports` | 本机解包成品、MCP 导出的插件 |
| `config/config.json` | 文本、记忆、图像、语音、向量、决策等连接和偏好 |
| `GARbro-Mod` | 独立解包组件、依赖、校验清单、许可与第三方声明 |
| `runtime` | 离线界面、模型与插件服务、许可及卸载记录 |

**完整备份**需要在退出后复制整个 `data` 和 `config`。分类文件使用内容摘要命名，应用写完文件后才切换工作区引用。不要手工改名或只复制某一个 JSON。模型 API Key 由当前 Windows 账户的 DPAPI 保护。旧明文配置在成功迁移后会写入受保护的值。换电脑或更换 Windows 账户时请准备好重新输入密钥。请保留升级前备份，避免旧程序直接读写新版资料库。重新安装至原目录会保留这些资料。

**从旧版迁移**时，桌面版不会读取个人浏览器资料。请通过旧版的导出功能转移作品、存档、角色或世界书，在桌面版对应模块导入。需要沿用已有连接时，在退出桌面版并备份新配置后，将旧的 `PC端/src/config.json` 复制为安装目录中的 `config/config.json`。切勿将个人配置加入安装包。

## 卸载

运行 `卸载.exe` 或从 Windows「已安装的应用」卸载。选择保留资料时，仅保留个人目录。选择清空时，删除带本应用归属标记的 `data` 和 `config`，其中包括本机成品包与密钥。卸载程序移除本次安装的文件、快捷方式与当前用户的卸载注册表项。不会清理 Windows 自己的使用历史、旧浏览器资料、另存到其他位置的文件和系统共享运行时。

## 开发

在仓库根目录使用 Windows PowerShell 7.2+、.NET SDK 9+、.NET Framework 4.8 和 Node.js 22+ 构建。首次构建会下载并校验 WebView2 SDK、Inno Setup 等工具，缓存位于 `PC端/dist/.tools`。默认构建只包含公开字体，`-LocalFont` 可额外加入本机已有的 `loli.ttf`，仅供个人使用。

```powershell
pwsh -File .\PC端\build\build.ps1 -Test
pwsh -File .\PC端\tests\verify.ps1
npm run check
npm test
```

桌面测试会在独立目录中运行程序，使用本地模拟模型服务和测试故事，不读取个人资料或使用付费密钥。

桌面程序使用 WebView2 加载本地资源。内置 Node.js 运行模型、解包和 MCP 逻辑。普通 HTTP 请求不能获取桌面页面。本机服务默认使用回环端口 721，端口冲突时自动选择空闲端口。连接外部代理时，以 MCP 服务管理页显示的地址为准。桌面请求使用每次启动生成的凭据，MCP 端点沿用插件自身的认证设置。

安装后运行 `gAlgame.exe`，也可在项目根目录用 `npm start` 启动桌面程序。`node PC端/src/server.mjs --web-dev` 仅供旧数据迁移和开发测试使用。安装包不提供该开发入口。
