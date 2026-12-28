//! Which rulesets a project uses in this app, where somebody chose them here.
//!
//! Without a choice the engine resolves them as `:Rules check` does: the
//! project's `.rules.json`, else the vault. A choice is the whole list, in the
//! order it counts (of two rules with one id the first ruleset has the one
//! that applies), and stands in the place of a call of `rules.nvim`
//! (`--ruleset=`): gates and waivers stay the project's.
//!
//! It is kept in `rules-choice.json` in the app's settings folder, by the root
//! of the project. Nothing is written into the project, and a chosen ruleset
//! is not a trusted one: that stays the question `trust.rs` asks.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use super::trust;
use crate::apperr::AppError;

/// The file, in the app's settings folder.
pub const CHOICE_FILE: &str = "rules-choice.json";
const VERSION: u32 = 1;
/// More rulesets than this are refused: each is an argument of an engine call.
const MAX_RULESETS: usize = 64;

#[derive(Serialize, Deserialize)]
struct ChoiceFile {
    version: u32,
    #[serde(default)]
    projects: BTreeMap<String, Vec<String>>,
}

fn unreadable(file: &Path, why: impl std::fmt::Display) -> AppError {
    AppError::new("err.rules.choiceStore")
        .with("path", crate::portable(file))
        .detail(why)
}

fn load(file: &Path) -> Result<BTreeMap<String, Vec<String>>, AppError> {
    let Some(text) = crate::read_replaced(file).map_err(|e| unreadable(file, e))? else {
        return Ok(BTreeMap::new());
    };
    let parsed: ChoiceFile = serde_json::from_str(&text).map_err(|e| unreadable(file, e))?;
    if parsed.version != VERSION {
        return Err(unreadable(
            file,
            format!("version {} (this app reads {VERSION})", parsed.version),
        ));
    }
    Ok(parsed.projects)
}

/// The rulesets chosen for the project at `root`; empty: none were chosen. A
/// file that cannot be read is an error, not "none": the rules of another list
/// would be shown as if they were the chosen ones.
pub fn of(file: &Path, root: &Path) -> Result<Vec<String>, AppError> {
    Ok(load(file)?
        .remove(&crate::portable(root))
        .unwrap_or_default())
}

/// The arguments that tell the engine about the choice for `root`.
pub fn flags(file: &Path, root: &Path) -> Result<Vec<String>, AppError> {
    Ok(of(file, root)?
        .iter()
        .map(|path| {
            // the engine reads its arguments through the ANSI code page on Windows
            let arg = crate::agent::engine::answer_arg(Path::new(path));
            format!("--ruleset={}", arg.display())
        })
        .collect())
}

/// What a person picked, as rulesets: a vault (a folder with `rulesets/`) is
/// every folder in there, sorted by name and without the hidden ones, anything
/// else is the ruleset itself.
fn expand(picked: &Path) -> Result<Vec<PathBuf>, AppError> {
    let real = trust::real_path(picked)?;
    let inside = real.join("rulesets");
    if !inside.is_dir() {
        return Ok(vec![real]);
    }
    let entries =
        fs::read_dir(&inside).map_err(|e| crate::path_err("err.path.read", &inside, e))?;
    let mut out = Vec::new();
    for entry in entries {
        let path = entry
            .map_err(|e| crate::path_err("err.path.read", &inside, e))?
            .path();
        let hidden = path
            .file_name()
            .is_some_and(|n| n.to_string_lossy().starts_with('.'));
        if path.is_dir() && !hidden {
            out.push(trust::real_path(&path)?);
        }
    }
    if out.is_empty() {
        return Err(AppError::new("err.rules.choiceEmpty").with("path", crate::portable(&real)));
    }
    out.sort();
    Ok(out)
}

/// Choose `paths` for the project at `root`, in this order; an empty list goes
/// back to what the project's file or the vault says. A ruleset named twice
/// stays where it was named first. A path that was chosen before and is gone
/// now is kept as it is, so that another one can still be taken out.
pub fn set(file: &Path, root: &Path, paths: &[String]) -> Result<(), AppError> {
    let mut projects = load(file)?;
    let key = crate::portable(root);
    let before = projects.remove(&key).unwrap_or_default();
    let mut chosen: Vec<String> = Vec::new();
    for path in paths {
        let found = match expand(Path::new(path)) {
            Ok(found) => found.iter().map(|p| crate::portable(p)).collect(),
            Err(_) if before.contains(path) => vec![path.clone()],
            Err(e) => return Err(e),
        };
        for one in found {
            let known = |c: &String| {
                trust::within(Path::new(c), Path::new(&one))
                    && trust::within(Path::new(&one), Path::new(c))
            };
            if !chosen.iter().any(known) {
                chosen.push(one);
            }
        }
    }
    if chosen.len() > MAX_RULESETS {
        return Err(AppError::new("err.rules.choiceMany").with("n", MAX_RULESETS));
    }
    if !chosen.is_empty() {
        projects.insert(key, chosen);
    }
    let body = serde_json::to_string_pretty(&ChoiceFile {
        version: VERSION,
        projects,
    })
    .map_err(|e| AppError::new("err.workspace.serialise").detail(e))?;
    if let Some(dir) = file.parent() {
        fs::create_dir_all(dir).map_err(|e| crate::path_err("err.path.create", dir, e))?;
    }
    crate::write_atomic(file, body + "\n").map_err(|e| crate::path_err("err.path.write", file, e))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testutil::fresh_dir;

    fn text(path: &Path) -> String {
        crate::portable(&trust::real_path(path).unwrap())
    }

    #[test]
    fn a_choice_is_kept_in_its_order_per_project_and_an_empty_one_is_none() {
        let base = fresh_dir("docmap-rules-choice");
        let (a, b) = (base.join("a"), base.join("b"));
        fs::create_dir_all(&a).unwrap();
        fs::create_dir_all(&b).unwrap();
        let file = base.join("settings").join(CHOICE_FILE);
        let (one, two) = (base.join("one"), base.join("two"));
        assert!(of(&file, &one).unwrap().is_empty(), "no file is no choice");

        let twice = [text(&b), text(&a), text(&b)];
        set(&file, &one, &twice).unwrap();
        assert_eq!(of(&file, &one).unwrap(), [text(&b), text(&a)]);
        assert!(of(&file, &two).unwrap().is_empty());
        assert_eq!(flags(&file, &one).unwrap().len(), 2);
        assert!(flags(&file, &one).unwrap()[0].starts_with("--ruleset="));

        set(&file, &one, &[]).unwrap();
        assert!(of(&file, &one).unwrap().is_empty());
    }

    #[test]
    fn a_vault_is_its_rulesets_and_an_empty_one_is_refused() {
        let base = fresh_dir("docmap-rules-choice-vault");
        let vault = base.join("vault");
        for name in ["web", "lua", ".git"] {
            fs::create_dir_all(vault.join("rulesets").join(name)).unwrap();
        }
        fs::write(vault.join("rulesets").join("README.md"), "x").unwrap();
        let file = base.join(CHOICE_FILE);
        set(&file, &base, &[text(&vault)]).unwrap();
        let names: Vec<String> = of(&file, &base)
            .unwrap()
            .iter()
            .map(|p| p.rsplit('/').next().unwrap().to_string())
            .collect();
        assert_eq!(names, ["lua", "web"]);

        let empty = base.join("empty");
        fs::create_dir_all(empty.join("rulesets")).unwrap();
        let refused = set(&file, &base, &[text(&empty)]).unwrap_err();
        assert_eq!(refused.key(), "err.rules.choiceEmpty");
        assert_eq!(of(&file, &base).unwrap().len(), 2, "the choice stays");
    }

    #[test]
    fn a_ruleset_that_is_gone_can_stay_but_not_be_added() {
        let base = fresh_dir("docmap-rules-choice-gone");
        let (a, b) = (base.join("a"), base.join("b"));
        fs::create_dir_all(&a).unwrap();
        fs::create_dir_all(&b).unwrap();
        let file = base.join(CHOICE_FILE);
        let (pa, pb) = (text(&a), text(&b));
        assert!(set(&file, &base, &[crate::portable(&base.join("never"))]).is_err());
        set(&file, &base, &[pa.clone(), pb.clone()]).unwrap();
        fs::remove_dir_all(&a).unwrap();
        set(&file, &base, &[pa.clone(), pb.clone()]).unwrap();
        assert_eq!(of(&file, &base).unwrap(), [pa, pb.clone()]);
        set(&file, &base, std::slice::from_ref(&pb)).unwrap();
        assert_eq!(of(&file, &base).unwrap(), [pb]);
    }

    #[test]
    fn a_file_that_cannot_be_read_is_an_error_and_is_not_overwritten() {
        let base = fresh_dir("docmap-rules-choice-broken");
        let file = base.join(CHOICE_FILE);
        for broken in ["{", "{\"version\": 2}"] {
            fs::write(&file, broken).unwrap();
            assert_eq!(of(&file, &base).unwrap_err().key(), "err.rules.choiceStore");
            assert!(set(&file, &base, &[]).is_err());
            assert_eq!(fs::read_to_string(&file).unwrap(), broken);
        }
    }
}
