//! Neovim: where it is, the config folder, the import of projects from the config, the telemetry folder.

use super::*;

/// Look for `nvim` on `PATH`, the same way `engine_on_path` looks for the
/// docmap engine.
pub(crate) fn nvim_on_path() -> Option<String> {
    let names: &[&str] = if cfg!(windows) {
        &["nvim.exe", "nvim"]
    } else {
        &["nvim"]
    };
    let path = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path) {
        for name in names {
            let candidate = dir.join(name);
            if candidate.is_file() {
                return Some(portable(&candidate));
            }
        }
    }
    None
}

/// The one place Neovim itself would look by default on this OS — not a
/// search, just the conventional location, so a first run usually needs no
/// manual configuration at all. Only returned when it actually exists;
/// a configured path always wins over this guess.
pub(crate) fn default_nvim_config_dir() -> Option<String> {
    let guess = if cfg!(windows) {
        std::env::var_os("LOCALAPPDATA").map(|d| Path::new(&d).join("nvim"))
    } else {
        std::env::var_os("HOME").map(|d| Path::new(&d).join(".config/nvim"))
    }?;
    if guess.is_dir() {
        Some(portable(&guess))
    } else {
        None
    }
}

#[derive(Debug, Serialize)]
pub(crate) struct NvimInfo {
    /// The configured `nvim` binary, or one found on PATH, or none.
    pub(crate) path: Option<String>,
    pub(crate) from_path: bool,
    /// The configured Neovim config directory, or the platform default if
    /// that default actually exists on disk, or none.
    pub(crate) config_dir: Option<String>,
    pub(crate) config_dir_from_default: bool,
    /// The telemetry store that is read ([`telemetry::locate`]): below the
    /// folder chosen in Settings, or below the one Neovim uses by its
    /// environment ([`nvim_state_dir_from`]).
    pub(crate) telemetry_dir: Option<String>,
    pub(crate) telemetry_dir_from_default: bool,
}

#[tauri::command]
pub(crate) fn nvim_info(app: tauri::AppHandle) -> Result<NvimInfo, AppError> {
    let ws = read_workspace(&app)?;

    let (path, from_path) = match ws.nvim_path.clone() {
        Some(p) if Path::new(&p).is_file() => (Some(p), false),
        // A configured path that no longer exists falls back to detection,
        // same reasoning as `engine_info`.
        _ => (nvim_on_path(), true),
    };

    let (config_dir, config_dir_from_default) = match ws.nvim_config_dir.clone() {
        Some(p) if Path::new(&p).is_dir() => (Some(p), false),
        _ => (default_nvim_config_dir(), true),
    };

    let (telemetry_dir, telemetry_dir_from_default) = telemetry_store(
        ws.nvim_cache_dir,
        |name| std::env::var_os(name),
        cfg!(windows),
    );

    Ok(NvimInfo {
        path,
        from_path,
        config_dir,
        config_dir_from_default,
        telemetry_dir,
        telemetry_dir_from_default,
    })
}

/// The telemetry store and whether it is the default one, for the folder
/// chosen in Settings (one that is gone counts as none) and an environment.
fn telemetry_store(
    chosen: Option<String>,
    var: impl Fn(&str) -> Option<std::ffi::OsString>,
    windows: bool,
) -> (Option<String>, bool) {
    let chosen = chosen.filter(|p| Path::new(p).is_dir());
    let store = telemetry::locate(
        chosen.as_deref(),
        nvim_state_dir_from(&var, windows).as_deref(),
        nvim_cache_dir_from(&var, windows).as_deref(),
    );
    let from_default = !store.as_ref().is_some_and(|s| s.chosen);
    (store.map(|s| portable(&s.dir)), from_default)
}

#[tauri::command]
pub(crate) fn set_nvim_cache_dir(
    app: tauri::AppHandle,
    path: Option<String>,
) -> Result<NvimInfo, AppError> {
    if let Some(ref p) = path {
        if !Path::new(p).is_dir() {
            return Err(AppError::not_dir(p));
        }
    }
    with_workspace(&app, |ws| {
        ws.nvim_cache_dir = path;
        Ok(())
    })?;
    nvim_info(app)
}

#[tauri::command]
pub(crate) fn set_nvim_path(
    app: tauri::AppHandle,
    path: Option<String>,
) -> Result<NvimInfo, AppError> {
    if let Some(ref p) = path {
        if !Path::new(p).is_file() {
            return Err(AppError::new("err.path.notFile").with("path", p));
        }
    }
    with_workspace(&app, |ws| {
        ws.nvim_path = path;
        Ok(())
    })?;
    nvim_info(app)
}

#[tauri::command]
pub(crate) fn set_nvim_config_dir(
    app: tauri::AppHandle,
    path: Option<String>,
) -> Result<NvimInfo, AppError> {
    if let Some(ref p) = path {
        if !Path::new(p).is_dir() {
            return Err(AppError::not_dir(p));
        }
    }
    with_workspace(&app, |ws| {
        ws.nvim_config_dir = path;
        Ok(())
    })?;
    nvim_info(app)
}

/// One entry in `scripts/docmap_projects.lua`'s own JSON contract (nvim
/// config repo) — see that script's header for the full shape guarantee.
#[derive(Debug, Deserialize)]
pub(crate) struct NvimProjectEntry {
    pub(crate) name: String,
    #[allow(dead_code)]
    pub(crate) repo: String,
    pub(crate) dir: String,
}

#[derive(Debug, Serialize)]
pub(crate) struct ImportResult {
    /// How many entries the import tried: the config directory itself plus
    /// every entry the Neovim export returned, before dedup.
    pub(crate) found: usize,
    /// Newly added projects only — not ones that were already present.
    pub(crate) added: Vec<Project>,
    pub(crate) already_present: usize,
    /// Every entry that failed to add: its name and why.
    pub(crate) errors: Vec<ImportFailure>,
}

/// One entry of an import that could not be added. The error is an
/// [`AppError`] like any command's, so a window that lists these can say why
/// in its own language.
#[derive(Debug, Serialize)]
pub(crate) struct ImportFailure {
    pub(crate) name: String,
    pub(crate) error: AppError,
}

/// The Lua chunk `import_from_nvim_config` runs inside a fully started,
/// headless Neovim: the JSON of `plugins.personal.core.export.projects()`
/// (the nvim config's own interface, see its `lua/plugins/personal/README.md`)
/// on stdout, one line.
///
/// It used to be a file in the config, `scripts/docmap_projects.lua`; that file
/// was deleted in a cleanup there and the import failed on every machine with
/// a missing-script error the reader never connected to the tab. The chunk is
/// four lines, so it lives here, where nothing outside this repository can
/// remove it. `plugins.personal.export` is the module's older path and is
/// still tried. Exit 3 means neither module exists (a config that is not this
/// one), exit 1 that the module reported an error; both say why on stderr.
///
/// Single quotes only: the chunk is one argument of `-c`, and on Windows a
/// double quote inside it would have to survive two layers of quoting.
pub(crate) const NVIM_EXPORT_LUA: &str = "lua \
local ok, m = pcall(require, 'plugins.personal.core.export') \
if not ok then ok, m = pcall(require, 'plugins.personal.export') end \
if not ok then io.stderr:write('docmap-desktop: no plugins.personal.core.export in this config\n') os.exit(3) end \
local p, e = m.projects() \
if e then io.stderr:write('docmap-desktop: ' .. tostring(e) .. '\n') os.exit(1) end \
io.stdout:write(vim.json.encode(p) .. '\n') os.exit(0)";

/// The `nvim` command line of the import. `-c`, not `-l`: measured, not
/// assumed - `-l` is a bare Lua-script runner that skips `init.lua` and
/// lazy.nvim's bootstrap entirely, so it cannot see this config's real,
/// fully-resolved plugin policy. The `qa` after it never runs (the chunk
/// exits), it is there so a chunk that somehow returns does not leave a
/// headless Neovim waiting for input until the timeout.
pub(crate) fn nvim_export_command(nvim: &str) -> proc::Cmd {
    let mut cmd = proc::Cmd::new("docmap-desktop import from the Neovim config", nvim);
    cmd.args(["--headless", "-c", NVIM_EXPORT_LUA, "-c", "qa"]);
    cmd
}

/// The full map (`--full`) is made by the user's Neovim: the standalone engine has no
/// `lua-language-server` run, so it would write a map without the type edges and call it full.
/// Exit 13: no `docmap.nvim` in that Neovim, 14: no `lua-language-server`, 15: the server did
/// not answer, and the map is on disk without the types. The project travels in an environment
/// variable, so that no path has to survive the quoting of a `-c` argument. Single quotes only.
pub(crate) const NVIM_FULL_LUA: &str = "lua \
local ok, cli = pcall(require, 'docmap.core.cli') \
if not ok then io.stderr:write(tostring(cli)) os.exit(13) end \
if vim.fn.executable('lua-language-server') ~= 1 then os.exit(14) end \
local luals = require('docmap.core.luals') \
local real, failed = luals.run, nil \
luals.run = function(...) local j, e = real(...) if not j then failed = e or 'no output' end return j, e end \
local a = vim.json.decode(vim.env.DOCMAP_APP_FULL) \
local done, code = pcall(function() return cli.run(require('docmap.config').build(a.root, a.opts), a.argv) end) \
if not done then io.stderr:write(tostring(code)) os.exit(1) end \
if failed then io.stderr:write(tostring(failed)) os.exit(15) end os.exit(code)";

pub(crate) const NVIM_FULL_NO_DOCMAP: i32 = 13;
pub(crate) const NVIM_FULL_NO_LUALS: i32 = 14;
pub(crate) const NVIM_FULL_PARTIAL: i32 = 15;

/// The `nvim` command line of a full map. `before` goes ahead of the chunk (a test's `-u NONE`
/// and runtimepath; empty in the program, which needs the user's own plugins).
pub(crate) fn nvim_full_command(
    nvim: &str,
    before: &[&str],
    root: &str,
    flags: &ProjectFlags,
) -> proc::Cmd {
    let mut argv = vec!["--full".to_string(), "--lenient".to_string()];
    for path in flags.exclude.iter().map(|p| p.trim()) {
        if !path.is_empty() {
            argv.push(format!("--exclude={path}"));
        }
    }
    if let Some(names) = flags.languages.as_ref().filter(|n| !n.is_empty()) {
        argv.push(format!("--languages={}", names.join(",")));
    }
    let mut opts = serde_json::Map::new();
    for (key, value) in [
        ("out_dir", &flags.out_dir),
        ("source", &flags.source),
        ("repo_url", &flags.repo_url),
        ("branch", &flags.branch),
    ] {
        if let Some(v) = value.as_ref().filter(|v| !v.is_empty()) {
            opts.insert(key.to_string(), v.clone().into());
        }
    }
    let request = serde_json::json!({ "root": root, "opts": opts, "argv": argv });
    let mut cmd = proc::Cmd::new("docmap-desktop full map", nvim);
    cmd.args(["--headless", "-n", "-i", "NONE"]);
    cmd.args(before);
    // The chunk always exits by itself; one that returns (an error before its own handling)
    // must not end as success.
    cmd.args(["-c", NVIM_FULL_LUA, "-c", "cquit 1"]);
    cmd.env("DOCMAP_APP_FULL", request.to_string());
    cmd
}

/// The export's stdout as entries. The chunk writes the JSON as one line and
/// exits, so it is the last non-empty line; anything a plugin printed during
/// startup comes before it and is skipped. Not "from the first `[`": a banner
/// like `[lazy] 3 updates` starts with one too.
pub(crate) fn parse_nvim_export(stdout: &str) -> Result<Vec<NvimProjectEntry>, AppError> {
    let json = stdout
        .lines()
        .rev()
        .map(str::trim)
        .find(|l| !l.is_empty())
        .unwrap_or("");
    serde_json::from_str(json)
        .map_err(|e| AppError::new("err.nvim.notJson").detail(format!("{e}\n{stdout}")))
}

/// Add the config directory itself and then every entry, counting each
/// outcome. The config comes first: it is the project the tab is named after,
/// and reading "the Neovim config" and finding everything but the config in
/// the list was the second half of why the tab looked like it did nothing.
pub(crate) fn import_entries(
    ws: &mut Workspace,
    config_dir: Option<&str>,
    entries: &[NvimProjectEntry],
) -> ImportResult {
    let mut added = Vec::new();
    let mut already_present = 0usize;
    let mut errors = Vec::new();
    let config = config_dir.map(|dir| NvimProjectEntry {
        name: Path::new(dir)
            .file_name()
            .map_or_else(|| dir.to_string(), |n| n.to_string_lossy().to_string()),
        repo: String::new(),
        dir: dir.to_string(),
    });
    let all: Vec<&NvimProjectEntry> = config.iter().chain(entries.iter()).collect();
    for entry in &all {
        match add_one(ws, &entry.dir) {
            Ok(Some(project)) => added.push(project),
            Ok(None) => already_present += 1,
            Err(error) => errors.push(ImportFailure {
                name: entry.name.clone(),
                error,
            }),
        }
    }
    ws.projects.sort_by_key(|p| p.name.to_lowercase());
    ImportResult {
        found: all.len(),
        added,
        already_present,
        errors,
    }
}

/// Import the Neovim config itself and every enabled, locally-checked-out
/// personal plugin it declares.
///
/// Delegates the plugin list entirely to the config's own
/// `plugins.personal.core.export.projects()` (see [`NVIM_EXPORT_LUA`]) - this
/// program never parses `source.lua`'s policy table itself, which would be
/// brittle in a way neither side should have to maintain.
///
/// `async` + `spawn_blocking`, same reasoning as `generate`: a real Neovim
/// startup takes real time, and a command that blocks freezes the window
/// it was invoked from.
#[tauri::command]
pub(crate) async fn import_from_nvim_config(
    app: tauri::AppHandle,
) -> Result<ImportResult, AppError> {
    let info = nvim_info(app.clone())?;
    let nvim_path = info.path.ok_or_else(|| AppError::new("err.nvim.none"))?;
    let config_dir = info
        .config_dir
        .ok_or_else(|| AppError::new("err.nvim.noConfig"))?;

    let out = tauri::async_runtime::spawn_blocking(move || {
        let cmd = nvim_export_command(&nvim_path);
        proc::run(&cmd, NVIM_TIMEOUT).map_err(|e| e.into_nvim(&nvim_path))
    })
    .await
    .map_err(AppError::task)??;

    if out.code == Some(3) {
        return Err(AppError::new("err.nvim.noExport")
            .with("dir", &config_dir)
            .detail(String::from_utf8_lossy(&out.stderr)));
    }
    if !out.success() {
        return Err(AppError::new("err.nvim.exit")
            .with("code", out.code.unwrap_or(-1))
            .detail(String::from_utf8_lossy(&out.stderr)));
    }

    let found = parse_nvim_export(&String::from_utf8_lossy(&out.stdout))?;
    with_workspace(&app, |ws| Ok(import_entries(ws, Some(&config_dir), &found)))
}

/// Neovim's state root (`stdpath('state')`), worked out the way Neovim does
/// it, without starting Neovim.
///
/// It used to be asked of a headless Neovim, without a time limit: a
/// configuration that stops to ask something hung the Telemetry panel for
/// good, for a path that follows from three variables. Neovim's rule
/// (`:help base-directories`, `stdpath()`): `$XDG_STATE_HOME/<name>` when the
/// variable is set, else `%LOCALAPPDATA%\<name>` on Windows and
/// `~/.local/state/<name>` elsewhere; `<name>` is `$NVIM_APPNAME`, or `nvim`,
/// and on Windows always with `-data` behind it.
/// A machine where that is not the answer (a wrapper that sets another
/// environment) names the folder in Settings ([`set_nvim_cache_dir`]).
pub(crate) fn nvim_state_dir_from(
    var: impl Fn(&str) -> Option<std::ffi::OsString>,
    windows: bool,
) -> Option<String> {
    let base = match non_empty(&var, "XDG_STATE_HOME") {
        Some(dir) => PathBuf::from(dir),
        None if windows => PathBuf::from(non_empty(&var, "LOCALAPPDATA")?),
        None => PathBuf::from(non_empty(&var, "HOME")?).join(".local/state"),
    };
    let suffix = if windows { "-data" } else { "" };
    Some(portable(
        &base.join(format!("{}{suffix}", nvim_app_name(&var))),
    ))
}

/// Neovim's cache root (`stdpath('cache')`), by the same rule:
/// `$XDG_CACHE_HOME/<name>`, else `%TEMP%\<name>` on Windows (without that
/// variable `%LOCALAPPDATA%\Temp\<name>`) and `~/.cache/<name>` elsewhere.
/// Only older versions of the telemetry plugin wrote there.
pub(crate) fn nvim_cache_dir_from(
    var: impl Fn(&str) -> Option<std::ffi::OsString>,
    windows: bool,
) -> Option<String> {
    let base = match non_empty(&var, "XDG_CACHE_HOME") {
        Some(dir) => PathBuf::from(dir),
        None if windows => match non_empty(&var, "TEMP") {
            Some(dir) => PathBuf::from(dir),
            None => PathBuf::from(non_empty(&var, "LOCALAPPDATA")?).join("Temp"),
        },
        None => PathBuf::from(non_empty(&var, "HOME")?).join(".cache"),
    };
    Some(portable(&base.join(nvim_app_name(&var))))
}

/// An empty variable is an unset one, as for Neovim.
fn non_empty(
    var: &impl Fn(&str) -> Option<std::ffi::OsString>,
    name: &str,
) -> Option<std::ffi::OsString> {
    var(name).filter(|v| !v.is_empty())
}

fn nvim_app_name(var: &impl Fn(&str) -> Option<std::ffi::OsString>) -> String {
    non_empty(var, "NVIM_APPNAME")
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "nvim".to_string())
}

/// What is known about a project's telemetry.
///
/// The namespace is the project's name, because a telemetry namespace is a
/// plugin name — see `telemetry.rs` on why that is reported rather than
/// assumed to line up.
#[tauri::command]
pub(crate) fn telemetry_info(
    app: tauri::AppHandle,
    namespace: String,
) -> Result<telemetry::Info, AppError> {
    let store = nvim_info(app)?
        .telemetry_dir
        .ok_or_else(|| AppError::new("err.nvim.noCache"))?;
    Ok(telemetry::info(Path::new(&store), &namespace))
}

/// Switch collection on or off for a namespace, persistently.
///
/// Through `:RATelemetry enable|disable` rather than by writing the control
/// file: the plugin owns that file's format, and a second writer of it is a
/// second thing to keep in step with a format that is not ours.
///
/// Takes effect from the **next** Neovim session — the flag is what
/// `inst.start()` consults, and nothing in this process is running the
/// plugin. The caller has to say so.
#[tauri::command]
pub(crate) async fn set_telemetry(
    app: tauri::AppHandle,
    namespace: String,
    enabled: bool,
) -> Result<(), AppError> {
    let info = nvim_info(app)?;
    let nvim = info.path.ok_or_else(|| AppError::new("err.nvim.none"))?;
    let verb = if enabled { "enable" } else { "disable" };
    let arg = format!("RATelemetry {verb} {namespace}");
    let failed = AppError::new("err.telemetry.failed").with("namespace", &namespace);

    let out = tauri::async_runtime::spawn_blocking(move || {
        let mut cmd = proc::Cmd::new("docmap-desktop telemetry switch", &nvim);
        cmd.args(["--headless", "-c", &arg, "-c", "qa"]);
        proc::run(&cmd, NVIM_TIMEOUT).map_err(|e| e.into_nvim(&nvim))
    })
    .await
    .map_err(AppError::task)??;

    if out.success() {
        Ok(())
    } else {
        // The plugin's own message, verbatim: it knows why better than a
        // sentence written here could guess.
        Err(failed.detail(String::from_utf8_lossy(&out.stderr)))
    }
}

/// Read or set the editor command template.
#[tauri::command]
pub(crate) fn editor_command(
    app: tauri::AppHandle,
    set: Option<String>,
) -> Result<Option<String>, AppError> {
    if let Some(value) = set {
        let trimmed = value.trim().to_string();
        return with_workspace(&app, |ws| {
            ws.editor = if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.clone())
            };
            Ok(ws.editor.clone())
        });
    }
    Ok(read_workspace(&app)?.editor)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A store below the root `below`, in the folder `sub`; the path as shown.
    fn store(below: &Path, sub: &str) -> String {
        let dir = below.join(sub);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("cmdlog.nvim.json"), "{}").unwrap();
        portable(&dir)
    }

    const NOW: &str = "runtime-analysis.nvim/telemetry";
    const OLD: &str = "runtime-analysis.nvim/cache/telemetry";

    #[test]
    fn the_telemetry_store_and_where_it_came_from() {
        let root = crate::testutil::temp_root().join("docmap-tel-wiring");
        let _ = std::fs::remove_dir_all(&root);
        let (state, cache) = (root.join("state"), root.join("cache"));
        let picked = root.join("picked");
        std::fs::create_dir_all(&picked).unwrap();
        let env = |name: &str| match name {
            "XDG_STATE_HOME" => Some(state.as_os_str().to_owned()),
            "XDG_CACHE_HOME" => Some(cache.as_os_str().to_owned()),
            _ => None,
        };
        let find = |chosen: &Path| telemetry_store(Some(portable(chosen)), env, false);

        // No store anywhere: where the plugin would create it.
        let default = portable(&state.join("nvim").join(NOW));
        assert_eq!(
            telemetry_store(None, env, false),
            (Some(default.clone()), true)
        );
        assert_eq!(telemetry_store(None, |_| None, false), (None, true));
        assert_eq!(find(&picked), (Some(portable(&picked.join(NOW))), false));
        // A chosen folder that is gone counts as none.
        assert_eq!(find(&root.join("gone")), (Some(default.clone()), true));

        // Old data below the cache root, then the store below the state root.
        let old = store(&cache.join("nvim"), OLD);
        assert_eq!(find(&picked), (Some(old), true));
        assert_eq!(store(&state.join("nvim"), NOW), default);
        assert_eq!(find(&picked), (Some(default.clone()), true));
        // A parent of the default folder does not make that the chosen one.
        assert_eq!(find(&root), (Some(default), true));

        let own = store(&picked, NOW);
        assert_eq!(find(&picked), (Some(own), false));
    }
}
