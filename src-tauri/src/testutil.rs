//! Helpers shared by the tests of several modules: links, and a scratch
//! directory that is canonical.

use std::fs;
use std::path::{Path, PathBuf};

/// A directory link: a symlink on Unix, a junction on Windows - which needs no
/// privilege, so a test built on it is expected to run wherever the tests do
/// and should assert that the link was made rather than skip.
pub fn dir_link(link: &Path, target: &Path) -> bool {
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(target, link).is_ok()
    }
    #[cfg(windows)]
    {
        // `mklink` reads a `/` as one of its switches.
        let back = |p: &Path| p.to_string_lossy().replace('/', "\\");
        std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(back(link))
            .arg(back(target))
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false)
    }
}

/// A file symlink. On Windows creating one needs a privilege (or Developer
/// Mode): `false` there means "cannot test this here", and the test says so.
pub fn file_link(link: &Path, target: &Path) -> bool {
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(target, link).is_ok()
    }
    #[cfg(windows)]
    {
        std::os::windows::fs::symlink_file(target, link).is_ok()
    }
}

/// A documentation-range address (RFC 5737) that no test of this run used
/// before, and that no run of the last minute is likely to have used.
///
/// Windows remembers an unreachable host for a while: a second look at the
/// same address returns at once. A test that only asserts "this did not take
/// long" would then pass with the guard removed on every re-run, after the
/// first, red, one.
// Only the tests that need a link to a host call it, and those exist on
// Windows alone.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn unc_host() -> String {
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::OnceLock;
    static NEXT: AtomicU64 = AtomicU64::new(0);
    // Drawn once: the offset from the clock is what differs between runs, the
    // counter is what differs inside one.
    static START: OnceLock<u64> = OnceLock::new();
    let start = *START.get_or_init(|| {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis() as u64 % 250)
            .unwrap_or(0)
    });
    // 7 is coprime to 250, so up to 250 calls of one run never repeat.
    let n = (start + NEXT.fetch_add(1, Ordering::Relaxed) * 7) % 250 + 1;
    format!("203.0.113.{n}")
}

/// The folder of this test process for its scratch directories: `docmap-tests/<pid>` under the temp directory, made
/// on first use (not canonical, like `temp_dir()`). A name the tests choose is unique only within one process: two
/// test runs at once (two sessions, two worktrees, `cargo test` beside an editor's) each empty their own folders,
/// never the other's. On first use, the folders of other runs whose own entry was last changed more than a day ago
/// (a new scratch directory in it changes it; nothing the test writes deeper does) are taken away.
pub fn temp_root() -> PathBuf {
    static ROOT: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();
    ROOT.get_or_init(|| {
        let base = std::env::temp_dir().join("docmap-tests");
        let root = base.join(std::process::id().to_string());
        fs::create_dir_all(&root).unwrap();
        let day = std::time::Duration::from_secs(24 * 60 * 60);
        for entry in fs::read_dir(&base).into_iter().flatten().flatten() {
            let old = entry
                .metadata()
                .and_then(|m| m.modified())
                .ok()
                .and_then(|t| t.elapsed().ok())
                .is_some_and(|age| age > day);
            if old && entry.path() != root {
                let _ = fs::remove_dir_all(entry.path());
            }
        }
        root
    })
    .clone()
}

/// An empty directory in this process's folder of the temp directory
/// (`temp_root`), canonical (on Windows that is the `\\?\` form), emptied
/// first if an earlier test of the same run left it behind.
pub fn fresh_dir(name: &str) -> PathBuf {
    let root = fs::canonicalize(temp_root()).unwrap();
    let dir = root.join(name);
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    fs::canonicalize(&dir).unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Another test run at the same time used the same name (before, every run took `<temp>/<name>` itself and emptied
    /// it first, so one run took the other's run away while it was being read: the agent runner's tests failed at
    /// random when two `cargo test` ran at once). A folder of the same name outside this process's own stays.
    #[test]
    fn a_scratch_directory_leaves_another_runs_folder_of_the_same_name_alone() {
        let name = format!("docmap-testutil-other-run-{}", std::process::id());
        let theirs = std::env::temp_dir().join(&name);
        fs::create_dir_all(&theirs).unwrap();
        fs::write(theirs.join("run.json"), "{}").unwrap();

        let mine = fresh_dir(&name);
        assert!(
            theirs.join("run.json").is_file(),
            "the other run's folder was emptied"
        );
        assert!(mine.starts_with(fs::canonicalize(temp_root()).unwrap()));
        assert!(
            fs::read_dir(&mine).unwrap().next().is_none(),
            "mine is empty"
        );
        let _ = fs::remove_dir_all(&theirs);
    }

    /// The folder is this process's: its id is the last part of the path.
    #[test]
    fn the_root_is_named_after_this_process() {
        let root = temp_root();
        assert_eq!(
            root.file_name().unwrap().to_string_lossy(),
            std::process::id().to_string()
        );
        assert!(root.is_dir());
    }

    /// No test takes the temp directory itself any more: a fixed name there is shared by every run on the machine.
    #[test]
    fn no_test_takes_the_temp_directory_itself() {
        let src = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
        let mut found = Vec::new();
        let mut stack = vec![src];
        while let Some(dir) = stack.pop() {
            for entry in fs::read_dir(&dir).unwrap().flatten() {
                let path = entry.path();
                if path.is_dir() {
                    stack.push(path);
                } else if path.extension().is_some_and(|e| e == "rs")
                    && !path.ends_with("testutil.rs")
                {
                    let text = fs::read_to_string(&path).unwrap();
                    if text.contains(concat!("env::", "temp_dir()")) {
                        found.push(path.display().to_string());
                    }
                }
            }
        }
        assert!(
            found.is_empty(),
            "take crate::testutil::temp_root() instead: {found:?}"
        );
    }
}
