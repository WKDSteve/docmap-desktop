//! A notification of the desktop, for what is worth saying while nobody looks at the window.
//!
//! On Windows it is the notification of a tray icon (`Shell_NotifyIconW`), which Windows shows for every program; the
//! newer way needs a program registered with an id of its own, which a copied `.exe` is not, and says nothing when it is
//! missing. The icon is there only as long as the notification. macOS and Linux are asked through the program they have
//! for it, started like every other process ([`crate::proc`]); without that program nothing is shown.
//!
//! The text is data in all three: no shell, and in the script of macOS an argument, never a part of the script.

/// The text cut to what fits into `max` UTF-16 units, never inside a character.
#[cfg_attr(not(windows), allow(dead_code))]
fn cut(text: &str, max: usize) -> String {
    if text.encode_utf16().count() <= max {
        return text.to_string();
    }
    let mut out = String::new();
    let mut used = 1; // the ellipsis
    for c in text.chars() {
        used += c.len_utf16();
        if used > max {
            break;
        }
        out.push(c);
    }
    out.push('…');
    out
}

/// Show `title` and `body` for the window `window` (its `HWND`). Blocks: call it off the main thread.
#[cfg(windows)]
pub fn show(window: isize, title: &str, body: &str) -> bool {
    windows_impl::show(window, title, body)
}

#[cfg(windows)]
mod windows_impl {
    #![allow(unsafe_code)]

    use std::time::Duration;
    use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows_sys::Win32::UI::Shell::{
        Shell_NotifyIconW, NIF_ICON, NIF_INFO, NIF_TIP, NIIF_INFO, NIIF_RESPECT_QUIET_TIME,
        NIM_ADD, NIM_DELETE, NOTIFYICONDATAW,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{LoadIconW, IDI_APPLICATION};

    /// How long the icon stays; its notification goes with it.
    const SHOWN: Duration = Duration::from_secs(30);
    /// Any number that is the program's own.
    const ICON_ID: u32 = 0x646d;

    /// Write `text` with its closing zero into a field of the structure.
    fn fill(field: &mut [u16], text: &str) {
        let text = super::cut(text, field.len() - 1);
        for (slot, unit) in field.iter_mut().zip(text.encode_utf16().chain(Some(0))) {
            *slot = unit;
        }
    }

    pub fn show(window: isize, title: &str, body: &str) -> bool {
        // SAFETY: the structure is plain data for which zero is a valid value, and its size is set below. `LoadIconW`
        // takes the module of this process and a resource number (32512 is the icon the build gives the program, and the
        // number of the system's own as well). `Shell_NotifyIconW` reads the structure during the call only, and a window
        // that is gone by then makes it fail.
        unsafe {
            let mut data: NOTIFYICONDATAW = std::mem::zeroed();
            data.cbSize = std::mem::size_of::<NOTIFYICONDATAW>() as u32;
            data.hWnd = window as _;
            data.uID = ICON_ID;
            data.uFlags = NIF_ICON | NIF_INFO | NIF_TIP;
            data.dwInfoFlags = NIIF_INFO | NIIF_RESPECT_QUIET_TIME;
            data.hIcon = LoadIconW(GetModuleHandleW(std::ptr::null()), IDI_APPLICATION);
            if data.hIcon.is_null() {
                data.hIcon = LoadIconW(std::ptr::null_mut(), IDI_APPLICATION);
            }
            fill(&mut data.szTip, "docmap-desktop");
            fill(&mut data.szInfoTitle, title);
            fill(&mut data.szInfo, body);
            if Shell_NotifyIconW(NIM_ADD, &data) == 0 {
                return false;
            }
            std::thread::sleep(SHOWN);
            Shell_NotifyIconW(NIM_DELETE, &data);
        }
        true
    }
}

/// The body for `notify-send`: the desktop reads simple markup in it (not in the title), so what would be markup is
/// written as text.
#[cfg_attr(windows, allow(dead_code))]
fn escaped(body: &str) -> String {
    body.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

/// The command that shows a notification on this system.
#[cfg(not(windows))]
fn command(title: &str, body: &str) -> crate::proc::Cmd {
    const CALLER: &str = "docmap-desktop notification";
    if cfg!(target_os = "macos") {
        let mut cmd = crate::proc::Cmd::new(CALLER, "osascript");
        cmd.args([
            "-e",
            "on run argv",
            "-e",
            "display notification (item 2 of argv) with title (item 1 of argv)",
            "-e",
            "end run",
            "--",
            title,
            body,
        ]);
        cmd
    } else {
        let mut cmd = crate::proc::Cmd::new(CALLER, "notify-send");
        cmd.args(["--app-name=docmap-desktop", "--", title, &escaped(body)]);
        cmd
    }
}

/// Show `title` and `body`. Blocks: call it off the main thread.
#[cfg(not(windows))]
pub fn show(title: &str, body: &str) -> bool {
    crate::proc::run(&command(title, body), std::time::Duration::from_secs(10))
        .is_ok_and(|out| out.success())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_long_text_is_cut_between_characters() {
        assert_eq!(cut("short", 5), "short");
        assert_eq!(cut("longer", 5), "long…");
        // A pair of UTF-16 units is kept or dropped as one.
        assert_eq!(cut("ab😀😀", 5), "ab😀…");
        assert_eq!(cut("abc😀😀", 5), "abc…");
        for max in 1..9 {
            assert!(cut("a😀b😀c😀", max).encode_utf16().count() <= max, "{max}");
        }
    }

    #[test]
    fn markup_in_the_body_is_text() {
        assert_eq!(escaped("a & <b>c</b>"), "a &amp; &lt;b&gt;c&lt;/b&gt;");
        assert_eq!(escaped("&lt;"), "&amp;lt;");
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn the_command_of_linux_escapes_the_body_only() {
        let cmd = command("a <b>", "c <d>");
        let args: Vec<_> = cmd.get_args().map(|a| a.to_string_lossy()).collect();
        assert_eq!(args[args.len() - 2..], ["a <b>", "c &lt;d&gt;"]);
    }

    #[cfg(not(windows))]
    #[test]
    fn the_text_is_an_argument_of_its_own() {
        let cmd = command("-e quit", "\" , do shell script \"x");
        let args: Vec<_> = cmd.get_args().map(|a| a.to_string_lossy()).collect();
        let at = args.iter().position(|a| a == "--").unwrap();
        assert_eq!(args[at + 1..], ["-e quit", "\" , do shell script \"x"]);
    }
}
