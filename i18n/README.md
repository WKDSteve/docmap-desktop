# The catalogs of the window

One file per language, in the form of docmap.nvim's `docs/i18n.md`; `en.json` is the source. After a change run
`node tools/gen-i18n.mjs`: it writes `src/lib/i18n-catalogs.js`, which the window imports.

What a wording has to keep in mind stands here, because JSON has no comments. A note belongs to the key it names, and mostly to the
keys after it as well.

## sort.name
The menu bar. Keys are the item ids `src-tauri/src/menu.rs` builds
with, joined by string — `menu_labels_spec` asserts the two lists
match, because nothing else would notice an id renamed on one side.
Ellipses mean the same thing here as on the buttons: this opens
something rather than doing something.

## sort.generated
Named for the question rather than the field, the same way "stale"
became "Needs regenerating": nobody sorts by a timestamp, they sort
by "which have I left alone the longest".

## sort.traffic
Named for the question, like the two above: "which of my projects is
anyone looking at". A project with no number sorts after every project
that has one — zero included.

## menu.view.theme.system
Three states: "system" is a choice, not the absence of one.

## menu.view.language
The submenu title is translated; the languages inside it are
endonyms and are never sent through the catalog.

## note.telemetry
The notes shown over a panel the engine here cannot fill. Catalogued
2026-08-19 with the placeholders, for the same reason and by the same
test: they were built as English literals inside `contextNoteFor`,
where nothing walking `data-i18n` attributes would ever find them.

## tests.partial
"Partly", not "green": the result is green, but it covers a selection or files that have changed since. The
line must never read as a pass.

## traffic.line
GitHub traffic. Read from the small digest github_stats.nvim writes;
this app never talks to GitHub and never sees a token. "Uniques" is
the sum of the daily uniques, so it is never called visitors.
Three lines (the element is `white-space: pre-line`): a sidebar is narrow, and a
number split from its noun by a wrap reads as a different number.

## traffic.detail.paths
Never "views": GitHub's own popular-content endpoint returns at most
ten entries, and naming the ranking after a number it did not promise
beyond would overclaim what this list is.

## ph.none.title
The view-area placeholders. Catalogued as a set rather than one at a
time: `showPlaceholder` was called from eight places with English
literals, so a German window showed a translated sentence under an
untranslated heading. Half the set would have kept exactly that.

## menu.file.remove
Worded so the distinction cannot be missed: this removes the entry,
never the repository.

## menu.project.generate_stale
Named by what it acts on rather than by "all": the point is that it
skips the ones that are already current.

## verify.running
The staleness mark compares modification times; this runs the analysis
and compares the output. Worded as the difference, because a reader
who has both needs to know which one just answered them.

## grammars.diag.dir
The diagnosis behind "no grammar for …". Four sentences rather than
one with holes in it: "the directory holds other things", "it holds
nothing", "it is gone" and "there is none" each have a different next
step, and a single string with an optional clause would blur them.
`{example}` is a grammar name the engine actually asked for, so the
file name in the sentence is one that would work rather than an
invented illustration.

## err.project.unknown
What a command failed with (`src-tauri/src/apperr.rs`). The English
sentences are `apperr::ENGLISH`, character for character, and
`errors.test.js` holds the two lists together both ways. No trailing
period: the window may append the untranslated detail after ` — `.
`{path}`, `{program}` and the rest are the subject, never translated.

## error.unknown
A rejection that carries no key at all, which `errorText` says rather
than showing a blank or `[object Object]`.

## web.unavailable
What only the web variant (web/) fails with: there is no program behind that page. The keys are not `err.*`:
those are the app's own (src-tauri/src/apperr.rs), and errors.test.js holds the two lists to each other.
