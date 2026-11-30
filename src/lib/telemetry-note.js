// Why the map's Telemetry panel is empty, when the engine says why: the note the window puts over the panel instead
// of leaving the page's "no data" to stand for "runtime-analysis.nvim is missing" or "does not load".
//
// The answer is `telemetry_engine` (src-tauri/src/telemetry_reason.rs): the engine's capability `telemetry`
// (`true`, `false`, or `null` when an older engine cannot tell) and the `reason_code` / `reason` of the last answer of
// `--api=telemetry` for the project. `reason` is the engine's own sentence (in its locale, without paths): shown,
// never parsed.

/** The `reason_code`s docmap.nvim documents (`docs/hosting.md`, route `telemetry`). */
export const TELEMETRY_REASON_CODES = ["runtime-analysis-not-found", "runtime-analysis-load-failed"];

/**
 * The catalog key (and its values) of the note, or null for the note the window always showed: the engine can read
 * telemetry, or it cannot tell (older engine, no answer).
 * @param {{ capability?: boolean | null, reasonCode?: string | null, reason?: string | null } | null | undefined} a
 * @returns {{ key: string, params?: { reason: string } } | null}
 */
export function telemetryNote(a) {
  if (!a || a.capability === true) return null;
  const reason = typeof a.reason === "string" ? a.reason.trim() : "";
  if (a.reasonCode === "runtime-analysis-not-found") return { key: "note.telemetry.notFound" };
  if (a.reasonCode === "runtime-analysis-load-failed") {
    return reason ? { key: "note.telemetry.loadFailed", params: { reason } } : { key: "note.telemetry.loadFailed.bare" };
  }
  // A code this window does not know yet still means "cannot read": the engine's sentence says why.
  if (typeof a.reasonCode === "string" && a.reasonCode !== "" && reason) {
    return { key: "note.telemetry.otherReason", params: { reason } };
  }
  if (a.capability === false) return { key: "note.telemetry.noCapability" };
  return null;
}
