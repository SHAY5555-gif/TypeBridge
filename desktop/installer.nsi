Unicode true
!include "MUI2.nsh"
!define MUI_ICON "${APP_SOURCE}\Assets\typebridge.ico"
!define MUI_UNICON "${APP_SOURCE}\Assets\typebridge.ico"
!define MUI_WELCOMEFINISHPAGE_BITMAP "${__FILEDIR__}\wizard.bmp"
!define MUI_UNWELCOMEFINISHPAGE_BITMAP "${__FILEDIR__}\wizard.bmp"
!define MUI_INSTFILESPAGE_PROGRESSBAR "smooth colored"
Name "TypeBridge"
OutFile "${OUTPUT_FILE}"
InstallDir "$LOCALAPPDATA\Programs\TypeBridge"
RequestExecutionLevel user
SetCompressor /SOLID lzma
InstallColors 202020 F7F7F7
InstProgressFlags smooth colored
VIProductVersion "${APP_VERSION}.0"
VIAddVersionKey "ProductName" "TypeBridge"
VIAddVersionKey "FileDescription" "TypeBridge Windows Setup"
VIAddVersionKey "FileVersion" "${APP_VERSION}"
VIAddVersionKey "LegalCopyright" "TypeBridge contributors"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
Section "TypeBridge"
  SetOutPath "$INSTDIR"
  File /r "${APP_SOURCE}\*.*"
  CreateDirectory "$SMPROGRAMS\TypeBridge"
  CreateShortcut "$SMPROGRAMS\TypeBridge\TypeBridge.lnk" "$INSTDIR\TypeBridge.exe"
  CreateShortcut "$DESKTOP\TypeBridge.lnk" "$INSTDIR\TypeBridge.exe"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\TypeBridge" "DisplayName" "TypeBridge"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\TypeBridge" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\TypeBridge" "Publisher" "TypeBridge"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\TypeBridge" "DisplayIcon" "$INSTDIR\TypeBridge.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\TypeBridge" "UninstallString" '$\"$INSTDIR\Uninstall.exe$\"'
SectionEnd
Section "Uninstall"
  IfFileExists "$INSTDIR\build-info.json" 0 unsafe
  !include "${UNINSTALL_FILES}"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  Delete "$SMPROGRAMS\TypeBridge\TypeBridge.lnk"
  RMDir "$SMPROGRAMS\TypeBridge"
  Delete "$DESKTOP\TypeBridge.lnk"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\TypeBridge"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "TypeBridge"
  Goto done
  unsafe:
  Abort "TypeBridge installation marker is missing. No files were removed."
  done:
SectionEnd
