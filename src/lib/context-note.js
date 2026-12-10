// The note shown over a map panel this app's engine cannot fill, as a catalog key and the values of its placeholders.
// Kept out of main.js so what it answers can be tested: main.js starts the window the moment it is imported.
//
// Only the Telemetry note carries values (the engine's own sentence, `telemetry-note.js`); a note of another panel
// never gets any, so a `{...}` in its sentence stays what the catalog wrote.

/**
 * @param {{ tab?: string, atool?: string, view?: string } | null | undefined} ctx what the map page reports
 * @param {{ tel?: { key: string, params?: Record<string, string | number> } | null, callsSupport?: string }} state
 *   `tel`: why the Telemetry panel is empty, when the engine said (about the selected project); `callsSupport`:
 *   whether the project has call extraction behind it ("yes", "no" or "unknown")
 * @returns {{ key: string, params?: Record<string, string | number> } | null} null for a panel that needs no note
 */
export function contextNote(ctx, { tel = null, callsSupport = "unknown" } = {}) {
  if (!ctx) return null;
  if (ctx.tab === "analysis" && ctx.atool === "telemetry") {
    // The half that stays true: this app cannot run somebody's plugin code, so it shows what was collected elsewhere.
    // Why the panel is empty, when the engine said why; the general note otherwise.
    if (tel) return { key: tel.key, params: tel.params ?? {} };
    return { key: "note.telemetry" };
  }
  if (ctx.tab === "hierarchy" && ctx.view === "types") return { key: "note.types" };
  // An empty Calls panel that says why: only on "no". "unknown" is a real third answer (no scan yet, or an engine too
  // old to have the field), and a guess would be wrong for precisely the reader who most needs it to be right.
  if (ctx.tab === "hierarchy" && (ctx.view === "calls" || ctx.view === "modulecalls") && callsSupport === "no") {
    return { key: "note.calls" };
  }
  return null;
}
