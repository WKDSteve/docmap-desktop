"""The hooks of the Windows setup (src-tauri/windows/installer-hooks.nsh), compiled and run.

The setup here is a small one around the hooks: silent, without a window, no entry in the registry, everything in a
folder of the test. The program it calls is a stand-in that writes its arguments into a file, so nothing of the person
is touched. Needs makensis (the one the Tauri CLI fetched, or one on the machine) and Windows; skipped without. Run as a
program it then prints a line that starts with `n/a`.
"""

import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HOOKS = Path(__file__).resolve().parent.parent / "src-tauri" / "windows" / "installer-hooks.nsh"

# Writes the arguments it gets beside itself.
PROGRAM = r"""
Unicode true
SilentInstall silent
RequestExecutionLevel user
OutFile "{dir}\app.exe"
!include FileFunc.nsh
Section
  ${{GetParameters}} $0
  FileOpen $1 "$EXEDIR\calls.txt" a
  FileSeek $1 0 END
  FileWrite $1 "$0$\r$\n"
  FileClose $1
SectionEnd
"""

# What the template of Tauri does with the hooks: include them after MUI and before the first page, a welcome page
# first, a second page after it (the box belongs to the first alone), the macro at the end of the install section.
SETUP = r"""
Unicode true
RequestExecutionLevel user
Name "hooks"
OutFile "{dir}\hooks.exe"
InstallDir "{dir}"
!include MUI2.nsh
!include FileFunc.nsh
!include "{hooks}"
!define MAINBINARYNAME "app"
!define MUI_PAGE_CUSTOMFUNCTION_PRE SkipNothing
!insertmacro MUI_PAGE_WELCOME
!ifdef MUI_PAGE_CUSTOMFUNCTION_SHOW | MUI_PAGE_CUSTOMFUNCTION_LEAVE
  !error "the welcome page did not take the box"
!endif
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
Function SkipNothing
FunctionEnd
Section
  !insertmacro NSIS_HOOK_POSTINSTALL
SectionEnd
"""


def makensis():
    candidates = [
        Path(os.environ.get("LOCALAPPDATA", "")) / "tauri" / "NSIS" / "Bin" / "makensis.exe",
        Path(os.environ.get("ProgramFiles(x86)", "")) / "NSIS" / "makensis.exe",
    ]
    found = shutil.which("makensis")
    return next((str(c) for c in candidates if c.is_file()), found)


@unittest.skipUnless(sys.platform == "win32" and makensis(), "needs Windows and makensis")
class InstallerHooks(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory(prefix="docmap-installer-hooks-")
        cls.addClassCleanup(tmp.cleanup)
        cls.dir = Path(tmp.name).resolve()
        for name, text in (("app", PROGRAM), ("hooks", SETUP)):
            script = cls.dir / f"{name}.nsi"
            script.write_text(text.format(dir=cls.dir, hooks=HOOKS), encoding="utf-8")
            # /WX: a warning of NSIS (a function nobody calls, a variable never set) is an error.
            made = subprocess.run(
                [makensis(), "/V2", "/WX", str(script)], capture_output=True, text=True, timeout=120, check=False
            )
            if made.returncode != 0:
                raise AssertionError(f"{name}: {made.stdout}{made.stderr}")

    def called_with(self, *words):
        calls = self.dir / "calls.txt"
        calls.unlink(missing_ok=True)
        subprocess.run([str(self.dir / "hooks.exe"), "/S", *words], timeout=60, check=True)
        return calls.read_text(encoding="utf-8").split("\n")[0].strip()

    def test_a_silent_setup_puts_the_command_on_the_path(self):
        self.assertEqual(self.called_with(), "--install-command")

    def test_nopath_leaves_the_path_alone_and_still_makes_the_command(self):
        self.assertEqual(self.called_with("/NOPATH"), "--install-command --no-path")

    def test_other_words_of_the_setup_are_not_taken_for_it(self):
        self.assertEqual(self.called_with("/NS", "/UPDATE"), "--install-command")


if __name__ == "__main__":
    # A run that checks nothing says so in a line of its own: "OK (skipped=3)" at the end of a green step is not read.
    if not (sys.platform == "win32" and makensis()):
        print("n/a  the setup's choice of the PATH entry: no makensis on this machine, nothing was checked", flush=True)
    unittest.main()
