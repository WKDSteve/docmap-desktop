"""Tests of scripts/build-install.sh and scripts/uninstall.sh, the Linux way to build docmap-desktop and install it. cargo, curl and
the other tools are stand-ins that note how they were called, HOME and the checkout are folders of the test:
nothing is built, downloaded or installed.

    python -m unittest discover -s tools -p "test_*.py"
"""

import hashlib
import io
import os
import shutil
import subprocess
import tarfile
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SCRIPTS = ROOT / "scripts"
TOOLS = (
    "sh", "awk", "cat", "chmod", "cp", "cut", "dirname", "gzip", "ls", "mkdir", "mktemp", "mv", "rm", "sed",
    "sha256sum", "tar", "touch",
)
ENGINE = "docmap-x86_64-unknown-linux-gnu"
GRAMMARS = "grammars-x86_64-unknown-linux-gnu.tar.gz"

# The cargo of the tests: `tauri build` "makes" the program and the AppImage of the version in tauri.conf.json.
CARGO = r"""
if [ "$*" = "tauri --version" ]; then exit "${NO_TAURI:-0}"; fi
echo "cargo $* extract=${APPIMAGE_EXTRACT_AND_RUN:-0}" >> "$LOG"
[ -z "${FAIL_BUILD:-}" ] || exit 7
out="${CARGO_TARGET_DIR:-src-tauri/target}/release"
mkdir -p "$out/bundle/appimage"
echo program > "$out/docmap-desktop"
echo old > "$out/bundle/appimage/docmap-desktop_0.0.1_amd64.AppImage"
echo "image of this build" > "$out/bundle/appimage/docmap-desktop_1.2.3_amd64.AppImage"
"""

# The curl of the tests: the last argument is the address, `-o` the file; it copies from the prepared release.
CURL = r"""
for url; do :; done
while [ "$1" != -o ]; do shift; done
echo "curl $url" >> "$LOG"
cat "$RELEASE/${url##*/}" > "$2" 2>/dev/null || { rm -f "$2"; exit 22; }
"""


@unittest.skipIf(os.name == "nt", "n/a: a script for Linux and macOS (Windows has the .ps1)")
class BuildInstall(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.tmp = Path(folder.name).resolve()
        self.bin, self.home, self.root = self.tmp / "bin", self.tmp / "home", self.tmp / "checkout"
        for path in (self.bin, self.home, self.root / "scripts"):
            path.mkdir(parents=True)
        self.log = self.tmp / "log"
        # Only these programs exist for the script: a cargo or pnpm of the machine is never found.
        for name in TOOLS:
            found = shutil.which(name)
            self.assertIsNotNone(found, name)
            (self.bin / name).symlink_to(found)
        self.stub("id", "echo 1000")
        self.stub("uname", 'if [ "${1:-}" = -m ]; then echo x86_64; else echo Linux; fi')
        self.stub("cargo", CARGO)
        self.stub("curl", CURL)
        self.stub("pkg-config", "exit 0")
        for name in ("build-install.sh", "uninstall.sh"):
            shutil.copy2(SCRIPTS / name, self.root / "scripts")
        (self.root / "src-tauri").mkdir()
        (self.root / "src-tauri/tauri.conf.json").write_text(
            '{\n  "productName": "docmap-desktop",\n  "version": "1.2.3",\n  "app": {}\n}\n', encoding="utf-8"
        )
        self.release = self.tmp / "release"
        self.release.mkdir()
        self.make_release(b"engine one")
        self.sidecar = self.root / "src-tauri/binaries" / ENGINE
        self.grammars = self.root / "src-tauri/resources/grammars"
        self.place = self.home / ".local/bin/docmap-desktop"

    def stub(self, name, body):
        path = self.bin / name
        path.unlink(missing_ok=True)
        path.write_text(f"#!/bin/sh\n{body}\n", encoding="utf-8")
        path.chmod(0o755)

    def run_script(self, name, *args, **env):
        base = {"PATH": str(self.bin), "HOME": str(self.home), "TMPDIR": str(self.tmp), "LOG": str(self.log)}
        base["RELEASE"] = str(self.release)
        return subprocess.run(
            [str(self.root / "scripts" / name), *args],
            cwd=self.tmp, env={**base, **env}, capture_output=True, text=True, timeout=120,
        )

    def calls(self):
        return self.log.read_text(encoding="utf-8").splitlines() if self.log.exists() else []

    def ok(self, done):
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)

    def refused(self, done, text):
        self.assertNotEqual(done.returncode, 0, done.stdout)
        self.assertIn(text, done.stderr)

    def make_release(self, engine, corrupt=None, drop=None):
        buffer = io.BytesIO()
        with tarfile.open(fileobj=buffer, mode="w:gz") as archive:
            info = tarfile.TarInfo("lua.so")
            info.size = len(engine)
            archive.addfile(info, io.BytesIO(engine))
        lines = []
        for name, data in {ENGINE: engine, GRAMMARS: buffer.getvalue()}.items():
            (self.release / name).write_bytes(data)
            digest = hashlib.sha256(b"something else" if name == corrupt else data).hexdigest()
            if name != drop:
                lines.append(f"{digest}  {name}\n")
        (self.release / "SHA256SUMS").write_text("".join(lines), encoding="utf-8")

    def downloads(self):
        return [c.rsplit("/", 1)[1] for c in self.calls() if c.startswith("curl")]

    def builds(self):
        return [c for c in self.calls() if c.startswith("cargo")]

    def staged(self):
        return self.sidecar.read_bytes(), (self.grammars / "lua.so").read_bytes()

    def test_the_engine_is_staged_the_app_built_and_put_in_place(self):
        done = self.run_script("build-install.sh")
        self.ok(done)
        self.assertEqual(self.downloads(), ["SHA256SUMS", ENGINE, GRAMMARS])
        self.assertEqual(self.staged(), (b"engine one", b"engine one"))
        self.assertTrue(os.access(self.sidecar, os.X_OK))
        self.assertEqual(self.builds(), ["cargo tauri build --bundles appimage extract=1"])
        self.assertEqual(self.place.read_text(encoding="utf-8"), "image of this build\n")
        self.assertTrue(os.access(self.place, os.X_OK))
        self.assertEqual([p.name for p in self.place.parent.iterdir()], ["docmap-desktop"])
        self.assertIn("is not on your PATH", done.stdout)
        # No folder of the download is left.
        self.assertEqual(list(self.tmp.glob("docmap-engine.*")), [])

    def test_build_only_installs_nothing(self):
        done = self.run_script("build-install.sh", "--build-only")
        self.ok(done)
        self.assertIn("docmap-desktop_1.2.3_amd64.AppImage", done.stdout)
        self.assertEqual(list(self.home.iterdir()), [])

    def test_a_staged_engine_is_kept_until_it_is_asked_for_again(self):
        self.ok(self.run_script("build-install.sh", "--build-only"))
        self.make_release(b"engine two")
        self.ok(self.run_script("build-install.sh", "--build-only"))
        self.assertEqual(len(self.downloads()), 3)
        self.assertEqual(self.staged()[0], b"engine one")
        self.ok(self.run_script("build-install.sh", "--build-only", "--refresh-engine"))
        self.assertEqual(self.staged(), (b"engine two", b"engine two"))

    def test_an_engine_that_does_not_match_the_sums_replaces_nothing(self):
        self.ok(self.run_script("build-install.sh", "--build-only"))
        for how, text in (({"corrupt": ENGINE}, "does not match"), ({"corrupt": GRAMMARS}, "does not match"),
                          ({"drop": GRAMMARS}, "no line for")):
            with self.subTest(**how):
                self.make_release(b"engine two", **how)
                self.refused(self.run_script("build-install.sh", "--refresh-engine"), text)
                self.assertEqual(self.staged(), (b"engine one", b"engine one"))
        self.assertEqual(len(self.builds()), 1)
        self.assertFalse(self.place.exists())

    def test_a_release_without_sums_is_refused(self):
        (self.release / "SHA256SUMS").unlink()
        self.refused(self.run_script("build-install.sh"), "engine: download SHA256SUMS failed")
        self.assertEqual(self.downloads(), ["SHA256SUMS"])
        self.assertFalse(self.sidecar.exists())

    def test_a_build_that_fails_leaves_the_installed_app(self):
        self.place.parent.mkdir(parents=True)
        self.place.write_text("before", encoding="utf-8")
        self.refused(self.run_script("build-install.sh", FAIL_BUILD="1"), "failed (exit code 7)")
        self.assertEqual(self.place.read_text(encoding="utf-8"), "before")

    def test_what_is_missing_is_said_before_anything_is_downloaded(self):
        self.refused(self.run_script("build-install.sh", NO_TAURI="101"), "no Tauri CLI")
        self.stub("pkg-config", "exit 1")
        self.refused(self.run_script("build-install.sh"), "WebKitGTK")
        self.stub("uname", 'if [ "${1:-}" = -m ]; then echo arm64; else echo Darwin; fi')
        self.refused(self.run_script("build-install.sh"), "Darwin arm64")
        self.refused(self.run_script("build-install.sh", "--build-onyl"), "unknown option: --build-onyl")
        self.assertEqual(self.calls(), [])

    def test_root_may_build_but_not_install(self):
        self.stub("id", "echo 0")
        self.refused(self.run_script("build-install.sh"), "root")
        self.refused(self.run_script("uninstall.sh"), "root")
        self.ok(self.run_script("build-install.sh", "--build-only"))

    def test_uninstall_removes_the_app_and_nothing_else(self):
        self.ok(self.run_script("build-install.sh"))
        other = self.place.with_name("other")
        other.write_text("stays", encoding="utf-8")
        config = self.home / ".config/dev.stefanbartl.docmap-desktop/settings.json"
        config.parent.mkdir(parents=True)
        config.write_text("{}", encoding="utf-8")
        done = self.run_script("uninstall.sh")
        self.ok(done)
        self.assertIn(f"removed {self.place}", done.stdout)
        self.assertFalse(self.place.exists())
        self.assertTrue(other.exists() and config.exists())
        again = self.run_script("uninstall.sh")
        self.ok(again)
        self.assertIn("nothing to remove", again.stdout)

    def test_uninstall_takes_a_link_away_and_not_its_target(self):
        target = self.home / "Apps.AppImage"
        target.write_text("image", encoding="utf-8")
        self.place.parent.mkdir(parents=True)
        self.place.symlink_to(target)
        self.ok(self.run_script("uninstall.sh"))
        self.assertFalse(self.place.is_symlink())
        self.assertTrue(target.exists())

    def test_uninstall_refuses_a_folder_and_an_unknown_option(self):
        self.place.mkdir(parents=True)
        self.refused(self.run_script("uninstall.sh"), "is a folder")
        self.refused(self.run_script("uninstall.sh", "--purge"), "unknown option: --purge")
        self.assertTrue(self.place.is_dir())


if __name__ == "__main__":
    unittest.main()
