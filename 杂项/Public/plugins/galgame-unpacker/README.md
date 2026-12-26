# Galgame 通用解包器

在「插件库」中打开解包器，选择有权处理的文件或目录，点击「解包并打包」。标准作品 ZIP 可直接从「故事库」导入。桌面端的「本机成品包」可以查看、重命名、删除和导入 `杂项/Public/dist/unpacked/` 中的成品。

## 可用功能

- PC 和 Android 可按范围读取 Entis / ERISA 的明文 `.noa` 包，导入支持的音频、图像和明文剧本。支持根目录 `DirEntry` 及未压缩的 `filedata`，遇到压缩、加密或未知属性时跳过该包。单个容器可超过 4 GiB，选中的素材和剧本仍受 1 GiB 导入上限约束。
- 单独导入 `.psb` 或 `psb.noa` 请前往「素材库 → 导入 → 动态立绘」。解包器跳过动态立绘，外层目录可读不代表内层 PSB 可用。受保护的内容无法导入。

- 内置解析支持 KiriKiri、Ren'Py、Artemis、BGI / Ethornell、ONScripter、Escu:de 等引擎的部分格式。实际支持情况随归档版本和脚本变体而异。
- Windows WebUI 还附带 [GARbro-Mod 1.0.2.3](https://github.com/crskycode/GARbro/releases/tag/GARbro-Mod-1.0.2.3) 的命令行工具，需要 [.NET Framework 4.7.2 或更高版本](https://dotnet.microsoft.com/download/dotnet-framework/net472)。服务优先从 `bin/garbro-mod/` 调用 `GARbro.Console.exe` 和 `Image.Convert.exe`，无需在根目录放置 EXE。
- 随附文件包括格式库、命令行依赖和许可资料。未附带独立图形界面和可选的原生 WebP 转换库。普通 WebP 素材由浏览器直接显示。
- Android 和其他非 Windows 平台使用跨平台解析功能。需要桌面工具时，可以在 Windows 上生成作品 ZIP 后传到目标设备。

## 安装与更新

完整解压新版 WebUI 或拉取 Git 仓库即可。更新时保留自己的 `config.json`，重启 WebUI 服务。工具缺失时请恢复整个 `plugins/galgame-unpacker/bin/garbro-mod/` 目录，单独复制两个 EXE 会缺少依赖。

从「插件库」导入插件 ZIP 只会读取插件配置，不会安装或执行压缩包中的本机程序。手动部署独立插件包时，把可信的完整目录解压到 `plugins/galgame-unpacker/` 下，确保 `manifest.json` 位于该目录的第一层。

## 打包与许可

在项目根目录运行 `npm run pack:unpacker-plugin`，生成 `杂项/Public/dist/plugins/gAlgame-unpacker-v1.0.0.zip`。打包器按 [SHA256SUMS](bin/garbro-mod/SHA256SUMS) 校验并收集指定文件。本机另加的程序不会随包发布。运行 `npm test` 可直接验证打包，无需提前生成 ZIP。

- [GARbro-Mod 原始许可证](bin/garbro-mod/LICENSE)保留了 morkt 的版权声明和 MIT 条款。
- [第三方声明](bin/garbro-mod/THIRD-PARTY-NOTICES.txt)记录上游发行包、依赖版本、来源和各自的许可。
- [WiX 3.10.1.2213 源码](bin/garbro-mod/WiX-3.10.1-DTF-source.zip)包含两个压缩库对应的源码、构建文件和 Microsoft Reciprocal License。完整构建环境见 [WiX 上游源码](https://github.com/wixtoolset/wix3/tree/wix3101rtm)。

转发本机工具时请完整保留这些许可材料和对应源码。
