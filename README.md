# gAlgame

gAlgame 是一款本地优先的 AI 视觉小说工作台，支持桌面浏览器和 Android。你可以编辑分支剧情、管理角色与素材、回放导入的脚本，也可以接入模型续写故事。

## 快速启动

需要 [Node.js 22 或更高版本](https://nodejs.org/) 和现代浏览器。项目没有 npm 依赖。

```sh
git clone https://github.com/zeronessad/gAlgame.git
cd gAlgame
npm start
```

打开 [http://127.0.0.1:721](http://127.0.0.1:721)。Windows 用户也可以双击 [start-webui.bat](start-webui.bat)。服务默认只监听本机，可以用环境变量 `PORT` 修改端口。

1. 在「故事库」点击「新建」创建故事，或通过「导入」载入你有权使用的剧本和作品包。
2. 在时间轴编辑对白、选项、数值判定、汇流和结局，然后从开篇进入舞台。
3. 本地演示无需 API 密钥。使用在线续写时，打开「模型与连接」配置对话模型。

## 功能

- 可视化时间轴、分支回放、存档和长期记忆。
- 角色卡、用户卡、世界书和素材包管理。
- 图像、语音、向量召回和决策工作流，支持节点配置和预设。
- 导入标准作品 ZIP、明文剧本、PNG 或 JSON 角色卡及世界书。
- 对话预设可导入 Tavo 和 SillyTavern 的 JSON 规则。项目支持常用宏及受限的 EJS 模板语法，具体行为见 [模板实现](src/prompt-template.js)。

设置、存档和导入的素材保存在当前浏览器或应用内。清理应用数据或更换设备前，可以先从应用导出备份。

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

### Android

[从 GitHub Releases 下载 APK](https://github.com/zeronessad/gAlgame/releases/latest)。

手机竖屏会纵向排列舞台、设置和工作流检查器。旋转至横屏后，舞台或节点画布会与检查器并排显示，空间不足时会自动收为单列。可从左上角打开导航，或在舞台内切换全屏演出。

安装 JDK 21 和 Android SDK，在 SDK Manager 中安装 Android SDK Platform 34 和 Build Tools 34.0.0。将 `JAVA_HOME` 和 `ANDROID_HOME` 指向工具目录，运行 `npm run build:apk`。APK 输出到本地 `dist/gAlgame.apk`。

### 可选解包工具

仓库提供解包插件源码。需要 Windows 外部解包适配器时，可自行从 [GARbro 上游](https://github.com/crskycode/GARbro) 获取工具，并在解包器中选择兼容的可执行文件。预置字体也可通过应用的自定义字体功能替换。

## 许可证与素材

本项目原创代码采用 [Apache License 2.0](LICENSE)。第三方代码及参考实现的署名见 [第三方声明](assets/third-party-notices.txt)，相应内容适用各自许可。

公开仓库只发布源码与项目构建所需的资源。预打包作品、游戏素材、本地构建产物和内部工作文档保留在本地。请使用你有权导入和处理的内容。
