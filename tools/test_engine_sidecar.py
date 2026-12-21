"""Tests of .github/actions/engine-sidecar/stage.sh: the engine and the grammars are checked against the SHA256SUMS
of the release before anything is staged. `gh` is replaced by a script that "downloads" a prepared folder.

    python -m unittest discover -s tools -p "test_*.py"
"""

import hashlib
import os
import shutil
import subprocess
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STAGE = os.path.join(ROOT, ".github", "actions", "engine-sidecar", "stage.sh")


def find_bash():
    for candidate in (r"C:\Program Files\Git\bin\bash.exe", shutil.which("bash")):
        if candidate and os.path.exists(candidate):
            return candidate
    return None


BASH = find_bash()


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def posix(path: str) -> str:
    return path.replace("\\", "/")


@unittest.skipIf(BASH is None, "no bash")
class StageEngine(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="engine-sidecar-test-")
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.release = os.path.join(self.tmp, "release")
        self.work = os.path.join(self.tmp, "work")
        self.bin = os.path.join(self.tmp, "bin")
        for folder in (self.release, self.work, self.bin):
            os.makedirs(folder)
        # The fake gh copies what `--pattern` names from the prepared release into `--dir`.
        with open(os.path.join(self.bin, "gh"), "w", encoding="utf-8", newline="\n") as handle:
            handle.write(
                "#!/usr/bin/env bash\n"
                "set -eu\n"
                # The first $FAKE_FAILS calls behave like the time in which the release is being made again.
                'calls=$(cat "$FAKE_RELEASE/../calls" 2>/dev/null || echo 0); echo $((calls + 1)) > "$FAKE_RELEASE/../calls"\n'
                'if [ "$calls" -lt "${FAKE_FAILS:-0}" ]; then echo "release not found" >&2; exit 1; fi\n'
                'patterns=(); dir=""\n'
                'while [ $# -gt 0 ]; do\n'
                '  case "$1" in\n'
                '    --pattern) patterns+=("$2"); shift 2 ;;\n'
                '    --dir) dir="$2"; shift 2 ;;\n'
                "    *) shift ;;\n"
                "  esac\n"
                "done\n"
                'for p in "${patterns[@]}"; do\n'
                '  for f in "$FAKE_RELEASE"/$p; do if [ -f "$f" ]; then cp "$f" "$dir/"; fi; done\n'
                "done\n"
            )
        # Executable: on Linux the search of PATH passes over a file without the bit and finds the real gh, which then
        # downloads the real release (Git Bash on Windows runs it either way).
        os.chmod(os.path.join(self.bin, "gh"), 0o755)

    def make_release(self, triple="x86_64-unknown-linux-gnu", sums=True, corrupt=None, drop=None):
        engine = f"docmap-{triple}" + (".exe" if "windows" in triple else "")
        grammars = f"grammars-{triple}.tar.gz"
        files = {engine: b"engine bytes", grammars: self.grammar_archive()}
        lines = []
        for name, data in files.items():
            with open(os.path.join(self.release, name), "wb") as handle:
                handle.write(data)
            digest = sha(b"something else" if name == corrupt else data)
            if name != drop:
                lines.append(f"{digest}  {name}\n")
        if sums:
            with open(os.path.join(self.release, "SHA256SUMS"), "w", encoding="utf-8", newline="\n") as handle:
                handle.write("".join(lines))
        return engine

    def grammar_archive(self):
        import io
        import tarfile

        buffer = io.BytesIO()
        with tarfile.open(fileobj=buffer, mode="w:gz") as archive:
            info = tarfile.TarInfo("lua.so")
            info.size = 3
            archive.addfile(info, io.BytesIO(b"abc"))
        return buffer.getvalue()

    def stage(self, triple="x86_64-unknown-linux-gnu", fails=0):
        env = dict(os.environ)
        env.update(
            TRIPLE=triple,
            FAKE_FAILS=str(fails),
            DOWNLOAD_WAIT="0",
            FAKE_RELEASE=posix(self.release),
            ENGINE_DL=posix(os.path.join(self.tmp, "dl")),
            PATH=posix(self.bin) + os.pathsep + env["PATH"],
        )
        return subprocess.run(
            [BASH, "--noprofile", "--norc", posix(STAGE)],
            cwd=self.work, env=env, capture_output=True, text=True, timeout=120,
        )

    def staged(self, name):
        return os.path.exists(os.path.join(self.work, "src-tauri", "binaries", name))

    def test_matching_files_are_staged_and_the_log_shows_the_checked_lines(self):
        engine = self.make_release()
        done = self.stage()
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
        self.assertTrue(self.staged(engine))
        self.assertTrue(os.path.exists(os.path.join(self.work, "src-tauri", "resources", "grammars", "lua.so")))
        self.assertIn(f"{sha(b'engine bytes')}  {engine}", done.stdout)

    def calls(self):
        with open(os.path.join(self.tmp, "calls"), encoding="utf-8") as handle:
            return int(handle.read())

    def test_a_release_that_is_being_made_again_is_tried_again(self):
        engine = self.make_release()
        done = self.stage(fails=2)
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
        self.assertEqual(self.calls(), 3)
        self.assertTrue(self.staged(engine))

    def test_the_tries_end_at_the_limit_and_nothing_is_staged(self):
        engine = self.make_release()
        done = self.stage(fails=99)
        self.assertNotEqual(done.returncode, 0)
        self.assertEqual(self.calls(), 5)
        self.assertIn("could not be downloaded in 5 tries", done.stdout)
        self.assertFalse(self.staged(engine))

    def test_the_workflow_downloads_through_the_retrying_script(self):
        workflows = os.path.join(ROOT, ".github", "workflows")
        for name in os.listdir(workflows):
            with open(os.path.join(workflows, name), encoding="utf-8") as handle:
                self.assertNotIn("gh release download standalone-latest", handle.read(), name)

    def test_the_macos_engine_has_no_exe_suffix(self):
        engine = self.make_release("aarch64-apple-darwin")
        done = self.stage("aarch64-apple-darwin")
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
        self.assertEqual(engine, "docmap-aarch64-apple-darwin")
        self.assertTrue(self.staged(engine))

    def test_a_wrong_sum_stops_the_build_and_stages_nothing(self):
        engine = self.make_release(corrupt="docmap-x86_64-unknown-linux-gnu")
        done = self.stage()
        self.assertNotEqual(done.returncode, 0)
        self.assertIn("::error::", done.stdout)
        self.assertFalse(self.staged(engine))

    def test_a_wrong_sum_of_the_grammars_stops_the_build(self):
        self.make_release(corrupt="grammars-x86_64-unknown-linux-gnu.tar.gz")
        done = self.stage()
        self.assertNotEqual(done.returncode, 0)
        self.assertIn("::error::", done.stdout)

    def test_a_missing_line_stops_the_build(self):
        self.make_release(drop="grammars-x86_64-unknown-linux-gnu.tar.gz")
        done = self.stage()
        self.assertNotEqual(done.returncode, 0)
        self.assertIn("no line for grammars-x86_64-unknown-linux-gnu.tar.gz", done.stdout)

    def test_a_release_without_sha256sums_stops_the_build(self):
        engine = self.make_release(sums=False)
        done = self.stage()
        self.assertNotEqual(done.returncode, 0)
        self.assertIn("has no SHA256SUMS", done.stdout)
        self.assertFalse(self.staged(engine))

    def test_an_unknown_triple_is_refused(self):
        done = self.stage("riscv64-unknown-linux-gnu")
        self.assertNotEqual(done.returncode, 0)
        self.assertIn("there is no engine for", done.stdout)


if __name__ == "__main__":
    unittest.main()
