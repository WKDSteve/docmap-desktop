// GitHub traffic, as the window shows it — the pure half.
//
// The numbers come from `github_stats.nvim`'s digest through the `traffic_*`
// commands (`src-tauri/src/traffic.rs`); nothing here reads a file or talks to
// GitHub. What is here is what can be decided without a window: how a trend is
// written, when a digest counts as stale, how the project list is ordered, and
// which of the seven outcomes gets a line in the sidebar. Kept out of
// `main.js` so each of those is asserted rather than eyeballed.
//
// The rule behind all of it, the same one the plugin states: **absent is not
// zero.** A project with no digest, no GitHub remote, or a repository the
// plugin does not track has *no number*, and every function below keeps that
// distinct from `0`.

import { errorText } from "./errors.js";

/** A digest older than this is said to be old. The plugin fetches daily
    while a Neovim session runs; three days without one means nothing has run
    it, not that the traffic stopped. */
export const STALE_DAYS = 3;

/**
 * Whether an ISO timestamp is older than `days`.
 *
 * `false` for a value that does not parse: not knowing how old something is
 * is not a reason to call it old.
 *
 * @param {string|null|undefined} iso
 * @param {number} [now] epoch milliseconds
 * @param {number} [days]
 */
export function isStale(iso, now = Date.now(), days = STALE_DAYS) {
  const at = typeof iso === "string" ? Date.parse(iso) : NaN;
  if (!Number.isFinite(at)) return false;
  return now - at > days * 86_400_000;
}

/** Whole days between an ISO timestamp and `now`, or `null` if it is unusable. */
export function ageInDays(iso, now = Date.now()) {
  const at = typeof iso === "string" ? Date.parse(iso) : NaN;
  if (!Number.isFinite(at)) return null;
  return Math.max(0, Math.floor((now - at) / 86_400_000));
}

/**
 * A trend as an arrow and a signed percentage.
 *
 * The plugin's `trend` is a percent (`12.5` is +12.5 %) comparing the last 7
 * complete days with the 7 before. `null` (no data in either window) gives an
 * empty result, not "0 %": a flat line and an unknown one are different
 * statements. Under half a percent is called flat, because an arrow that
 * flips on ±0.2 % is noise.
 *
 * @param {number|null|undefined} percent
 * @param {string} [locale]
 * @returns {{ arrow: string, text: string }}
 */
export function trend(percent, locale) {
  if (typeof percent !== "number" || !Number.isFinite(percent)) {
    return { arrow: "", text: "" };
  }
  if (Math.abs(percent) < 0.5) return { arrow: "→", text: "±0 %" };
  const text =
    new Intl.NumberFormat(locale, {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
      signDisplay: "exceptZero",
    }).format(percent) + " %";
  return { arrow: percent > 0 ? "↑" : "↓", text };
}

/**
 * `4 / 55 / 120` — the three windows of one metric, in the reader's number
 * format. Counts are non-negative integers from the wire; anything else is
 * shown as `–` rather than as a number it is not.
 *
 * @param {{ d7: {count:number}, d30: {count:number}, d90: {count:number} }} metric
 * @param {"count"|"uniques"} [field]
 * @param {string} [locale]
 */
export function windows(metric, field = "count", locale) {
  const fmt = new Intl.NumberFormat(locale);
  return ["d7", "d30", "d90"]
    .map((k) => {
      const n = metric && metric[k] && metric[k][field];
      return Number.isFinite(n) && n >= 0 ? fmt.format(n) : "–";
    })
    .join(" / ");
}

/**
 * What the sidebar shows for one outcome, as a key and its variables — or
 * `null` when it shows nothing.
 *
 * `no_remote`, `no_digest` and `disabled` show **nothing**: a project with no
 * GitHub remote is not an error, a machine without the plugin behaves as it
 * did before this existed, and an opted-out project is opted out. The other
 * four say what they are. (`no_digest` is explained where it can be acted on,
 * in Settings.)
 *
 * `message` is the command's error for what is wrong (`apperr.rs`), shown in
 * the window's language through `errorText`.
 *
 * @param {{ status: string, repo?: string|null, message?: object|string|null }} info
 * @returns {{ key: string, vars: Record<string,string> }|null}
 */
function reasonOf(info) {
  return info.message ? errorText(info.message) : "";
}

export function lineFor(info) {
  if (!info) return null;
  switch (info.status) {
    case "ok":
      return { key: "traffic.line", vars: {} };
    case "not_tracked":
      return { key: "traffic.notTracked", vars: { repo: info.repo || "" } };
    case "unreadable":
      return { key: "traffic.unreadable", vars: { reason: reasonOf(info) } };
    case "newer_schema":
      return { key: "traffic.newer", vars: { reason: reasonOf(info) } };
    default:
      return null;
  }
}

/** Whether a list entry carries numbers. Anything else is *unknown*. */
export function hasNumbers(entry) {
  return !!entry && entry.status === "ok" && Number.isFinite(entry.views30);
}

/**
 * Sort comparator for the `traffic` order: most views in the last 30 days
 * first, clones as the tie-break. A project without numbers sorts **after**
 * every project with them — including one with 0 — because "nobody looked"
 * and "we do not know whether anybody looked" are not the same rank.
 * Returns `0` where the caller should fall back to the name.
 *
 * @param {object|undefined} a list entry from `traffic_list`
 * @param {object|undefined} b
 */
export function compareTraffic(a, b) {
  const ha = hasNumbers(a);
  const hb = hasNumbers(b);
  if (ha !== hb) return ha ? -1 : 1;
  if (!ha) return 0;
  if (a.views30 !== b.views30) return b.views30 - a.views30;
  const ca = Number.isFinite(a.clones30) ? a.clones30 : 0;
  const cb = Number.isFinite(b.clones30) ? b.clones30 : 0;
  return cb - ca;
}

/**
 * A link to a repository on GitHub, or `null`.
 *
 * Built from a validated `owner/name` and always `https://github.com/…`, never
 * from anything a file said about itself: a digest's `repo` field is text, and
 * a link is a thing a click follows.
 *
 * @param {string|null|undefined} repo
 */
export function githubUrl(repo) {
  if (typeof repo !== "string") return null;
  const m = /^([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100})$/.exec(repo);
  if (!m || m[2] === "." || m[2] === "..") return null;
  return `https://github.com/${m[1]}/${m[2]}`;
}

// ------------------------------------------------- all projects compared

const DAY_MS = 86_400_000;

/** `YYYY-MM-DD` as a day number, or `null` for anything that is no such day. */
function dayNumber(day) {
  if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const at = Date.parse(day + "T00:00:00Z");
  if (!Number.isFinite(at)) return null;
  // 31 February parses in some engines: it must come back as it went in.
  return new Date(at).toISOString().slice(0, 10) === day ? at / DAY_MS : null;
}

const dayText = (n) => new Date(n * DAY_MS).toISOString().slice(0, 10);

/**
 * The last `days` recorded days. They end with the newest day any project has
 * a value for: GitHub reports a day late, and a range up to yesterday would be
 * incomplete for every project almost always. Never after yesterday, the last
 * complete day in the UTC days GitHub counts in; and yesterday when nothing is
 * known.
 *
 * @param {number} days
 * @param {object[]} [entries] with the `lastDay` of each project
 * @param {number} [now] epoch milliseconds
 * @returns {[string, string]}
 */
export function lastDays(days, entries = [], now = Date.now()) {
  const yesterday = Math.floor(now / DAY_MS) - 1;
  const recorded = entries.map((e) => dayNumber(e.lastDay)).filter((n) => n !== null);
  const end = Math.min(yesterday, recorded.length > 0 ? Math.max(...recorded) : yesterday);
  return [dayText(end - days + 1), dayText(end)];
}

/**
 * The equally long range right before `[from, to]`, or `null` when the two are
 * not days in order.
 *
 * @param {[string, string]} range
 * @returns {[string, string]|null}
 */
export function rangeBefore([from, to]) {
  const a = dayNumber(from);
  const b = dayNumber(to);
  if (a === null || b === null || a > b) return null;
  return [dayText(a - (b - a + 1)), dayText(a - 1)];
}

/**
 * The change from `before` to `now` in percent. `null` where there is nothing
 * to compare: a range that was not recorded in full, or none before.
 */
function change(now, before, metric) {
  if (!now?.complete || !before?.complete) return null;
  const was = before[metric].count;
  return was > 0 ? ((now[metric].count - was) / was) * 100 : null;
}

/**
 * The rows of the comparison, and how many projects have no numbers for the
 * range (no GitHub remote, not tracked, nothing recorded in it): those are
 * counted, never shown as a zero.
 *
 * @param {{ id: string, name: string }[]} projects
 * @param {object[]} entries what `traffic_portfolio` returned
 */
export function portfolioRows(projects, entries) {
  const names = new Map(projects.map((p) => [p.id, p.name]));
  const rows = [];
  let without = 0;
  for (const e of entries) {
    const [now, before] = e.totals;
    if (!now) {
      without += 1;
      continue;
    }
    rows.push({
      id: e.id,
      name: names.get(e.id) ?? e.id,
      views: now.views.count,
      viewsUniques: now.views.uniques,
      viewsChange: change(now, before, "views"),
      clones: now.clones.count,
      clonesUniques: now.clones.uniques,
      clonesChange: change(now, before, "clones"),
      complete: now.complete,
      lastDay: e.lastDay ?? null,
    });
  }
  return { rows, without };
}

/**
 * The rows in the order of one column. A change that is unknown comes last in
 * both directions; equal values stand in the order of the names.
 *
 * @param {object[]} rows
 * @param {string} key a field of a row
 * @param {"ascending"|"descending"} direction
 * @param {string} [locale]
 */
export function sortPortfolio(rows, key, direction, locale) {
  const names = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
  const factor = direction === "ascending" ? 1 : -1;
  return [...rows].sort((a, b) => {
    if (key === "name") return factor * names.compare(a.name, b.name);
    const x = a[key];
    const y = b[key];
    if ((x === null) !== (y === null)) return x === null ? 1 : -1;
    return (x === null ? 0 : factor * (x - y)) || names.compare(a.name, b.name);
  });
}

// ------------------------------------------------------- notifications

/** A day is a peak from this many times the usual views on, … */
const PEAK_FACTOR = 3;
/** … and from this many views on: 4 instead of 1 is not news. */
const PEAK_VIEWS = 20;
/** What is usual is the average of the days before it, at most this many … */
const USUAL_DAYS = 28;
/** … and at least this many, else nothing is known to compare with. */
const USUAL_DAYS_MIN = 14;
/** How far back from the last recorded day a peak is looked for: the app may not have been open yesterday. */
const PEAK_LOOK_BACK = 3;
/** A peak older than this many days is no news any more. */
const PEAK_MAX_AGE = 7;

/**
 * The newest peak in the last recorded days of one project, or `null`.
 *
 * A day inside the recorded span without a value of its own had no views.
 *
 * @param {object} e an entry of `traffic_portfolio`
 * @param {number} [now] epoch milliseconds
 * @returns {{ day: string, views: number, usual: number }|null}
 */
export function peakOf(e, now = Date.now()) {
  const first = dayNumber(e.firstDay);
  const last = dayNumber(e.lastDay);
  if (first === null || last === null) return null;
  const views = new Map(e.recent.map(([day, n]) => [dayNumber(day), n]));
  const today = Math.floor(now / DAY_MS);
  for (let day = last; day > last - PEAK_LOOK_BACK; day -= 1) {
    const from = Math.max(first, day - USUAL_DAYS);
    const n = views.get(day) ?? 0;
    if (day - from < USUAL_DAYS_MIN || today - day > PEAK_MAX_AGE || n < PEAK_VIEWS) continue;
    let sum = 0;
    for (let d = from; d < day; d += 1) sum += views.get(d) ?? 0;
    const usual = sum / (day - from);
    if (n >= PEAK_FACTOR * usual) return { day: dayText(day), views: n, usual };
  }
  return null;
}

/**
 * What is worth a notification and has not been one yet, and what to remember
 * so that it is said once.
 *
 * Old data is said once for all projects: one Neovim session refreshes them
 * together. It is said again only after newer data came and grew old too.
 *
 * @param {object[]} entries what `traffic_portfolio` returned
 * @param {{ peaks?: Record<string,string>, stale?: string|null }} told what was remembered last time
 * @param {number} [now] epoch milliseconds
 */
export function trafficNews(entries, told, now = Date.now()) {
  const before = new Map(Object.entries(told?.peaks ?? {}));
  const seen = [];
  const peaks = [];
  let newest = null;
  for (const e of entries) {
    if (e.status !== "ok") continue;
    const at = Date.parse(e.fetched ?? "");
    if (Number.isFinite(at) && (newest === null || at > Date.parse(newest))) newest = e.fetched;
    const peak = peakOf(e, now);
    // The same repository can be two projects (a second checkout).
    if (!peak || seen.some(([repo]) => repo === e.repo)) continue;
    seen.push([e.repo, peak.day]);
    // Days of this form are in order as text.
    if (!(before.get(e.repo) >= peak.day)) peaks.push({ id: e.id, repo: e.repo, ...peak });
  }
  const old = newest !== null && isStale(newest, now);
  const stale = old && told?.stale !== newest ? { days: ageInDays(newest, now) } : null;
  for (const [repo, day] of seen) if (!(before.get(repo) >= day)) before.set(repo, day);
  return {
    peaks,
    stale,
    told: { peaks: Object.fromEntries(before), stale: old ? newest : null },
  };
}
