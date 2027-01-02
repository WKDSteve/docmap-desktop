// The red cases of the last exported test result, laid onto the file list of a project: which file carries how many,
// how many lie below a folder, which ones belong to a file the list does not show, and what of a case is shown.
//
// The export is a file another program wrote. A path from it is only ever a key that is compared with the rows the
// list read from the disk itself; a message from it is text, shortened and without control characters.

/** Cases shown for one file; the rest is a number. */
export const MAX_CASES = 20;
/** Characters of a message shown before it is unfolded. */
export const MAX_MESSAGE = 240;
/** Characters of a message shown at all. */
export const MAX_MESSAGE_WHOLE = 8000;
/** How a red case can have failed (the statuses of testing.nvim that make a run red); any other word is not shown. */
export const RED_STATUSES = ["fail", "error", "timeout", "crash", "xpass"];

// Escape sequences of a terminal (colour, cursor, title), then every other control character but tab and line feed,
// and the marks that turn the direction of text. Built from numbers: no such character is written in this file.
const ESC = String.fromCharCode(27);
const BEL = String.fromCharCode(7);
const SEQUENCES = new RegExp(`${ESC}(?:\\[[0-9;?]*[ -/]*[@-~]|\\][^${BEL}${ESC}]*(?:${BEL}|${ESC}\\\\)?|[@-Z\\\\-_])`, "g");
const CONTROLS = new RegExp(
  `[${String.fromCharCode(0)}-${String.fromCharCode(8)}${String.fromCharCode(11)}-${String.fromCharCode(31)}` +
    `${String.fromCharCode(127)}-${String.fromCharCode(159)}` +
    `${String.fromCharCode(0x200b)}-${String.fromCharCode(0x200f)}${String.fromCharCode(0x202a)}-${String.fromCharCode(0x202e)}` +
    `${String.fromCharCode(0x2066)}-${String.fromCharCode(0x2069)}${String.fromCharCode(0xfeff)}]`,
  "g"
);

/**
 * A message as it may be shown: without escape sequences and control characters, at most `MAX_MESSAGE_WHOLE` long.
 * `short` is its beginning (one line, `MAX_MESSAGE`), `cut` whether `whole` says more than `short`.
 *
 * @param {unknown} message
 * @returns {{ short: string, whole: string, cut: boolean }}
 */
export function cleanMessage(message) {
  if (typeof message !== "string") return { short: "", whole: "", cut: false };
  // Cut before cleaning: a message of megabytes is not walked twice.
  const whole = message
    .slice(0, MAX_MESSAGE_WHOLE * 2)
    .replace(SEQUENCES, "")
    .replace(/\r\n?/g, "\n")
    .replace(CONTROLS, "")
    .trim()
    .slice(0, MAX_MESSAGE_WHOLE);
  const line = whole.split("\n", 1)[0] ?? "";
  const short = [...line].slice(0, MAX_MESSAGE).join("");
  return { short, whole, cut: short !== whole };
}

/**
 * A path as a key: `/` between the parts, none at the ends, no `./`, and in one case where the file system does not
 * tell cases apart (`caseless`: Windows and macOS). Null for a path that leaves the project or names a drive: such a
 * path is not one of the project's files.
 *
 * @param {unknown} path
 * @param {boolean} caseless
 * @returns {string | null}
 */
export function pathKey(path, caseless) {
  if (typeof path !== "string") return null;
  const parts = path.split(/[\\/]+/).filter((p) => p !== "" && p !== ".");
  if (parts.length === 0 || parts.some((p) => p === ".." || p.includes(":"))) return null;
  const key = parts.join("/");
  return caseless ? key.toLowerCase() : key;
}

/**
 * The red cases of a project by file.
 *
 * @param {ReturnType<import("./test-state.js").testState>} state
 * @param {boolean} caseless
 */
export function fileIndex(state, caseless) {
  /** @type {Map<string, object[]>} */
  const byFile = new Map();
  /** @type {Map<string, number>} red cases below a folder, by the folder's key ("" is the project) */
  const below = new Map();
  let astray = 0;
  for (const c of state.red) {
    const key = pathKey(c.file, caseless);
    if (key === null) {
      astray += 1;
      continue;
    }
    if (!byFile.has(key)) byFile.set(key, []);
    byFile.get(key).push(c);
    const parts = key.split("/");
    for (let i = 0; i < parts.length; i += 1) {
      const folder = parts.slice(0, i).join("/");
      below.set(folder, (below.get(folder) ?? 0) + 1);
    }
  }
  // Red that was found before a test file changed is the last thing known about it, not what it does now.
  const outdated = (state.stale ?? 0) > 0;
  return {
    byFile,
    below,
    caseless,
    /** Cases whose path is no path of the project: counted, shown nowhere. */
    astray,
    outdated,
    state: state.state,
    at: state.at,
    stale: state.stale ?? 0,
    /** Red cases the export counted and did not list (its list is cut at a size). */
    omitted: Math.max(0, (state.redTotal ?? 0) - state.red.length),
  };
}

/**
 * What a row of the list says about tests: null for nothing, else how many red cases the file has, or lie below the
 * folder, and whether that is the last known state (`last`) or the current one.
 *
 * @param {ReturnType<typeof fileIndex>} index
 * @param {string} path the row's path, relative to the project
 * @param {boolean} isDir
 * @returns {{ count: number, last: boolean } | null}
 */
export function rowMark(index, path, isDir) {
  const key = pathKey(path, index.caseless);
  if (key === null) return null;
  const count = isDir ? (index.below.get(key) ?? 0) : (index.byFile.get(key)?.length ?? 0);
  return count > 0 ? { count, last: index.outdated } : null;
}

/** The cases of one file, the first `MAX_CASES` of them ready to show, and how many more there are. */
export function casesOf(index, path) {
  const all = index.byFile.get(pathKey(path, index.caseless) ?? "") ?? [];
  const shown = all.slice(0, MAX_CASES).map((c) => ({
    name: cleanMessage(c.name ?? c.id).short || cleanMessage(c.id).short,
    status: RED_STATUSES.includes(c.status) ? c.status : null,
    line: c.line,
    ms: c.ms,
    message: cleanMessage(c.message),
  }));
  return { shown, more: all.length - shown.length };
}

/**
 * Red cases below `folder` that no row of its list leads to: their file was deleted or renamed since the run, or the
 * list leaves it out. `listed` are the paths of the rows.
 *
 * @param {ReturnType<typeof fileIndex>} index
 * @param {string} folder the folder shown ("" for the project)
 * @param {string[]} listed
 * @returns {number}
 */
export function unlisted(index, folder, listed) {
  const here = folder === "" ? "" : pathKey(folder, index.caseless);
  if (here === null) return 0;
  const rows = new Set(listed.map((p) => pathKey(p, index.caseless)));
  const prefix = here === "" ? "" : `${here}/`;
  let count = 0;
  for (const [file, cases] of index.byFile) {
    if (!file.startsWith(prefix)) continue;
    const next = file.slice(prefix.length).split("/", 1)[0];
    if (!rows.has(prefix + next)) count += cases.length;
  }
  return count;
}

/** The folder of the first file with a red case, in the order of the paths: where a reader starts looking. */
export function firstRedFolder(index) {
  const first = [...index.byFile.keys()].sort()[0];
  if (first === undefined) return null;
  return first.split("/").slice(0, -1).join("/");
}
