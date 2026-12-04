; Included by electron-builder (nsis.include in build/electron-builder.yml),
; for both the full installer and the Web-Setup stub.
;
; Puts the folder where the app installs OpenCode on the per-user PATH, so
; `opencode` works in any terminal, and removes it again on uninstall.
; The app itself never edits PATH: a desktop app that starts PowerShell to
; change PATH is what antivirus exploit protection blocks (1.10.1).
;
; Safety: PATH is only rewritten when it was read completely. A value close to
; NSIS_MAX_STRLEN could be truncated on read, so it is left untouched.

!include LogicLib.nsh

!ifndef JCC_ENV_KEY
  !define JCC_ENV_KEY "Environment"
!endif
!ifndef JCC_TOOL_DIR
  !define JCC_TOOL_DIR "$LOCALAPPDATA\Jarvis Control Center\tools\opencode"
!endif

; In: $R0 haystack, $R1 needle. Out: $R2 = index of needle in haystack, or -1.
; StrCmp is case-insensitive, like Windows paths.
!macro JCC_STR_INDEX_FN PREFIX
Function ${PREFIX}JccStrIndex
  Push $R3
  Push $R4
  Push $R5
  StrLen $R3 $R1
  StrLen $R4 $R0
  StrCpy $R2 0
  loop:
    IntOp $R5 $R2 + $R3
    IntCmp $R5 $R4 0 0 notfound
    StrCpy $R5 $R0 $R3 $R2
    StrCmp $R5 $R1 done
    IntOp $R2 $R2 + 1
    Goto loop
  notfound:
    StrCpy $R2 -1
  done:
  Pop $R5
  Pop $R4
  Pop $R3
FunctionEnd
!macroend

!macro JCC_PUSH_R
  Push $R0
  Push $R1
  Push $R2
  Push $R3
  Push $R4
  Push $R5
  Push $R6
  Push $R7
  Push $R8
  Push $R9
!macroend

!macro JCC_POP_R
  Pop $R9
  Pop $R8
  Pop $R7
  Pop $R6
  Pop $R5
  Pop $R4
  Pop $R3
  Pop $R2
  Pop $R1
  Pop $R0
!macroend

; electron-builder compiles the uninstaller in its own pass (BUILD_UNINSTALLER)
; with -WX, so an unused function is a build error. Each pass only gets the
; functions it calls.
!ifndef BUILD_UNINSTALLER
!insertmacro JCC_STR_INDEX_FN ""

Function JccPathAdd
  !insertmacro JCC_PUSH_R
  ClearErrors
  ReadRegStr $R8 HKCU "${JCC_ENV_KEY}" "Path"
  ${IfNot} ${Errors}
    StrLen $R6 $R8
    IntOp $R7 ${NSIS_MAX_STRLEN} - 400
    ${If} $R6 < $R7
      StrCpy $R0 ";$R8;"
      StrCpy $R1 ";${JCC_TOOL_DIR};"
      Call JccStrIndex
      ${If} $R2 == -1
        StrCpy $R9 $R8 1 -1
        ${If} $R8 == ""
          WriteRegExpandStr HKCU "${JCC_ENV_KEY}" "Path" "${JCC_TOOL_DIR}"
        ${ElseIf} $R9 == ";"
          WriteRegExpandStr HKCU "${JCC_ENV_KEY}" "Path" "$R8${JCC_TOOL_DIR}"
        ${Else}
          WriteRegExpandStr HKCU "${JCC_ENV_KEY}" "Path" "$R8;${JCC_TOOL_DIR}"
        ${EndIf}
        ; WM_SETTINGCHANGE to all windows, so new terminals see the new PATH.
        SendMessage 0xFFFF 0x1A 0 "STR:Environment" /TIMEOUT=5000
      ${EndIf}
    ${EndIf}
  ${EndIf}
  !insertmacro JCC_POP_R
FunctionEnd

!macro customInstall
  Call JccPathAdd
!macroend
!endif

!ifdef BUILD_UNINSTALLER
!insertmacro JCC_STR_INDEX_FN "un."

Function un.JccPathRemove
  !insertmacro JCC_PUSH_R
  ClearErrors
  ReadRegStr $R8 HKCU "${JCC_ENV_KEY}" "Path"
  ${IfNot} ${Errors}
    StrLen $R6 $R8
    IntOp $R7 ${NSIS_MAX_STRLEN} - 400
    ${If} $R6 < $R7
      StrCpy $R0 ";$R8;"
      StrCpy $R1 ";${JCC_TOOL_DIR};"
      Call un.JccStrIndex
      ${If} $R2 != -1
        ; Cut ";<dir>;" out and join the two sides with one ";".
        StrLen $R3 $R1
        StrCpy $R4 $R0 $R2
        IntOp $R5 $R2 + $R3
        StrCpy $R5 $R0 "" $R5
        StrCpy $R0 "$R4;$R5"
        ; Drop the ";" added around the value above.
        ${Do}
          StrCpy $R9 $R0 1
          ${If} $R9 != ";"
            ${Break}
          ${EndIf}
          StrCpy $R0 $R0 "" 1
        ${Loop}
        ${Do}
          StrCpy $R9 $R0 1 -1
          ${If} $R9 != ";"
            ${Break}
          ${EndIf}
          StrCpy $R0 $R0 -1
        ${Loop}
        WriteRegExpandStr HKCU "${JCC_ENV_KEY}" "Path" "$R0"
        SendMessage 0xFFFF 0x1A 0 "STR:Environment" /TIMEOUT=5000
      ${EndIf}
    ${EndIf}
  ${EndIf}
  !insertmacro JCC_POP_R
FunctionEnd

!macro customUnInstall
  ; An update runs the old uninstaller first; keep PATH then.
  ${ifNot} ${isUpdated}
    Call un.JccPathRemove
  ${endIf}
!macroend
!endif
