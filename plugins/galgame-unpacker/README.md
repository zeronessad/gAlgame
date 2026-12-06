# Galgame 通用解包器 (v1.0.0)

独立的游戏解包功能插件包，将所有商业 Galgame 引擎归档解析、脚本编译与桌面解包桥接逻辑从工作台主程序完全拆出：

- **支持格式**：Kirikiri `.xp3`（含加密/扩展块预检）、Ren'Py `.rpa` / `.rpy`、Artemis `.pfs`（含 pf8 XOR）、BGI / Ethornell `PackFile` / `BURIKO ARC20`（含 DSC / CBG 解码与 `.bsi`）、ONScripter `.nsa` / `.sar` / `.ns2` / `0.txt`、Escu:de `ESC-ARC1/2` / `@mess:__` / `mdb\0` / `script.db`、以及泛化特征提取。
- **本机成品包管理**：集中查看、重命名、删除与快速导入 `dist/unpacked/` 目录下的标准 `.zip` 成品包。
- **内置桌面工具**：`bin/garbro-mod/` 内置 GARbro-Mod（`GARbro.Console.exe`、`Image.Convert.exe` 及格式库 `GameData/`），桌面端自动调用，无需另行安装或放置到工程根目录。
- **可插拔生命周期**：可在「插件库」中随时启用、停用、卸载、打包导出 `.zip`，并可通过「插件库 -> 导入」重新安装 `.zip` 插件包恢复全套解包能力。
