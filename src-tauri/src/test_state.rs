//! Finding what `testing.nvim` last wrote about each project.
//!
//! `testing export --out <folder>` (and the export that plugin writes by itself
//! after a full run) leaves one folder for a whole machine: a manifest,
//! `testing-export.json`, and one document per repository,
//! `repos/<folder name>-<12 hex>.json`. This module finds the document of a
//! project and hands its text to the window; what the text *means* - red,
//! green, partial, unknown - is decided in `src/lib/test-state.js`.
//!
//! **The folder is this machine's configuration, never the window's choice.**
//! It is `TESTING_EXPORT_DIR`, the variable the plugin itself writes to. The
//! window sends project ids and gets text back; no path travels either way,
//! so nothing a repository or a page supplies can name a file to read.
//!
//! **Two repositories of one folder name are not told apart.** The 12 hex are
//! a hash over the first commit, which this app does not ask git for. Rather
//! than pick one, the project says it does not know.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use serde::Serialize;

use super::*;

/// The variable `testing.nvim` reads for the folder it exports to.
const EXPORT_DIR: &str = "TESTING_EXPORT_DIR";

const MANIFEST: &str = "testing-export.json";

/// The one schema this app reads. A newer one is refused rather than guessed.
const SCHEMA: &str = "testing-export/1";

/// Upper bound for the manifest and for one document: the largest document
/// seen is about 60 kB. `MAX_DOC_BYTES` in `test-state.js` is the same number.
const MAX_BYTES: u64 = 4 * 1024 * 1024;

#[derive(Serialize, Debug, PartialEq, Eq, Clone, Copy)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Found {
    /// The project's document was read; `source` is its text.
    Ok,
    /// The export does not list the project.
    Missing,
    /// More than one repository, or more than one project, has this folder name.
    Ambiguous,
    /// The manifest or the document is there and cannot be used.
    Unreadable,
}

#[derive(Serialize, Debug)]
pub(crate) struct Entry {
    pub(crate) id: String,
    pub(crate) status: Found,
    pub(crate) source: Option<String>,
}

/// The configured folder, if it is an absolute local one: a relative one would
/// depend on where the app was started, a network one could block it.
fn export_dir(value: Option<std::ffi::OsString>) -> Option<PathBuf> {
    value
        .map(PathBuf::from)
        .filter(|d| appkit_core::child::local_absolute(d))
}

/// The folder name in `repos/<folder name>-<12 hex>.json`, or `None` for any
/// other path. The name is one path component, so a manifest cannot lead out
/// of `repos/`.
fn folder_of(path: &str) -> Option<&str> {
    let stem = path.strip_prefix("repos/")?.strip_suffix(".json")?;
    let (name, hex) = stem.rsplit_once('-')?;
    let hash = hex.len() == 12 && hex.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'));
    (hash && !name.is_empty() && !name.contains(['/', '\\', ':'])).then_some(name)
}

/// The documents a manifest lists, by folder name. `None`: not a manifest of
/// the schema this app reads.
fn documents(manifest: &str) -> Option<HashMap<String, Vec<String>>> {
    let doc: serde_json::Value = serde_json::from_str(manifest).ok()?;
    if doc["schema"] != SCHEMA || doc["kind"] != "manifest" {
        return None;
    }
    let mut by_name: HashMap<String, Vec<String>> = HashMap::new();
    for path in doc["files"]
        .as_array()?
        .iter()
        .filter_map(|f| f["path"].as_str())
    {
        if let Some(name) = folder_of(path) {
            by_name
                .entry(name.to_string())
                .or_default()
                .push(path.to_string());
        }
    }
    Some(by_name)
}

fn folder_name(root: &str) -> Option<String> {
    Some(Path::new(root).file_name()?.to_string_lossy().into_owned())
}

/// What the export in `dir` says about each of `wanted`. `projects` is every
/// project of the workspace as (id, root): two of them with one folder name
/// cannot both be the one the export means.
///
/// Empty without an export: a machine that has none is shown nothing.
fn collect(dir: &Path, projects: &[(String, String)], wanted: &[String]) -> Vec<Entry> {
    let manifest = dir.join(MANIFEST);
    if !manifest.exists() {
        return Vec::new();
    }
    let listed = safe_read::read_text(&manifest, MAX_BYTES, false).and_then(|t| documents(&t));

    let mut shared: HashMap<String, usize> = HashMap::new();
    for name in projects.iter().filter_map(|(_, root)| folder_name(root)) {
        *shared.entry(name).or_default() += 1;
    }

    projects
        .iter()
        .filter(|(id, _)| wanted.contains(id))
        .map(|(id, root)| {
            let (status, source) = match &listed {
                None => (Found::Unreadable, None),
                Some(listed) => find(dir, listed, &shared, root),
            };
            Entry {
                id: id.clone(),
                status,
                source,
            }
        })
        .collect()
}

fn find(
    dir: &Path,
    listed: &HashMap<String, Vec<String>>,
    shared: &HashMap<String, usize>,
    root: &str,
) -> (Found, Option<String>) {
    let Some(name) = folder_name(root) else {
        return (Found::Missing, None);
    };
    match listed.get(&name).map(Vec::as_slice) {
        None | Some([]) => (Found::Missing, None),
        Some([path]) if shared.get(&name) == Some(&1) => {
            match safe_read::read_text(&dir.join(path), MAX_BYTES, false) {
                Some(text) => (Found::Ok, Some(text)),
                None => (Found::Unreadable, None),
            }
        }
        Some(_) => (Found::Ambiguous, None),
    }
}

/// The file of the export document of project `id` in `dir`: the same choice as
/// [`collect`], so a name that means two repositories or two projects gives
/// none, and one too large to read is none.
fn document_in(dir: &Path, projects: &[(String, String)], id: &str) -> Option<PathBuf> {
    let manifest = safe_read::read_text(&dir.join(MANIFEST), MAX_BYTES, false)?;
    let listed = documents(&manifest)?;
    let (_, root) = projects.iter().find(|(i, _)| i == id)?;
    let name = folder_name(root)?;
    let same = projects
        .iter()
        .filter(|(_, root)| folder_name(root).as_ref() == Some(&name))
        .count();
    let [path] = listed.get(&name)?.as_slice() else {
        return None;
    };
    let file = dir.join(path);
    (same == 1 && safe_read::read_text(&file, MAX_BYTES, false).is_some()).then_some(file)
}

/// [`document_in`] the export folder of this machine.
pub(crate) fn document_of(projects: &[(String, String)], id: &str) -> Option<PathBuf> {
    document_in(&export_dir(std::env::var_os(EXPORT_DIR))?, projects, id)
}

/// The test documents of the listed projects, or nothing at all when this
/// machine has no export.
#[tauri::command(async)]
pub(crate) fn test_states(app: tauri::AppHandle, ids: Vec<String>) -> Result<Vec<Entry>, AppError> {
    let Some(dir) = export_dir(std::env::var_os(EXPORT_DIR)) else {
        return Ok(Vec::new());
    };
    let projects: Vec<(String, String)> = read_workspace(&app)?
        .projects
        .into_iter()
        .map(|p| (p.id, p.root))
        .collect();
    Ok(collect(&dir, &projects, &ids))
}

#[cfg(test)]
mod tests {
    use super::*;

    const KEY: &str = "repos/lib.nvim-0123456789ab.json";

    fn export(name: &str, paths: &[&str]) -> PathBuf {
        let dir = crate::testutil::fresh_dir(name);
        fs::create_dir_all(dir.join("repos")).unwrap();
        let files: Vec<_> = paths
            .iter()
            .map(|p| serde_json::json!({ "path": p }))
            .collect();
        let manifest = serde_json::json!({ "schema": SCHEMA, "kind": "manifest", "files": files });
        fs::write(dir.join(MANIFEST), manifest.to_string()).unwrap();
        dir
    }

    fn ask(dir: &Path, projects: &[(&str, &str)]) -> Vec<(String, Found, Option<String>)> {
        let projects: Vec<_> = projects
            .iter()
            .map(|(id, root)| (id.to_string(), root.to_string()))
            .collect();
        let ids: Vec<_> = projects.iter().map(|(id, _)| id.clone()).collect();
        collect(dir, &projects, &ids)
            .into_iter()
            .map(|e| (e.id, e.status, e.source))
            .collect()
    }

    #[test]
    fn a_project_gets_the_document_of_its_folder_name() {
        let dir = export("docmap-tests-one", &["fleet.json", KEY]);
        fs::write(dir.join(KEY), "the document").unwrap();
        assert_eq!(
            ask(&dir, &[("a", "/x/lib.nvim"), ("b", "/x/other")]),
            [
                ("a".into(), Found::Ok, Some("the document".into())),
                ("b".into(), Found::Missing, None),
            ]
        );
    }

    #[test]
    fn a_folder_name_that_means_two_repositories_is_ambiguous() {
        let two = "repos/lib.nvim-ba9876543210.json";
        let dir = export("docmap-tests-two", &[KEY, two]);
        fs::write(dir.join(KEY), "one").unwrap();
        fs::write(dir.join(two), "two").unwrap();
        assert_eq!(
            ask(&dir, &[("a", "/x/lib.nvim")]),
            [("a".into(), Found::Ambiguous, None)]
        );
    }

    #[test]
    fn two_projects_of_one_folder_name_are_ambiguous_even_when_one_is_asked_for() {
        let dir = export("docmap-tests-clones", &[KEY]);
        fs::write(dir.join(KEY), "one").unwrap();
        let projects = [
            ("a".to_string(), "/x/lib.nvim".to_string()),
            ("b".to_string(), "/y/lib.nvim".to_string()),
        ];
        let got = collect(&dir, &projects, &["a".to_string()]);
        assert_eq!(got.len(), 1);
        assert_eq!(got[0].status, Found::Ambiguous);
        assert!(got[0].source.is_none());
    }

    #[test]
    fn no_export_says_nothing_and_a_broken_one_says_unreadable() {
        let dir = crate::testutil::fresh_dir("docmap-tests-none");
        let project = [("a", "/x/lib.nvim")];
        assert!(ask(&dir, &project).is_empty());

        for broken in [
            "nonsense",
            r#"{"schema":"testing-export/2","kind":"manifest","files":[]}"#,
            r#"{"schema":"testing-export/1","kind":"repo","files":[]}"#,
            r#"{"schema":"testing-export/1","kind":"manifest"}"#,
        ] {
            fs::write(dir.join(MANIFEST), broken).unwrap();
            assert_eq!(
                ask(&dir, &project),
                [("a".into(), Found::Unreadable, None)],
                "{broken}"
            );
        }
    }

    #[test]
    fn a_listed_document_that_is_gone_or_too_large_is_unreadable() {
        let dir = export("docmap-tests-gone", &[KEY]);
        let project = [("a", "/x/lib.nvim")];
        let unreadable = [("a".to_string(), Found::Unreadable, None)];
        assert_eq!(ask(&dir, &project), unreadable);
        fs::File::create(dir.join(KEY))
            .unwrap()
            .set_len(MAX_BYTES + 1)
            .unwrap();
        assert_eq!(ask(&dir, &project), unreadable);
    }

    #[test]
    fn the_engine_gets_only_an_unambiguous_document() {
        let dir = export("docmap-tests-path", &[KEY]);
        fs::write(dir.join(KEY), "one").unwrap();
        let one = [("a".to_string(), "/x/lib.nvim".to_string())];
        assert_eq!(document_in(&dir, &one, "a"), Some(dir.join(KEY)));
        assert_eq!(document_in(&dir, &one, "b"), None);
        let two = [one[0].clone(), ("b".to_string(), "/y/lib.nvim".to_string())];
        assert_eq!(document_in(&dir, &two, "a"), None);
        fs::File::create(dir.join(KEY))
            .unwrap()
            .set_len(MAX_BYTES + 1)
            .unwrap();
        assert_eq!(document_in(&dir, &one, "a"), None);
    }

    #[test]
    fn only_a_document_directly_in_repos_has_a_folder_name() {
        assert_eq!(folder_of(KEY), Some("lib.nvim"));
        assert_eq!(
            folder_of("repos/lib.nvim-extra-0123456789ab.json"),
            Some("lib.nvim-extra")
        );
        for other in [
            "fleet.json",
            "../repos/lib.nvim-0123456789ab.json",
            "repos/../../lib.nvim-0123456789ab.json",
            "repos/..\\lib.nvim-0123456789ab.json",
            "repos/C:lib.nvim-0123456789ab.json",
            "repos/-0123456789ab.json",
            "repos/lib.nvim-0123456789AB.json",
            "repos/lib.nvim-0123456789.json",
            "repos/lib.nvim.json",
        ] {
            assert_eq!(folder_of(other), None, "{other}");
        }
    }

    #[test]
    fn only_an_absolute_local_folder_is_read() {
        let here = crate::testutil::temp_root();
        assert_eq!(export_dir(Some(here.clone().into())), Some(here));
        for bad in ["", "relative/export"] {
            assert_eq!(export_dir(Some(bad.into())), None, "{bad}");
        }
        // Only Windows reads two slashes as a machine of the network; elsewhere they are one, and the folder is local.
        let share = export_dir(Some("//host/share/export".into()));
        assert_eq!(share.is_none(), cfg!(windows));
        assert_eq!(export_dir(None), None);
    }
}
