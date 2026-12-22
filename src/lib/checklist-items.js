// The items of a project's checklist as something an agent run can be asked
// about, without a DOM: which ones are offered, what a row says, and how an
// item is named where a rule would show its id.
//
// The engine decides what is stale, which items can be asked about and why one
// cannot (`checklist/items`); the run, its check of every quote and the
// decision about a proposal are the ones of the manual rules. Fixed here is
// the wording that must not drift: a model's answer is never "verified", also
// after a person accepted it, and a stale item under an answer stays stale.

import { list } from "./rules.js";

/** The ids the engine gives checklist items: no rule of a ruleset has one. */
const ITEM_ID = /^CHECKLIST-[0-9a-f]{12}$/;

/** Whether a rule id of a run names a checklist item. */
export function isItemId(id) {
  return typeof id === "string" && ITEM_ID.test(id);
}

/** The last part of a path. */
function baseName(path) {
  return String(path ?? "").split(/[\\/]/).pop() ?? "";
}

/** Where an item stands, short enough for the place of a rule's id: `CHECKLIST.md:12`. */
export function itemPlace(item) {
  return `${baseName(item.file)}:${item.line}`;
}

/**
 * What an id is called in front of a person: an item's place where the item is
 * known, else the id itself (a rule's, or an item that is gone).
 *
 * @param {string} id
 * @param {object|null} answer  `checklist_items`
 */
export function askedName(id, answer) {
  const item = isItemId(id) ? itemOf(id, answer) : null;
  return item ? itemPlace(item) : id;
}

/** The item with this id, or `null`. */
export function itemOf(id, answer) {
  return list(answer?.items).find((i) => i?.id === id) ?? null;
}

/**
 * The stale items, in the order of the checklist: what the list shows. An item
 * that cannot be asked about is in it with its reason, not left out.
 */
export function staleItems(answer) {
  return list(answer?.items).filter((i) => i?.state === "stale");
}

/** The ids of the stale items a run can be asked about. */
export function askableIds(answer) {
  return staleItems(answer)
    .filter((i) => i.askable === true)
    .map((i) => i.id);
}

/** The selection without the ids that are no longer offered, in the order of the checklist. */
export function keptSelection(selected, answer) {
  return new Set(askableIds(answer).filter((id) => selected.has(id)));
}

/** `all`, `some` or `none` of the offered items are selected. */
export function selectionState(selected, answer) {
  const ids = askableIds(answer);
  const n = ids.filter((id) => selected.has(id)).length;
  if (!n) return "none";
  return n === ids.length ? "all" : "some";
}

/**
 * The accepted answer of a model about an item, or `null`: the catalog key of
 * what it says and the facts beside it. `model` is `null` for an entry that
 * does not name one; `outdated` is whether a file it rests on changed after
 * it was accepted (from `rules_judged`), so an old answer does not look like
 * one about the file as it is.
 *
 * @param {object} item
 * @param {{verdicts?: object}|null} [judged]
 */
export function answerOf(item, judged = null) {
  const a = item?.answer;
  if (!a || typeof a !== "object") return null;
  const key =
    a.verdict === "violation"
      ? "rules.items.answer.contradicted"
      : a.verdict === "compliant"
        ? "rules.items.answer.noContradiction"
        : "rules.items.answer.unclear";
  return {
    key,
    model: typeof a.model === "string" && a.model ? a.model : null,
    by: String(a.by ?? ""),
    date: String(a.date ?? ""),
    outdated: judged?.verdicts?.[item.id]?.stale === true,
  };
}

/** The numbers of the summary line. */
export function itemCounts(answer) {
  const c = answer?.counts && typeof answer.counts === "object" ? answer.counts : {};
  const of = (key) => Number(c[key]) || 0;
  return {
    total: list(answer?.items).length,
    stale: of("stale"),
    unverified: of("unverified"),
    uncited: of("uncited"),
    current: of("current"),
  };
}
