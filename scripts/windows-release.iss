; Compile with Inno Setup 6.7 on Windows x64. Release builds supply Version and Profile.
#ifndef TendoVersion
  #error Missing Version
#endif
#if TendoProfile == "preview"
  #define AppTitle "Tendo Preview"
  #define Identity "TendoPreview"
  #define ModelId "com.zwahoc.tendo.preview"
#elif TendoProfile == "configured"
  #define AppTitle "Tendo"
  #define Identity "TendoDesktop"
  #define ModelId "com.zwahoc.tendo"
#else
  #error Invalid Profile
#endif

[Setup]
AppId={#Identity}
AppName={#AppTitle}
AppVersion={#TendoVersion}
AppPublisher=zwahoc
AppPublisherURL=https://github.com/zwahoc/Tendo
DefaultDirName={localappdata}\Programs\{#Identity}
DisableDirPage=yes
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
SetupIconFile=..\assets\tendo-app-icon.ico
UninstallDisplayIcon={app}\Tendo.exe
OutputDir=..\out\make\windows-release
OutputBaseFilename=Tendo-Setup
Compression=lzma2/fast
SolidCompression=yes
WizardStyle=modern
RestartApplications=no
ChangesAssociations=no

[Tasks]
Name: "startup"; Description: "Start {#AppTitle} when I sign in"; Flags: unchecked

[Files]
Source: "..\out\Tendo-win32-x64\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{userprograms}\{#AppTitle}"; Filename: "{app}\Tendo.exe"; AppUserModelID: "{#ModelId}"

[Registry]
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "{#Identity}"; ValueData: """{app}\Tendo.exe"" --tendo-background"; Flags: uninsdeletevalue; Tasks: startup
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: none; ValueName: "{#Identity}"; Flags: deletevalue; Tasks: not startup
