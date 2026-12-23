// The app's own interface language.
//
// This is `docmap.nvim/docs/ROADMAP/IDEAS/I18N.md`'s phase I18N-4,
// and only that phase: **the app's chrome, not the generated page.** The
// page is a different artifact with a different lifetime — roughly 85 % of
// that plan's total work — and translating it here would mean two catalogs
// for one product.
//
// Four rules from that plan, applied:
//
//   1. **The interface is translated; the subject never is.** Project names,
//      paths, language names, repository descriptions, `gh`'s own error text
//      and the engine's report are the user's content and stay verbatim in
//      every locale.
//   2. **A missing key falls back to English and says so.** `?i18n=debug`
//      marks fallbacks visibly, so a half-finished locale is measurable
//      rather than merely embarrassing. A key no catalog has reads
//      `‹missing:the.key›`: never a blank, never the bare key.
//   3. **Locale names are endonyms.** `Deutsch`, not `German`.
//   4. **No case transforms on catalog output.** A CSS `text-transform` on a
//      translated label is the Turkish dotless-ı bug waiting to happen, so
//      the labels that used to rely on one carry their own casing.
//
// German is here because the author is a native speaker and can tell when it
// is wrong — the plan's bar for shipping a locale unmarked. Anything else
// needs someone who can do the same.
//
// The catalogs and this runtime follow the contract of docmap.nvim
// (`docs/i18n.md` there): one JSON file per language in `/i18n/`, named
// placeholders, a table of plural forms chosen by `count`. The golden cases of
// that repository are run here too (`i18n.test.js`). The namespaces
// `finding.`, `check.`, `report.`, `cli.`, `editor.`, `health.` and `page.`
// are the engine's and the page's; no key of this window begins with one.
//
// The JSON files are what is edited; the window imports `i18n-catalogs.js`,
// which `node tools/gen-i18n.mjs` writes from them, because not every web view
// this app runs in can import JSON. They live outside `src/` because all of
// `src/` ships with the app. A test fails while the two differ.

import { CATALOGS } from "./i18n-catalogs.js";

const own = (table, key) => Object.prototype.hasOwnProperty.call(table, key);

/** The languages whose rule is "`one` for the number 1, else `other`"; any other has `other` alone, as in docmap.nvim. */
const ONE_OTHER = new Set(["en", "de", "nl", "sv", "it", "es"]);

/**
 * `{name}` filled from `params`, in one pass: a value is the subject and is
 * never itself read for placeholders, so a path containing `{x}` stays as it
 * is. A placeholder with no value stays visible rather than turning blank.
 */
export function fillParams(template, params) {
  const values = params && typeof params === "object" ? params : {};
  return String(template).replace(/\{([A-Za-z0-9_]+)\}/g, (whole, name) =>
    own(values, name) && values[name] !== undefined && values[name] !== null ? String(values[name]) : whole
  );
}

/**
 * The runtime over `catalogs` (locale code -> the content of its file), with English as the source.
 *
 * @param {Record<string, { messages: Record<string, string | Record<string, string>> }>} catalogs
 */
export function createI18n(catalogs) {
  const source = "en";
  let active = source;
  let debug = false;
  const shipped = (code) => typeof code === "string" && own(catalogs, code);

  /** The shipped locale a tag means (`de-AT`, `de_DE.UTF-8`): the exact region, else the language, else `null`. */
  function normalize(tag) {
    if (typeof tag !== "string") return null;
    const bare = tag.replace(/[.@].*$/, "").replace(/_/g, "-");
    const m = /^([A-Za-z]{2,3})(-.*)?$/.exec(bare);
    if (!m) return null;
    const lang = m[1].toLowerCase();
    const region = /^-([A-Za-z]{2})(?:-|$)/.exec(m[2] ?? "");
    const exact = region && `${lang}-${region[1].toUpperCase()}`;
    if (exact && shipped(exact)) return exact;
    return shipped(lang) ? lang : null;
  }

  /** The first tag that names a shipped locale, else English. */
  function resolve(tags) {
    for (const tag of tags) {
      const code = normalize(tag);
      if (code) return code;
    }
    return source;
  }

  function pluralCategory(code, n) {
    return ONE_OTHER.has(/^[A-Za-z]*/.exec(String(code))[0]) && n === 1 ? "one" : "other";
  }

  function template(code, key, params) {
    const messages = catalogs[code]?.messages;
    if (!messages || !own(messages, key)) return null;
    const entry = messages[key];
    if (typeof entry === "string") return entry;
    const form = entry[pluralCategory(code, params?.count)] ?? entry.other;
    return typeof form === "string" ? form : null;
  }

  return {
    normalize,
    resolve,
    pluralCategory,
    locale: () => active,
    setLocale(tag, options) {
      active = normalize(tag) ?? source;
      if (typeof options?.debug === "boolean") debug = options.debug;
      return active;
    },
    /** The text of `key`: the active locale, then English, then a marker. */
    t(key, params, tag) {
      const code = tag ? (normalize(tag) ?? source) : active;
      const here = template(code, key, params);
      if (here !== null) return fillParams(here, params);
      const english = code === source ? null : template(source, key, params);
      if (english !== null) return (debug ? "‹en› " : "") + fillParams(english, params);
      return `‹missing:${key}›`;
    },
  };
}

const runtime = createI18n(CATALOGS);

/** Locale names in their own language — never translated into the current one. */
export const LOCALES = Object.values(CATALOGS).map((c) => ({ code: c.locale, label: c.name }));

/** The locale to start in: a saved choice, else the OS, else English. */
export function initialLocale(saved, navigatorLanguage) {
  return runtime.resolve([saved, navigatorLanguage]);
}

/** Speak `code` from now on (English where nothing answers to it); `{ debug }` marks what falls back to English. */
export function setLocale(code, options) {
  return runtime.setLocale(code, options);
}

export function locale() {
  return runtime.locale();
}

/**
 * One text, with `params` for its `{name}` placeholders. A text that depends on a number has a form for exactly one
 * and one for the rest, chosen by the parameter `count` (a number, not a string): `9 module(s)` is read as a number
 * with a unit, and wrong the moment the text is a sentence, where German needs the dative as well (`vor einer
 * Stunde`, `vor 2 Stunden`).
 */
export function t(key, params) {
  return runtime.t(key, params);
}

/** Every key the source catalog defines — what a completeness check counts. */
export function keys() {
  return keysOf("en");
}

/**
 * Whether the source catalog knows `key` at all. `t` cannot say: it answers an
 * unknown key with a marker, so a caller that has a better fallback of its own
 * (an error's English sentence) asks here first.
 */
export function has(key) {
  return own(CATALOGS.en.messages, key);
}

/** A locale's own keys, for the same check. */
export function keysOf(code) {
  return Object.keys(CATALOGS[code]?.messages ?? {});
}
