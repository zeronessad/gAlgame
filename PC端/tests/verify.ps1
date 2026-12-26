#Requires -Version 7.2
# Smoke tests use a private copy of the build payload. No installation or registry changes.
$ErrorActionPreference = 'Stop'
$pc = Split-Path $PSScriptRoot
$dist = (Resolve-Path -LiteralPath "$pc\dist").Path
$stage = Join-Path $dist '.stage'
$testExe = Join-Path $dist '.tools\DesktopTests.exe'
if (!(Test-Path $testExe) -or !(Test-Path "$stage\gAlgame.exe")) { throw '请先运行 PC端/build/build.ps1 -Test' }
if ((Test-Path -LiteralPath "$stage\data") -or (Test-Path -LiteralPath "$stage\config") -or
    (Get-ChildItem -LiteralPath $stage -Recurse -Force -Attributes ReparsePoint)) {
    throw '构建目录中有个人资料或链接，已停止。'
}
$folder = Join-Path $dist ('测试-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $folder -ErrorAction Stop | Out-Null
try {
  Get-ChildItem -LiteralPath $stage | Copy-Item -Destination $folder -Recurse
  Copy-Item -LiteralPath $testExe,"$PSScriptRoot\test.js" -Destination $folder
  if ($env:GALG_TEST_LIVE_ZIP) {
    $sample = Get-Item -LiteralPath $env:GALG_TEST_LIVE_ZIP
    if ($sample.Length -gt 64MB -or $sample.Extension -ne '.zip') { throw 'Use a local ZIP up to 64 MiB' }
    Copy-Item -LiteralPath $sample.FullName -Destination "$folder\fixture.zip"
  }
  foreach ($extra in 'portrait-fixture.js','studio-browser.js') {
    $browserScript = Get-Content -LiteralPath "$pc\..\杂项\Public\tests\$extra" -Raw
    Add-Content -LiteralPath "$folder\test.js" -Value ("`n" + $browserScript)
  }
  $gesture = Get-Content -LiteralPath "$pc\..\杂项\Public\tests\canvas-gestures.js" -Raw
  Add-Content -LiteralPath "$folder\test.js" -Value ("`n" + $gesture)
  $playback = Get-Content -LiteralPath "$pc\..\杂项\Public\tests\playback-browser.js" -Raw
  Add-Content -LiteralPath "$folder\test.js" -Value ("`n" + $playback)
  Set-Content -LiteralPath "$folder\.disposable-tests" -Value 'test'
  & "$folder\runtime\node.exe" "$PSScriptRoot\api.mjs" $folder
  if ($LASTEXITCODE) {throw '桌面接口测试失败'}
  $phases = @('write','story','read')
  if ($env:GALG_TEST_LIVE_ZIP) { $phases += 'cues' }
  foreach ($phase in ($phases + @('zip','resume','reopen'))) {
    $run = Start-Process -WindowStyle Hidden -FilePath "$folder\DesktopTests.exe" -ArgumentList $phase -PassThru -RedirectStandardOutput "$folder\out.log" -RedirectStandardError "$folder\err.log"
    $timeout = if ($env:GALG_TEST_LIVE_ZIP -and $phase -eq 'story') {180000} else {60000}
    if (!$run.WaitForExit($timeout)) { $run.Kill(); throw "测试超时 $phase" }
    Get-Content "$folder\out.log","$folder\err.log"
    if ($run.ExitCode -ne 0) {throw "桌面测试失败 $phase"}
  }
  $records = @(Get-ChildItem "$folder\data\*\*.json" -File)
  if ($records.Count -ne 8) { throw "分类文件数量异常 $($records.Count)" }
  foreach ($record in $records) {
    if (Select-String -LiteralPath $record.FullName -SimpleMatch 'not-a-real-credential' -Quiet) {
      throw "测试凭据被保存在 $($record.Directory.Name) 中"
    }
  }
  $stored = Get-Content -Raw -LiteralPath "$folder\config\config.json"
  if ($stored.Contains('not-a-real-credential') -or !$stored.Contains('galgame-protected:v1:windows:')) {
    throw '测试连接未使用 Windows 账户保护'
  }
  Write-Host '8 项分类、独立凭据、重启与存档检查通过'
} finally {
  $resolved = (Resolve-Path -LiteralPath $folder).Path
  # The WebView2 browser can still be flushing its private profile after FormClosed.
  for ($attempt = 0; $attempt -le 30 -and (Test-Path -LiteralPath $resolved); $attempt++) {
    if ($resolved -ne $folder -or (Split-Path $resolved) -ne $dist -or
        (Split-Path $resolved -Leaf) -notmatch '^测试-[a-f0-9]{32}$' -or
        ((Get-Item -LiteralPath $resolved).Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        (Get-ChildItem -LiteralPath $resolved -Force -Recurse -Attributes ReparsePoint)) {
      throw "测试目录路径或链接异常，已停止清理 $resolved"
    }
    try { Remove-Item -LiteralPath $resolved -Force -Recurse -ErrorAction Stop }
    catch {
      if ($attempt -eq 30) { throw }
      Start-Sleep -Milliseconds 250
    }
  }
}
