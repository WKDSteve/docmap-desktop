//! `docmap-desktop --check-start`: would the app start? One line `appkit-check-start/1` (appkit's
//! `appkit_core::check_start`), with no window and no work of the engine.
//!
//! The checks:
//! - **config**: the workspace (`workspace.json` in the configuration folder, `DOCMAP_DESKTOP_CONFIG_DIR` too) reads;
//!   none yet is fine, as at a first start.
//! - **assets**: the page the binary embeds (`index.html` and what it loads first).
//! - **engine**: the engine `docmap` beside the program (the sidecar) or on `PATH`, as the window looks for it; it is
//!   not started.
//! - **webview2**: the WebView2 runtime the window would need (Windows).
//!
//! A green line proves no render: the smoke of the rolling build still starts the real window.

use std::path::PathBuf;

use appkit_core::check_start::{Check, Report};

/// What the page loads first: without these the window would be blank.
pub(crate) const ASSETS: [&str; 7] = [
    "index.html",
    "main.js",
    "style.css",
    "palette.css",
    "appkit-tokens.css",
    "appkit-tokens-fallback.css",
    "appkit-shell.css",
];

/// The checks, for a program whose page is `context`'s.
pub(crate) fn report<R: tauri::Runtime>(context: &tauri::Context<R>) -> Report {
    let config = match crate::workspace::config_dir_without_app()
        .and_then(|dir| crate::workspace::read_workspace_in(&dir).map(|_| dir))
    {
        Ok(dir) => Check::new(
            "config",
            true,
            dir.join("workspace.json").display().to_string(),
        ),
        Err(e) => Check::new("config", false, e.to_string()),
    };
    let assets = context.assets();
    let embedded = Check::assets("assets", &ASSETS, |name| assets.get(&name.into()).is_some());
    let engine = crate::engine::engine_sidecar()
        .or_else(|| crate::engine::engine_on_path().map(PathBuf::from));
    Report::new(
        env!("CARGO_PKG_VERSION"),
        vec![
            config,
            embedded,
            Check::program("engine", engine.as_deref()),
            Check::webview2(),
        ],
    )
}

/// Answer `--check-start` on the console of the caller; the exit code.
pub(crate) fn run<R: tauri::Runtime>(context: &tauri::Context<R>) -> i32 {
    appkit_core::check_start::answer(&report(context))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_page_the_binary_embeds_has_what_it_loads_first() {
        let context: tauri::Context<tauri::Wry> = tauri::generate_context!();
        let r = report(&context);
        let names: Vec<&str> = r.checks.iter().map(|c| c.name.as_str()).collect();
        assert_eq!(names, ["config", "assets", "engine", "webview2"]);
        let assets = &r.checks[1];
        assert!(assets.ok, "{assets:?}");
        assert_eq!(r.proves, "no window");
    }

    #[test]
    fn every_asset_it_asks_for_is_a_file_of_the_page() {
        let page = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../src");
        for name in ASSETS {
            assert!(page.join(name).is_file(), "{name} is not in src/");
        }
    }
}
