//! Which specs reach each module of a project, and how they last went: the
//! engine's route `testing/state` (docmap.nvim `docs/hosting.md`). The app only
//! reads; the engine runs no test. What the answer *means* is decided in
//! `src/lib/module-state.js`.
//!
//! **The window names a project, never a file.** The project's folder and flags
//! come from the workspace, the export document from this machine's own export
//! folder (`test_state`), so nothing a repository or a page supplies can name a
//! file the engine is told to read.

use std::path::Path;

use serde::Serialize;

use super::*;

/// The route a host finds in `--capabilities`.
const ROUTE: &str = "testing/state";

/// The largest answer passed to the window; `MAX_ANSWER_CHARS` in
/// `module-state.js` is the same number.
const MAX_ANSWER: usize = 8 * 1024 * 1024;

#[derive(Serialize, Debug, PartialEq, Eq, Clone, Copy)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Status {
    /// The engine answered; `source` is its text.
    Ok,
    /// No export, or no unambiguous document of this project in it.
    NoExport,
    /// The engine does not know the route: nothing is shown, and that is not an
    /// error.
    NotAvailable,
    /// The engine or the output folder could not be used.
    Failed,
}

#[derive(Serialize, Debug, PartialEq, Eq)]
pub(crate) struct Reply {
    status: Status,
    source: Option<String>,
}

impl Reply {
    fn without(status: Status) -> Reply {
        Reply {
            status,
            source: None,
        }
    }
}

/// Ask `program` about the project at `root`, with `document` as the export of
/// that project.
fn ask(
    program: &str,
    grammars: Option<&str>,
    root: &str,
    flags: &ProjectFlags,
    document: &Path,
) -> Reply {
    // An engine that does not list the route is never given `--api=`: one from
    // before the flag would write a map instead.
    match crate::agent::engine::routes(program, grammars) {
        Ok(routes) if routes.iter().any(|r| r == ROUTE) => {}
        Ok(_) => return Reply::without(Status::NotAvailable),
        Err(_) => return Reply::without(Status::Failed),
    }
    if refuse_linked_output(root, flags).is_err() {
        return Reply::without(Status::Failed);
    }
    let mut cmd = crate::agent::engine::command("docmap-desktop module states", program, grammars);
    cmd.arg(root)
        .arg(format!("--api={ROUTE}"))
        .arg(format!("--spec-state-file={}", document.display()));
    apply_flags(&mut cmd, flags);
    cmd.max_output(MAX_ANSWER, 64 * 1024);
    match crate::proc::run(&cmd, crate::ENGINE_API_TIMEOUT) {
        Ok(out) if out.success() => {
            let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
            if serde_json::from_str::<serde_json::Value>(&text).is_ok() {
                Reply {
                    status: Status::Ok,
                    source: Some(text),
                }
            } else {
                Reply::without(Status::Failed)
            }
        }
        _ => Reply::without(Status::Failed),
    }
}

/// The module states of one project. Asked when the window shows them: it
/// starts the engine.
#[tauri::command]
pub(crate) async fn module_states(app: tauri::AppHandle, id: String) -> Result<Reply, AppError> {
    let ws = read_workspace(&app)?;
    let projects: Vec<(String, String)> = ws
        .projects
        .iter()
        .map(|p| (p.id.clone(), p.root.clone()))
        .collect();
    let root = projects
        .iter()
        .find(|(i, _)| *i == id)
        .map(|(_, root)| root.clone())
        .ok_or_else(|| AppError::no_project(&id))?;
    let Some(document) = test_state::document_of(&projects, &id) else {
        return Ok(Reply::without(Status::NoExport));
    };
    let flags = project_flags(&app, &root);
    let info = engine_info(app)?;
    let Some(program) = info.path else {
        return Ok(Reply::without(Status::NotAvailable));
    };
    tauri::async_runtime::spawn_blocking(move || {
        ask(&program, info.grammars.as_deref(), &root, &flags, &document)
    })
    .await
    .map_err(AppError::task)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    const ANSWER: &str = r#"{"version":1,"available":true,"nodes":{}}"#;

    /// A stand-in engine in `dir`: it lists `routes`, answers every other call
    /// with `answer` and exit code `code`, and appends each call's arguments to
    /// `args.txt`.
    fn engine(dir: &Path, routes: &str, answer: &str, code: i32) -> String {
        std::fs::write(dir.join("answer.json"), answer).unwrap();
        std::fs::write(
            dir.join("caps.json"),
            format!(r#"{{"capabilities":["api"],"routes":["{routes}"]}}"#),
        )
        .unwrap();
        #[cfg(windows)]
        let (name, body) = (
            "engine.cmd",
            format!(
                "@echo off\r\necho %*>>\"%~dp0args.txt\"\r\nif \"%~1\"==\"--capabilities\" (\r\ntype \"%~dp0caps.json\"\r\nexit /b 0\r\n)\r\ntype \"%~dp0answer.json\"\r\nexit /b {code}\r\n"
            ),
        );
        #[cfg(not(windows))]
        let (name, body) = (
            "engine.sh",
            format!(
                "#!/bin/sh\nd=$(dirname \"$0\")\necho \"$@\" >> \"$d/args.txt\"\nif [ \"$1\" = --capabilities ]; then cat \"$d/caps.json\"; exit 0; fi\ncat \"$d/answer.json\"\nexit {code}\n"
            ),
        );
        let file = dir.join(name);
        std::fs::write(&file, body).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        file.to_string_lossy().into_owned()
    }

    fn calls(dir: &Path) -> String {
        std::fs::read_to_string(dir.join("args.txt")).unwrap_or_default()
    }

    fn run(dir: &Path, program: &str, flags: &ProjectFlags) -> (Reply, PathBuf) {
        let document = dir.join("export.json");
        let root = dir.to_string_lossy().into_owned();
        (ask(program, None, &root, flags, &document), document)
    }

    #[test]
    fn the_engine_is_asked_for_the_route_with_the_document_and_the_flags() {
        let dir = crate::testutil::fresh_dir("docmap-modstate-ok");
        let program = engine(&dir, ROUTE, ANSWER, 0);
        let flags = ProjectFlags {
            out_dir: Some("maps".into()),
            ..Default::default()
        };
        let (reply, document) = run(&dir, &program, &flags);
        assert_eq!(reply.status, Status::Ok);
        assert_eq!(reply.source.as_deref(), Some(ANSWER));
        let calls = calls(&dir);
        let asked = calls.lines().last().unwrap();
        assert!(asked.contains("--api=testing/state"), "{asked}");
        let file = format!("--spec-state-file={}", document.display());
        assert!(asked.contains(&file), "{asked}");
        assert!(asked.contains("--out-dir=maps"), "{asked}");
    }

    #[test]
    fn an_engine_without_the_route_is_not_given_an_api_call() {
        let dir = crate::testutil::fresh_dir("docmap-modstate-old");
        let program = engine(&dir, "traffic", ANSWER, 0);
        let (reply, _) = run(&dir, &program, &ProjectFlags::default());
        assert_eq!(reply, Reply::without(Status::NotAvailable));
        assert!(!calls(&dir).contains("--api="), "{}", calls(&dir));
    }

    #[test]
    fn a_failing_or_talkative_engine_gives_no_text() {
        for (name, answer, code) in [
            ("docmap-modstate-exit", ANSWER, 1),
            ("docmap-modstate-prose", "Wrote docs/map", 0),
        ] {
            let dir = crate::testutil::fresh_dir(name);
            let program = engine(&dir, ROUTE, answer, code);
            let (reply, _) = run(&dir, &program, &ProjectFlags::default());
            assert_eq!(reply, Reply::without(Status::Failed), "{name}");
        }
    }

    #[test]
    fn a_stored_output_folder_that_leaves_the_project_is_not_used() {
        let dir = crate::testutil::fresh_dir("docmap-modstate-out");
        let program = engine(&dir, ROUTE, ANSWER, 0);
        let flags = ProjectFlags {
            out_dir: Some("../maps".into()),
            ..Default::default()
        };
        let (reply, _) = run(&dir, &program, &flags);
        assert_eq!(reply, Reply::without(Status::Failed));
        assert!(!calls(&dir).contains("--api="), "{}", calls(&dir));
    }
}
