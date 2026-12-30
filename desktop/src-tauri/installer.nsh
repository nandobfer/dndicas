; Marca do fim da instalação pedida pelo aplicativo: o início que ele passou em /INICIO= e o término, em FILETIME (UTC).
; Lida por `mark` em src/platform/updater.rs. Uma instalação feita à mão não tem /INICIO= e não deixa marca.
!macro NSIS_HOOK_POSTINSTALL
  Push $0
  Push $1
  Push $2
  ${GetParameters} $0
  ${GetOptions} $0 "/INICIO=" $1
  ${IfNot} ${Errors}
    System::Call "kernel32::GetSystemTimeAsFileTime(*l .r0)"
    FileOpen $2 "$INSTDIR\instalacao.txt" w
    FileWrite $2 "$1 $0"
    FileClose $2
  ${EndIf}
  ClearErrors
  Pop $2
  Pop $1
  Pop $0
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  Delete "$INSTDIR\instalacao.txt"
!macroend
