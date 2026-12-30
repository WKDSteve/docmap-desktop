// Builds the web variant: one file, web/dist/docmap.html, opened from disk (file://).
//
//   pnpm build                       (= node build.mjs, from web/)
//   node build.mjs [--out=<folder>]
//
// In:  the page of the app as it is (src/index.html, its stylesheets, src/main.js), the shell of the web variant
//      (web/src), the engine of docmap.nvim at the commits of engine.lock (engine-bundle.mjs) and the Lua VM (wasmoon).
// Out: <out>/docmap.html and <out>/SHA256SUMS. Everything is in the file: the script and the style inline, the fonts
//      and the icon as data, the parts of the engine (worker, WASM, Lua sources, host) and of the parser
//      (web-tree-sitter, one WASM per grammar) gzip-compressed as base64, and
//      a Content-Security-Policy as a meta tag that forbids every request.
//
// The packing and its check are the kit's (appkit-web/pack), as in tasks-desktop. This file names what the docmap page
// carries: its parts, its policy (the one of a page that runs an engine, plus a frame from a blob for the map and
// fonts from data), its title. What the script does at run time is the browser test's to check (e2e/): it opens the
// file and counts the requests.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build as esbuild } from 'esbuild';
import { assemble, verifyShell, writePage } from 'appkit-web/pack';
import { bundle, bundleJson, readLock } from './engine-bundle.mjs';
import { menuModel } from './menu-model.mjs';
import { noticesText, readLock as readPackages } from './notices.mjs';
import { PARSER_PART, grammarPart } from './src/embedded.js';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..');
const src = join(repo, 'src');

const packages = join(here, 'node_modules');
/** The grammars as WebAssembly, as their packages publish them: the name the engine asks for -> file. */
const GRAMMAR_FILES = {
  lua: '@tree-sitter-grammars/tree-sitter-lua/tree-sitter-lua.wasm',
  javascript: 'tree-sitter-javascript/tree-sitter-javascript.wasm',
  typescript: 'tree-sitter-typescript/tree-sitter-typescript.wasm',
  tsx: 'tree-sitter-typescript/tree-sitter-tsx.wasm',
};

/** The parser and its grammars from the installed packages: what `WebParser.create` takes (src/parser.js). */
export function parserParts() {
  return {
    runtime: readFileSync(join(packages, 'web-tree-sitter', 'web-tree-sitter.wasm')),
    grammars: Object.fromEntries(Object.entries(GRAMMAR_FILES).map(([name, file]) => [name, readFileSync(join(packages, file))])),
  };
}

/** The parts of the page, in the order they are written. */
export const PART_IDS = ['worker', 'wasm', 'bundle', 'host', PARSER_PART, ...Object.keys(GRAMMAR_FILES).map(grammarPart)];

/**
 * Nothing may leave the page: no request of any kind. Scripts and styles only inline; the engine's worker and the map's
 * frame only from a blob the page made itself; fonts and images only from data in the file.
 */
export const CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'wasm-unsafe-eval'",
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  'font-src data:',
  'worker-src blob:',
  'frame-src blob:',
  "connect-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  // Strings reach no HTML or script-address sink; the one policy (src/trusted-types.js) takes the page's own markup
  // and the blob of the worker, nothing else. The map is a blob frame and inherits this policy: the map page of
  // docmap.nvim builds its nodes without a string sink since 3bd8021 (its trusted_types_spec runs it under this rule).
  "require-trusted-types-for 'script'",
  'trusted-types docmap',
].join('; ');

const MIME = { '.svg': 'image/svg+xml', '.png': 'image/png', '.ttf': 'font/ttf', '.woff2': 'font/woff2' };

/** The icon of the web variant, from the folder the icon generator writes: the small drawing and the PNG of 192 px. */
const ICON_DIR = join(repo, 'assets', 'icons', 'docmap-web');

/**
 * The icon links of the page, for the shell to put into the head: the kit's `verify` lets no `href=` into the markup,
 * and a page from disk can load nothing beside it, so both are data: addresses, set from the script as in tasks-web. The tab takes the SVG, a
 * page installed from the browser the PNG.
 * @param {string} svg @param {Buffer} png
 */
export function iconLinks(svg, png) {
  return [
    { type: 'image/svg+xml', href: `data:image/svg+xml,${encodeURIComponent(svg.trim())}` },
    { type: 'image/png', sizes: '192x192', href: `data:image/png;base64,${png.toString('base64')}` },
  ];
}

/** A file of src/ as a data: address. @param {string} rel */
function dataUrl(rel) {
  const type = MIME[extname(rel).toLowerCase()];
  if (!type) throw new Error(`build: no type for ${rel}`);
  if (rel.includes('..') || /^[a-z]+:|^\//i.test(rel)) throw new Error(`build: ${rel} is not a file of src/`);
  return `data:${type};base64,${readFileSync(join(src, rel)).toString('base64')}`;
}

/**
 * The page of the app, taken apart: the markup of its body (without the script tag, without comments, every `src` a
 * data: address) and its stylesheets in their order.
 * @param {string} html the text of src/index.html
 */
export function pageParts(html) {
  const body = /<body[^>]*>([\s\S]*)<\/body>/i.exec(html);
  if (!body) throw new Error('build: src/index.html has no body');
  const sheets = [...html.matchAll(/<link\b[^>]*\brel="stylesheet"[^>]*\bhref="([^"]+)"/g)].map((m) => m[1]);
  if (sheets.length === 0) throw new Error('build: src/index.html links no stylesheet');
  const scripts = [...body[1].matchAll(/<script\b[^>]*>/g)];
  if (scripts.length !== 1 || !/\bsrc="main\.js"/.test(scripts[0][0])) {
    throw new Error('build: expected the one script of the page, main.js');
  }
  const markup = body[1]
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script\b[^>]*>\s*<\/script>/g, '')
    .replace(/\bsrc="([^"]+)"/g, (_, rel) => `src="${dataUrl(rel)}"`)
    .replace(/\n\s*\n/g, '\n');
  // A link to a place of this page (href="#…") loads nothing.
  if (/\b(?:srcset|poster|action)\s*=|\bhref\s*=(?!"#)/.test(markup)) throw new Error('build: the body of the page loads a file by an attribute this build does not inline');
  return { markup, sheets };
}

/** The stylesheets as one text, every `url(...)` a data: address. @param {string[]} files paths of the sheets */
export function styles(files) {
  return files
    .map((file) => readFileSync(file, 'utf8'))
    .join('\n')
    .replace(/url\(\s*["']?([^"')]+)["']?\s*\)/g, (whole, rel) => (rel.startsWith('data:') ? whole : `url("${dataUrl(rel)}")`));
}

function commit() {
  try {
    return execFileSync('git', ['-C', here, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
}

/** The version of the app, from the manifest of the window. */
function version() {
  const conf = JSON.parse(readFileSync(join(repo, 'src-tauri', 'tauri.conf.json'), 'utf8'));
  return String(conf.version ?? '0.0.0');
}

/** Bundle one entry into one script. @param {string} entry @param {object} options */
async function script(entry, options) {
  const out = await esbuild({
    entryPoints: [entry],
    bundle: true,
    write: false,
    minify: true,
    legalComments: 'none',
    target: 'es2022',
    logLevel: 'warning',
    ...options,
  });
  if (out.outputFiles.length !== 1) throw new Error(`build: ${entry} gave ${out.outputFiles.length} files`);
  return out.outputFiles[0].text;
}

export async function buildPage({ build = process.env.WEB_BUILD ?? commit() } = {}) {
  const lock = readLock();
  const page = pageParts(readFileSync(join(src, 'index.html'), 'utf8'));
  const css = styles([...page.sheets.map((s) => join(src, s)), join(here, 'src', 'web.css')]);
  const info = {
    version: version(),
    build,
    engine: { commit: lock.commit, lib_commit: lock.lib_commit },
    contract: { commit: lock.commit, schema: lock.schema, routes: lock.routes },
  };
  const js = await script(join(here, 'src', 'main.web.js'), {
    format: 'esm',
    platform: 'browser',
    define: {
      __WEB_BODY__: JSON.stringify(page.markup),
      __WEB_MENU__: JSON.stringify(menuModel()),
      __WEB_INFO__: JSON.stringify(info),
      __WEB_ICONS__: JSON.stringify(
        iconLinks(readFileSync(join(ICON_DIR, 'docmap-web-small.svg'), 'utf8'), readFileSync(join(ICON_DIR, 'png', 'docmap-web-192.png'))),
      ),
    },
  });
  // A classic script (no `import`): a module worker from a blob does not start on a page opened from disk.
  const worker = await script(join(here, 'src', 'worker-entry.js'), {
    format: 'iife',
    platform: 'browser',
    // The loaders of wasmoon and web-tree-sitter name Node's modules on the paths they take under Node only.
    external: ['module', 'url', 'fs', 'fs/promises', 'path', 'child_process', 'crypto', 'ws'],
    // web-tree-sitter asks where its script lies, to find its WASM beside it. A blob has no such place, and the WASM
    // is handed over (src/parser.js).
    define: { 'import.meta.url': '""' },
  });
  const parser = parserParts();
  const parts = {
    worker: Buffer.from(worker, 'utf8'),
    wasm: readFileSync(join(here, 'node_modules', 'wasmoon', 'dist', 'glue.wasm')),
    bundle: Buffer.from(bundleJson(bundle({ lock })), 'utf8'),
    host: readFileSync(join(here, 'src', 'lua', 'host.lua')),
    [PARSER_PART]: parser.runtime,
    ...Object.fromEntries(Object.entries(parser.grammars).map(([name, bytes]) => [grammarPart(name), bytes])),
  };
  const html = assemble({
    css,
    js,
    partIds: PART_IDS,
    parts,
    csp: CSP,
    title: 'docmap',
    comment: `docmap-desktop web variant ${info.version}, build ${build}, engine docmap.nvim ${lock.commit.slice(0, 12)}

${noticesText(readPackages())}
`,
  });
  const problems = verifyShell(html, { partIds: PART_IDS });
  if (problems.length) throw new Error('build: ' + problems.join('; '));
  return { html, sizes: { script: js.length, style: css.length, ...Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, v.length])) } };
}

async function main() {
  const given = process.argv.find((a) => a.startsWith('--out='));
  const out = resolve(given ? given.slice('--out='.length) : join(here, 'dist'));
  const { html, sizes } = await buildPage();
  const sha = writePage(out, 'docmap.html', html);
  console.log(`${sha}  ${join(out, 'docmap.html')} (${html.length} bytes: ${JSON.stringify(sizes)})`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
