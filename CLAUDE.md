# docmap-desktop

A Tauri 2 desktop workspace for the module maps docmap.nvim generates, plus a web variant of the same window
(one HTML file opened from disk, published as docmap-web). What a user sees is in [README.md](README.md) and
[docs/](docs/); this file holds what an agent working in the repository must know.

## Layout

- `src-tauri/` — the Rust side (commands, the engine sidecar, processes, git/gh). Every process goes through
  `src-tauri/src/proc.rs` (appkit_core::child) or appkit_core::launch; `tools/process-starts.allow` names the rest.
- `src/` — the window: `index.html`, `main.js` (needs `window.__TAURI__`, not unit-tested), the helpers in `src/lib/`
  with their tests in `TESTS/window/*.test.js` (never in `src/`: the whole folder ships). Plain JS, no bundler and no package manager for the desktop app.
- `web/` — the web variant (docmap-web): `web/src` is its shell, `web/build.mjs` packs `src/` + engine into
  `web/dist/docmap.html` (esbuild, `target: 'es2022'`, a meta CSP that forbids every request). pnpm.
- `TESTS/sheets/` — testing.nvim sheets; `.testing.lua` says how the apps start.
- `docs/` — user documentation; [docs/WEB.md](docs/WEB.md) for the web variant, [docs/PROCESSES.md](docs/PROCESSES.md)
  for every program the window starts.

## Checks (what `.github/workflows/ci.yml` runs)

- Rust, in `src-tauri/`: `cargo fmt --check`, `cargo clippy --locked --all-targets -- -D warnings`, `cargo test`
  (CI stages placeholder sidecar/grammars files first, see ci.yml).
- Texts of the window: `i18n/<language>.json`, then `node tools/gen-i18n.mjs` (writes `src/lib/i18n-catalogs.js`); see `i18n/README.md`.
- Frontend: `node --check --input-type=module - < file` for `src/*.js` and `src/lib/*.js` (with the path instead, it passes a broken module), then `node --test TESTS/window/*.test.js`.
- Tools: `python tools/check-colors.py` (no colour outside the appkit tokens), `python tools/check-process-starts.py`,
  `python -m unittest discover -s tools -p "test_*.py"`, plus the pin checks of appkit and release-kit.
- Web, in `web/`: `pnpm install --frozen-lockfile`, `pnpm test`, `pnpm build`, `pnpm e2e` (needs the engine sources
  of `engine.lock`, see the job `web`). Under Windows `pnpm e2e` raises itself to normal priority
  (`web/e2e/priority.mjs`), also below `testing ci commit`, which runs lowered: a BelowNormal process gets no CPU while
  processes of normal priority fill every core, and no longer wait helps against that.
- `pnpm e2e` also runs `readonly` and `engines` in Playwright's Firefox and WebKit
  (`pnpm exec playwright install firefox webkit`). Started from the Claude desktop app, Firefox does not start from
  `%LOCALAPPDATA%\ms-playwright` (side-by-side error, `mozglue`), because the app redirects AppData: set
  `PLAYWRIGHT_BROWSERS_PATH` to `web/node_modules/.cache/ms-playwright` for both the install and the run.

Commits: conventional style with a scope (`fix(import): …`, `build(engine): …`), a body that says why.

## Web platform
- Browser Support: Baseline Widely available (`.mwgrc`, `browserslist` in `web/package.json`). Newer features only behind feature detection with a fallback; polyfills where browsers still in use need them (rather one too many), run only after the check: dynamic `import()`, or bundled in a `file://` page.
- Before writing or changing HTML, CSS or client-side JS, use the `modern-web-guidance` skill (`search` → `retrieve` → verify). Not for Rust, backend, CI or build config.
- For open-ended modernisation: `npx -y modern-web-guidance@latest legacy-scan <ui-dir> --json` (`src/`, `web/src`), check each finding against `keepWhen`/`dropWhen`.
- Rules: the maintainer's ruleset for the web platform (private, not cited here by name or id: this repository is public and a test keeps the current tree free of private names).
- No HTML is assigned in `src/` or `web/src`: `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `srcdoc`.
  Build nodes with DOM APIs (`createElement`, `textContent`, `replaceChildren`); catalog sentences with `<strong>`/`<code>` go through
  `renderRich` (`src/lib/rich-text.js`). `TESTS/window/rich-text.test.js` fails for a new assignment in `main.js`. The CSP of the window
  (`tauri.conf.json`) and of the web page (`web/build.mjs`) requires Trusted Types for scripts; the window creates no policy
  (`trusted-types 'none'`), the web page has one (`web/src/trusted-types.js`) that passes only the build's markup and its own worker blob.
  `node scripts/e2e/trusted-types.mjs` runs the window under that CSP in Chromium.
- `cd web && pnpm lint:legacy` is a CI gate: the legacy scan of the pinned scanner (an exact devDependency of `web`, the
  supply-chain policy of `web/pnpm-workspace.yaml` applies) finds nothing in `src` and `web/src` beyond
  `web/lint/legacy-scan.baseline.json`. A new finding is fixed, or goes there with its reason; a new version of the
  scanner renews the file in the same commit. `.claude/settings.json` turns the tool's telemetry off
  and allows only `npx -y modern-web-guidance@latest *` (the skill's search).
- CSS is checked against the target of `.mwgrc` by Biome's `useBaseline` (`biome.jsonc` at the root, exact devDependency of `web`): `cd web && pnpm lint:css`, a CI gate. A feature outside Baseline widely available goes behind `@supports` with its fallback before it; `user-select` needs `-webkit-user-select` right before it (a test holds that).
- Git: in a cloud session (`CLAUDE_CODE_REMOTE` is set) never push to `main`, only to your own `claude/…` branch; a local session lands it by rebase and the device key re-signs it. Landing on `main` directly applies to local sessions only.
