//! Reading `runtime-analysis.nvim`'s telemetry store, and switching
//! collection on or off.
//!
//! **This app cannot produce telemetry and never will.** The counts come from
//! wrapping functions inside a running Neovim that is executing the plugin's
//! own code; a one-shot engine run has nothing to wrap. What it *can* do is
//! read what has been collected, and flip the persistent switch that decides
//! whether the next session collects at all — and that second half is real
//! rather than a workaround: `telemetry/toggle.lua` keeps the flag on disk,
//! global, deliberately readable before any instance loads, precisely so a
//! decision taken outside a session survives into the next one.
//!
//! So "start telemetry for this project" means exactly one thing here, and
//! the UI has to say it: **from the next Neovim session onward.**
//!
//! Two shapes of stored data, and they answer different questions:
//!
//! * `telemetry/<ns>.json` — one cumulative record, merged into on every
//!   flush. There is no "before and after" in it: a second measurement is
//!   added to the first.
//! * `telemetry/<ns>/snapshots/<name>.json` — deliberate captures, written
//!   once and never merged into. These are the comparable points, and they
//!   exist only where someone ran `:RATelemetry snapshot`. Never automatic,
//!   by explicit design in that plugin: an unexpected snapshot is a worse
//!   failure than a missing one once retention starts evicting.
//!
//! The namespace is a **plugin name**, not a docmap project id. They line up
//! for a project that is a plugin registering telemetry, and for nothing
//! else — so `known` below is reported rather than assumed, and the UI says
//! "no telemetry for this project" instead of showing an empty panel.

use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;

/// Where `runtime-analysis.nvim` keeps it, under Neovim's state root
/// (`stdpath("state")`, its `telemetry/paths.lua`).
pub fn dir(state_root: &str) -> PathBuf {
    Path::new(state_root)
        .join("runtime-analysis.nvim")
        .join("telemetry")
}

/// Where older versions kept it, under Neovim's cache root, newest first: the
/// plugin's own folder until its commit f15930a, and the one of `lib.nvim`
/// before that. The plugin moves this data on its first use in a session, so
/// it is only here until a newer version has run once.
fn legacy_dirs(cache_root: &str) -> [PathBuf; 2] {
    let root = Path::new(cache_root);
    [
        root.join("runtime-analysis.nvim")
            .join("cache")
            .join("telemetry"),
        root.join("lib.nvim").join("cache").join("telemetry"),
    ]
}

/// Whether `dir` is a store: it holds a JSON file, or a namespace in it holds
/// a snapshot (`:RATelemetry reset` removes the record and keeps those). The
/// folder alone says nothing, because the plugin renders its reports (`.md`,
/// `.html`, `.svg`) into `runtime-analysis.nvim/telemetry` below Neovim's
/// *cache* folder (its `telemetry/report_file.lua`), which is [`dir`] of a
/// chosen cache folder.
fn is_store(dir: &Path) -> bool {
    let paths = |dir: &Path| {
        let entries = fs::read_dir(dir).into_iter().flatten().flatten();
        entries.map(|e| e.path())
    };
    let is_json = |p: PathBuf| p.extension().is_some_and(|x| x == "json");
    paths(dir).any(is_json) || paths(dir).any(|ns| paths(&ns.join("snapshots")).any(is_json))
}

/// The folder [`locate`] answers with.
#[derive(Debug, PartialEq)]
pub struct Located {
    pub dir: PathBuf,
    /// It is below the folder chosen in Settings. Said here because the path
    /// does not tell: the chosen folder can be a parent of the default one.
    pub chosen: bool,
}

/// The store to read: the first of these that is one ([`is_store`]), else where
/// the plugin would create it, so an answer of "nothing here" names the right
/// place.
///
/// Every current location comes before every old one. The plugin never
/// overwrites while moving, it leaves a file it already has behind, so an old
/// folder can outlive the move; it must not hide the store that is in use.
/// `chosen` is the folder picked in Settings: a state folder, or the cache
/// folder an earlier version of this window asked for.
pub fn locate(chosen: Option<&str>, state: Option<&str>, cache: Option<&str>) -> Option<Located> {
    let at = |dir, chosen| Located { dir, chosen };
    let current = || {
        let chosen = chosen.map(|root| at(dir(root), true));
        chosen
            .into_iter()
            .chain(state.map(|root| at(dir(root), false)))
    };
    let roots = chosen.map(|root| (root, true)).into_iter();
    let old = roots
        .chain(cache.map(|root| (root, false)))
        .flat_map(|(root, chosen)| legacy_dirs(root).map(|dir| at(dir, chosen)));
    current()
        .chain(old)
        .find(|l| is_store(&l.dir))
        .or_else(|| current().next())
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Info {
    /// Whether the telemetry directory exists at all. `false` means
    /// the plugin has never run here — a different thing from "this project
    /// has no data", and the UI says so differently.
    pub installed: bool,
    /// Whether a record exists for this namespace.
    pub known: bool,
    /// Collection is switched off for this namespace, persistently.
    pub disabled: bool,
    /// Sessions counted into the cumulative record.
    pub sessions: u64,
    /// Days the cumulative record has buckets for, ascending.
    pub days: Vec<String>,
    /// Deliberate captures, newest first.
    pub snapshots: Vec<Snapshot>,
    /// The directory read, so a reader who expected data somewhere else can
    /// see where this actually looked.
    pub path: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub name: String,
    /// Unix seconds, from the file's own modification time — the record
    /// inside carries `started_at`, which is when *collection* began, not
    /// when the capture was taken.
    pub taken_at: u64,
    pub sessions: u64,
}

/// `cache.disk` wraps everything it writes as `{ "data": …, "saved_at": … }`.
/// Reading the envelope rather than assuming the payload is at the top level
/// is the difference between 42 sessions and none.
fn payload(path: &Path) -> Option<serde_json::Value> {
    let body = fs::read_to_string(path).ok()?;
    let v: serde_json::Value = serde_json::from_str(&body).ok()?;
    v.get("data").cloned().or(Some(v))
}

fn sessions_of(v: &serde_json::Value) -> u64 {
    v.get("sessions").and_then(|n| n.as_u64()).unwrap_or(0)
}

/// Read everything known about one namespace from the store `root` ([`locate`]).
pub fn info(root: &Path, namespace: &str) -> Info {
    let mut out = Info {
        path: crate::portable(root),
        installed: root.is_dir(),
        ..Default::default()
    };
    if !out.installed {
        return out;
    }

    // The control file is global and lists only what is switched *off*, so
    // its absence means "nothing disabled", not "nothing known".
    if let Some(ctl) = payload(&root.join("_control.json")) {
        out.disabled = ctl
            .get("disabled")
            .and_then(|d| d.get(namespace))
            .and_then(|b| b.as_bool())
            .unwrap_or(false);
    }

    let record = root.join(format!("{namespace}.json"));
    if let Some(data) = payload(&record) {
        out.known = true;
        out.sessions = sessions_of(&data);
        if let Some(days) = data.get("days").and_then(|d| d.as_object()) {
            out.days = days.keys().cloned().collect();
            out.days.sort();
        }
    }

    let snaps = root.join(namespace).join("snapshots");
    if let Ok(entries) = fs::read_dir(&snaps) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) != Some("json") {
                continue;
            }
            let name = match path.file_stem().and_then(|s| s.to_str()) {
                Some(n) => n.to_string(),
                None => continue,
            };
            let taken_at = entry
                .metadata()
                .and_then(|m| m.modified())
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_secs())
                .unwrap_or(0);
            let sessions = payload(&path).map(|v| sessions_of(&v)).unwrap_or(0);
            out.snapshots.push(Snapshot {
                name,
                taken_at,
                sessions,
            });
        }
    }
    // Newest first, the same order `store.list_snapshots` returns.
    out.snapshots.sort_by_key(|s| std::cmp::Reverse(s.taken_at));

    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn tmp(name: &str) -> PathBuf {
        let d = crate::testutil::temp_root().join(format!("docmap-tel-{name}"));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    fn write(path: &Path, body: &str) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::File::create(path)
            .unwrap()
            .write_all(body.as_bytes())
            .unwrap();
    }

    #[test]
    fn nothing_installed_is_its_own_answer() {
        // Distinct from "this project has no data": the plugin has never run
        // on this machine, and telling someone their project is untracked
        // when the tracker is absent sends them looking in the wrong place.
        let root = tmp("absent");
        let i = info(&dir(root.to_str().unwrap()), "cmdlog.nvim");
        assert!(!i.installed);
        assert!(!i.known);
    }

    #[test]
    fn the_cache_envelope_is_unwrapped() {
        // `cache.disk` writes `{ "data": …, "saved_at": … }`. Reading the top
        // level instead reports every namespace as having zero sessions,
        // which looks exactly like a project nobody has measured.
        let root = tmp("envelope");
        let tel = dir(root.to_str().unwrap());
        write(
            &tel.join("cmdlog.nvim.json"),
            r#"{"data":{"sessions":42,"days":{"2026-08-19":{},"2026-08-16":{}}},"saved_at":1}"#,
        );
        let i = info(&dir(root.to_str().unwrap()), "cmdlog.nvim");
        assert!(i.known);
        assert_eq!(i.sessions, 42);
        assert_eq!(i.days, vec!["2026-08-16", "2026-08-19"]);
    }

    #[test]
    fn a_disabled_namespace_is_reported_and_others_are_not() {
        let root = tmp("control");
        let tel = dir(root.to_str().unwrap());
        write(&tel.join("cmdlog.nvim.json"), r#"{"data":{"sessions":1}}"#);
        write(&tel.join("dap.nvim.json"), r#"{"data":{"sessions":1}}"#);
        write(
            &tel.join("_control.json"),
            r#"{"data":{"disabled":{"cmdlog.nvim":true}},"saved_at":1}"#,
        );
        assert!(info(&dir(root.to_str().unwrap()), "cmdlog.nvim").disabled);
        assert!(!info(&dir(root.to_str().unwrap()), "dap.nvim").disabled);
    }

    #[test]
    fn snapshots_are_listed_newest_first() {
        let root = tmp("snaps");
        let tel = dir(root.to_str().unwrap());
        write(&tel.join("cmdlog.nvim.json"), r#"{"data":{"sessions":9}}"#);
        let snaps = tel.join("cmdlog.nvim").join("snapshots");
        write(&snaps.join("before.json"), r#"{"data":{"sessions":3}}"#);
        write(&snaps.join("after.json"), r#"{"data":{"sessions":7}}"#);

        let older = std::time::UNIX_EPOCH + std::time::Duration::from_secs(1_700_000_000);
        fs::File::options()
            .write(true)
            .open(snaps.join("before.json"))
            .unwrap()
            .set_modified(older)
            .unwrap();

        let i = info(&dir(root.to_str().unwrap()), "cmdlog.nvim");
        assert_eq!(i.snapshots.len(), 2);
        assert_eq!(i.snapshots[0].name, "after");
        assert_eq!(i.snapshots[1].name, "before");
        assert_eq!(i.snapshots[1].sessions, 3);
    }

    #[test]
    fn an_empty_snapshot_directory_is_not_an_error() {
        // The common case, and the one that has to produce a sentence rather
        // than a blank: the directory is created when a namespace is first
        // written, and stays empty until someone runs `:RATelemetry
        // snapshot`.
        let root = tmp("emptysnaps");
        let tel = dir(root.to_str().unwrap());
        write(&tel.join("cmdlog.nvim.json"), r#"{"data":{"sessions":9}}"#);
        fs::create_dir_all(tel.join("cmdlog.nvim").join("snapshots")).unwrap();
        let i = info(&dir(root.to_str().unwrap()), "cmdlog.nvim");
        assert!(i.known);
        assert!(i.snapshots.is_empty());
    }

    /// The store as the environment of a Windows user puts it, below `local`.
    fn located(local: &Path) -> PathBuf {
        let env = |name: &str| (name == "LOCALAPPDATA").then(|| local.as_os_str().to_owned());
        locate(
            None,
            crate::nvim::nvim_state_dir_from(env, true).as_deref(),
            crate::nvim::nvim_cache_dir_from(env, true).as_deref(),
        )
        .unwrap()
        .dir
    }

    #[test]
    fn the_store_is_found_below_the_state_folder() {
        // It was looked for below the cache folder only, which the plugin left
        // with f15930a: every project read as "never written on this machine".
        let local = tmp("state");
        let store = local.join("nvim-data/runtime-analysis.nvim/telemetry");
        write(
            &store.join("cmdlog.nvim.json"),
            r#"{"data":{"sessions":5}}"#,
        );
        let i = info(&located(&local), "cmdlog.nvim");
        assert!(i.known, "looked in {}", i.path);
        assert_eq!(i.sessions, 5);
    }

    #[test]
    fn data_an_older_version_left_is_read_until_the_new_store_exists() {
        for old in ["runtime-analysis.nvim", "lib.nvim"] {
            let local = tmp(&format!("legacy-{old}"));
            let legacy = local.join("Temp/nvim").join(old).join("cache/telemetry");
            write(
                &legacy.join("cmdlog.nvim.json"),
                r#"{"data":{"sessions":3}}"#,
            );
            assert_eq!(info(&located(&local), "cmdlog.nvim").sessions, 3, "{old}");

            // What the move left behind never hides the store in use.
            let store = local.join("nvim-data/runtime-analysis.nvim/telemetry");
            write(
                &store.join("cmdlog.nvim.json"),
                r#"{"data":{"sessions":8}}"#,
            );
            assert_eq!(info(&located(&local), "cmdlog.nvim").sessions, 8, "{old}");
        }
    }

    #[test]
    fn a_chosen_folder_comes_first_unless_it_only_has_old_data() {
        let root = tmp("chosen");
        let at = |name: &str| root.join(name).to_str().unwrap().to_string();
        let (chosen, state, cache) = (at("chosen"), at("state"), at("cache"));
        let find = || {
            locate(Some(&chosen), Some(&state), Some(&cache))
                .unwrap()
                .dir
        };

        // Nothing anywhere: the answer names where the store would be.
        assert_eq!(find(), dir(&chosen));
        assert_eq!(locate(None, Some(&state), None).unwrap().dir, dir(&state));
        assert_eq!(locate(None, None, None), None);

        // A cache folder chosen for an earlier version of this window.
        let [old, _] = legacy_dirs(&chosen);
        write(&old.join("cmdlog.nvim.json"), "{}");
        assert_eq!(find(), old);
        write(&dir(&state).join("cmdlog.nvim.json"), "{}");
        assert_eq!(find(), dir(&state));
        write(&dir(&chosen).join("cmdlog.nvim.json"), "{}");
        assert_eq!(find(), dir(&chosen));
    }

    /// A cache folder chosen for an earlier version, with the reports the
    /// plugin renders there: (chosen, state), both below `root`.
    fn chosen_with_reports(root: &Path) -> (String, String) {
        let at = |name: &str| root.join(name).to_str().unwrap().to_string();
        let (chosen, state) = (at("cache"), at("state"));
        for report in ["report.md", "cmdlog.nvim.html", "startup-flamegraph.svg"] {
            write(&dir(&chosen).join(report), "rendered");
        }
        (chosen, state)
    }

    #[test]
    fn rendered_reports_do_not_hide_the_store_below_the_state_folder() {
        let (chosen, state) = chosen_with_reports(&tmp("reports-state"));
        let find = || {
            locate(Some(&chosen), Some(&state), Some(&chosen))
                .unwrap()
                .dir
        };
        // No store anywhere: still the folder that was chosen.
        assert_eq!(find(), dir(&chosen));

        write(
            &dir(&state).join("cmdlog.nvim.json"),
            r#"{"data":{"sessions":5}}"#,
        );
        assert_eq!(find(), dir(&state));
        assert_eq!(info(&find(), "cmdlog.nvim").sessions, 5);
    }

    #[test]
    fn a_store_with_only_snapshots_is_still_the_store() {
        // `:RATelemetry reset` removes `<ns>.json` and keeps the snapshots.
        let (chosen, state) = chosen_with_reports(&tmp("only-snapshots"));
        let [old, _] = legacy_dirs(&chosen);
        write(&old.join("cmdlog.nvim.json"), "{}");
        let find = || locate(Some(&chosen), Some(&state), None).unwrap().dir;

        // A folder for snapshots without one in it holds nothing.
        let snaps = dir(&state).join("cmdlog.nvim").join("snapshots");
        fs::create_dir_all(&snaps).unwrap();
        assert_eq!(find(), old);

        write(&snaps.join("before.json"), r#"{"data":{"sessions":3}}"#);
        assert_eq!(find(), dir(&state));
        assert_eq!(info(&find(), "cmdlog.nvim").snapshots.len(), 1);
    }

    #[test]
    fn rendered_reports_do_not_hide_the_data_an_older_version_left() {
        let (chosen, state) = chosen_with_reports(&tmp("reports-legacy"));
        let [old, _] = legacy_dirs(&chosen);
        write(&old.join("cmdlog.nvim.json"), r#"{"data":{"sessions":3}}"#);
        let found = locate(Some(&chosen), Some(&state), None).unwrap().dir;
        assert_eq!(found, old);
        assert_eq!(info(&found, "cmdlog.nvim").sessions, 3);
    }
}
