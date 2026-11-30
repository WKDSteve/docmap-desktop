//! A window nobody sees, for the smoke of the real build (`scripts/e2e/tauri_smoke.mjs`).
//!
//! The smoke opens the real window of a release build on a runner that may be a person's own desktop. With
//! `DOCMAP_DESKTOP_OFFSCREEN=1` the windows of `tauri.conf.json` end up far outside every screen, without focus and
//! without a taskbar button, so nothing appears or flashes there. Everything else stays as it is: the window exists,
//! is shown, has its size, and its page loads and renders, which is what the smoke checks.
//!
//! Two steps, because a start position outside every monitor is not taken at creation: tao (0.35, Windows) keeps a
//! position only when it lies on a monitor, and creates the window at the system's default place otherwise. So the
//! windows are created hidden ([`place`], in the configuration), and the setup moves each one out and only then shows
//! it ([`show_outside`]); a move after creation is not checked against the monitors.

use tauri::utils::config::WindowConfig;
use tauri::{Manager, PhysicalPosition, Runtime};

/// The variable the smoke sets; `1` turns it on, anything else (or nothing) leaves the window where it opens.
pub(crate) const ENV: &str = "DOCMAP_DESKTOP_OFFSCREEN";

/// Far outside any arrangement of monitors (physical pixels), yet a position Windows keeps for a shown window.
pub(crate) const POSITION: i32 = -20000;

/// Is the switch on for this value of [`ENV`]?
pub(crate) fn wanted(value: Option<&str>) -> bool {
    value == Some("1")
}

/// Create every configured window hidden, without focus and without a taskbar button; [`show_outside`] shows it.
pub(crate) fn place(windows: &mut [WindowConfig]) {
    for window in windows {
        window.visible = false;
        window.center = false;
        window.focus = false;
        window.skip_taskbar = true;
    }
}

/// Move every window outside the screens, then show it. A window that cannot be moved is not shown (the start fails
/// instead): shown, it would be on the screen this switch keeps clear.
pub(crate) fn show_outside<R: Runtime, M: Manager<R>>(app: &M) -> tauri::Result<()> {
    for window in app.webview_windows().values() {
        window.set_position(PhysicalPosition::new(POSITION, POSITION))?;
        window.show()?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_value_1_turns_it_on() {
        assert!(wanted(Some("1")));
        for value in [None, Some(""), Some("0"), Some("true"), Some("yes")] {
            assert!(!wanted(value), "{value:?}");
        }
    }

    #[test]
    fn every_window_is_created_hidden_without_focus_or_taskbar_button() {
        let mut windows = vec![
            WindowConfig {
                center: true,
                ..WindowConfig::default()
            },
            WindowConfig::default(),
        ];
        let (width, height) = (windows[0].width, windows[0].height);
        place(&mut windows);
        for window in &windows {
            assert!(!window.visible, "shown only after the move");
            assert!(!window.center, "a centred window would be moved back");
            assert!(!window.focus);
            assert!(window.skip_taskbar);
        }
        assert_eq!((windows[0].width, windows[0].height), (width, height));
    }
}
