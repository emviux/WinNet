; WinNetControl.iss — Inno Setup Windows Installer Script
; Packages WinNet.Desktop (WebView2 shell), compiled React wwwroot/, and WinNet.Service.
; Privileged Windows Service registration is strictly OPT-IN via explicit user checkbox.
; Kernel WFP driver (WinNetCallout.sys) is NEVER auto-installed; requires separate EV-signed deployment.

[Setup]
AppName=WinNet Control
AppVersion=2.0.0
AppPublisher=WinNet Control
DefaultDirName={autopf}\WinNetControl
DefaultGroupName=WinNet Control
OutputBaseFilename=WinNetControl-Setup-x64
Compression=lzma2
SolidCompression=yes
ArchitecturesInstallIn64BitMode=x64compatible
PrivilegesRequired=admin

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; GroupDescription: "Additional icons:"
Name: "installservice"; Description: "Register WinNetControlService (Windows Management Service - Demand Start)"; GroupDescription: "Optional Native Service:"; Flags: unchecked

[Files]
Source: "..\WinNet.Desktop\bin\Release\net8.0-windows10.0.19041.0\win-x64\publish\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "..\WinNet.Service\bin\Release\net8.0-windows10.0.19041.0\win-x64\publish\*"; DestDir: "{app}\service"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "..\..\dist\*"; DestDir: "{app}\wwwroot"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\WinNet Control"; Filename: "{app}\WinNet.Desktop.exe"
Name: "{autodesktop}\WinNet Control"; Filename: "{app}\WinNet.Desktop.exe"; Tasks: desktopicon

[Run]
Filename: "sc.exe"; Parameters: "create WinNetControlService binPath= ""{app}\service\WinNet.Service.exe"" start= demand DisplayName= ""WinNet Control Service"""; Tasks: installservice; Flags: runhidden
Filename: "{app}\WinNet.Desktop.exe"; Description: "Launch WinNet Control"; Flags: nowait postinstall skipifsilent

[UninstallRun]
Filename: "sc.exe"; Parameters: "stop WinNetControlService"; Flags: runhidden
Filename: "sc.exe"; Parameters: "delete WinNetControlService"; Flags: runhidden
