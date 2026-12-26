# gAlgame

gAlgame 是一款本地优先的 AI 视觉小说工作台，支持 Windows 桌面和 Android。你可以编辑分支剧情、管理角色与素材、回放导入的脚本，也可以接入模型续写故事。

## 快速启动

当前版本为 **1.0.0**。请从 [GitHub Releases](https://github.com/zeronessad/gAlgame/releases/tag/v1.0.0) 下载对应安装包。

| 平台 | 安装与启动 |
| --- | --- |
| Windows 10 / 11 x64 | 运行 `PC端/dist/gAlgame-Setup-1.0.0-win-x64.exe`，从开始菜单或 `gAlgame.exe` 启动。安装版内置 Node.js 和独立的 GARbro-Mod。需要 .NET Framework 4.8 和 WebView2。若缺少 WebView2，安装程序会尝试联网安装。 |
| Android 7.0 及以上 | 安装 `手机端/dist/gAlgame-1.0.0.apk`。覆盖升级需要相同的包名和签名。请保留现有应用数据。 |

**升级前请备份。** Windows 请先退出程序，完整复制安装目录中的 `data` 和 `config`。Android 请先导出重要作品与存档。新版会在保存时分开存储原作剧本与当前进度。Android 若提示本地端口被占用，请关闭冲突的程序后重试，保留现有应用数据。需要退回旧版时，请使用升级前的备份。原浏览器用户可以在旧版导出作品和存档，再到桌面版导入。

1. 在「故事库」点击「新建」创建故事，或通过「导入」载入你有权使用的剧本和作品包。
2. 在时间轴编辑对白、选项、数值判定、汇流和结局，然后从开篇进入舞台。
3. 本地演示无需 API 密钥。使用在线续写时，打开「模型与连接」配置对话模型。

## 功能

- 可视化时间轴、分支回放、存档和长期记忆。在时间轴编辑页选择路线后，点击「从头开始」可从该路线入口游玩。「继续故事」会恢复该作品上次离开时的路线和进度。
- 有条件的原作结局只在抵达指定终点且数值达标时触发。带后续对白或选项的章节结尾仍可继续。读取旧档时，程序会核对当前节点，清除误挡在开篇的结局画面。对于遗漏“返回”选项的旧时间轴，读档时会根据存档中的路线和数值恢复选项顺序。修正仅作用于载入的进度，原存档保留。正常抵达结局时可回溯到上一幕。直接从时间轴进入终点且没有上一幕时，可用“返回时间轴”重新选起点。
- 角色卡、用户卡、世界书和素材包管理。
- 图像、语音、向量召回和决策工作流，支持节点配置和预设。决策输出节点可选择「用于舞台决策」，默认关闭。启用后，当前场景、发言者、台词和玩家输入会发送给所选决策服务，结果供叙事模型参考。
- 导入标准作品 ZIP、明文剧本、PNG 或 JSON 角色卡及世界书。
- 对话预设可导入 Tavo 和 SillyTavern 的 JSON 规则。项目支持常用宏及受限的 EJS 模板语法，具体行为见 [模板实现](杂项/Public/src/prompt-template.js)。

存档和导入的素材保存在当前浏览器或应用内。清理应用数据或更换设备前，请先导出备份。

### 让角色在舞台上使用动态立绘

1. 在「素材库 → 导入 → 动态立绘」中选择 Live2D 模型 ZIP，或一次选入 `.model3.json`、`.moc3`、贴图和动作文件。只有一套模型且缺少清单时，程序会按文件名推断贴图顺序。请先核对预览。
2. 选择待机动作或表情，点击「生成预览」，再点「导入立绘」。模型、可用动作和表情会一起保存。即使只预览了一个动作，其他差分也可分配。
3. 在素材上点「使用」，选定当前舞台角色或角色库角色，点「分配差分」。也可以打开角色卡里的「Live2D 立绘与差分」选择已导入的模型。为动作和表情取名、添加触发标签，按需设置待机动作、默认表情、对应原作差分，最后保存角色。
4. 例如把微笑的触发标签设为「开心、暖意」，点头设为「赞同」。AI 返回的 `mood` 和 `action` 可以同时触发两类差分。剧本回放优先匹配绑定的原作立绘，也识别节点表情和动作。带标准面部参数的模型还可以用滑杆创建表情。

实时模型需要 WebGL 2 和支持该模型的新版系统 WebView。播放时从本机加载，角色卡与存档记录绑定和规则。跨设备迁移时请保留原模型包，在另一台设备重新导入并绑定。模型文件不会随 AI 提示词一起发出。此版本未提供摄像头面捕、实时口型同步或旧版 Cubism 2 的 `.moc` 播放。

未加密的 E-mote PSB、NOA、MDF 和 PIMG 可以在同一入口选择可识别的动作或图层，生成透明 WebP 动画或静图后分配。此路径仅导入选中的片段，不能还原所有引擎特效。部分 Photoshop PSD / PSB 可读取 8 位合成图。遇到加密标记时，请使用已获授权的明文导出素材。

### 本地配置

Windows 安装版通过 `config/config.json` 保存模型连接与偏好，Android 使用应用私有资料库。在「模型与连接」修改并保存后，下次启动会读回。

- 六类服务各有独立的 `baseUrl`、`model` 和 `apiKey`。使用自定义 HTTP 协议时，在 `baseUrl` 填完整接口地址。
- `llm` 管理对话，`image` 管理默认生图节点，`tts` 管理默认语音合成节点。角色可以沿用默认连接并保留自己的音色。
- `memoryLlm.enabled` 为 `false` 时使用对话模型总结记忆。`vector.localLexical` 为 `true` 时使用本地字词检索。切换到远程向量模型需要配置支持 embeddings 的服务。`decision` 管理决策连接。
- `workflows` 保存独立节点的连接或继承标记，`characters` 保存角色专属对话连接，`preferences` 保存通用偏好。
- Windows 安装版通过当前账户的 DPAPI 保护模型 `apiKey`，Android 使用应用的 Keystore。地址和模型名仍可读。更换设备、账户或重装应用后可能需要重新填写密钥。不要分享个人配置或将其打进作品。
- 浏览器开发模式仍使用 `PC端/src/config.json`，其中的密钥是明文。请将该文件留在本地。

## 开发与构建

在项目根目录使用 Node.js 22 或更高版本运行以下命令。无需另装 npm 依赖。Windows 上的 `npm start` 用于启动已安装的桌面程序。要调试当前源码，请运行最后一条命令并打开 [本机开发页](http://127.0.0.1:721)。

```powershell
npm run check
npm test
node PC端/src/server.mjs --web-dev
```

Windows 版的构建和隔离验证见 [PC 端说明](PC端/README.md)。双端的共享模块、数据结构和测试范围见 [项目架构与技术栈](杂项/项目架构与技术栈.md)。

| 路径 | 内容 |
| --- | --- |
| `PC端/src/` | 本机服务、MCP 入口、启动脚本和本地配置 |
| `PC端/dist/` | 桌面发布包 |
| `手机端/mobile/` | Android 外壳和构建脚本 |
| `手机端/dist/` | APK 安装包 |
| `杂项/Public/src/` | 双端共用界面、剧情运行时、编辑器和模型接入 |
| `杂项/Public/plugins/` | 解包、MCP、向量和决策插件源码 |
| `杂项/Public/dist/` | 独立插件包和作品打包工具 |
| `杂项/Public/tests/` | 自动化测试 |

### Windows 解包工具

Windows 安装版将独立解包组件放在安装目录下的 `GARbro-Mod`。使用源码开发模式时，请保留完整的 [`bin/garbro-mod/`](杂项/Public/plugins/galgame-unpacker/bin/garbro-mod/) 目录，并确保系统已安装 [.NET Framework 4.7.2 或更高版本](https://dotnet.microsoft.com/download/dotnet-framework/net472)。本机服务会优先使用其中的 `GARbro.Console.exe` 和 `Image.Convert.exe` 处理支持的资源归档和图片。

Android、macOS 和 Linux 可使用插件内置的跨平台解析功能。依赖 Windows 工具的资源可以先在 Windows 上处理，再把生成的作品 ZIP 导入其他设备。直接导入标准作品 ZIP 无需 GARbro。

开发者可运行 `npm run pack:unpacker-plugin` 校验文件并生成独立插件包。详见[解包器安装与打包说明](杂项/Public/plugins/galgame-unpacker/README.md)。

### Android

手机竖屏会纵向排列舞台、设置和工作流检查器。旋转至横屏后，舞台或节点画布会与检查器并排显示，空间不足时会自动收为单列。可从左上角打开导航，或在舞台内切换全屏演出。

安装 JDK 21 和 Android SDK，在 SDK Manager 中安装 Android SDK Platform 34 和 Build Tools 34.0.0。将 `JAVA_HOME` 和 `ANDROID_HOME` 指向工具目录。运行 `npm run build:apk -- --versioned` 生成带版本号的 APK，运行 `npm run test:apk` 检查包内页面、工作流、触控和跨页存读档，运行 `npm run test:android-bridge` 检查 Java 接口转发、上传和取消。测试使用隔离的浏览器及本机模拟服务。已用相同字体配置构建两端时，`npm run test:apk -- --compare-pc` 还可核对共用资源。

本地构建默认使用测试签名。发布构建通过环境变量 `GALGAME_SIGN_STORE`、`GALGAME_SIGN_ALIAS`、`GALGAME_STORE_PASS`、`GALGAME_KEY_PASS` 指定已有签名，勿将签名文件或口令提交到仓库。

## 许可证与素材

本项目原创代码采用 [Apache License 2.0](LICENSE)。第三方代码及参考实现的署名见 [第三方声明](杂项/Public/assets/third-party-notices.txt)，相应内容适用各自许可。

- 本地 Live2D 渲染采用 [Mochi2D](https://github.com/waifucave/Mochi2D)。[运行模块](杂项/Public/src/mochi2d-runtime.js) 开头包含 MIT 许可、依赖声明和对应版本。模型与测试样例均未随安装包分发。
- GARbro-Mod 采用 [MIT 许可证](杂项/Public/plugins/galgame-unpacker/bin/garbro-mod/LICENSE)。随附组件的版权、许可和来源见[桌面工具第三方声明](杂项/Public/plugins/galgame-unpacker/bin/garbro-mod/THIRD-PARTY-NOTICES.txt)。WiX 的两个压缩库采用 MS-RL，已附[对应源码与许可证](杂项/Public/plugins/galgame-unpacker/bin/garbro-mod/WiX-3.10.1-DTF-source.zip)。
- 公开版内置 [Google Sans Flex](杂项/Public/assets/bundled-fonts/google-sans-flex-OFL.txt) 和 [思源宋体](杂项/Public/assets/bundled-fonts/noto-serif-sc-OFL.txt)，均按各自附带的 SIL OFL 许可分发。萝莉体可在「外观与主题」中导入。自行构建时，放入本地 `杂项/Public/assets/fonts/loli.ttf` 的字体也会随 APK 打包。

请仅处理你有权使用的内容。此本地目录含私人资料，请勿整目录上传。分享源码前，请排除安装目录、个人作品、内部工作文档、本地字体、`PC端/src/config.json`、`手机端/mobile/android/debug.keystore` 和所有私有签名文件。请单独备份原签名文件，后续覆盖安装需要同一签名。
