// Compatibility entry point for npm start. The installed desktop application runs without npm.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
if (process.platform !== 'win32') {
  console.error('桌面版需要 Windows x64。开发调试可用 node PC端/src/server.mjs --web-dev。');
  process.exitCode = 1;
} else {
  let folder = '';
  try {
    const result = execFileSync(path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'), [
      '-NoProfile', '-NonInteractive', '-Command',
      "[Console]::OutputEncoding=[Text.Encoding]::UTF8; (Get-ItemProperty -LiteralPath 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\{F8F554C8-F229-4B60-898F-49F1A42B72EA}_is1' -ErrorAction SilentlyContinue).InstallLocation"
    ], {encoding:'utf8', windowsHide:true});
    folder = result.trim();
  } catch {}
  const exe = path.join(folder, 'gAlgame.exe');
  if (path.isAbsolute(folder) && existsSync(exe)) {
    spawn(exe, [], {cwd:folder, detached:true, stdio:'ignore'}).unref();
  } else {
    console.error('请先运行 PC端\\dist 中的 gAlgame-Setup 安装程序。');
    process.exitCode = 1;
  }
}
