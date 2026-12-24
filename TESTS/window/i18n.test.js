import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { t, setLocale, locale, initialLocale, keys, keysOf, LOCALES, createI18n } from "../../src/lib/i18n.js";
import { CATALOGS } from "../../src/lib/i18n-catalogs.js";
import { render } from "../../tools/gen-i18n.mjs";

// Three of the tests below read `main.js` and assert on its shape rather than
// on its behaviour, and a checkout with `core.autocrlf` on hands them CRLF.
// A pattern written with a bare newline then matches nothing at all: the
// `indexOf("\n}\n")` further down returns -1, the slice comes back two
// characters long, and the test reports on the line endings of the machine it
// ran on rather than on the code — passing in CI and failing on Windows for a
// function that was never wrong. Normalising once, here, is what makes these
// assertions mean the same thing on every platform.
function readSource(path) {
  return readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
}

test("a shipped locale is complete, or it should not be in the picker", () => {
  // I18N.md's own bar: a locale at 60 % that looks finished is the silent-
  // degradation failure one level up. This is the gate that keeps a
  // half-translated language out of the list rather than letting it render
  // as patchy English.
  const source = keys();
  for (const { code } of LOCALES) {
    const missing = source.filter((k) => !keysOf(code).includes(k));
    assert.deepEqual(missing, [], `${code} is missing: ${missing.join(", ")}`);
  }
});

test("no locale defines a key the source does not have", () => {
  // The other direction: a key nobody reads is a translation someone wrote
  // for a string that no longer exists.
  const source = keys();
  for (const { code } of LOCALES) {
    const orphaned = keysOf(code).filter((k) => !source.includes(k));
    assert.deepEqual(orphaned, [], `${code} has orphaned keys: ${orphaned.join(", ")}`);
  }
});

test("a locale's placeholders match English, or a sentence loses a fact", () => {
  // The failure a copy rewrite introduces and key parity cannot see:
  // `{dir}`, `{name}` and `{sessions}` are substituted by the caller, so
  // dropping one while rephrasing quietly removes the fact it carried, and
  // inventing one shows the reader a literal `{dir}`. Both look like ordinary
  // prose in a diff.
  //
  // Every form of a plural is compared on its own: `one` may leave `{count}` out ("vor einer Stunde"), nothing else.
  const placeholders = (s) => [...new Set(s.match(/\{[A-Za-z0-9_]+\}/g) || [])].sort();
  const forms = (entry) => (typeof entry === "string" ? { other: entry } : entry);
  for (const { code } of LOCALES) {
    for (const [key, entry] of Object.entries(CATALOGS[code].messages)) {
      const english = placeholders(forms(CATALOGS.en.messages[key]).other);
      for (const [form, text] of Object.entries(forms(entry))) {
        const mine = placeholders(text);
        const want = form === "other" || mine.includes("{count}") ? english : english.filter((p) => p !== "{count}");
        assert.deepEqual(mine, want, `${code} ${key} (${form}): placeholders differ from English`);
      }
    }
  }
});

test("a missing key falls back to English rather than to a blank", () => {
  setLocale("de");
  // Simulated by asking for a key no catalog has: the fallback chain must
  // end in something readable, never in an empty string that silently
  // removes a label.
  assert.equal(t("nope.not.a.key"), "‹missing:nope.not.a.key›");
  assert.equal(t("sidebar.add"), "Projekt hinzufügen…");
  setLocale("en");
});

test("debug mode marks fallbacks so an unfinished locale is countable", () => {
  setLocale("de", { debug: true });
  assert.match(t("nope.not.a.key"), /missing:nope\.not\.a\.key/);
  setLocale("en", { debug: false });
});

test("an unknown locale falls back to English rather than breaking", () => {
  assert.equal(setLocale("kl"), "en");
  assert.equal(locale(), "en");
});

test("the initial locale prefers a saved choice, then the OS, then English", () => {
  assert.equal(initialLocale("de", "en-US"), "de", "a saved choice wins");
  assert.equal(initialLocale(null, "de-AT"), "de", "the region is ignored, the language is not");
  assert.equal(initialLocale(null, "fr-FR"), "en", "an unsupported OS language falls back");
  assert.equal(initialLocale("zz", "de-DE"), "de", "a saved locale that no longer exists is ignored");
  assert.equal(initialLocale(null, null), "en");
});

test("locale names are endonyms", () => {
  // A reader looking for their own language recognises it spelled its own
  // way. "German" in an English list is a label about them, not theirs.
  assert.deepEqual(
    LOCALES.map((l) => l.label),
    ["English", "Deutsch"]
  );
});

test("the German catalog does not leave English behind in a translated string", () => {
  setLocale("de");
  // A cheap smoke test for copy-paste: these three would be the obvious
  // casualties of translating by pasting the English and editing the front.
  for (const key of ["sidebar.generate", "add.tab.folder", "repos.failed"]) {
    assert.notEqual(t(key), setLocaleAndGet("en", key), `${key} was not translated`);
  }
  setLocale("en");
});

function setLocaleAndGet(code, key) {
  const before = locale();
  setLocale(code);
  const value = t(key);
  setLocale(before);
  return value;
}

// ---------------------------------------------------------------------
// The placeholders, guarded structurally rather than one string at a time.
//
// `showPlaceholder` writes the view area's heading and body. It was called
// from eight places with English literals, so a German window showed a
// translated sentence under an untranslated heading -- the failure is not
// that one string was missed but that the call site was allowed to carry a
// literal at all. Asserting the eight *current* strings are translated
// would pass again the moment a ninth call site is added, which is the one
// case worth catching.
// ---------------------------------------------------------------------
test("no showPlaceholder call passes a literal instead of a catalog key", () => {
  const src = readSource("../../src/main.js");
  // `showTaskPlaceholder` is the same call with the map brought to the front.
  const calls = [...src.matchAll(/(?:showPlaceholder|showTaskPlaceholder)\(\s*([^,]+),/g)]
    // The definitions themselves, whose parameter is named `title`.
    .filter((m) => !/^title\b/.test(m[1].trim()));
  assert.ok(calls.length >= 7, `expected the placeholder call sites, found ${calls.length}`);
  for (const m of calls) {
    const first = m[1].trim();
    assert.ok(
      first.startsWith("t("),
      `showPlaceholder was given the literal ${first} — placeholder titles belong in the catalog`
    );
  }
});

test("every placeholder key exists in both shipped locales", () => {
  const src = readSource("../../src/main.js");
  const used = new Set([...src.matchAll(/t\("(ph\.[a-z.]+)"\)/g)].map((m) => m[1]));
  assert.ok(used.size >= 8, `expected the placeholder keys, found ${used.size}`);
  for (const key of used) {
    for (const code of ["en", "de"]) {
      const value = setLocaleAndGet(code, key);
      assert.ok(value && value !== key, `${key} is missing from ${code}`);
    }
  }
  // And the two locales must actually differ, or the German catalog is
  // carrying the English string under a German key.
  for (const key of used) {
    assert.notEqual(
      setLocaleAndGet("de", key),
      setLocaleAndGet("en", key),
      `${key} was not translated`
    );
  }
});

// The same guard as the placeholders, over the other function that writes
// prose into the window. `contextNote` is the note shown over a panel
// this app's engine cannot fill, and it was built as English literals --
// invisible to the `data-i18n` walk, so no amount of translating the markup
// would ever have reached it. Asserting the shape rather than the strings,
// for the reason the placeholder guard gives.
test("contextNote returns catalog keys, never prose", () => {
  const src = readSource("../../src/lib/context-note.js");
  const returns = [...src.matchAll(/return\s+([^;]+);/g)].map((m) => m[1].trim()).filter((r) => r !== "null");
  assert.ok(returns.length >= 3, `expected the note branches, found ${returns.length}`);
  for (const r of returns) {
    // `{ key: "note.x" }`, or the key of the engine's own reason (`tel.key`) with its values
    assert.ok(
      /^\{ key: "note\.[a-z.]+"/.test(r) || r.startsWith("{ key: tel.key"),
      `contextNote returns ${r} -- a note shown to a reader belongs in the catalog`
    );
  }
});

test("both context notes are translated, not copied", () => {
  for (const key of ["note.telemetry", "note.types"]) {
    for (const code of ["en", "de"]) {
      const value = setLocaleAndGet(code, key);
      assert.ok(value && value !== key, `${key} is missing from ${code}`);
    }
    assert.notEqual(
      setLocaleAndGet("de", key),
      setLocaleAndGet("en", key),
      `${key} was not translated`
    );
  }
});

// The requalification §7 asked for: the telemetry note used to end "nothing
// here can generate it", and start/stop made that false. Asserted as the
// claim rather than as the wording -- the note must not say the app can do
// nothing, because it can switch collection on.
test("the telemetry note does not claim this window can do nothing", () => {
  for (const code of ["en", "de"]) {
    const note = setLocaleAndGet(code, "note.telemetry");
    assert.doesNotMatch(note, /nothing here can generate it/i, `${code} still overstates`);
    assert.match(note, /Settings|Einstellungen/, `${code} should point at where it is switched on`);
  }
});

const catalogFiles = LOCALES.map(({ code }) => [code, readSource(`../../i18n/${code}.json`)]);

test("no catalog names a key twice, and its keys are sorted", () => {
  // JSON.parse keeps the later of two equal keys and drops the earlier one without a word, so this reads the lines.
  for (const [code, text] of catalogFiles) {
    const names = [...text.matchAll(/^ {4}"([^"]+)":/gm)].map((m) => m[1]);
    assert.equal(names.length, new Set(names).size, `${code}.json names a key twice`);
    assert.equal(names.length, keysOf(code).length, `${code}.json: one message per line`);
    assert.deepEqual(names, [...names].sort(), `${code}.json is not sorted`);
  }
});

test("the module the window imports is what the catalogs give", () => {
  assert.ok(readSource("../../src/lib/i18n-catalogs.js") === render(), "run: node tools/gen-i18n.mjs");
});

test("a catalog has the shape of docmap.nvim's contract, and stays out of its namespaces", () => {
  const theirs = /^(finding|report|check|editor|health|cli|page)\./;
  for (const [code, text] of catalogFiles) {
    const c = JSON.parse(text);
    assert.equal(c.locale, code);
    assert.equal(c.tier, code === "en" ? "source" : "maintained");
    for (const [key, entry] of Object.entries(c.messages)) {
      assert.match(key, /^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)+$/);
      assert.doesNotMatch(key, theirs, `${key} is in a namespace of docmap.nvim`);
      if (typeof entry === "string") assert.notEqual(entry, "", key);
      else {
        assert.equal(typeof entry.other, "string", `${code} ${key} has no form "other"`);
        for (const form of Object.keys(entry)) assert.match(form, /^(zero|one|two|few|many|other)$/);
      }
    }
  }
});

test("a text with plural forms is asked for with a number called count", () => {
  // Without it the text says "{count}" to the reader, and no other test sees that.
  const calls = readSource("../../src/main.js") + readSource("../../src/lib/engine-log.js");
  const plurals = keys().filter((k) => typeof CATALOGS.en.messages[k] === "object");
  assert.ok(plurals.length >= 10);
  for (const key of plurals) {
    const at = [...calls.matchAll(new RegExp(`t\\("${key.replaceAll(".", "\\.")}"(.{0,12})`, "g"))];
    assert.ok(at.length > 0, `${key} is not asked for`);
    for (const m of at) assert.match(m[1], /^, \{ count: /, `${key} is asked for without count`);
  }
});

test("the golden cases of docmap.nvim read the same here", () => {
  // `i18n-cases.json` is a copy of TESTS/fixtures/i18n/cases.json there: a change of meaning starts there.
  const golden = JSON.parse(readSource("../fixtures/i18n-cases.json"));
  const catalogs = Object.fromEntries(Object.entries(golden.catalogs).map(([k, messages]) => [k, { messages }]));
  const rt = createI18n(catalogs);
  for (const c of golden.normalize) assert.equal(rt.normalize(c.tag), c.want, `normalize ${c.tag}`);
  for (const c of golden.resolve) assert.equal(rt.resolve(c.candidates), c.want, `resolve ${c.candidates}`);
  for (const c of golden.plural) assert.equal(rt.pluralCategory(c.locale, c.n), c.want, `plural ${c.locale} ${c.n}`);
  for (const c of golden.t) {
    rt.setLocale(c.active ?? "en", { debug: c.debug === true });
    assert.equal(rt.t(c.key, c.params, c.locale), c.want, JSON.stringify(c));
  }
});
