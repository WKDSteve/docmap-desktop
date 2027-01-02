-- .testing.lua -- what the test sheets of this repository run against (testing.nvim, docs/SHEETS.md there). The sheets
-- in TESTS/sheets only name an app; how it starts is here, under testing.nvim's trust gate. docmap-desktop has no Lua
-- spec.
--
-- `ci`: the pipeline of `testing ci` / `testing ci commit` (testing.nvim docs/CI.md, "Native apps") as process steps,
-- so a commit is checked in a worktree of its own and never in the checkout other sessions work in. docmap-desktop has
-- no Lua spec, so `--quick` has no spec selection to make: `quick` is the cheap part that reaches every diff (format,
-- the repository's own checks, the Node tests of the frontend and of the web page), `full` adds clippy and the Rust
-- tests, as the jobs hygiene, test and web of the CI. `browser` is the e2e tests of the web page (Playwright, the
-- Chrome of the machine): not in `full`; run it by name (`--profile=browser`). The engine comes from the machine, not
-- from a download: without DOCMAP_TEST_ENGINE (cargo test) and DOCMAP_WEB_SIDECAR (the web tests) the tests that
-- compare with it skip, so set them in the environment that starts the run to include them. A worktree has no
-- `target/`, no `node_modules` and no engine beside the app (`sidecar` stages empty stand-ins, as the CI does, so that
-- Tauri builds): start the run with CARGO_TARGET_DIR set to the target of the main checkout (cargo locks it), pnpm
-- links from its store. cargo and node live on Windows, not in WSL2: start a quick run with `--no-wsl`.

-- On Windows pnpm is a shell script libuv cannot spawn, so the step starts the pnpm.cmd shim; elsewhere it is `pnpm`.
local pnpm = package.config:sub(1, 1) == "\\" and "pnpm.cmd" or "pnpm"
local manifest = "src-tauri/Cargo.toml"

-- the empty stand-ins of the engine and its grammars that tauri.windows.conf.json names; a file that is there stays
local sidecar = table.concat({
	"import pathlib",
	"for f in ('src-tauri/binaries/docmap-x86_64-pc-windows-msvc.exe',"
		.. " 'src-tauri/resources/grammars/placeholder.dll'):",
	"    p = pathlib.Path(f); p.parent.mkdir(parents=True, exist_ok=True)",
	"    p.exists() or p.touch()",
}, "\n")

-- node --check on src/*.js, src/lib/*.js and scripts/e2e/*.mjs (the loop of the job hygiene); the first failure ends it
local node_check = table.concat({
	"import glob, shutil, subprocess, sys",
	"node = shutil.which('node')",
	"for f in sorted(glob.glob('src/*.js') + glob.glob('src/lib/*.js') + glob.glob('scripts/e2e/*.mjs')):",
	"    if subprocess.run([node, '--check', '--input-type=module', '-'], stdin=open(f, 'rb')).returncode: sys.exit(f'node --check failed: {f}')",
}, "\n")

return {
	ci = {
		default = "full",
		profiles = {
			quick = {
				"fmt",
				"tools-test",
				"appkit-tokens",
				"colors",
				"dist-size",
				"process-starts",
				"node-check",
				"node-test",
				"web-install",
				"web-lint-legacy",
				"web-test",
			},
			full = { "quick", "sidecar", "clippy", "rust-test" },
			browser = { "web-install", "web-build", "web-e2e" },
		},
		steps = {
			fmt = { run = { "cargo", "fmt", "--manifest-path", manifest, "--check" } },
			["tools-test"] = {
				run = { "python", "-m", "unittest", "discover", "-s", "tools", "-p", "test_*.py" },
				timeout = "5m",
			},
			["appkit-tokens"] = { run = { "python", "tools/check-appkit-tokens.py" }, timeout = "2m" },
			colors = { run = { "python", "tools/check-colors.py" }, timeout = "2m" },
			["dist-size"] = {
				run = { "python", "tools/check-dist-size.py", "src", "--budget", "1010" },
				timeout = "2m",
			},
			["process-starts"] = { run = { "python", "tools/check-process-starts.py" }, timeout = "2m" },
			-- the frontend parses: node --check on each file of the CI's loop
			["node-check"] = { run = { "python", "-c", node_check }, timeout = "5m" },
			["node-test"] = {
				run = { "node", "--test", "TESTS/window/*.test.js", "scripts/e2e/*.test.mjs" },
				timeout = "10m",
			},
			["web-install"] = {
				run = { pnpm, "--dir", "web", "install", "--frozen-lockfile", "--prefer-offline" },
				timeout = "10m",
			},
			-- no new legacy web pattern in the window and the page (web/lint/legacy-scan.baseline.json)
			["web-lint-legacy"] = { run = { pnpm, "--dir", "web", "lint:legacy" }, timeout = "5m" },
			["web-test"] = { run = { pnpm, "--dir", "web", "test" }, timeout = "10m" },
			sidecar = { run = { "python", "-c", sidecar }, timeout = "1m", when = { os = { "windows" } } },
			clippy = {
				run = {
					"cargo",
					"clippy",
					"--manifest-path",
					manifest,
					"--locked",
					"--all-targets",
					"--",
					"-D",
					"warnings",
				},
				timeout = "40m",
			},
			["rust-test"] = { run = { "cargo", "test", "--manifest-path", manifest, "--locked" }, timeout = "40m" },
			["web-build"] = { run = { pnpm, "--dir", "web", "build" }, timeout = "10m" },
			["web-e2e"] = { run = { pnpm, "--dir", "web", "e2e" }, timeout = "30m" },
		},
	},
	sheets = {
		-- Playwright of tools/page-check install, for the sheets of engine "browser".
		browser = { playwright_dir = "tools/page-check", channel = "chrome" },
		apps = {
			-- The window's page alone, in a browser: src/ under the CSP of the app with a stub for window.__TAURI__
			-- (scripts/e2e/serve-src.mjs). No engine, no window; the touch sheet measures this page.
			["page"] = {
				run = { "node", "scripts/e2e/serve-src.mjs" },
				ready = { stdout = "^http", as = "link" },
			},
			-- The same page with the seeded stub of tools/preview (projects, a ruleset, one agent run), for the browser
			-- sheets that need something to look at. A fixed port (preview.py): one such sheet at a time.
			["preview"] = {
				run = { "python", "tools/preview/preview.py" },
				ready = { stdout = "^http", as = "link" },
			},
			-- The release build of this checkout in the WebView2 of its own window, started by tauri-driver (engine
			-- "webview"). Everything it writes goes to a folder of the run: its config directory (projects, workspaces,
			-- clones; DOCMAP_DESKTOP_CONFIG_DIR), the page's storage (WEBVIEW2_USER_DATA_FOLDER) and the Neovim folders it
			-- reads (LOCALAPPDATA). Never the user's own. Every window opens outside the screens (DOCMAP_DESKTOP_OFFSCREEN,
			-- src-tauri/src/offscreen.rs): no window pops up, takes the focus or shows in the taskbar while a sheet runs;
			-- WebView2 still renders, so screenshots stay whole.
			["window"] = {
				build = { "cargo", "tauri", "build", "--no-bundle", "--", "--locked" },
				-- A release rebuild alone takes about 8 minutes and more on a busy machine: 30 minutes per build step
				-- (testing.nvim: build_timeout_ms, default 10).
				build_timeout_ms = 1800000,
				run = { "src-tauri/target/release/docmap-desktop.exe" },
				-- `testing check-start`: the same program asked without a window (appkit-check-start/1: config, embedded
				-- page, engine, WebView2 runtime). No render is proven; the sheets and the rolling smoke stay the real start.
				check_start = { exe = "src-tauri/target/release/docmap-desktop.exe", args = { "--check-start" } },
				env = {
					DOCMAP_DESKTOP_CONFIG_DIR = "${temp}/config",
					WEBVIEW2_USER_DATA_FOLDER = "${temp}/webview",
					DOCMAP_DESKTOP_OFFSCREEN = "1",
					LOCALAPPDATA = "${temp}/local",
					-- The rulesets of a sheet are the fixture's, never a vault or a trusted folder of whoever runs it.
					RULES_VAULT = "",
					RULES_TRUST = "",
				},
			},
			-- The same window, after a ruleset of the size of a real one is written below src-tauri/target
			-- (scripts/e2e/rules-scale-fixture.mjs): 332 rules, one file per manual rule, for the Rules tab at scale.
			["window-scale"] = {
				build = {
					{ "cargo", "tauri", "build", "--no-bundle", "--", "--locked" },
					{ "node", "scripts/e2e/rules-scale-fixture.mjs" },
				},
				build_timeout_ms = 1800000,
				run = { "src-tauri/target/release/docmap-desktop.exe" },
				env = {
					DOCMAP_DESKTOP_CONFIG_DIR = "${temp}/config",
					WEBVIEW2_USER_DATA_FOLDER = "${temp}/webview",
					DOCMAP_DESKTOP_OFFSCREEN = "1",
					LOCALAPPDATA = "${temp}/local",
					RULES_VAULT = "",
					RULES_TRUST = "",
				},
			},
			-- The same window, after a Lua project with two commits of a committed map is written below src-tauri/target
			-- (scripts/e2e/map-history-fixture.mjs, with the engine of this checkout): the map's views and the comparison
			-- of maps in the window's frame.
			["window-maps"] = {
				build = {
					{ "cargo", "tauri", "build", "--no-bundle", "--", "--locked" },
					{ "node", "scripts/e2e/map-history-fixture.mjs" },
				},
				build_timeout_ms = 1800000,
				run = { "src-tauri/target/release/docmap-desktop.exe" },
				env = {
					DOCMAP_DESKTOP_CONFIG_DIR = "${temp}/config",
					WEBVIEW2_USER_DATA_FOLDER = "${temp}/webview",
					DOCMAP_DESKTOP_OFFSCREEN = "1",
					LOCALAPPDATA = "${temp}/local",
					RULES_VAULT = "",
					RULES_TRUST = "",
				},
			},
			-- The same window, after a fresh copy of the rules fixture with a finished agent run in it is made below
			-- src-tauri/target (scripts/e2e/rules-run-fixture.mjs, with the engine of this checkout): the sheet of the run
			-- view's decisions writes verdicts and waivers there, never into the tracked fixture.
			["window-decide"] = {
				build = {
					{ "cargo", "tauri", "build", "--no-bundle", "--", "--locked" },
					{ "node", "scripts/e2e/rules-run-fixture.mjs" },
				},
				build_timeout_ms = 1800000,
				run = { "src-tauri/target/release/docmap-desktop.exe" },
				env = {
					DOCMAP_DESKTOP_CONFIG_DIR = "${temp}/config",
					WEBVIEW2_USER_DATA_FOLDER = "${temp}/webview",
					DOCMAP_DESKTOP_OFFSCREEN = "1",
					LOCALAPPDATA = "${temp}/local",
					RULES_VAULT = "",
					RULES_TRUST = "",
				},
			},
			-- The same window over a Lua project with functions and a telemetry store of known content, both in the run's
			-- own folder: what the page of the map shows of the runtime data in the detail of a function, reached
			-- through the window's server (`/api/telemetry`, the engine as a sidecar). The project has a map with
			-- functions (telemetry-fixture.mjs, grammars of this checkout); `prepare` writes the workspace that lists
			-- it and the store, with the real runtime-analysis.nvim under Neovim (telemetry-prepare.mjs; needs
			-- Neovim and the checkouts of lib.nvim and runtime-analysis.nvim). The engine reads the store below
			-- the nvim-data folder below the run's LOCALAPPDATA (`%LOCALAPPDATA%/nvim-data`), which is in the run's folder.
			["window-telemetry"] = {
				build = {
					{ "cargo", "tauri", "build", "--no-bundle", "--", "--locked" },
					{ "node", "scripts/e2e/telemetry-fixture.mjs" },
				},
				build_timeout_ms = 1800000,
				prepare = { "node", "scripts/e2e/telemetry-prepare.mjs", "${temp}" },
				run = { "src-tauri/target/release/docmap-desktop.exe" },
				env = {
					DOCMAP_DESKTOP_CONFIG_DIR = "${temp}/config",
					WEBVIEW2_USER_DATA_FOLDER = "${temp}/webview",
					DOCMAP_DESKTOP_OFFSCREEN = "1",
					LOCALAPPDATA = "${temp}/local",
					RULES_VAULT = "",
					RULES_TRUST = "",
				},
			},
			-- The window started from outside: `--open-at <project> <file>:<line>` (what tasks-desktop's "open in DocMap"
			-- runs). The window reads it once at its start, so the project is known before it starts: the fixture
			-- of the map views (map-history-fixture.mjs) is built, and `prepare` writes a workspace that lists it
			-- into the run's config folder (open-at-config.mjs). Three apps, one start each: what is asked is the
			-- command line, and the window takes it only once.
			["window-open-at"] = {
				build = {
					{ "cargo", "tauri", "build", "--no-bundle", "--", "--locked" },
					{ "node", "scripts/e2e/map-history-fixture.mjs" },
				},
				build_timeout_ms = 1800000,
				prepare = { "node", "scripts/e2e/open-at-config.mjs", "${temp}/config" },
				run = {
					"src-tauri/target/release/docmap-desktop.exe",
					"--open-at=project|lua/app/core/init.lua:3",
				},
				env = {
					DOCMAP_DESKTOP_CONFIG_DIR = "${temp}/config",
					WEBVIEW2_USER_DATA_FOLDER = "${temp}/webview",
					DOCMAP_DESKTOP_OFFSCREEN = "1",
					LOCALAPPDATA = "${temp}/local",
					RULES_VAULT = "",
					RULES_TRUST = "",
				},
			},
			-- The same, for a project the app does not know: said in the status line, nothing opens.
			["window-open-at-unknown"] = {
				build = {
					{ "cargo", "tauri", "build", "--no-bundle", "--", "--locked" },
					{ "node", "scripts/e2e/map-history-fixture.mjs" },
				},
				build_timeout_ms = 1800000,
				prepare = { "node", "scripts/e2e/open-at-config.mjs", "${temp}/config" },
				run = {
					"src-tauri/target/release/docmap-desktop.exe",
					"--open-at=no-such-project|lua/app/core/init.lua:3",
				},
				env = {
					DOCMAP_DESKTOP_CONFIG_DIR = "${temp}/config",
					WEBVIEW2_USER_DATA_FOLDER = "${temp}/webview",
					DOCMAP_DESKTOP_OFFSCREEN = "1",
					LOCALAPPDATA = "${temp}/local",
					RULES_VAULT = "",
					RULES_TRUST = "",
				},
			},
			-- And for a path that leaves the repository (a `..` segment): refused, said, nothing opens.
			["window-open-at-escape"] = {
				build = {
					{ "cargo", "tauri", "build", "--no-bundle", "--", "--locked" },
					{ "node", "scripts/e2e/map-history-fixture.mjs" },
				},
				build_timeout_ms = 1800000,
				prepare = { "node", "scripts/e2e/open-at-config.mjs", "${temp}/config" },
				run = {
					"src-tauri/target/release/docmap-desktop.exe",
					"--open-at=project|../outside/secret.lua:1",
				},
				env = {
					DOCMAP_DESKTOP_CONFIG_DIR = "${temp}/config",
					WEBVIEW2_USER_DATA_FOLDER = "${temp}/webview",
					DOCMAP_DESKTOP_OFFSCREEN = "1",
					LOCALAPPDATA = "${temp}/local",
					RULES_VAULT = "",
					RULES_TRUST = "",
				},
			},
			-- The fixture project with an engine whose runtime-analysis.nvim throws while loading (a script with the
			-- documented answers, telemetry-reason-config.mjs): the note over Analysis -> Telemetry says why.
			["window-telemetry-reason"] = {
				build = {
					{ "cargo", "tauri", "build", "--no-bundle", "--", "--locked" },
					{ "node", "scripts/e2e/map-history-fixture.mjs" },
				},
				build_timeout_ms = 1800000,
				prepare = { "node", "scripts/e2e/telemetry-reason-config.mjs", "${temp}/config" },
				run = {
					"src-tauri/target/release/docmap-desktop.exe",
					"--open-at=project|lua/app/core/init.lua:3",
				},
				env = {
					DOCMAP_DESKTOP_CONFIG_DIR = "${temp}/config",
					WEBVIEW2_USER_DATA_FOLDER = "${temp}/webview",
					DOCMAP_DESKTOP_OFFSCREEN = "1",
					LOCALAPPDATA = "${temp}/local",
					RULES_VAULT = "",
					RULES_TRUST = "",
				},
			},
		},
	},
}
