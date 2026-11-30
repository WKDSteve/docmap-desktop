//! Why the engine cannot read telemetry, so the window can say it instead of the page's "no data".
//!
//! Two facts from the engine (docmap.nvim `docs/hosting.md`, `--capabilities` and the route `telemetry`):
//!
//! * `--capabilities` lists `telemetry` when `runtime-analysis.telemetry` loads in that engine. An engine from before
//!   the capability existed never lists it, and there is no version number to tell the two apart; the bundle stamp
//!   (`build.committed_at`) is the version there is. An engine committed before the capability came is "unknown" and
//!   the window behaves as before; one from after it that does not list it cannot read telemetry, and the window says
//!   so without asking the route.
//! * `--api=telemetry` answers `reason_code` (`runtime-analysis-not-found`, `runtime-analysis-load-failed`) next to the
//!   `reason` text when that is why it has nothing. The map server passes that answer to the page anyway; it is read
//!   here on its way through ([`record`]), so the window asks no route of its own. `reason` is shown, never parsed.

use std::sync::{Mutex, OnceLock};

use serde::Serialize;
use serde_json::Value;

/// The commit time of docmap.nvim `3033da1`, which added the capability `telemetry` and `reason_code`.
const CAPABILITY_SINCE: &str = "2026-11-24T10:36:45+01:00";

/// Seconds since 1970 of `YYYY-MM-DDTHH:MM:SS` followed by `Z` or `±HH:MM` (what `git log --format=%cI` prints), or
/// `None` for anything else.
fn unix_seconds(iso: &str) -> Option<i64> {
    let b = iso.as_bytes();
    if b.len() < 20
        || b[4] != b'-'
        || b[7] != b'-'
        || b[10] != b'T'
        || b[13] != b':'
        || b[16] != b':'
    {
        return None;
    }
    let num = |from: usize, to: usize| -> Option<i64> {
        let s = iso.get(from..to)?;
        if !s.bytes().all(|c| c.is_ascii_digit()) {
            return None;
        }
        s.parse().ok()
    };
    let (y, mo, d) = (num(0, 4)?, num(5, 7)?, num(8, 10)?);
    let (h, mi, s) = (num(11, 13)?, num(14, 16)?, num(17, 19)?);
    if !(1..=12).contains(&mo) || !(1..=31).contains(&d) || h > 23 || mi > 59 || s > 60 {
        return None;
    }
    let offset = match &iso[19..] {
        "Z" => 0,
        tz if tz.len() == 6 && tz.as_bytes()[3] == b':' => {
            let sign = match tz.as_bytes()[0] {
                b'+' => 1,
                b'-' => -1,
                _ => return None,
            };
            sign * (num(20, 22)? * 3600 + num(23, 25)? * 60)
        }
        _ => return None,
    };
    // Days from the civil date (Howard Hinnant's `days_from_civil`).
    let y = if mo <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = (mo + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    Some(days * 86_400 + h * 3600 + mi * 60 + s - offset)
}

/// What an answer of `--capabilities` says about telemetry: `Some(true)` when it lists `telemetry`, `Some(false)`
/// when it does not and the engine was committed after the capability came (it would have listed it), `None` when
/// that cannot be told (an older engine, a run from a checkout without a stamp, an answer that is not JSON).
pub(crate) fn capability(answer: &[u8]) -> Option<bool> {
    let v: Value = serde_json::from_slice(answer).ok()?;
    let listed = v
        .get("capabilities")
        .and_then(Value::as_array)
        .is_some_and(|caps| caps.iter().any(|c| c.as_str() == Some("telemetry")));
    if listed {
        return Some(true);
    }
    let when = v
        .get("build")
        .and_then(|b| b.get("committed_at"))
        .and_then(Value::as_str)
        .and_then(unix_seconds)?;
    (when >= unix_seconds(CAPABILITY_SINCE)?).then_some(false)
}

/// The engine's reason for having no telemetry, as it gave it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub(crate) struct Reason {
    pub code: String,
    pub reason: Option<String>,
}

/// The reason in an answer of `--api=telemetry`, when it carries a `reason_code`. "no data" (nothing stored) has none
/// and is the page's own sentence, so it is not one here.
pub(crate) fn reason_of(body: &str) -> Option<Reason> {
    let v: Value = serde_json::from_str(body).ok()?;
    if v.get("available").and_then(Value::as_bool) != Some(false) {
        return None;
    }
    let code = v.get("reason_code").and_then(Value::as_str)?.trim();
    if code.is_empty() {
        return None;
    }
    Some(Reason {
        code: code.to_string(),
        reason: v.get("reason").and_then(Value::as_str).map(str::to_string),
    })
}

/// The last telemetry answer the map server passed on: for which project root, and its reason.
static SEEN: Mutex<Option<(String, Option<Reason>)>> = Mutex::new(None);
/// Told when that changes, so the window can update the note it shows over the panel.
static NOTIFY: OnceLock<Box<dyn Fn() + Send + Sync>> = OnceLock::new();

/// Set what is told when the reason changes. The first call wins (there is one window).
pub(crate) fn set_notify(f: Box<dyn Fn() + Send + Sync>) {
    let _ = NOTIFY.set(f);
}

/// Note an answer of `--api=telemetry` for the project at `root`. Returns whether the reason changed (and then the
/// window was told).
pub(crate) fn record(root: &str, body: &str) -> bool {
    let next = Some((root.to_string(), reason_of(body)));
    let changed = {
        let mut seen = SEEN
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let changed = *seen != next;
        *seen = next;
        changed
    };
    if changed {
        if let Some(notify) = NOTIFY.get() {
            notify();
        }
    }
    changed
}

/// The reason last seen for the project at `root`; `None` when its last answer had none, or none was seen.
pub(crate) fn seen(root: &str) -> Option<Reason> {
    let seen = SEEN
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    match seen.as_ref() {
        Some((r, reason)) if r == root => reason.clone(),
        _ => None,
    }
}

/// What the window shows over the Telemetry panel (`telemetry_engine`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TelemetryEngine {
    pub capability: Option<bool>,
    pub reason_code: Option<String>,
    pub reason: Option<String>,
}

/// Both facts together. A reason seen while the engine lists the capability is from another engine (the setting
/// changed since) and is left out.
pub(crate) fn answer(capability: Option<bool>, seen: Option<Reason>) -> TelemetryEngine {
    let seen = if capability == Some(true) { None } else { seen };
    TelemetryEngine {
        capability,
        reason_code: seen.as_ref().map(|r| r.code.clone()),
        reason: seen.and_then(|r| r.reason),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_commit_time_is_read_with_its_offset() {
        assert_eq!(unix_seconds("1970-01-01T00:00:00Z"), Some(0));
        assert_eq!(
            unix_seconds("2026-11-24T09:36:45Z"),
            unix_seconds(CAPABILITY_SINCE)
        );
        assert_eq!(
            unix_seconds("2026-11-24T04:36:45-05:00"),
            unix_seconds(CAPABILITY_SINCE)
        );
        assert_eq!(unix_seconds("2000-03-01T00:00:00Z"), Some(951_868_800));
        for bad in [
            "",
            "2026-11-24",
            "2026-11-24T10:36:45",
            "2026-13-01T00:00:00Z",
            "2026-11-24T10:36:45+0100",
            "x026-11-24T10:36:45Z",
        ] {
            assert_eq!(unix_seconds(bad), None, "{bad}");
        }
    }

    #[test]
    fn the_capability_is_listed_missing_or_unknown() {
        let caps = |list: &str, when: Option<&str>| {
            let build = when.map_or("null".to_string(), |w| {
                format!(r#"{{"commit":"abc","committed_at":"{w}"}}"#)
            });
            format!(r#"{{"capabilities":[{list}],"schema":4,"build":{build}}}"#)
        };
        assert_eq!(
            capability(caps(r#""api","telemetry""#, None).as_bytes()),
            Some(true)
        );
        // From after the capability came, without it: this engine cannot read telemetry.
        assert_eq!(
            capability(caps(r#""api""#, Some("2026-11-24T10:36:45+01:00")).as_bytes()),
            Some(false)
        );
        assert_eq!(
            capability(caps(r#""api""#, Some("2026-11-30T08:00:00Z")).as_bytes()),
            Some(false)
        );
        // From before it, or with no stamp: nothing can be said, the window behaves as before.
        assert_eq!(
            capability(caps(r#""api""#, Some("2026-11-24T09:36:44Z")).as_bytes()),
            None
        );
        assert_eq!(capability(caps(r#""api""#, None).as_bytes()), None);
        assert_eq!(capability(br#"{"capabilities":["api"]}"#), None);
        assert_eq!(capability(b"not json"), None);
    }

    #[test]
    fn a_reason_needs_its_code() {
        let failed = r#"{"available":false,"namespace":"x","reason_code":"runtime-analysis-load-failed","reason":"runtime-analysis.nvim is installed but does not load: module 'bit' not found"}"#;
        assert_eq!(
            reason_of(failed),
            Some(Reason {
                code: "runtime-analysis-load-failed".into(),
                reason: Some(
                    "runtime-analysis.nvim is installed but does not load: module 'bit' not found"
                        .into()
                ),
            })
        );
        assert_eq!(
            reason_of(r#"{"available":false,"reason_code":"runtime-analysis-not-found"}"#)
                .map(|r| r.code),
            Some("runtime-analysis-not-found".into())
        );
        // "no data" is the page's own sentence; an answer with data has no reason at all.
        assert_eq!(
            reason_of(r#"{"available":false,"namespace":"x","reason":"no data"}"#),
            None
        );
        assert_eq!(
            reason_of(r#"{"available":true,"reason_code":"runtime-analysis-not-found"}"#),
            None
        );
        assert_eq!(reason_of(r#"{"available":false,"reason_code":""}"#), None);
        assert_eq!(reason_of("<html>"), None);
    }

    #[test]
    fn the_last_answer_per_project_is_kept_and_a_change_is_told() {
        let root = "E:/tests/telemetry-reason";
        let failed = r#"{"available":false,"reason_code":"runtime-analysis-not-found","reason":"not found"}"#;
        record(root, failed);
        assert_eq!(
            seen(root).map(|r| r.code),
            Some("runtime-analysis-not-found".into())
        );
        assert_eq!(seen("E:/tests/another"), None);
        assert!(
            !record(root, failed),
            "the same answer again changes nothing"
        );
        assert!(record(root, r#"{"available":false,"reason":"no data"}"#));
        assert_eq!(seen(root), None);
    }

    #[test]
    fn a_reason_from_another_engine_is_not_shown() {
        let r = Reason {
            code: "runtime-analysis-not-found".into(),
            reason: Some("x".into()),
        };
        assert_eq!(answer(Some(true), Some(r.clone())).reason_code, None);
        let shown = answer(Some(false), Some(r.clone()));
        assert_eq!(
            (shown.reason_code.as_deref(), shown.reason.as_deref()),
            (Some("runtime-analysis-not-found"), Some("x"))
        );
        assert_eq!(
            answer(None, Some(r)).reason_code.as_deref(),
            Some("runtime-analysis-not-found")
        );
        assert_eq!(
            answer(None, None),
            TelemetryEngine {
                capability: None,
                reason_code: None,
                reason: None
            }
        );
    }
}
