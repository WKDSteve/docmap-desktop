; Hooks of the NSIS setup of docmap-desktop (tauri.windows.conf.json, bundle.windows.nsis.installerHooks).
;
; The setup makes the command `docmap-desktop` for every new terminal: a starter in the family folder
; (%LOCALAPPDATA%\appkit-family\bin) that is put on the PATH of the user once, as every app of the family does with its
; own install (appkit docs/FAMILY.md, "The command in the terminal"). The work is the program's own (`docmap-desktop.exe
; --install-command`, src/cli.rs and appkit_core::cli_entry, tested in both): this script only calls it, so the starter
; has the same text whoever writes it and the PATH of the user is changed by one piece of code. The same call tells the
; family that the program is installed (%LOCALAPPDATA%\appkit-family\installed\docmap-desktop.json): tasks-desktop finds
; it there for its "Open in DocMap". The uninstall takes both away.
;
; The entry on the PATH is a choice: a checkbox on the first page, ticked; `/NOPATH` on the command line unticks it, and
; is the choice of a setup without pages (`/S`, `/P`). Without the entry the starter is still made
; (`--install-command --no-path`). An entry that is there already stays: the uninstall takes it away.
;
; The setup never fails because of it: a command that could not be made is the one thing that is missing, and
; `docmap-desktop --install-command` (or `hub-desktop cli repair`) makes it later. The windows of the setup stay as
; they are: the program writes nothing to a window.

Var PathCheckbox
; "1": put the command on the PATH, "0": do not, "": the page was not left yet (or there are no pages).
Var PathChoice

; Settles $PathChoice for a setup whose first page has not decided it: the command line does.
!macro PATH_CHOICE_FROM_COMMAND_LINE
  ${If} $PathChoice == ""
    Push $0
    StrCpy $PathChoice "1"
    ClearErrors
    ${GetOptions} $CMDLINE "/NOPATH" $0
    ${IfNot} ${Errors}
      StrCpy $PathChoice "0"
    ${EndIf}
    ClearErrors
    Pop $0
  ${EndIf}
!macroend

; The template of Tauri reads this file before its first page, and MUI gives these two to the page that comes next and
; forgets them there: the welcome page. The box stands below its text, in its colors.
!define MUI_PAGE_CUSTOMFUNCTION_SHOW PathChoiceShow
!define MUI_PAGE_CUSTOMFUNCTION_LEAVE PathChoiceLeave
!insertmacro MUI_DEFAULT MUI_BGCOLOR "FFFFFF"
!insertmacro MUI_DEFAULT MUI_TEXTCOLOR "000000"

Function PathChoiceShow
  !insertmacro PATH_CHOICE_FROM_COMMAND_LINE
  ${NSD_CreateCheckbox} 120u 178u 195u 10u "Put the command docmap-desktop on the &PATH"
  Pop $PathCheckbox
  SetCtlColors $PathCheckbox "${MUI_TEXTCOLOR}" "${MUI_BGCOLOR}"
  ; A themed box ignores the colors of its text (MUI does the same on its finish page).
  System::Call 'UXTHEME::SetWindowTheme(p$PathCheckbox,w" ",w" ")'
  ${If} $PathChoice == "1"
    ${NSD_Check} $PathCheckbox
  ${EndIf}
FunctionEnd

Function PathChoiceLeave
  ${NSD_GetState} $PathCheckbox $PathChoice
  ${If} $PathChoice == ${BST_CHECKED}
    StrCpy $PathChoice "1"
  ${Else}
    StrCpy $PathChoice "0"
  ${EndIf}
FunctionEnd

!macro NSIS_HOOK_POSTINSTALL
  !insertmacro PATH_CHOICE_FROM_COMMAND_LINE
  Push $0
  ${If} $PathChoice == "0"
    ExecWait '"$INSTDIR\${MAINBINARYNAME}.exe" --install-command --no-path' $0
  ${Else}
    ExecWait '"$INSTDIR\${MAINBINARYNAME}.exe" --install-command' $0
  ${EndIf}
  Pop $0
!macroend

; Before the files go: the starter names the program, and the folder and its PATH entry go with the last starter.
!macro NSIS_HOOK_PREUNINSTALL
  Push $0
  ExecWait '"$INSTDIR\${MAINBINARYNAME}.exe" --uninstall-command' $0
  Pop $0
!macroend
