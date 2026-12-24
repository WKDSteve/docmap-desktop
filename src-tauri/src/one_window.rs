//! One window of the app: a second start hands its arguments to the window that is open, brings that to the front and
//! ends (`tauri-plugin-single-instance`, the way the shell of tasks-desktop does it).
//!
//! Windows only, like `instances.rs`: on Linux the plugin would bring `zbus` along, which is unmaintained, and macOS
//! starts an app bundle once by itself. Elsewhere a second start opens a second window, as before.
//!
//! What a second start hands over is as untrusted as the arguments of a first one and takes the same way: only a request
//! of `--open-at` is looked at, it waits in [`Pending`] and the window takes it with `take_open_request`, which checks it.

use std::ffi::OsStr;

use tauri::{AppHandle, Emitter, Manager, Runtime};

use crate::open_at::Pending;

/// Told to the window when a second start left a request (`src/main.js`).
pub(crate) const EVENT: &str = "open-request";

/// Is this run the person's own window? Not one with a configuration folder of its own and not one outside the screens
/// (the sheets, the smoke): such a run would end at the person's open window and act in it. Not a debug build either,
/// which is started beside the installed app to be looked at.
pub(crate) fn wanted(config_dir: Option<&OsStr>, outside: bool, debug: bool) -> bool {
    config_dir.is_none_or(OsStr::is_empty) && !outside && !debug
}

/// The arguments as they were given: the plugin (2.4) hands them over joined by `|`, which takes the one-word spelling
/// `--open-at=<repo>|<target>` apart.
fn as_given(argv: &[String]) -> Vec<String> {
    let mut args = argv.get(1..).unwrap_or_default().iter();
    let mut out = Vec::new();
    while let Some(arg) = args.next() {
        let cut = arg.starts_with("--open-at=") && !arg.contains('|');
        match args.as_slice().first().filter(|_| cut) {
            Some(target) => {
                out.push(format!("{arg}|{target}"));
                args.next();
            }
            None => out.push(arg.clone()),
        }
    }
    out
}

/// A second start with the arguments `argv` (its program name first): keep its request, tell the window, show the window.
pub(crate) fn second_start<R: Runtime>(app: &AppHandle<R>, argv: &[String]) {
    if app.state::<Pending>().ask(&as_given(argv)) {
        let _ = app.emit(EVENT, ());
    }
    for window in app.webview_windows().values() {
        // Each of them can fail on its own; the window is there in any case.
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// The plugin that notices a second start.
#[cfg(windows)]
pub(crate) fn plugin<R: Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri_plugin_single_instance::init(|app, argv, _cwd| second_start(app, &argv))
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;

    use tauri::Listener;

    use super::*;

    #[test]
    fn only_the_persons_own_window_is_the_one() {
        assert!(wanted(None, false, false));
        assert!(wanted(Some(OsStr::new("")), false, false), "empty is unset");
        assert!(!wanted(Some(OsStr::new("C:/run/config")), false, false));
        assert!(!wanted(None, true, false), "the smoke outside the screens");
        assert!(!wanted(None, false, true), "a debug build");
    }

    #[test]
    fn a_second_start_leaves_its_request_and_tells_the_window() {
        let app = tauri::test::mock_app();
        app.manage(Pending::default());
        let told = Arc::new(AtomicUsize::new(0));
        let count = told.clone();
        app.listen_any(EVENT, move |_| {
            count.fetch_add(1, Ordering::SeqCst);
        });
        let argv = |v: &[&str]| v.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        let start = |v: &[&str]| second_start(app.handle(), &argv(v));

        start(&["docmap-desktop.exe", "--open-at", "repo", "a.lua:3"]);
        assert_eq!(told.load(Ordering::SeqCst), 1);
        assert_eq!(
            app.state::<Pending>().take(),
            Some(Ok(("repo".into(), "a.lua:3".into())))
        );

        // The one-word spelling, whole and as the plugin takes it apart.
        for argv in [
            &["docmap-desktop.exe", "--open-at=repo|c.lua:2"][..],
            &["docmap-desktop.exe", "--open-at=repo", "c.lua:2"],
        ] {
            start(argv);
            assert_eq!(
                app.state::<Pending>().take(),
                Some(Ok(("repo".into(), "c.lua:2".into())))
            );
        }
        assert_eq!(told.load(Ordering::SeqCst), 3);

        // A plain second start shows the window and asks nothing; a request nobody took yet stays.
        start(&["docmap-desktop.exe", "--open-at", "repo", "b.lua:1"]);
        start(&["docmap-desktop.exe"]);
        start(&[]);
        assert_eq!(told.load(Ordering::SeqCst), 4);
        assert_eq!(
            app.state::<Pending>().take(),
            Some(Ok(("repo".into(), "b.lua:1".into())))
        );
    }
}
