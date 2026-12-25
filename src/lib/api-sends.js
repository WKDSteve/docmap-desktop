// The sends runtime-analysis.nvim recorded for a project, per endpoint, as the table in Statistics shows them. The
// answer comes from the engine (`api_traffic`, the route `traffic`); `src-tauri/src/api_traffic.rs` rebuilds it and
// takes the secrets out of an address. This reads it once more as what it is, text of another program: an address is
// cut again, a number that is none is unknown, and only a limited number of rows is shown.
//
// Not the GitHub traffic of a repository (lib/traffic.js).

/** Endpoints shown; the rest is a number. */
export const MAX_SHOWN = 100;
/** Characters of an endpoint and of a shape. */
export const MAX_ENDPOINT = 300;
export const MAX_SHAPE = 200;

const CONTROLS = new RegExp(
  `[${String.fromCharCode(0)}-${String.fromCharCode(31)}${String.fromCharCode(127)}-${String.fromCharCode(159)}` +
    `${String.fromCharCode(0x200b)}-${String.fromCharCode(0x200f)}${String.fromCharCode(0x202a)}-${String.fromCharCode(0x202e)}` +
    `${String.fromCharCode(0x2066)}-${String.fromCharCode(0x2069)}${String.fromCharCode(0xfeff)}]`,
  "g"
);

const plain = (text, max) => [...String(text).replace(CONTROLS, "")].slice(0, max).join("").trim();

/** What stands where a whole address had to be withheld. */
export const WITHHELD = "[address withheld]";

/**
 * An endpoint as it may be shown, copied or put into a tooltip: without the query, the fragment and what stands
 * before an `@` in the host part. An address whose login cannot be cut out safely is withheld whole.
 *
 * @param {unknown} raw
 * @returns {string}
 */
export function shownEndpoint(raw) {
  if (typeof raw !== "string") return "";
  const address = raw.split(/[?#]/, 1)[0];
  const at = address.indexOf("://");
  const scheme = at < 0 ? "" : address.slice(0, at + 3);
  const rest = at < 0 ? address : address.slice(at + 3);
  const slash = rest.indexOf("/");
  const path = slash < 0 ? "" : rest.slice(slash);
  const host = (slash < 0 ? rest : rest.slice(0, slash)).split("@").pop();
  // `name:word` where a port would stand: a login whose password holds a `/`, the `@` then lies in the "path".
  const colon = host.lastIndexOf(":");
  if (colon >= 0 && !host.startsWith("[") && !/^\d*$/.test(host.slice(colon + 1))) return scheme + WITHHELD;
  return plain(scheme + host + path, MAX_ENDPOINT);
}

const count = (v) => (Number.isFinite(v) && v >= 0 ? Math.floor(v) : null);
const duration = (v) => (Number.isFinite(v) && v >= 0 ? v : null);

/** The reasons the table can give for being empty; anything else is `other`. */
const REASONS = new Set(["no-data", "no-sends", "unreadable"]);

/**
 * The answer of `api_traffic` as the table's rows.
 *
 * @param {unknown} answer
 * @returns {{ rows: object[], more: number, reason: null | "no-data" | "no-sends" | "unreadable" | "other" }}
 */
export function sendsModel(answer) {
  const none = (reason) => ({ rows: [], more: 0, reason });
  if (!answer || typeof answer !== "object") return none("other");
  if (answer.available !== true) return none(REASONS.has(answer.reason) ? answer.reason : "other");
  if (!Array.isArray(answer.rows)) return none("other");
  const rows = answer.rows
    .filter((r) => r && typeof r.endpoint === "string")
    .map((r) => {
      const errors = count(r.errors);
      const failed = count(r.failed);
      return {
        method: plain(typeof r.method === "string" ? r.method : "", 16).toUpperCase(),
        endpoint: shownEndpoint(r.endpoint),
        sends: count(r.sends),
        // Answers with an error status and sends that got no answer: both are sends that did not work.
        notOk: errors === null && failed === null ? null : (errors ?? 0) + (failed ?? 0),
        medianMs: duration(r.median_ms),
        maxMs: duration(r.max_ms),
        lastStatus: count(r.last_status),
        lastBytes: count(r.last_bytes),
        shape: typeof r.shape === "string" ? plain(r.shape, MAX_SHAPE) || null : null,
      };
    });
  if (rows.length === 0) return none("no-sends");
  return { rows, more: count(answer.more) ?? 0, reason: null };
}

/** The columns one can sort by, and whether the first press sorts upward. */
export const SORTABLE = {
  method: "ascending",
  endpoint: "ascending",
  sends: "descending",
  notOk: "descending",
  medianMs: "descending",
  maxMs: "descending",
  lastStatus: "descending",
  lastBytes: "descending",
};

/**
 * The rows in the order of one column. An unknown value comes last in either direction: it is not the smallest.
 * Equal values keep the order of endpoint and method, so the table does not jump.
 */
export function sortSends(rows, key, direction, locale) {
  const text = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
  const sign = direction === "descending" ? -1 : 1;
  const byName = (a, b) => text.compare(a.endpoint, b.endpoint) || text.compare(a.method, b.method);
  return [...rows].sort((a, b) => {
    const x = a[key];
    const y = b[key];
    if (x === null || y === null) return x === y ? byName(a, b) : x === null ? 1 : -1;
    const order = typeof x === "string" ? text.compare(x, y) : x - y;
    return order * sign || byName(a, b);
  });
}

/** The rows shown of a sorted list, and how many endpoints there are beyond them (`more`: cut before the window). */
export function shownSends(sorted, more) {
  const rows = sorted.slice(0, MAX_SHOWN);
  return { rows, hidden: sorted.length - rows.length + more };
}

/** A size in bytes as a short text: `512 B`, `1.4 kB`, `3.2 MB`. */
export function bytesText(bytes, locale) {
  if (bytes === null) return null;
  const units = ["B", "kB", "MB", "GB"];
  let n = bytes;
  let unit = 0;
  while (n >= 1000 && unit < units.length - 1) {
    n /= 1000;
    unit += 1;
  }
  const digits = unit === 0 || n >= 100 ? 0 : 1;
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(n)} ${units[unit]}`;
}

/** A duration as a short text: `12 ms`, `1.5 s`. */
export function durationText(ms, locale) {
  if (ms === null) return null;
  if (ms < 1000) return `${new Intl.NumberFormat(locale, { maximumFractionDigits: ms < 10 ? 1 : 0 }).format(ms)} ms`;
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(ms / 1000)} s`;
}
