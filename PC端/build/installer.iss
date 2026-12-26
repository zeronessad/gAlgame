#define Product "gAlgame"
#define Version "1.0.0"
[Setup]
AppId={{F8F554C8-F229-4B60-898F-49F1A42B72EA}
AppName={#Product}
AppVersion={#Version}
AppPublisher=gAlgame
VersionInfoVersion={#Version}.0
VersionInfoDescription=gAlgame 桌面版安装程序
DefaultDirName={localappdata}\Programs\gAlgame
DisableDirPage=no
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
MinVersion=10.0.17763
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
SetupIconFile=..\dist\.tools\gAlgame.ico
WizardStyle=modern
Compression=lzma2/normal
SolidCompression=yes
OutputDir=..\dist
OutputBaseFilename=gAlgame-Setup-{#Version}-win-x64
UninstallDisplayIcon={app}\gAlgame.exe
UninstallFilesDir={app}\runtime\uninstall
UninstallDisplayName=gAlgame 桌面版
AppMutex=Local\gAlgame.Desktop.452b8125
CloseApplications=no
RestartApplications=no
SetupLogging=no
UsePreviousTasks=yes
ChangesAssociations=no
[Languages]
Name: "zhcn"; MessagesFile: "..\dist\.tools\ChineseSimplified.isl"
[Tasks]
Name: "desktopicon"; Description: "创建桌面快捷方式"; GroupDescription: "快捷方式"
[Files]
Source: "..\dist\.tools\MicrosoftEdgeWebview2Setup.exe"; Flags: dontcopy
Source: "..\dist\.stage\*"; DestDir: "{app}"; Excludes: "\data\*,\config\*"; Flags: ignoreversion recursesubdirs createallsubdirs
[Icons]
Name: "{userprograms}\gAlgame"; Filename: "{app}\gAlgame.exe"; WorkingDir: "{app}"; Check: not WizardNoIcons
Name: "{userdesktop}\gAlgame"; Filename: "{app}\gAlgame.exe"; WorkingDir: "{app}"; Tasks: desktopicon
[Run]
Filename: "{app}\gAlgame.exe"; WorkingDir: "{app}"; Description: "启动 gAlgame"; Flags: nowait postinstall skipifsilent
[Code]
const
  EdgeKey = 'Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}';
  Ownership = 'gAlgame.Desktop.v1.F8F554C8-F229-4B60-898F-49F1A42B72EA';
var
  Purge: Boolean;

function HasRuntime: Boolean;
var
  Ver: string;
begin
  Result := (RegQueryStringValue(HKLM32, EdgeKey, 'pv', Ver) or
    RegQueryStringValue(HKCU32, EdgeKey, 'pv', Ver)) and (Ver <> '') and (Ver <> '0.0.0.0');
end;

function HasMarker(Dir: string): Boolean;
var
  Marker: AnsiString;
begin
  Result := LoadStringFromFile(Dir + '\.galgame-owner', Marker) and (String(Marker) = Ownership);
end;

function NoLinks(Dir: string): Boolean;
var
  Rec: TFindRec;
begin
  Result := True;
  if not DirExists(Dir) then exit;
  if FindFirst(Dir, Rec) then begin
    Result := (Rec.Attributes and $400) = 0;
    FindClose(Rec);
  end else Result := False;
  if not Result then exit;
  if FindFirst(Dir + '\*', Rec) then try
    repeat
      if (Rec.Name <> '.') and (Rec.Name <> '..') then begin
        if (Rec.Attributes and $400) <> 0 then Result := False
        else if (Rec.Attributes and FILE_ATTRIBUTE_DIRECTORY) <> 0 then
          Result := NoLinks(Dir + '\' + Rec.Name);
        if not Result then exit;
      end;
    until not FindNext(Rec);
  finally
    FindClose(Rec);
  end;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Code: Integer;
  Dest: string;
  Release: Cardinal;
begin
  Result := '';
  Dest := ExpandConstant('{app}');
  if DirExists(Dest + '\.git') or
     ((DirExists(Dest + '\data') and not HasMarker(Dest + '\data')) or
      (DirExists(Dest + '\config') and not HasMarker(Dest + '\config'))) or
     ((DirExists(Dest + '\runtime') or DirExists(Dest + '\GARbro-Mod') or FileExists(Dest + '\gAlgame.exe')
        or FileExists(Dest + '\卸载.exe') or FileExists(Dest + '\Microsoft.Web.WebView2.Core.dll')
        or FileExists(Dest + '\Microsoft.Web.WebView2.WinForms.dll') or FileExists(Dest + '\WebView2Loader.dll'))
       and not FileExists(Dest + '\runtime\uninstall\unins000.exe')) then begin
    Result := '此目录已有其他项目或未识别的数据。请选择一个新的安装目录。';
    exit;
  end;
  if not RegQueryDWordValue(HKLM, 'SOFTWARE\Microsoft\NET Framework Setup\NDP\v4\Full', 'Release', Release) or (Release < 528040) then begin
    Result := '需要 Microsoft .NET Framework 4.8 或更新版本。请先通过 Windows 更新安装。';
    exit;
  end;
  if not HasRuntime then begin
    ExtractTemporaryFile('MicrosoftEdgeWebview2Setup.exe');
    if not Exec(ExpandConstant('{tmp}\MicrosoftEdgeWebview2Setup.exe'), '/silent /install', '', SW_HIDE, ewWaitUntilTerminated, Code)
       or not HasRuntime then Result := '需要 Microsoft Edge WebView2 运行时。请联网安装后重试。';
  end;
end;

procedure CreatePersonalDir(Name: string);
var
  Dir: string;
begin
  Dir := ExpandConstant('{app}\') + Name;
  if not ForceDirectories(Dir) or not SaveStringToFile(Dir + '\.galgame-owner', Ownership, False) then
    RaiseException('无法写入个人目录，请选择可写的安装位置。');
end;

procedure CreateCollection(Name: string);
begin
  if not ForceDirectories(ExpandConstant('{app}\data\') + Name) then
    RaiseException('无法创建个人资料分类目录，请检查安装位置的权限。');
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if CurStep = ssPostInstall then begin
    CreatePersonalDir('data');
    CreatePersonalDir('config');
    CreateCollection('userCards');
    CreateCollection('characters');
    CreateCollection('worldBooks');
    CreateCollection('workflows');
    CreateCollection('stories');
    CreateCollection('saves');
    CreateCollection('plugins');
    CreateCollection('appearance');
    CreateCollection('library');
    CreateCollection('unpacked');
    CreateCollection('exports');
    if not FileExists(ExpandConstant('{app}\config\config.json')) then
      if not SaveStringToFile(ExpandConstant('{app}\config\config.json'), '{"version":1}', False) then
        RaiseException('无法创建模型配置文件，请检查安装位置的权限。');
  end;
end;

procedure RemovePersonalDir(Name: string);
var
  Dir: string;
  Retry: Integer;
begin
  Dir := ExpandConstant('{app}\') + Name;
  if not HasMarker(Dir) then exit;
  { WebView2 can keep a profile lock for a moment after the last window closes. }
  for Retry := 0 to 20 do begin
    if not NoLinks(Dir) then exit;
    if DelTree(Dir, True, True, True) or not DirExists(Dir) then exit;
    if not NoLinks(Dir) then exit;
    if not HasMarker(Dir) then
      if not SaveStringToFile(Dir + '\.galgame-owner', Ownership, False) then exit;
    Sleep(250);
  end;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usUninstall then begin
    Purge := ExpandConstant('{param:PURGEDATA|0}') = '1';
    if not UninstallSilent then
      Purge := MsgBox('同时永久删除个人数据和 AI 配置吗？' + #13#10#13#10 +
        '选择“是”将清空 data 和 config，包括用户卡、世界书、工作流、素材、存档、已解包作品及密钥。' + #13#10 +
        '选择“否”将保留个人资料，方便重新安装时继续使用。', mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = IDYES;
  end;
  if (CurUninstallStep = usPostUninstall) and Purge then begin
    RemovePersonalDir('data');
    RemovePersonalDir('config');
    RemoveDir(ExpandConstant('{app}'));
    if not UninstallSilent and (DirExists(ExpandConstant('{app}\data')) or DirExists(ExpandConstant('{app}\config'))) then
      MsgBox('部分文件仍在使用，或目录包含链接。为保护资料，未删除这些文件。', mbInformation, MB_OK);
  end;
end;
