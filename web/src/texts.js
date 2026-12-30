// The words of the web variant's own parts (the strip under the menu bar), in the languages of the window. What a
// command fails with is said by the page (src/lib/errors.js), so those sentences are in its catalog (i18n/en.json,
// the keys `web.*`); what only the shell of the web variant shows is here.

const TEXTS = {
  en: {
    'strip.label': 'Web variant',
    'strip.summary': 'read only, maps are kept in memory',
    'strip.more': 'What is different here',
    'strip.details':
      'This page runs in the browser, without a program behind it. It reads the folders you pick and writes nothing into them: ' +
      'a map you generate lives in this tab until you close it; a map that already lies in the folder is shown as it is. ' +
      'Not part of it: the git history (History, checklist status), telemetry and loaded modules of a Neovim session, ' +
      'rule runs with an agent, statistics, opening a file in an editor, clone from a URL, GitHub lists and traffic, ' +
      'the documentation links, and exporting a diagram.',
    'strip.parser':
      'A map generated here has facts per function (functions, calls, complexity) for {languages}: the page carries the ' +
      'parsers of these languages. For any other language it has the modules and their requires.',
    'strip.parser.none':
      'A map generated here has no facts per function (functions, calls, complexity): the parser did not start. ' +
      'A map that lies in the folder has them.',
    'parser.failed': 'The parser did not start for every language',
    'access.one': '1 folder waits for your permission: the browser asks again after it was restarted.',
    'access.many': '{n} folders wait for your permission: the browser asks again after it was restarted.',
    'access.allow': 'Allow access',
    'access.gone': 'not found any more: {names}',
    'skipped.one': '1 file of {name} was left out (too large, unreadable or an unusable name).',
    'skipped.many': '{n} files of {name} were left out (too large, unreadable or an unusable name).',
    'picker.missing':
      'This browser cannot open a folder: the page needs the File System Access API (Chrome or Edge) or a folder field.',
    'folder.input':
      'This browser has no folder picker: a folder is read once, as it is when you choose it, and the project list is ' +
      'gone after a reload. Choose the same folder again to see changes.',
    'menu.unavailable': 'Not part of the web variant',
    'start.failed': 'The engine did not start',
  },
  de: {
    'strip.label': 'Web-Variante',
    'strip.summary': 'nur lesend, Karten bleiben im Speicher',
    'strip.more': 'Was hier anders ist',
    'strip.details':
      'Diese Seite läuft im Browser, ohne ein Programm dahinter. Sie liest die Ordner, die du wählst, und schreibt nichts hinein: ' +
      'Eine erzeugte Karte lebt in diesem Tab, bis du ihn schließt; eine Karte, die schon im Ordner liegt, wird gezeigt, wie sie ist. ' +
      'Nicht dabei: der Git-Verlauf (History, Status der Checkliste), Telemetrie und geladene Module einer Neovim-Sitzung, ' +
      'Regel-Läufe mit einem Agenten, die Statistik, das Öffnen einer Datei im Editor, Klonen von einer URL, GitHub-Listen und Traffic, ' +
      'die Links zur Dokumentation und der Export eines Diagramms.',
    'strip.parser':
      'Eine hier erzeugte Karte hat Angaben je Funktion (Funktionen, Aufrufe, Komplexität) für {languages}: Die Parser ' +
      'dieser Sprachen bringt die Seite mit. Für jede andere Sprache hat sie die Module und ihre Requires.',
    'strip.parser.none':
      'Eine hier erzeugte Karte hat keine Angaben je Funktion (Funktionen, Aufrufe, Komplexität): Der Parser ist nicht ' +
      'gestartet. Eine Karte, die im Ordner liegt, hat sie.',
    'parser.failed': 'Der Parser ist nicht für jede Sprache gestartet',
    'access.one': '1 Ordner wartet auf deine Erlaubnis: Der Browser fragt nach seinem Neustart wieder.',
    'access.many': '{n} Ordner warten auf deine Erlaubnis: Der Browser fragt nach seinem Neustart wieder.',
    'access.allow': 'Zugriff erlauben',
    'access.gone': 'nicht mehr gefunden: {names}',
    'skipped.one': '1 Datei von {name} wurde ausgelassen (zu groß, nicht lesbar oder ein unbrauchbarer Name).',
    'skipped.many': '{n} Dateien von {name} wurden ausgelassen (zu groß, nicht lesbar oder ein unbrauchbarer Name).',
    'picker.missing':
      'Dieser Browser kann keinen Ordner öffnen: Die Seite braucht die File System Access API (Chrome oder Edge) oder ' +
      'ein Ordner-Feld.',
    'folder.input':
      'Dieser Browser hat keinen Ordner-Dialog: Ein Ordner wird einmal gelesen, so wie er beim Wählen ist, und die ' +
      'Projektliste ist nach dem Neuladen weg. Wähle denselben Ordner erneut, um Änderungen zu sehen.',
    'menu.unavailable': 'Nicht Teil der Web-Variante',
    'start.failed': 'Die Engine ist nicht gestartet',
  },
};

/** How a language is written; the grammar's own name stands for one that is not here. */
const LANGUAGE_NAMES = /** @type {Record<string, string>} */ ({ lua: 'Lua', javascript: 'JavaScript', typescript: 'TypeScript', tsx: 'TSX' });

/** The names of grammars as a list in a sentence. @param {string[]} grammars @param {string} locale */
export const languageNames = (grammars, locale) =>
  new Intl.ListFormat(locale, { type: 'conjunction' }).format(grammars.map((g) => LANGUAGE_NAMES[g] ?? g));

/** The languages this file has. */
export const LOCALES = Object.keys(TEXTS);

/**
 * @param {string} locale
 * @param {keyof typeof TEXTS['en']} key
 * @param {Record<string, string | number>} [vars]
 */
export function text(locale, key, vars = {}) {
  const table = /** @type {Record<string, Record<string, string>>} */ (TEXTS)[locale] ?? TEXTS.en;
  const template = table[key] ?? TEXTS.en[key] ?? key;
  return template.replace(/\{([a-z]+)\}/g, (whole, name) => (name in vars ? String(vars[name]) : whole));
}

/** Every key, for the test that holds the two languages to the same set. */
export const keysOf = (/** @type {string} */ locale) => Object.keys(/** @type {any} */ (TEXTS)[locale] ?? {});
