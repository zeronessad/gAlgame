@echo off
setlocal EnableExtensions
chcp 65001 >nul
cd /d "%~dp0"

if "%PORT%"=="" set "PORT=0721"
set "URL=http://127.0.0.1:%PORT%"

where node >nul 2>&1
if errorlevel 1 (
  echo [gAlgame] 未检测到 Node.js，请先安装 Node.js 22 或更新版本：https://nodejs.org/
  pause
  exit /b 1
)

node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 22 ? 0 : 1)" >nul 2>&1
if errorlevel 1 (
  for /f "delims=" %%v in ('node -v') do set "NODE_VER=%%v"
  echo [gAlgame] 当前 Node.js 版本为 %NODE_VER%，本项目需要 Node.js 22 或更新版本。
  pause
  exit /b 1
)

powershell -NoProfile -Command "try { $r = Invoke-WebRequest -Uri '%URL%/api/health' -TimeoutSec 1 -UseBasicParsing; if ($r.StatusCode -eq 200) { exit 0 } else { exit 1 } } catch { exit 1 }" >nul 2>&1
if not errorlevel 1 (
  echo [gAlgame] WebUI 已在运行：%URL%
  start "" "%URL%"
  exit /b 0
)

echo [gAlgame] 正在启动本地服务：%URL%
start "" /b powershell -NoProfile -WindowStyle Hidden -Command "for ($i=0; $i -lt 40; $i++) { try { $r = Invoke-WebRequest -Uri '%URL%/api/health' -TimeoutSec 1 -UseBasicParsing; if ($r.StatusCode -eq 200) { Start-Process '%URL%'; break } } catch {}; Start-Sleep -Milliseconds 250 }"

node server.mjs
if errorlevel 1 (
  echo.
  echo [gAlgame] 服务已退出（错误码 %errorlevel%）。
  pause
)
