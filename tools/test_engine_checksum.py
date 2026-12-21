"""Tests of scripts/engine-checksum.ps1, the check build-install.ps1 makes on the engine it downloads.

    python -m unittest discover -s tools -p "test_*.py"
"""

import hashlib
import os
import shutil
import subprocess
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCRIPT = os.path.join(ROOT, "scripts", "engine-checksum.ps1")
INSTALL = os.path.join(ROOT, "scripts", "build-install.ps1")
SHELL = shutil.which("pwsh") or shutil.which("powershell")

ENGINE = "docmap-x86_64-pc-windows-msvc.exe"
GRAMMARS = "grammars-x86_64-pc-windows-msvc.tar.gz"


@unittest.skipIf(SHELL is None, "no PowerShell")
class CheckEngine(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp(prefix="engine-checksum-test-")
        self.addCleanup(shutil.rmtree, self.dir, True)

    def release(self, files, listed=None):
        lines = []
        for name, data in files.items():
            with open(os.path.join(self.dir, name), "wb") as handle:
                handle.write(data)
            lines.append(f"{hashlib.sha256((listed or {}).get(name, data)).hexdigest()}  {name}\n")
        with open(os.path.join(self.dir, "SHA256SUMS"), "w", encoding="utf-8", newline="\n") as handle:
            handle.write("".join(lines))

    def check(self):
        quoted = lambda text: "'" + text.replace("'", "''") + "'"
        command = (
            "$ErrorActionPreference = 'Stop'; "
            f". {quoted(SCRIPT)}; "
            f"Assert-EngineChecksum {quoted(self.dir)} @({quoted(ENGINE)}, {quoted(GRAMMARS)})"
        )
        return subprocess.run(
            [SHELL, "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", command],
            capture_output=True,
            text=True,
        )

    def test_matching_files_pass(self):
        self.release({ENGINE: b"engine", GRAMMARS: b"grammars"})
        result = self.check()
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_another_file_than_listed_is_refused(self):
        self.release({ENGINE: b"engine", GRAMMARS: b"grammars"}, listed={GRAMMARS: b"other"})
        result = self.check()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("does not match", result.stderr + result.stdout)

    def test_a_file_the_sums_do_not_name_is_refused(self):
        self.release({ENGINE: b"engine"})
        with open(os.path.join(self.dir, GRAMMARS), "wb") as handle:
            handle.write(b"grammars")
        result = self.check()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("no line for", result.stderr + result.stdout)

    def test_a_release_without_sums_is_refused(self):
        with open(os.path.join(self.dir, ENGINE), "wb") as handle:
            handle.write(b"engine")
        self.assertNotEqual(self.check().returncode, 0)

    def test_build_install_checks_before_it_replaces_anything(self):
        with open(INSTALL, encoding="utf-8") as handle:
            text = handle.read()
        sums = text.index('"$engineBase/SHA256SUMS"')
        check = text.index("Assert-EngineChecksum $dl")
        self.assertLess(sums, check)
        self.assertLess(check, text.index("Remove-Item -Recurse -Force -LiteralPath $grammars"))
        self.assertLess(check, text.index("Move-Item -Force -LiteralPath $exe"))


if __name__ == "__main__":
    unittest.main()
