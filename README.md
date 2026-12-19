# gAlgame

gAlgame 是一款本地优先的 AI 视觉小说工作台，支持桌面浏览器和 Android。你可以编辑分支剧情、管理角色与素材、回放导入的脚本，也可以接入模型续写故事。

## 快速启动

**v0.0.3**　[下载 WebUI](https://github.com/zeronessad/gAlgame/releases/download/v0.0.3/gAlgame-WebUI-0.0.3.zip) · [下载 Android APK](https://github.com/zeronessad/gAlgame/releases/download/v0.0.3/gAlgame-0.0.3.apk) · [更新说明](https://github.com/zeronessad/gAlgame/releases/tag/v0.0.3)

安装 [Node.js 22 或更高版本](https://nodejs.org/) 后，完整解压 WebUI。Windows 用户可以双击 `start-webui.bat`，其他系统在解压目录运行 `npm start`。更新已有项目时请保留本地 `config.json`。

Windows 版 WebUI 已内置 [GARbro-Mod 1.0.2.3](https://github.com/crskycode/GARbro/releases/tag/GARbro-Mod-1.0.2.3)。从「插件库 → Galgame 通用解包器 → 打开解包器」选择文件或目录即可，无需单独安装插件或配置工具路径。已下载旧版 0.0.3 的用户可以重新下载上方 WebUI 压缩包。

启动后可在[本机状态页](http://127.0.0.1:721/api/health)查看 WebUI 版本。更新代码后，重启本地服务并刷新页面即可。请沿用原来的主机名和端口，以便读取浏览器中的存档。

也可以通过 Git 获取源码。WebUI 无需安装 npm 依赖。

```sh
git clone https://github.com/zeronessad/gAlgame.git
cd gAlgame
npm start
```

打开 [http://127.0.0.1:721](http://127.0.0.1:721)。服务默认只监听本机，可以用环境变量 `PORT` 修改端口。

1. 在「故事库」点击「新建」创建故事，或通过「导入」载入你有权使用的剧本和作品包。
2. 在时间轴编辑对白、选项、数值判定、汇流和结局，然后从开篇进入舞台。
3. 本地演示无需 API 密钥。使用在线续写时，打开「模型与连接」配置对话模型。

## 功能

- 可视化时间轴、分支回放、存档和长期记忆。
- 角色卡、用户卡、世界书和素材包管理。
- 图像、语音、向量召回和决策工作流，支持节点配置和预设。
- 导入标准作品 ZIP、明文剧本、PNG 或 JSON 角色卡及世界书。
- 对话预设可导入 Tavo 和 SillyTavern 的 JSON 规则。项目支持常用宏及受限的 EJS 模板语法，具体行为见 [模板实现](src/prompt-template.js)。

存档和导入的素材保存在当前浏览器或应用内。清理应用数据或更换设备前，请先导出备份。

### 本地配置

桌面 WebUI 在项目根目录的 `config.json` 保存模型连接、运行模式、流式输出、记忆长度和背景音乐音量。首次加载工作台时会创建或迁移该文件。安卓端在应用私有存储中保存同类设置。

- 在「模型与连接」保存修改，下次启动会读回。也可以编辑文件后刷新页面。若文件已被其他窗口修改，请刷新后重新编辑。
- 六类服务各有独立的 `baseUrl`、`model` 和 `apiKey`。使用自定义 HTTP 协议时，在 `baseUrl` 填完整接口地址。
- `llm` 管理对话，`image` 管理默认生图节点，`tts` 管理默认语音合成节点。角色可以沿用默认连接并保留自己的音色。
- `memoryLlm.enabled` 为 `false` 时使用对话模型总结记忆。`vector.localLexical` 为 `true` 时使用本地字词检索。切换到远程向量模型需要配置支持 embeddings 的服务。`decision` 管理决策连接。
- `workflows` 保存独立节点的连接或继承标记，`characters` 保存角色专属对话连接，`preferences` 保存通用偏好。
- **密钥在本机以明文保存。** 同一项目的本地 WebUI 共用配置。请勿分享项目目录中的 `config.json`。此文件已加入 Git 忽略列表，不随作品包导出。清空某个密钥并保存即可删除该处的值，其他独立连接不受影响。

## 开发与构建

```sh
npm run check
npm test
```

| 路径 | 内容 |
| --- | --- |
| `src/` | WebUI、剧情运行时、编辑器和模型接入 |
| `plugins/` | 解包、MCP、向量和决策插件源码 |
| `android/` | Android 应用外壳 |
| `tests/` | 自动化测试 |

### Windows 解包工具

WebUI 压缩包和 Git 仓库都包含 Windows 命令行工具。请保留完整的 [`bin/garbro-mod/`](plugins/galgame-unpacker/bin/garbro-mod/) 目录，并确保系统已安装 [.NET Framework 4.7.2 或更高版本](https://dotnet.microsoft.com/download/dotnet-framework/net472)。本机服务会优先使用其中的 `GARbro.Console.exe` 和 `Image.Convert.exe` 处理支持的资源归档和图片。

Android、macOS 和 Linux 可使用插件内置的跨平台解析功能。依赖 Windows 工具的资源可以先在 Windows 上处理，再把生成的作品 ZIP 导入其他设备。直接导入标准作品 ZIP 无需 GARbro。

开发者可运行 `npm run pack:unpacker-plugin` 校验文件并生成独立插件包。详见[解包器安装与打包说明](plugins/galgame-unpacker/README.md)。

### Android

[从 GitHub Releases 下载 APK](https://github.com/zeronessad/gAlgame/releases/latest)。

手机竖屏会纵向排列舞台、设置和工作流检查器。旋转至横屏后，舞台或节点画布会与检查器并排显示，空间不足时会自动收为单列。可从左上角打开导航，或在舞台内切换全屏演出。

安装 JDK 21 和 Android SDK，在 SDK Manager 中安装 Android SDK Platform 34 和 Build Tools 34.0.0。将 `JAVA_HOME` 和 `ANDROID_HOME` 指向工具目录，运行 `npm run build:apk`。APK 输出到本地 `dist/gAlgame.apk`。

## 许可证与素材

本项目原创代码采用 [Apache License 2.0](LICENSE)。第三方代码及参考实现的署名见 [第三方声明](assets/third-party-notices.txt)，相应内容适用各自许可。

- GARbro-Mod 采用 [MIT 许可证](plugins/galgame-unpacker/bin/garbro-mod/LICENSE)。随附组件的版权、许可和来源见[桌面工具第三方声明](plugins/galgame-unpacker/bin/garbro-mod/THIRD-PARTY-NOTICES.txt)。WiX 的两个压缩库采用 MS-RL，已附[对应源码与许可证](plugins/galgame-unpacker/bin/garbro-mod/WiX-3.10.1-DTF-source.zip)。
- 公开版内置 [Google Sans Flex](assets/bundled-fonts/google-sans-flex-OFL.txt) 和 [思源宋体](assets/bundled-fonts/noto-serif-sc-OFL.txt)，均按各自附带的 SIL OFL 许可分发。萝莉体可在「外观与主题」中导入。自行构建时，放入本地 `assets/fonts/loli.ttf` 的字体也会随 APK 打包。

预打包作品、游戏素材、个人配置和内部工作文档保留在本地。请仅处理你有权使用的内容。
