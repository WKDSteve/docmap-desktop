//! What `runtime-analysis.nvim` recorded about the sends of a project, per
//! endpoint: the engine's route `traffic`, the one the generated page reads
//! over `/api/traffic`. Not the GitHub traffic of `traffic_cmds.rs`.
//!
//! Metadata only, and less than the engine gives where an address could carry
//! a secret: of an endpoint the window gets the path, never a query, a
//! fragment or the part before an `@`. The answer is another program's text;
//! what is passed on is rebuilt field by field, counted and cut to a size.

use serde::Serialize;

use crate::apperr::AppError;
use crate::engine::engine_info;
use crate::workspace::read_workspace;

/// Rows passed to the window; the rest is a number.
const MAX_ROWS: usize = 500;
/// Characters of an endpoint, of a shape and of a method.
const MAX_ENDPOINT: usize = 300;
const MAX_SHAPE: usize = 200;
const MAX_METHOD: usize = 16;
/// The largest answer read; a bigger one is not one the engine writes.
const MAX_ANSWER: usize = 4 * 1024 * 1024;

#[derive(Serialize, Debug, PartialEq)]
pub(crate) struct Row {
    method: String,
    endpoint: String,
    sends: Option<u64>,
    ok: Option<u64>,
    errors: Option<u64>,
    failed: Option<u64>,
    median_ms: Option<f64>,
    max_ms: Option<f64>,
    last_status: Option<u64>,
    last_bytes: Option<u64>,
    shape: Option<String>,
}

#[derive(Serialize, Debug, PartialEq)]
pub(crate) struct Traffic {
    available: bool,
    /// Why there is nothing: `no-data` (the engine has no recording program),
    /// `no-sends`, `unreadable`, or `other`. Never the engine's own sentence.
    reason: Option<&'static str>,
    rows: Vec<Row>,
    /// Endpoints the answer had beyond `rows`.
    more: usize,
}

/// Text of another program as one line of plain text, at most `max` characters.
fn plain(text: &str, max: usize) -> String {
    text.chars()
        .filter(|c| !c.is_control() && !matches!(*c, '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}' | '\u{feff}'))
        .take(max)
        .collect::<String>()
        .trim()
        .to_string()
}

/// An endpoint as it may be shown: without the query, the fragment and what
/// stands before an `@` in the host part (a user name, a password, a token).
fn endpoint(raw: &str) -> String {
    let cut = raw.find(['?', '#']).unwrap_or(raw.len());
    let address = &raw[..cut];
    let (scheme, rest) = match address.find("://") {
        Some(at) => (&address[..at + 3], &address[at + 3..]),
        None => ("", address),
    };
    let host_end = rest.find('/').unwrap_or(rest.len());
    let (host, path) = rest.split_at(host_end);
    let host = host.rsplit('@').next().unwrap_or(host);
    // `name:word` where a port would stand is the start of a login whose password holds a `/`: the `@` then lies in
    // what looks like the path. Nothing of such an address is shown.
    if let Some((_, port)) = host.rsplit_once(':') {
        if !port.chars().all(|c| c.is_ascii_digit()) && !host.starts_with('[') {
            return format!("{scheme}[address withheld]");
        }
    }
    plain(&format!("{scheme}{host}{path}"), MAX_ENDPOINT)
}

fn count(value: &serde_json::Value) -> Option<u64> {
    value.as_u64().or_else(|| {
        value
            .as_f64()
            .filter(|n| n.is_finite() && *n >= 0.0)
            .map(|n| n as u64)
    })
}

fn duration(value: &serde_json::Value) -> Option<f64> {
    value.as_f64().filter(|n| n.is_finite() && *n >= 0.0)
}

fn nothing(reason: &'static str) -> Traffic {
    Traffic {
        available: false,
        reason: Some(reason),
        rows: Vec::new(),
        more: 0,
    }
}

/// What an answer of `--api=traffic` says, rebuilt for the window.
fn read(answer: &str) -> Traffic {
    if answer.len() > MAX_ANSWER {
        return nothing("other");
    }
    let Ok(doc) = serde_json::from_str::<serde_json::Value>(answer) else {
        return nothing("other");
    };
    if doc["available"] != true {
        return nothing(match doc["reason"].as_str() {
            Some("no data") => "no-data",
            Some("no recorded sends") => "no-sends",
            Some("history unreadable") => "unreadable",
            _ => "other",
        });
    }
    let Some(list) = doc["rows"].as_array() else {
        return nothing("other");
    };
    let rows: Vec<Row> = list
        .iter()
        .filter(|r| r["endpoint"].is_string())
        .take(MAX_ROWS)
        .map(|r| Row {
            method: plain(r["method"].as_str().unwrap_or(""), MAX_METHOD).to_uppercase(),
            endpoint: endpoint(r["endpoint"].as_str().unwrap_or("")),
            sends: count(&r["sends"]),
            ok: count(&r["ok"]),
            errors: count(&r["errors"]),
            failed: count(&r["failed"]),
            median_ms: duration(&r["median_ms"]),
            max_ms: duration(&r["max_ms"]),
            last_status: count(&r["last_status"]),
            last_bytes: count(&r["last_bytes"]),
            shape: r["shape"]
                .as_str()
                .map(|s| plain(s, MAX_SHAPE))
                .filter(|s| !s.is_empty()),
        })
        .collect();
    if rows.is_empty() {
        return nothing("no-sends");
    }
    Traffic {
        available: true,
        reason: None,
        more: list.len() - rows.len(),
        rows,
    }
}

/// The recorded sends of one project per endpoint. Asked when the window shows
/// them, never for a project that is only listed: it starts the engine.
#[tauri::command]
pub(crate) async fn api_traffic(app: tauri::AppHandle, id: String) -> Result<Traffic, AppError> {
    let ws = read_workspace(&app)?;
    let project = ws
        .projects
        .iter()
        .find(|p| p.id == id)
        .ok_or_else(|| AppError::no_project(&id))?;
    let info = engine_info(app)?;
    let cfg = crate::server::ServeConfig {
        root: project.root.clone(),
        map_dir: project.map_dir.clone(),
        engine: info.path,
        grammars: info.grammars,
    };
    tauri::async_runtime::spawn_blocking(move || {
        crate::server::engine_api(&cfg, "traffic", None).map(|answer| read(&answer))
    })
    .await
    .map_err(AppError::task)?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_endpoint_loses_its_query_its_fragment_and_what_stands_before_the_at() {
        assert_eq!(
            endpoint("https://api.example.test/v1/users?token=abc123&x=1"),
            "https://api.example.test/v1/users"
        );
        assert_eq!(
            endpoint("https://user:s3cret@api.example.test/v1/users"),
            "https://api.example.test/v1/users"
        );
        assert_eq!(
            endpoint("https://tok@en:pw@api.example.test:8443/a#frag=secret"),
            "https://api.example.test:8443/a"
        );
        assert_eq!(endpoint("user:pw@host.test/path?k=v"), "host.test/path");
        assert_eq!(endpoint("/v1/items/{id}?api_key=K"), "/v1/items/{id}");
        // An `@` in the path is part of the path, not of a login.
        assert_eq!(
            endpoint("https://host.test/users/@me"),
            "https://host.test/users/@me"
        );
        assert_eq!(endpoint("/users/@me"), "/users/@me");
        // A password with a slash in it: the login cannot be cut out safely, so nothing of the address is shown.
        assert_eq!(
            endpoint("https://user:pa/ss@host.test/x"),
            "https://[address withheld]"
        );
        assert_eq!(endpoint("http://[::1]:8080/x?q=1"), "http://[::1]:8080/x");
    }

    #[test]
    fn an_endpoint_is_one_line_of_limited_length_without_control_characters() {
        assert_eq!(endpoint("/a\u{1b}[31m/b\r\n/c\u{202e}"), "/a[31m/b/c");
        assert_eq!(
            endpoint(&format!("/{}", "x".repeat(1000))).chars().count(),
            MAX_ENDPOINT
        );
    }

    #[test]
    fn nothing_of_a_secret_reaches_the_window_in_any_field() {
        let answer = r#"{"available":true,"rows":[{"method":"get","endpoint":"https://u:PASSWORD@h.test/p?key=QUERYSECRET#FRAGSECRET",
            "sends":3,"ok":2,"errors":1,"failed":0,"median_ms":12.5,"max_ms":40,"last_status":200,"last_bytes":512,
            "shape":"{ id: number, name: string }","body":"BODYSECRET","headers":{"authorization":"HEADERSECRET"}}]}"#;
        let seen = serde_json::to_string(&read(answer)).unwrap();
        for secret in [
            "PASSWORD",
            "QUERYSECRET",
            "FRAGSECRET",
            "BODYSECRET",
            "HEADERSECRET",
            "authorization",
        ] {
            assert!(!seen.contains(secret), "{secret} in {seen}");
        }
        assert!(seen.contains(r#""endpoint":"https://h.test/p""#), "{seen}");
        assert!(seen.contains(r#""method":"GET""#), "{seen}");
    }

    #[test]
    fn the_fields_of_a_row_are_read_and_a_missing_number_is_unknown_not_zero() {
        let got = read(
            r#"{"available":true,"rows":[{"method":"POST","endpoint":"/a","sends":2,"median_ms":-1,"last_status":"x"}]}"#,
        );
        assert_eq!(got.rows.len(), 1);
        let row = &got.rows[0];
        assert_eq!(
            (row.sends, row.ok, row.median_ms, row.last_status),
            (Some(2), None, None, None)
        );
        assert_eq!(row.shape, None);
    }

    #[test]
    fn the_reason_is_a_code_and_never_the_sentence_of_the_engine() {
        assert_eq!(
            read(r#"{"available":false,"reason":"no data"}"#).reason,
            Some("no-data")
        );
        assert_eq!(
            read(r#"{"available":false,"reason":"no recorded sends"}"#).reason,
            Some("no-sends")
        );
        assert_eq!(
            read(r#"{"available":false,"reason":"history unreadable"}"#).reason,
            Some("unreadable")
        );
        assert_eq!(
            read(r#"{"available":false,"reason":"C:\\Users\\x\\secret"}"#).reason,
            Some("other")
        );
        assert_eq!(read("not json").reason, Some("other"));
        assert_eq!(read(r#"{"available":true}"#).reason, Some("other"));
        assert_eq!(
            read(r#"{"available":true,"rows":[]}"#).reason,
            Some("no-sends")
        );
        assert!(!read(r#"{"available":"true","rows":[{"endpoint":"/a"}]}"#).available);
    }

    #[test]
    fn many_endpoints_are_cut_and_the_rest_is_counted() {
        let rows: Vec<String> = (0..MAX_ROWS + 7)
            .map(|i| format!(r#"{{"method":"GET","endpoint":"/e/{i}","sends":1}}"#))
            .collect();
        let got = read(&format!(
            r#"{{"available":true,"rows":[{}]}}"#,
            rows.join(",")
        ));
        assert_eq!((got.rows.len(), got.more), (MAX_ROWS, 7));
    }

    #[test]
    fn an_answer_too_large_to_be_one_is_not_read() {
        let big = format!(
            r#"{{"available":true,"rows":[],"pad":"{}"}}"#,
            "x".repeat(MAX_ANSWER)
        );
        assert_eq!(read(&big).reason, Some("other"));
    }
}
