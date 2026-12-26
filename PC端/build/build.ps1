#Requires -Version 7.2
param([switch]$LocalFont,[switch]$SkipSetup,[switch]$Test)
$ErrorActionPreference = 'Stop'
$pc = Split-Path $PSScriptRoot
$dist = Join-Path $pc 'dist'
$tools = Join-Path $dist '.tools'
$stage = Join-Path $dist '.stage'
$src = Join-Path $pc 'src\desktop'
$sdk = Join-Path $tools 'WebView2'
$runtime = Join-Path $stage 'runtime'
$framework = "$env:windir\Microsoft.NET\Framework64\v4.0.30319"
$versions = dotnet --list-sdks
$last = $versions | Where-Object { $_ -match '^\d+\.\d+\.\d+ \[' } | Select-Object -Last 1
if ($last -notmatch '^(\d+\.\d+\.\d+) \[(.+)\]') {throw '请安装 .NET SDK 9 或更新版本'}
$compiler = Join-Path $Matches[2] "$($Matches[1])\Roslyn\bincore\csc.dll"
$node = (Get-Command node.exe).Source
function Assert-Hash([string]$file,[string]$expected) {
  if ((Get-FileHash -LiteralPath $file).Hash -ne $expected) { throw "文件校验失败 $file" }
}
function Get-BuildTool([string]$name,[string]$url,[string]$digest) {
  $file = Join-Path $tools $name
  if (!(Test-Path -LiteralPath $file)) {
    curl.exe -fsSL --retry 2 --max-time 360 -o "$file.download" $url
    if ($LASTEXITCODE) {throw "无法获取 $name"}
    if ($digest) { Assert-Hash "$file.download" $digest }
    Move-Item -LiteralPath "$file.download" -Destination $file
  }
  if ($digest) { Assert-Hash $file $digest }
}
New-Item -ItemType Directory -Force -Path $tools | Out-Null
Get-BuildTool webview2.nupkg 'https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.3537.50/microsoft.web.webview2.1.0.3537.50.nupkg' '5EA526BBD728ADDA0DA4D31219267E96460494A427E4894C4E09D9F320F4B9AA'
if (!(Test-Path "$sdk\lib\net462")) { [IO.Compression.ZipFile]::ExtractToDirectory("$tools\webview2.nupkg",$sdk) }
Get-BuildTool Node-LICENSE.txt 'https://raw.githubusercontent.com/nodejs/node/v24.18.0/LICENSE' '148EACF7863EF4329224A29398623077200A27194AA075569FAF4A0A85566CA5'
$nodeHash = '9A4EB5F1C29C6A2E93852EAD46B999E284A6A5CA8BAB4D4E241D587D025A52DE'
if ((Get-FileHash -LiteralPath $node).Hash -ne $nodeHash) {
  Get-BuildTool node.exe 'https://nodejs.org/dist/v24.18.0/win-x64/node.exe' $nodeHash
  $node = "$tools\node.exe"
}
if (Test-Path -LiteralPath $stage) {
  if ((Resolve-Path -LiteralPath $stage).Path -ne "$pc\dist\.stage" -or
      ((Get-Item -LiteralPath $stage -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) -or
      (Get-ChildItem -Force -LiteralPath $stage -Recurse -Attributes ReparsePoint) -or
      (Test-Path "$stage\data") -or (Test-Path "$stage\config")) { throw '拒绝清理非构建目录或含用户数据的目录' }
  Remove-Item -Recurse -Force -LiteralPath $stage
}
$opts = @()
if ($LocalFont) { $opts += '--local-font' }
& $node "$PSScriptRoot\stage.mjs" @opts
if ($LASTEXITCODE) {throw '资源准备失败'}
Copy-Item -LiteralPath $node -Destination "$runtime\node.exe"
Copy-Item -LiteralPath "$tools\Node-LICENSE.txt" -Destination "$runtime\licenses"
foreach ($doc in 'NOTICE','LICENSE') {Copy-Item -LiteralPath "$sdk\$doc.txt" -Destination "$runtime\licenses\WebView2-$doc.txt"}
Copy-Item -LiteralPath "$sdk\build\native\x64\WebView2Loader.dll" -Destination $stage
$refs = @('mscorlib','System','System.Core','System.Drawing','System.Windows.Forms','System.Web.Extensions','System.Security') | ForEach-Object {"/reference:$framework\$_.dll"}
foreach ($lib in 'Core','WinForms') {
  $name = "Microsoft.Web.WebView2.$lib.dll"
  Copy-Item -LiteralPath "$sdk\lib\net462\$name" -Destination $stage
  $refs += "/reference:$stage\$name"
}
# Build the multi-resolution Windows icon from the Android launcher artwork.
Add-Type -AssemblyName System.Drawing
$icon = "$tools\gAlgame.ico"
$png = [Drawing.Image]::FromFile((Join-Path (Split-Path $pc) '手机端\mobile\android\res\mipmap-xxxhdpi\ic_launcher.png'))
$writer = [IO.BinaryWriter]::new([IO.File]::Create($icon))
try {
  $sizes = 16,20,24,32,40,48,64,96,128,192,256
  $writer.Write([uint16]0); $writer.Write([uint16]1); $writer.Write([uint16]$sizes.Count)
  $offset = 6 + 16*$sizes.Count
  $images = @()
  foreach ($size in $sizes) {
    $bitmap = [Drawing.Bitmap]::new($png,$size,$size)
    $buffer = [IO.MemoryStream]::new()
    $bitmap.Save($buffer,[Drawing.Imaging.ImageFormat]::Png)
    $images += ,$buffer.ToArray()
    $writer.Write([byte]($size%256)); $writer.Write([byte]($size%256)); $writer.Write([uint16]0)
    $writer.Write([uint16]1); $writer.Write([uint16]32); $writer.Write([int]$buffer.Length); $writer.Write([int]$offset)
    $offset += $buffer.Length
    $bitmap.Dispose(); $buffer.Dispose()
  }
  foreach ($bytes in $images) { $writer.Write([byte[]]$bytes) }
} finally { $writer.Dispose(); $png.Dispose() }
function Build-Desktop([string]$out,[string[]]$sources,[string]$entry,[string]$kind='winexe') {
  & dotnet $compiler /nologo /noconfig /nostdlib /optimize+ /deterministic /platform:x64 /utf8output /codepage:65001 "/main:$entry" "/target:$kind" "/win32icon:$icon" "/win32manifest:$src\app.manifest" "/out:$out" @refs @sources
  if ($LASTEXITCODE) {throw "编译失败 $out"}
}
$mainSources = @("$src\App.cs","$src\Workspace.cs","$src\Service.cs")
Build-Desktop "$stage\gAlgame.exe" $mainSources 'GAlgame.Program'
Build-Desktop "$stage\卸载.exe" @("$src\Uninstall.cs") 'RemoveApp'
$privateDlls = @(Get-ChildItem -LiteralPath $stage -Recurse -File -Filter '*.dll' | Where-Object { !$_.FullName.StartsWith("$stage\GARbro-Mod\") })
if ($privateDlls.Count -gt 20) { throw '超过 DLL 上限' }
Write-Host "桌面主程序 DLL 数量 $($privateDlls.Count)"
if ($Test) {
  Build-Desktop "$tools\DesktopTests.exe" @("$pc\tests\DesktopTests.cs") 'GAlgame.DesktopTests' 'exe'
}
if ($SkipSetup) {return}
Get-BuildTool innosetup.exe 'https://github.com/jrsoftware/issrc/releases/download/is-6_4_3/innosetup-6.4.3.exe' 'F3C42116542C4CC57263C5BA6C4FEABFC49FE771F2F98A79D2F7628B8762723B'
Get-BuildTool ChineseSimplified.isl 'https://raw.githubusercontent.com/jrsoftware/issrc/is-6_4_3/Files/Languages/Unofficial/ChineseSimplified.isl' 'DCECA9FEA16EA057A64012AC8744A1ECA7DC6CE3187D0C8991ACCBB539F2D4A0'
Get-BuildTool MicrosoftEdgeWebview2Setup.exe 'https://go.microsoft.com/fwlink/p/?LinkId=2124703' ''
$signature = Get-AuthenticodeSignature "$tools\MicrosoftEdgeWebview2Setup.exe"
if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notlike 'CN=Microsoft Corporation,*') {throw 'WebView2 安装器签名无效'}
if (!(Test-Path "$tools\Inno\ISCC.exe")) {
  $process = Start-Process -WindowStyle Hidden -FilePath "$tools\innosetup.exe" -ArgumentList ('/PORTABLE=1 /CURRENTUSER /VERYSILENT /NORESTART /NOICONS /SUPPRESSMSGBOXES /DIR="' + $tools + '\Inno"') -Wait -PassThru
  if ($process.ExitCode) {throw '便携安装器准备失败'}
}
& "$tools\Inno\ISCC.exe" /Qp "$PSScriptRoot\installer.iss"
if ($LASTEXITCODE) { throw '安装包构建失败' }
