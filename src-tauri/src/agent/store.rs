//! What a run leaves on disk, in the project: `.rules-proposals/`.
//!
//! ```text
//! .rules-proposals/
//!   cache/<key>.json        the raw answer of a request, by the request's key
//!   <run-id>/run.json       the record: title, notes, selection, destination,
//!                           batches, timestamps, and which proposals there are
//!   <run-id>/proposals/     the proposals, one file per batch
//!   <run-id>/answers/       the long texts of the proposals (an answer as received),
//!                           each once, by its sha256
//!   <run-id>/summary.json   the run for a list
//!   <run-id>/plan.json      the frozen plan (the requests, file contents included)
//! ```
//!
//! **Only what changed is written.** A run saves its record three times per
//! batch. The progress is small, the answers are not: with both in one file the
//! bytes written grew with the square of the run. `run.json` is written last and
//! names the proposals that count (`proposalIndex`), so what a crash left half
//! done beside it is not read. A record from before this layout holds its
//! proposals in `run.json` and has no index: it is read as it is, and takes the
//! new form with the next [`Store::save`].
//!
//! **Proposals are not committed** (decision 2 of 2026-09-21): the folder is
//! git-ignored, and the ignore entry is *offered* on first use ([`ignore_state`],
//! [`ignore_add`]) rather than written behind the user's back. They live in
//! the project so Neovim and the app see each other's.
//!
//! **The cache key** is `sha256(system, prompt, backend, model)` joined by NUL,
//! exactly what `rules.nvim`'s `engine/agent/cache` computes. The prompt holds
//! the rule text, the question and the numbered files, so an unchanged rule
//! against an unchanged tree is not asked twice, and any edit is a different
//! key. What is stored is the answer *as received*, never the result of
//! validation: the answer is checked against the tree again on every use, so a
//! cache can never turn an unchecked text into a proposal that looks checked.
//!
//! **Outdated.** A proposal remembers the hash of its rule's block in the
//! prompt. A later plan tells an edited rule (`rule`) from changed files
//! (`files`) and from a rule that is no longer planned (`gone`); see
//! [`outdated`].
//!
//! Every file is replaced atomically (`write_atomic`), so a reader, or a
//! restart after a crash, sees the old content or the new, never half.

use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};

use super::client::{Backend, Usage};
use super::engine::Plan;
use crate::apperr::AppError;
use crate::path_err;

/// The folder at the project root.
pub const DIR: &str = ".rules-proposals";
/// The line `.gitignore` is offered.
pub const IGNORE_ENTRY: &str = ".rules-proposals/";

/// Hex SHA-256 of `parts` joined by NUL, the form `rules.nvim` keys its cache in.
pub fn sha256_hex(parts: &[&str]) -> String {
    let mut h = Sha256::new();
    for (i, p) in parts.iter().enumerate() {
        if i > 0 {
            h.update([0u8]);
        }
        h.update(p.as_bytes());
    }
    h.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

/// The key of one request to one destination.
pub fn request_key(system: &str, prompt: &str, backend: Backend, model: &str) -> String {
    sha256_hex(&[system, prompt, backend.name(), model])
}

/// Hash of each rule's block inside a batch prompt (`### ID (severity)`, the
/// question, the text), by id. A rule whose block cannot be found is left out,
/// and its proposal then compares by request key alone.
pub fn rule_hashes(prompt: &str, ids: &[String]) -> HashMap<String, String> {
    let mut out = HashMap::new();
    let Some(head) = prompt.strip_prefix("Rules to check:\n\n") else {
        return out;
    };
    // The files start with `=== path ===`; a rule's own text is cut at the
    // first place a file block follows the `Files:` line.
    let section = head
        .find("\n\nFiles:\n\n=== ")
        .map(|end| &head[..end])
        .unwrap_or(head);
    let mut starts: Vec<(usize, &String)> = ids
        .iter()
        .filter_map(|id| {
            let marker = format!("### {id} (");
            let at = if section.starts_with(&marker) {
                Some(0)
            } else {
                section.find(&format!("\n\n{marker}")).map(|i| i + 2)
            };
            at.map(|i| (i, id))
        })
        .collect();
    starts.sort_by_key(|(i, _)| *i);
    for (n, (start, id)) in starts.iter().enumerate() {
        let end = starts.get(n + 1).map(|(i, _)| *i).unwrap_or(section.len());
        out.insert(
            (*id).clone(),
            sha256_hex(&[section[*start..end].trim_end()]),
        );
    }
    out
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RunState {
    Running,
    /// Stopped but resumable: the app quit, or crashed, while it ran.
    Paused,
    Cancelled,
    Done,
    /// Stopped by an error that would have hit every batch (see `AskError::is_fatal`).
    Failed,
}

impl RunState {
    pub fn is_open(self) -> bool {
        matches!(self, RunState::Running | RunState::Paused)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum BatchState {
    Queued,
    Asking,
    Done,
    Failed,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct BatchRec {
    pub id: String,
    pub rules: Vec<String>,
    pub files: usize,
    pub bytes: u64,
    /// The plan's estimate, before the request; the exact count is `usage`.
    pub tokens: u64,
    pub key: String,
    pub state: BatchState,
    /// Answered from the cache: nothing was sent.
    pub from_cache: bool,
    pub started_ms: Option<u64>,
    pub finished_ms: Option<u64>,
    pub usage: Usage,
    /// The failure in the wire shape of an `AppError` (`key`, `params`, `detail`, `message`).
    pub error: Option<Value>,
}

impl Default for BatchRec {
    fn default() -> Self {
        BatchRec {
            id: String::new(),
            rules: Vec::new(),
            files: 0,
            bytes: 0,
            tokens: 0,
            key: String::new(),
            state: BatchState::Queued,
            from_cache: false,
            started_ms: None,
            finished_ms: None,
            usage: Usage::default(),
            error: None,
        }
    }
}

/// One rule's outcome. `proposal` is the engine's object, with `proposed`
/// forced to true and `verified` to false when it is stored.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ProposalRec {
    pub rule_id: String,
    pub batch: String,
    pub key: String,
    pub rule_hash: Option<String>,
    /// `violation`, `compliant` or `unclear` (the engine's word), or `error`
    /// when the answer could not be checked at all.
    pub status: String,
    pub proposal: Value,
    pub error: Option<Value>,
    pub created_ms: u64,
    /// Where the answer came from when it was not the run's own request:
    /// `chat` for one taken over from the chat of the run view.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Run {
    pub id: String,
    pub title: String,
    pub notes: String,
    pub root: String,
    /// The selection as `rules/plan` got it: frozen, so a repeat uses the same.
    pub selection: String,
    /// Asked again even where the answer is cached, also after a resume.
    pub refresh: bool,
    pub backend: Backend,
    pub model: String,
    pub local: bool,
    pub state: RunState,
    pub created_ms: u64,
    pub updated_ms: u64,
    pub finished_ms: Option<u64>,
    pub batches: Vec<BatchRec>,
    pub proposals: Vec<ProposalRec>,
    /// Rules the plan did not send, each with its reason.
    pub skipped: Vec<Value>,
    pub usage: Usage,
    pub error: Option<Value>,
    /// What a person decided about each proposal, by rule. Kept apart from the
    /// record in `decisions.json`, which the run's thread never writes, so a
    /// decision about a run that is still asking cannot be lost to its next save;
    /// filled in by [`Store::load`] and never written into `run.json`.
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub decisions: BTreeMap<String, Decision>,
}

/// What a person made of one proposal.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DecisionKind {
    /// Became the rule's verdict in `.rules-verdicts.json`.
    Accepted,
    /// The rule got a waiver in `.rules-waivers.json`.
    Waived,
    /// Turned down: nothing was written outside the run.
    Rejected,
}

/// One decision, as the run keeps it. What the engine wrote is the engine's
/// answer; this is the run's memory that the proposal is dealt with.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Decision {
    pub kind: DecisionKind,
    /// The person, as they named themselves at the host. Never from the proposal.
    pub by: String,
    pub at_ms: u64,
    /// Accepted: the verdict as the engine wrote it (`violation`, `compliant`).
    pub verdict: Option<String>,
    pub note: Option<String>,
    /// Waived: the reason, the last day and the paths, as the engine wrote them.
    pub reason: Option<String>,
    pub expires: Option<String>,
    pub paths: Vec<String>,
    /// The file the engine wrote, relative to the project (none for a rejection).
    pub file: Option<String>,
}

impl Default for Decision {
    fn default() -> Self {
        Decision {
            kind: DecisionKind::Rejected,
            by: String::new(),
            at_ms: 0,
            verdict: None,
            note: None,
            reason: None,
            expires: None,
            paths: Vec::new(),
            file: None,
        }
    }
}

impl Default for Run {
    fn default() -> Self {
        Run {
            id: String::new(),
            title: String::new(),
            notes: String::new(),
            root: String::new(),
            selection: String::new(),
            refresh: false,
            backend: Backend::Ollama,
            model: String::new(),
            local: true,
            state: RunState::Paused,
            created_ms: 0,
            updated_ms: 0,
            finished_ms: None,
            batches: Vec::new(),
            proposals: Vec::new(),
            skipped: Vec::new(),
            usage: Usage::default(),
            error: None,
            decisions: BTreeMap::new(),
        }
    }
}

impl Run {
    /// Put a proposal in, replacing an earlier one for the same rule.
    pub fn set_proposal(&mut self, p: ProposalRec) {
        self.proposals.retain(|q| q.rule_id != p.rule_id);
        self.proposals.push(p);
    }

    /// The run as `run.json` holds it. Every field is named: a new one is a decision here, not an accident.
    fn without_proposals(&self) -> Run {
        Run {
            id: self.id.clone(),
            title: self.title.clone(),
            notes: self.notes.clone(),
            root: self.root.clone(),
            selection: self.selection.clone(),
            refresh: self.refresh,
            backend: self.backend,
            model: self.model.clone(),
            local: self.local,
            state: self.state,
            created_ms: self.created_ms,
            updated_ms: self.updated_ms,
            finished_ms: self.finished_ms,
            batches: self.batches.clone(),
            proposals: Vec::new(),
            skipped: self.skipped.clone(),
            usage: self.usage,
            error: self.error.clone(),
            decisions: BTreeMap::new(),
        }
    }
}

/// A run for a list: no batches, no proposals.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub id: String,
    pub root: String,
    pub title: String,
    pub selection: String,
    pub backend: Backend,
    pub model: String,
    pub local: bool,
    pub state: RunState,
    pub created_ms: u64,
    pub updated_ms: u64,
    pub finished_ms: Option<u64>,
    pub batches_total: usize,
    pub batches_done: usize,
    pub proposals: usize,
    pub usage: Usage,
}

impl Summary {
    pub fn of(run: &Run) -> Summary {
        Summary {
            id: run.id.clone(),
            root: run.root.clone(),
            title: run.title.clone(),
            selection: run.selection.clone(),
            backend: run.backend,
            model: run.model.clone(),
            local: run.local,
            state: run.state,
            created_ms: run.created_ms,
            updated_ms: run.updated_ms,
            finished_ms: run.finished_ms,
            batches_total: run.batches.len(),
            batches_done: run
                .batches
                .iter()
                .filter(|b| matches!(b.state, BatchState::Done | BatchState::Failed))
                .count(),
            proposals: run.proposals.len(),
            usage: run.usage,
        }
    }
}

/// `run.json`: the run without its proposals, and which rule's proposal is in the file of which batch, in the order of
/// the run.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RecordOut<'a> {
    #[serde(flatten)]
    run: &'a Run,
    proposal_index: Vec<(&'a str, &'a str)>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RecordIn {
    #[serde(flatten)]
    run: Run,
    /// Missing in a record from before the split: its proposals are in `run`.
    #[serde(default)]
    proposal_index: Option<Vec<(String, String)>>,
}

/// `summary.json`, and the `run.json` it was made from: one that was written since by a crash in between, or by an app
/// that knows no summary, does not match, and the summary is then not believed.
#[derive(Serialize, Deserialize)]
struct SummaryFile {
    record: (u64, u128),
    summary: Summary,
}

/// Length and time of the last change of a file.
fn stamp(path: &Path) -> Option<(u64, u128)> {
    let meta = fs::metadata(path).ok()?;
    let changed = meta
        .modified()
        .ok()?
        .duration_since(std::time::UNIX_EPOCH)
        .ok()?;
    Some((meta.len(), changed.as_nanos()))
}

/// A text of this length or more gets a file of its own.
const LONG_TEXT: usize = 256;
/// The key that stands for such a text: `{ "$answer": "<sha256>" }`.
const ANSWER_REF: &str = "$answer";

/// Where a proposal carries text of the answer: the engine's `raw`, and the detail of an error.
fn texts_of(p: &mut ProposalRec) -> impl Iterator<Item = &mut Value> {
    let raw = p.proposal.as_object_mut().and_then(|o| o.get_mut("raw"));
    let detail = p
        .error
        .as_mut()
        .and_then(Value::as_object_mut)
        .and_then(|o| o.get_mut("detail"));
    raw.into_iter().chain(detail)
}

/// The file of a batch's proposals. The id is the engine's: one that is not a plain lower-case name is hashed.
fn part_name(batch: &str) -> String {
    let plain = !batch.is_empty()
        && batch.len() <= 60
        && batch
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_');
    if plain {
        format!("p-{batch}.json")
    } else {
        format!("h-{}.json", sha256_hex(&[batch]))
    }
}

/// An answer kept by its request's key. Same fields as `rules.nvim`'s entry.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CacheEntry {
    pub text: String,
    pub provider: String,
    pub model: Option<String>,
    pub date: String,
}

/// Whether a stored proposal still matches what the rules and the tree say now.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Freshness {
    /// Same rule, same request.
    Current,
    /// The rule's text (or question) was edited since.
    Rule,
    /// The rule is the same, the files it looked at are not.
    Files,
    /// The rule is not in the plan any more (deleted, or no longer sent).
    Gone,
}

/// Each proposal of `run` against a fresh `plan` of the same selection.
///
/// The request key is recomputed for the run's own destination, so a model
/// change does not show as an edit. Where the rule's block could not be
/// separated out of a prompt, a different key can only be called `files`.
pub fn outdated(run: &Run, plan: &Plan) -> BTreeMap<String, Freshness> {
    let mut now: HashMap<&str, (String, Option<String>)> = HashMap::new();
    for b in &plan.batches {
        let ids: Vec<String> = b.rules.iter().map(|r| r.id.clone()).collect();
        let key = request_key(&b.system, &b.prompt, run.backend, &run.model);
        let hashes = rule_hashes(&b.prompt, &ids);
        for r in &b.rules {
            now.insert(&r.id, (key.clone(), hashes.get(&r.id).cloned()));
        }
    }
    run.proposals
        .iter()
        .map(|p| {
            let state = match now.get(p.rule_id.as_str()) {
                None => Freshness::Gone,
                Some((key, hash)) => {
                    if *key == p.key {
                        Freshness::Current
                    } else if p.rule_hash.is_some() && *hash != p.rule_hash {
                        Freshness::Rule
                    } else {
                        Freshness::Files
                    }
                }
            };
            (p.rule_id.clone(), state)
        })
        .collect()
}

/// A run id is made of letters, digits and `-`: it becomes a folder name, and
/// one that came over IPC is not trusted to stay where it started.
pub fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 80
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// A fresh run id. Unique within a process by a counter, across processes by
/// the pid and the clock.
pub fn new_id() -> String {
    use std::sync::atomic::{AtomicU64, Ordering};
    static N: AtomicU64 = AtomicU64::new(0);
    format!(
        "r{}-{}-{}",
        super::now_ms(),
        std::process::id(),
        N.fetch_add(1, Ordering::Relaxed)
    )
}

/// The proposals folder of one project.
#[derive(Debug, Clone)]
pub struct Store {
    root: PathBuf,
}

impl Store {
    pub fn new(root: &Path) -> Store {
        Store {
            root: root.to_path_buf(),
        }
    }

    fn base(&self) -> PathBuf {
        self.root.join(DIR)
    }

    /// The folder, made if needed, and checked to stay inside the project: a
    /// link that leads elsewhere would put the project's file contents there.
    fn ensure_base(&self) -> Result<PathBuf, AppError> {
        let base = self.base();
        fs::create_dir_all(&base).map_err(|e| path_err("err.path.create", &base, e))?;
        self.inside(DIR)?;
        Ok(base)
    }

    /// A folder below the base, made if needed, and checked like the base: a link at `cache` or at a run's folder
    /// would lead just as far out.
    fn ensure_below(&self, name: &str) -> Result<PathBuf, AppError> {
        self.ensure_base()?;
        let dir = self.base().join(name);
        fs::create_dir_all(&dir).map_err(|e| path_err("err.path.create", &dir, e))?;
        self.inside(&format!("{DIR}/{name}"))?;
        Ok(dir)
    }

    /// `rel` checked to stay inside the project. `resolve_inside` takes a canonical root, and a project's root is
    /// stored as the app shows it (`C:/repos/x`, no `\\?\`): compared as it is, every folder below it was "outside",
    /// and no run could write its record.
    fn inside(&self, rel: &str) -> Result<PathBuf, AppError> {
        let root = fs::canonicalize(&self.root)
            .map_err(|e| path_err("err.path.resolve", &self.root, e))?;
        crate::resolve_inside(&root, rel)
    }

    /// Hold the run `id` for this thread until the file is dropped: `None` when another process has it. An app that
    /// is started twice must not see the other's live run as cut off, or ask its batches a second time.
    pub fn hold(&self, id: &str) -> Result<Option<fs::File>, AppError> {
        if !valid_id(id) {
            return Err(AppError::new("err.agent.noRun").with("id", id));
        }
        let path = self.ensure_below(id)?.join("run.lock");
        let file = fs::OpenOptions::new()
            .create(true)
            .truncate(false)
            .write(true)
            .open(&path)
            .map_err(|e| path_err("err.path.write", &path, e))?;
        match file.try_lock() {
            Ok(()) => Ok(Some(file)),
            Err(fs::TryLockError::WouldBlock) => Ok(None),
            Err(fs::TryLockError::Error(e)) => Err(path_err("err.path.write", &path, e)),
        }
    }

    /// Whether a thread holds the run `id` right now, here or in another process.
    pub fn held(&self, id: &str) -> bool {
        let Ok(dir) = self.run_dir(id) else {
            return false;
        };
        let Ok(file) = fs::OpenOptions::new()
            .write(true)
            .open(dir.join("run.lock"))
        else {
            return false;
        };
        matches!(file.try_lock(), Err(fs::TryLockError::WouldBlock))
    }

    fn run_dir(&self, id: &str) -> Result<PathBuf, AppError> {
        if !valid_id(id) {
            return Err(AppError::new("err.agent.noRun").with("id", id));
        }
        Ok(self.base().join(id))
    }

    fn write_json(&self, path: &Path, value: &impl Serialize) -> Result<(), AppError> {
        let body = serde_json::to_string_pretty(value)
            .map_err(|e| AppError::new("err.workspace.serialise").detail(e))?;
        crate::write_atomic(path, body).map_err(|e| path_err("err.path.write", path, e))
    }

    fn read_json<T: for<'a> Deserialize<'a>>(&self, path: &Path) -> Result<T, AppError> {
        self.read_json_if_there(path)?.ok_or_else(|| {
            path_err(
                "err.path.read",
                path,
                std::io::Error::from(std::io::ErrorKind::NotFound),
            )
        })
    }

    /// `None` only when there is no such file; one that is being replaced is waited for (see `read_replaced`).
    fn read_json_if_there<T: for<'a> Deserialize<'a>>(
        &self,
        path: &Path,
    ) -> Result<Option<T>, AppError> {
        crate::read_replaced(path)
            .map_err(|e| path_err("err.path.read", path, e))?
            .map(|body| {
                serde_json::from_str(&body)
                    .map_err(|e| path_err("err.agent.runUnreadable", path, e))
            })
            .transpose()
    }

    /// Write the whole record. The decisions are not part of it (see [`Run::decisions`]).
    pub fn save(&self, run: &Run) -> Result<(), AppError> {
        let mut batches: Vec<&str> = run.proposals.iter().map(|p| p.batch.as_str()).collect();
        batches.sort_unstable();
        batches.dedup();
        for batch in batches {
            self.write_part(run, batch)?;
        }
        self.save_progress(run)
    }

    /// Write the proposals of `batch` and the progress: for a run whose other proposals are on disk as they are.
    pub fn save_batch(&self, run: &Run, batch: &str) -> Result<(), AppError> {
        self.write_part(run, batch)?;
        self.save_progress(run)
    }

    /// Write `run.json` (and the summary) only: for a run whose proposals are all on disk as they are.
    pub fn save_progress(&self, run: &Run) -> Result<(), AppError> {
        self.run_dir(&run.id)?;
        let dir = self.ensure_below(&run.id)?;
        let path = dir.join("run.json");
        let bare = run.without_proposals();
        self.write_json(
            &path,
            &RecordOut {
                run: &bare,
                proposal_index: run
                    .proposals
                    .iter()
                    .map(|p| (p.rule_id.as_str(), p.batch.as_str()))
                    .collect(),
            },
        )?;
        // Lost, or read before it is replaced, it does not match the record, and the list reads that instead.
        if let Some(record) = stamp(&path) {
            let summary = Summary::of(run);
            let _ = self.write_json(&dir.join("summary.json"), &SummaryFile { record, summary });
        }
        Ok(())
    }

    fn write_part(&self, run: &Run, batch: &str) -> Result<(), AppError> {
        self.run_dir(&run.id)?;
        let mut part: Vec<ProposalRec> = run
            .proposals
            .iter()
            .filter(|p| p.batch == batch)
            .cloned()
            .collect();
        for text in part.iter_mut().flat_map(texts_of) {
            let Some(long) = text.as_str().filter(|t| t.len() >= LONG_TEXT) else {
                continue;
            };
            let sha = self.write_answer(&run.id, long)?;
            *text = serde_json::json!({ ANSWER_REF: sha });
        }
        let path = self
            .ensure_below(&format!("{}/proposals", run.id))?
            .join(part_name(batch));
        // A rule that is in another batch by now stays here: until `run.json` is written, its index still names it here.
        let before: Vec<ProposalRec> = self
            .read_json_if_there(&path)
            .ok()
            .flatten()
            .unwrap_or_default();
        for p in before {
            if part.iter().all(|q| q.rule_id != p.rule_id) {
                part.push(p);
            }
        }
        self.write_json(&path, &part)
    }

    /// Keep a text under its hash, once.
    fn write_answer(&self, id: &str, text: &str) -> Result<String, AppError> {
        let sha = sha256_hex(&[text]);
        let path = self
            .ensure_below(&format!("{id}/answers"))?
            .join(format!("{sha}.txt"));
        if fs::metadata(&path).is_ok_and(|m| m.is_file() && m.len() == text.len() as u64) {
            return Ok(sha);
        }
        crate::write_atomic(&path, text).map_err(|e| path_err("err.path.write", &path, e))?;
        Ok(sha)
    }

    /// The proposals `index` names, in its order. `None` when one is not where it says.
    fn read_parts(
        &self,
        dir: &Path,
        index: &[(String, String)],
    ) -> Result<Option<Vec<ProposalRec>>, AppError> {
        let mut parts: HashMap<&str, HashMap<String, ProposalRec>> = HashMap::new();
        let mut answers: HashMap<String, String> = HashMap::new();
        let mut out = Vec::with_capacity(index.len());
        for (rule, batch) in index {
            if !parts.contains_key(batch.as_str()) {
                let path = dir.join("proposals").join(part_name(batch));
                let part: Vec<ProposalRec> = self.read_json_if_there(&path)?.unwrap_or_default();
                parts.insert(
                    batch,
                    part.into_iter().map(|p| (p.rule_id.clone(), p)).collect(),
                );
            }
            let Some(mut p) = parts.get_mut(batch.as_str()).and_then(|m| m.remove(rule)) else {
                return Ok(None);
            };
            for text in texts_of(&mut p) {
                let Some(sha) = text.get(ANSWER_REF).and_then(Value::as_str) else {
                    continue;
                };
                if !sha.chars().all(|c| c.is_ascii_hexdigit()) {
                    return Ok(None);
                }
                if !answers.contains_key(sha) {
                    let path = dir.join("answers").join(format!("{sha}.txt"));
                    let Some(body) = crate::read_replaced(&path)
                        .map_err(|e| path_err("err.path.read", &path, e))?
                    else {
                        return Ok(None);
                    };
                    answers.insert(sha.to_string(), body);
                }
                let body = answers[sha].clone();
                *text = Value::String(body);
            }
            out.push(p);
        }
        Ok(Some(out))
    }

    /// The decisions about the proposals of run `id`; none when there is no file.
    pub fn load_decisions(&self, id: &str) -> Result<BTreeMap<String, Decision>, AppError> {
        let path = self.run_dir(id)?.join("decisions.json");
        Ok(self.read_json_if_there(&path)?.unwrap_or_default())
    }

    /// Write the decisions of run `id`, all of them.
    pub fn save_decisions(
        &self,
        id: &str,
        decisions: &BTreeMap<String, Decision>,
    ) -> Result<(), AppError> {
        self.run_dir(id)?;
        let dir = self.ensure_below(id)?;
        self.write_json(&dir.join("decisions.json"), decisions)
    }

    /// The folder of run `id`, made if needed: the place for a file the engine
    /// is handed during a decision about it.
    pub fn scratch(&self, id: &str) -> Result<PathBuf, AppError> {
        self.run_dir(id)?;
        self.ensure_below(id)
    }

    pub fn save_plan(&self, id: &str, plan: &Plan) -> Result<(), AppError> {
        self.run_dir(id)?;
        let dir = self.ensure_below(id)?;
        self.write_json(&dir.join("plan.json"), plan)
    }

    fn read_record(&self, id: &str) -> Result<RecordIn, AppError> {
        self.read_json_if_there(&self.run_dir(id)?.join("run.json"))?
            .ok_or_else(|| AppError::new("err.agent.noRun").with("id", id))
    }

    pub fn load(&self, id: &str) -> Result<Run, AppError> {
        let dir = self.run_dir(id)?;
        // A proposal that moved to another batch leaves the file an index read just before still names: read again.
        for _ in 0..5 {
            let RecordIn {
                mut run,
                proposal_index,
            } = self.read_record(id)?;
            if let Some(index) = proposal_index {
                let Some(proposals) = self.read_parts(&dir, &index)? else {
                    std::thread::sleep(std::time::Duration::from_millis(20));
                    continue;
                };
                run.proposals = proposals;
            }
            // A damaged decisions file hides the decisions, not the run; the next
            // decision reads it strictly and refuses rather than write over it.
            run.decisions = self.load_decisions(id).unwrap_or_default();
            return Ok(run);
        }
        Err(path_err(
            "err.agent.runUnreadable",
            &dir,
            "a proposal or an answer of the record is missing",
        ))
    }

    pub fn load_plan(&self, id: &str) -> Result<Plan, AppError> {
        self.read_json(&self.run_dir(id)?.join("plan.json"))
    }

    /// The run `id` for a list: from its summary, or from the record when there is none that matches it.
    fn summary(&self, id: &str) -> Option<Summary> {
        let dir = self.run_dir(id).ok()?;
        let kept: Option<SummaryFile> = self
            .read_json_if_there(&dir.join("summary.json"))
            .ok()
            .flatten();
        if let Some(kept) = kept {
            if stamp(&dir.join("run.json")) == Some(kept.record) {
                return Some(kept.summary);
            }
        }
        let record = self.read_record(id).ok()?;
        let mut summary = Summary::of(&record.run);
        if let Some(index) = record.proposal_index {
            summary.proposals = index.len();
        }
        Some(summary)
    }

    /// Every readable run, newest first. A folder that does not read as a run
    /// (a half-deleted one, a stranger) is left out, not an error.
    pub fn list(&self) -> Vec<Summary> {
        let mut runs: Vec<Summary> = fs::read_dir(self.base())
            .into_iter()
            .flatten()
            .flatten()
            .filter_map(|e| {
                let name = e.file_name().to_string_lossy().into_owned();
                (name != "cache").then(|| self.summary(&name)).flatten()
            })
            .collect();
        runs.sort_by(|a, b| b.created_ms.cmp(&a.created_ms).then(b.id.cmp(&a.id)));
        runs
    }

    fn cache_path(&self, key: &str) -> Option<PathBuf> {
        (!key.is_empty() && key.chars().all(|c| c.is_ascii_hexdigit()))
            .then(|| self.base().join("cache").join(format!("{key}.json")))
    }

    /// The answer kept under `key`; anything unreadable is a miss.
    pub fn cache_get(&self, key: &str) -> Option<CacheEntry> {
        let body = fs::read_to_string(self.cache_path(key)?).ok()?;
        serde_json::from_str(&body).ok()
    }

    /// Keep an answer. Losing the write loses only the saving, not the answer.
    pub fn cache_put(&self, key: &str, entry: &CacheEntry) {
        let Some(path) = self.cache_path(key) else {
            return;
        };
        if self.ensure_below("cache").is_err() {
            return;
        }
        let _ = self.write_json(&path, entry);
    }
}

/// Whether `.rules-proposals/` is already ignored by the project's `.gitignore`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IgnoreState {
    pub ignored: bool,
    pub entry: &'static str,
    /// The project has a `.git` entry, so an ignore line means something.
    pub git: bool,
}

fn is_ignore_line(line: &str) -> bool {
    matches!(
        line.trim(),
        ".rules-proposals" | ".rules-proposals/" | "/.rules-proposals" | "/.rules-proposals/"
    )
}

pub fn ignore_state(root: &Path) -> IgnoreState {
    let ignored = fs::read_to_string(root.join(".gitignore"))
        .map(|t| t.lines().any(is_ignore_line))
        .unwrap_or(false);
    IgnoreState {
        ignored,
        entry: IGNORE_ENTRY,
        git: root.join(".git").exists(),
    }
}

/// Append the ignore line to `.gitignore` (made if missing). Only ever called
/// for a yes: the run itself writes nothing outside `.rules-proposals/`.
pub fn ignore_add(root: &Path) -> Result<IgnoreState, AppError> {
    if ignore_state(root).ignored {
        return Ok(ignore_state(root));
    }
    let path = root.join(".gitignore");
    if fs::symlink_metadata(&path).is_ok_and(|m| m.file_type().is_symlink()) {
        return Err(AppError::new("err.path.notInside").with("path", ".gitignore"));
    }
    let mut text = match fs::read_to_string(&path) {
        Ok(t) => t,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(e) => return Err(path_err("err.path.read", &path, e)),
    };
    if !text.is_empty() && !text.ends_with('\n') {
        text.push('\n');
    }
    text.push_str(IGNORE_ENTRY);
    text.push('\n');
    crate::write_atomic(&path, text).map_err(|e| path_err("err.path.write", &path, e))?;
    Ok(ignore_state(root))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent::engine::{PlanBatch, PlanRule};
    use crate::testutil::fresh_dir;

    #[test]
    fn the_key_is_the_sha256_the_neovim_cache_computes() {
        // sha256("S\0P\0ollama\0m"), computed independently of this code.
        assert_eq!(
            request_key("S", "P", Backend::Ollama, "m"),
            sha256_hex(&["S", "P", "ollama", "m"])
        );
        assert_eq!(
            sha256_hex(&["abc"]),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        // Every part decides the key.
        let k = request_key("S", "P", Backend::Ollama, "m");
        for other in [
            request_key("S2", "P", Backend::Ollama, "m"),
            request_key("S", "P2", Backend::Ollama, "m"),
            request_key("S", "P", Backend::Openai, "m"),
            request_key("S", "P", Backend::Ollama, "m2"),
        ] {
            assert_ne!(k, other);
        }
        // And the NUL keeps ("a","bc") apart from ("ab","c").
        assert_ne!(sha256_hex(&["a", "bc"]), sha256_hex(&["ab", "c"]));
    }

    fn prompt(rule_a: &str, rule_b: &str, file: &str) -> String {
        format!(
            "Rules to check:\n\n### A-1 (error)\nQuestion: q\n{rule_a}\n\n### B-2 (warn)\nQuestion: q\n{rule_b}\n\nFiles:\n\n=== a.lua ===\n1: {file}"
        )
    }

    #[test]
    fn each_rule_block_is_hashed_on_its_own() {
        let ids = vec!["A-1".to_string(), "B-2".to_string()];
        let base = rule_hashes(&prompt("text a", "text b", "x"), &ids);
        assert_eq!(base.len(), 2);
        let edit_a = rule_hashes(&prompt("text a EDITED", "text b", "x"), &ids);
        assert_ne!(base["A-1"], edit_a["A-1"]);
        assert_eq!(base["B-2"], edit_a["B-2"]);
        let edit_file = rule_hashes(&prompt("text a", "text b", "y"), &ids);
        assert_eq!(base, edit_file, "a file change is not a rule change");
        // Not a prompt of the known shape: nothing to compare by.
        assert!(rule_hashes("something else", &ids).is_empty());
    }

    fn plan_with(prompt: String) -> Plan {
        Plan {
            batches: vec![PlanBatch {
                id: "b1".into(),
                system: "SYS".into(),
                prompt,
                rules: ["A-1", "B-2"]
                    .iter()
                    .map(|id| PlanRule {
                        id: id.to_string(),
                        ..Default::default()
                    })
                    .collect(),
                ..Default::default()
            }],
            ..Default::default()
        }
    }

    fn run_for(plan: &Plan) -> Run {
        let b = &plan.batches[0];
        let ids: Vec<String> = b.rules.iter().map(|r| r.id.clone()).collect();
        let hashes = rule_hashes(&b.prompt, &ids);
        let key = request_key(&b.system, &b.prompt, Backend::Ollama, "m");
        Run {
            model: "m".into(),
            proposals: ids
                .iter()
                .map(|id| ProposalRec {
                    rule_id: id.clone(),
                    key: key.clone(),
                    rule_hash: hashes.get(id).cloned(),
                    ..Default::default()
                })
                .collect(),
            ..Default::default()
        }
    }

    #[test]
    fn an_edited_rule_is_outdated_and_changed_files_are_told_apart() {
        let then = plan_with(prompt("text a", "text b", "x"));
        let run = run_for(&then);

        let same = outdated(&run, &then);
        assert!(same.values().all(|f| *f == Freshness::Current));

        let edited = outdated(&run, &plan_with(prompt("text a EDITED", "text b", "x")));
        assert_eq!(edited["A-1"], Freshness::Rule);
        // B-2's block is unchanged, but it shares the request, whose bytes changed.
        assert_eq!(edited["B-2"], Freshness::Files);

        let files = outdated(&run, &plan_with(prompt("text a", "text b", "y")));
        assert_eq!(files["A-1"], Freshness::Files);
        assert_eq!(files["B-2"], Freshness::Files);

        let mut gone = plan_with(prompt("text a", "text b", "x"));
        gone.batches[0].rules.truncate(1);
        let gone = outdated(&run, &gone);
        assert_eq!(gone["B-2"], Freshness::Gone);
    }

    #[test]
    fn only_plain_ids_become_folder_names() {
        assert!(valid_id("r1730-12-0"));
        for bad in ["", "..", "a/b", "a\\b", "a b", "a.b", &"x".repeat(81)] {
            assert!(!valid_id(bad), "{bad}");
        }
        assert!(valid_id(&new_id()));
        assert_ne!(new_id(), new_id());
        let s = Store::new(Path::new("."));
        assert_eq!(s.load("../x").unwrap_err().key(), "err.agent.noRun");
    }

    /// The cost of the record of a large run, written as the runner writes it: three saves per batch
    /// (asking, paid, done), eight rules per batch, and every answer kept as 10 KB of raw text in the
    /// error of each rule (an answer that is no JSON). Not a check, a measurement:
    /// `cargo test --release -- --ignored --nocapture measure_the_record_of_a_large_run`.
    #[test]
    #[ignore = "a measurement, minutes of disk writes"]
    fn measure_the_record_of_a_large_run() {
        let dir = fresh_dir("docmap-agent-store-measure");
        let s = Store::new(&dir);
        let mut run = Run {
            id: "big".into(),
            ..Default::default()
        };
        let (batches, rules) = (200, 8);
        for b in 0..batches {
            run.batches.push(BatchRec {
                id: format!("b{b}"),
                ..Default::default()
            });
        }
        let mut elapsed = std::time::Duration::ZERO;
        let own = dir.join(DIR).join("big");
        let size_of = |path: &Path| fs::metadata(path).map(|m| m.len()).unwrap_or(0);
        // `before`: the whole run in one file at every save, as it was until the split
        let (mut written, mut before) = (0u64, 0u64);
        let mut progress = |run: &Run| {
            written += size_of(&own.join("run.json")) + size_of(&own.join("summary.json"));
            before += serde_json::to_string_pretty(run).unwrap().len() as u64;
        };
        // the saves alone, not the sizes beside them
        let mut timed = |save: &mut dyn FnMut()| {
            let started = std::time::Instant::now();
            save();
            elapsed += started.elapsed();
        };
        for b in 0..batches {
            run.batches[b].state = BatchState::Asking;
            timed(&mut || s.save_progress(&run).unwrap());
            progress(&run);
            timed(&mut || s.save_progress(&run).unwrap());
            progress(&run);
            // one answer per batch, the same text at each of its rules
            let raw = format!("{b:>10240}");
            for r in 0..rules {
                run.set_proposal(ProposalRec {
                    rule_id: format!("R-{b}-{r}"),
                    batch: format!("b{b}"),
                    status: "error".into(),
                    error: Some(serde_json::json!({ "key": "err.agent.engine", "detail": raw })),
                    ..Default::default()
                });
            }
            run.batches[b].state = BatchState::Done;
            timed(&mut || s.save_batch(&run, &format!("b{b}")).unwrap());
            progress(&run);
        }
        for kept in ["proposals", "answers"] {
            for file in fs::read_dir(own.join(kept)).unwrap().flatten() {
                written += size_of(&file.path());
            }
        }
        let size = size_of(&own.join("run.json"));
        let listed = std::time::Instant::now();
        assert_eq!(s.list().len(), 1);
        eprintln!(
            "MEASURE batches={batches} rules={rules} run.json={:.3} MB written={:.3} GB (one file: {:.2} GB) in {:.1} s; list {:.1} ms",
            size as f64 / 1e6,
            written as f64 / 1e9,
            before as f64 / 1e9,
            elapsed.as_secs_f64(),
            listed.elapsed().as_secs_f64() * 1e3
        );
    }

    #[test]
    fn a_run_survives_a_round_trip_and_lists_newest_first() {
        let dir = fresh_dir("docmap-agent-store-roundtrip");
        let s = Store::new(&dir);
        let mut old = Run {
            id: "r1".into(),
            title: "old".into(),
            created_ms: 1,
            ..Default::default()
        };
        old.batches.push(BatchRec {
            id: "b4".into(),
            ..Default::default()
        });
        let new = Run {
            id: "r2".into(),
            title: "new".into(),
            created_ms: 2,
            ..Default::default()
        };
        s.save(&old).unwrap();
        s.save(&new).unwrap();
        assert_eq!(s.load("r1").unwrap(), old);
        let titles: Vec<_> = s.list().iter().map(|r| r.title.clone()).collect();
        assert_eq!(titles, ["new", "old"]);
        // A folder that is not a run, and the cache folder, are not runs.
        fs::create_dir_all(dir.join(DIR).join("junk")).unwrap();
        fs::write(dir.join(DIR).join("junk").join("run.json"), "{ not json").unwrap();
        s.cache_put(
            &"ab".repeat(32),
            &CacheEntry {
                text: "t".into(),
                provider: "ollama".into(),
                model: None,
                date: "2026-01-01".into(),
            },
        );
        assert_eq!(s.list().len(), 2);
        assert_eq!(s.load("nope").unwrap_err().key(), "err.agent.noRun");
    }

    #[test]
    fn the_cache_returns_what_was_stored_and_nothing_for_a_bad_key() {
        let dir = fresh_dir("docmap-agent-store-cache");
        let s = Store::new(&dir);
        let key = request_key("S", "P", Backend::Ollama, "m");
        assert_eq!(s.cache_get(&key), None);
        let entry = CacheEntry {
            text: "the raw answer".into(),
            provider: "ollama".into(),
            model: Some("m".into()),
            date: "2026-11-02".into(),
        };
        s.cache_put(&key, &entry);
        assert_eq!(s.cache_get(&key), Some(entry.clone()));
        // A key that is not hex never reaches the filesystem.
        s.cache_put("../escape", &entry);
        assert_eq!(s.cache_get("../escape"), None);
        assert!(!dir.join("escape.json").exists());
        // A damaged entry is a miss.
        fs::write(s.cache_path(&key).unwrap(), "{ cut").unwrap();
        assert_eq!(s.cache_get(&key), None);
    }

    #[test]
    fn the_ignore_entry_is_offered_and_added_only_on_request() {
        let dir = fresh_dir("docmap-agent-store-ignore");
        let st = ignore_state(&dir);
        assert!(!st.ignored);
        assert_eq!(st.entry, ".rules-proposals/");

        fs::write(dir.join(".gitignore"), "target\n").unwrap();
        assert!(!ignore_state(&dir).ignored);
        // Saving a run writes nothing outside the proposals folder.
        Store::new(&dir)
            .save(&Run {
                id: "r1".into(),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(
            fs::read_to_string(dir.join(".gitignore")).unwrap(),
            "target\n"
        );

        assert!(ignore_add(&dir).unwrap().ignored);
        assert_eq!(
            fs::read_to_string(dir.join(".gitignore")).unwrap(),
            "target\n.rules-proposals/\n"
        );
        // Again: no second line.
        ignore_add(&dir).unwrap();
        assert_eq!(
            fs::read_to_string(dir.join(".gitignore"))
                .unwrap()
                .matches("rules-proposals")
                .count(),
            1
        );

        // No trailing newline, and no file at all.
        fs::write(dir.join(".gitignore"), "a").unwrap();
        ignore_add(&dir).unwrap();
        assert_eq!(
            fs::read_to_string(dir.join(".gitignore")).unwrap(),
            "a\n.rules-proposals/\n"
        );
        fs::remove_file(dir.join(".gitignore")).unwrap();
        ignore_add(&dir).unwrap();
        assert_eq!(
            fs::read_to_string(dir.join(".gitignore")).unwrap(),
            ".rules-proposals/\n"
        );
        for line in [
            ".rules-proposals",
            "/.rules-proposals/",
            "  .rules-proposals/  ",
        ] {
            assert!(is_ignore_line(line), "{line}");
        }
        assert!(!is_ignore_line("# .rules-proposals/"));
    }

    /// A link at `at` to `to`; false where this system does not let the test make one.
    fn link_dir(to: &Path, at: &Path) -> bool {
        #[cfg(windows)]
        {
            std::process::Command::new("cmd")
                .args(["/C", "mklink", "/J"])
                .arg(at)
                .arg(to)
                .output()
                .is_ok_and(|o| o.status.success())
        }
        #[cfg(not(windows))]
        {
            std::os::unix::fs::symlink(to, at).is_ok()
        }
    }

    #[test]
    fn a_link_below_the_base_leads_nothing_out_of_the_project() {
        let root = fresh_dir("docmap-agent-links");
        let outside = fresh_dir("docmap-agent-links-out");
        let store = Store::new(&root);
        fs::create_dir_all(root.join(DIR)).unwrap();
        if !link_dir(&outside, &root.join(DIR).join("cache")) {
            return;
        }
        store.cache_put(
            "abc",
            &CacheEntry {
                text: "t".into(),
                provider: "p".into(),
                model: None,
                date: "d".into(),
            },
        );
        assert_eq!(
            fs::read_dir(&outside).unwrap().count(),
            0,
            "no answer outside"
        );

        assert!(link_dir(&outside, &root.join(DIR).join("r1")));
        let run = Run {
            id: "r1".into(),
            ..Default::default()
        };
        assert!(store.save(&run).is_err());
        assert_eq!(
            fs::read_dir(&outside).unwrap().count(),
            0,
            "no record outside"
        );
    }

    #[test]
    fn a_gitignore_that_is_a_link_is_not_read_into_the_project() {
        let root = fresh_dir("docmap-agent-ignore-link");
        let outside = fresh_dir("docmap-agent-ignore-out");
        let secret = outside.join("secret");
        fs::write(&secret, "SECRET\n").unwrap();
        #[cfg(windows)]
        let made = std::os::windows::fs::symlink_file(&secret, root.join(".gitignore")).is_ok();
        #[cfg(not(windows))]
        let made = std::os::unix::fs::symlink(&secret, root.join(".gitignore")).is_ok();
        if !made {
            return;
        }
        assert!(ignore_add(&root).is_err());
        assert_eq!(fs::read_to_string(&secret).unwrap(), "SECRET\n");
    }

    #[test]
    fn a_root_as_the_app_stores_it_takes_a_record() {
        // `add_project` keeps `C:/repos/x`: canonical, but without `\\?\` and with forward slashes.
        let root = PathBuf::from(crate::portable(&fresh_dir("docmap-agent-portable-root")));
        let store = Store::new(&root);
        let run = Run {
            id: "r1".into(),
            ..Default::default()
        };
        store.save(&run).unwrap();
        assert_eq!(store.load("r1").unwrap(), run);
        assert!(store.hold("r1").unwrap().is_some());
    }

    /// The state of a running run is asked for while its thread replaces `run.json`.
    #[test]
    fn a_run_is_read_while_its_record_is_replaced() {
        use std::sync::atomic::{AtomicBool, Ordering};
        let root = fresh_dir("docmap-agent-read-while-replaced");
        let store = Store::new(&root);
        let run = Run {
            id: "r1".into(),
            title: "t".repeat(4000),
            ..Default::default()
        };
        store.save(&run).unwrap();
        let stop = AtomicBool::new(false);
        let failed = std::thread::scope(|s| {
            let readers: Vec<_> = (0..4)
                .map(|_| {
                    s.spawn(|| {
                        let mut failed = Vec::new();
                        while !stop.load(Ordering::Relaxed) {
                            failed.extend(store.load("r1").err());
                        }
                        failed
                    })
                })
                .collect();
            let until = std::time::Instant::now() + std::time::Duration::from_secs(2);
            while std::time::Instant::now() < until {
                // The writer may lose against a reader; this test is about the readers.
                let _ = store.save(&run);
            }
            stop.store(true, Ordering::Relaxed);
            readers
                .into_iter()
                .flat_map(|r| r.join().unwrap())
                .collect::<Vec<_>>()
        });
        assert!(failed.is_empty(), "{failed:?}");
    }

    /// The race above seldom hits the moment; this holds the file the way it is held then, until the first try failed.
    #[cfg(windows)]
    #[test]
    fn a_record_that_is_locked_for_a_moment_is_waited_for() {
        use std::os::windows::fs::OpenOptionsExt;
        let root = fresh_dir("docmap-agent-locked-record");
        let store = Store::new(&root);
        let run = Run {
            id: "r1".into(),
            ..Default::default()
        };
        store.save(&run).unwrap();
        let held = fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(root.join(DIR).join("r1").join("run.json"))
            .unwrap();
        crate::workspace::IN_READ_PAUSE.set(Some(Box::new(move || drop(held))));
        assert_eq!(store.load("r1").unwrap(), run);
        assert!(
            crate::workspace::IN_READ_PAUSE.take().is_none(),
            "the record was read while it was locked"
        );
    }

    /// `is_file()` is false for whatever cannot be looked at. A folder stands in for that: it is there, and cannot be
    /// read as a file.
    #[test]
    fn only_a_missing_record_is_no_run() {
        let root = fresh_dir("docmap-agent-unreadable-record");
        let store = Store::new(&root);
        let dir = root.join(DIR).join("r1");
        fs::create_dir_all(dir.join("run.json")).unwrap();
        assert_eq!(store.load("r1").unwrap_err().key(), "err.path.read");
        fs::remove_dir(dir.join("run.json")).unwrap();
        assert_eq!(store.load("r1").unwrap_err().key(), "err.agent.noRun");
    }

    #[test]
    fn decisions_are_kept_beside_the_record_and_never_in_it() {
        let root = fresh_dir("docmap-agent-decisions");
        let store = Store::new(&root);
        let mut run = Run {
            id: "r1".into(),
            ..Default::default()
        };
        store.save(&run).unwrap();
        assert!(store.load_decisions("r1").unwrap().is_empty());
        let mut d = BTreeMap::new();
        d.insert(
            "A-1".to_string(),
            Decision {
                kind: DecisionKind::Accepted,
                by: "P".into(),
                verdict: Some("violation".into()),
                ..Default::default()
            },
        );
        store.save_decisions("r1", &d).unwrap();
        assert_eq!(store.load("r1").unwrap().decisions, d);
        // a save of a record that carries them (a run read with `load`) leaves them out of run.json
        run.decisions = d.clone();
        store.save(&run).unwrap();
        let raw = fs::read_to_string(root.join(DIR).join("r1").join("run.json")).unwrap();
        assert!(!raw.contains("decisions"), "{raw}");
        assert_eq!(store.load("r1").unwrap().decisions, d);
    }

    #[test]
    fn a_run_is_held_by_one_at_a_time() {
        let root = fresh_dir("docmap-agent-hold");
        let store = Store::new(&root);
        assert!(!store.held("r1"));
        let first = store.hold("r1").unwrap().unwrap();
        assert!(store.held("r1"));
        assert!(store.hold("r1").unwrap().is_none());
        drop(first);
        assert!(!store.held("r1"));
        assert!(store.hold("r1").unwrap().is_some());
    }

    fn long(c: char) -> String {
        c.to_string().repeat(4000)
    }

    /// Two batches whose rules share the text of their answer, one short text, and an order that is not the batches'.
    fn split_run() -> Run {
        let p = |rule: &str, batch: &str, raw: String| ProposalRec {
            rule_id: rule.into(),
            batch: batch.into(),
            status: "unclear".into(),
            proposal: serde_json::json!({ "raw": raw, "proposed": true }),
            ..Default::default()
        };
        let mut run = Run {
            id: "r1".into(),
            title: "t".into(),
            created_ms: 7,
            batches: ["b1", "B/2"]
                .iter()
                .map(|id| BatchRec {
                    id: id.to_string(),
                    state: BatchState::Done,
                    ..Default::default()
                })
                .collect(),
            ..Default::default()
        };
        run.proposals = vec![
            p("C-1", "B/2", long('b')),
            p("A-1", "b1", long('a')),
            p("A-2", "b1", long('a')),
            p("A-3", "b1", "short".into()),
        ];
        run.proposals[2].error =
            Some(serde_json::json!({ "key": "err.agent.engine", "detail": long('a') }));
        run
    }

    fn files_of(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(dir)
            .unwrap()
            .flatten()
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    #[test]
    fn an_answer_is_kept_once_and_the_record_holds_no_text_of_it() {
        let root = fresh_dir("docmap-agent-split");
        let store = Store::new(&root);
        let run = split_run();
        store.save(&run).unwrap();
        let own = root.join(DIR).join("r1");
        assert_eq!(files_of(&own.join("answers")).len(), 2);
        assert_eq!(files_of(&own.join("proposals")).len(), 2);
        for name in ["run.json", "summary.json"] {
            let raw = fs::read_to_string(own.join(name)).unwrap();
            assert!(!raw.contains(&long('a')) && !raw.contains("short"), "{raw}");
        }
        assert_eq!(store.load("r1").unwrap(), run);
    }

    #[test]
    fn progress_writes_no_proposal_and_a_batch_only_its_own() {
        let root = fresh_dir("docmap-agent-progress");
        let store = Store::new(&root);
        let mut run = split_run();
        store.save(&run).unwrap();
        let parts = root.join(DIR).join("r1").join("proposals");
        // not what the store would write: whoever writes the file again takes it away
        let mark = |name: &str| {
            let path = parts.join(name);
            let body = fs::read_to_string(&path).unwrap();
            fs::write(&path, format!("{body} \n")).unwrap();
        };
        let marked = |name: &str| {
            fs::read_to_string(parts.join(name))
                .unwrap()
                .ends_with(" \n")
        };
        let other = part_name("B/2");
        mark("p-b1.json");
        mark(&other);
        run.batches[0].usage.completion_tokens = 3;
        store.save_progress(&run).unwrap();
        assert!(marked("p-b1.json") && marked(&other));
        run.proposals[1].status = "violation".into();
        store.save_batch(&run, "b1").unwrap();
        assert!(!marked("p-b1.json") && marked(&other));
        assert_eq!(store.load("r1").unwrap(), run);
    }

    /// The form until this split, byte for byte what the store wrote then: the run itself, pretty printed.
    #[test]
    fn a_record_with_its_proposals_inside_is_read_and_takes_the_new_form_on_save() {
        let root = fresh_dir("docmap-agent-old-record");
        let store = Store::new(&root);
        let run = split_run();
        let own = root.join(DIR).join("r1");
        fs::create_dir_all(&own).unwrap();
        fs::write(
            own.join("run.json"),
            serde_json::to_string_pretty(&run).unwrap(),
        )
        .unwrap();
        assert_eq!(store.load("r1").unwrap(), run);
        assert_eq!(store.list(), vec![Summary::of(&run)]);
        assert_eq!(files_of(&own), ["run.json"], "reading writes nothing");
        store.save(&run).unwrap();
        assert_eq!(store.load("r1").unwrap(), run);
        assert_eq!(store.list(), vec![Summary::of(&run)]);
        assert!(!fs::read_to_string(own.join("run.json"))
            .unwrap()
            .contains(&long('a')));
    }

    #[test]
    fn the_list_reads_the_summary_and_does_not_believe_one_of_another_record() {
        let root = fresh_dir("docmap-agent-summary");
        let store = Store::new(&root);
        let mut run = split_run();
        store.save(&run).unwrap();
        let own = root.join(DIR).join("r1");
        let path = own.join("summary.json");
        assert_eq!(store.list(), vec![Summary::of(&run)]);
        // a mark in the summary shows that the list comes from there
        let kept = fs::read_to_string(&path).unwrap();
        fs::write(
            &path,
            kept.replace("\"title\": \"t\"", "\"title\": \"mark\""),
        )
        .unwrap();
        assert_eq!(store.list()[0].title, "mark");
        // the record was written without it (a crash, an app that knows none)
        run.title = "newer".into();
        store.save(&run).unwrap();
        fs::write(&path, &kept).unwrap();
        assert_eq!(store.list(), vec![Summary::of(&run)]);
        fs::write(&path, "{ not json").unwrap();
        assert_eq!(store.list(), vec![Summary::of(&run)]);
        fs::remove_file(&path).unwrap();
        assert_eq!(store.list(), vec![Summary::of(&run)]);
    }

    #[test]
    fn a_proposal_the_index_does_not_name_is_not_read_and_a_missing_one_is_said() {
        let root = fresh_dir("docmap-agent-index");
        let store = Store::new(&root);
        let mut run = split_run();
        store.save(&run).unwrap();
        // the rule is answered in another batch: the file of the old one still holds it
        let mut moved = run.proposals[1].clone();
        moved.batch = "B/2".into();
        moved.status = "violation".into();
        run.set_proposal(moved);
        store.save_batch(&run, "B/2").unwrap();
        assert_eq!(store.load("r1").unwrap(), run);
        fs::remove_file(
            root.join(DIR)
                .join("r1")
                .join("proposals")
                .join("p-b1.json"),
        )
        .unwrap();
        assert_eq!(
            store.load("r1").unwrap_err().key(),
            "err.agent.runUnreadable"
        );
    }

    /// An answer from the chat can move a rule to another batch. A save cut off before `run.json` leaves the old record.
    #[test]
    fn a_save_cut_off_before_the_record_leaves_the_run_as_it_was() {
        let root = fresh_dir("docmap-agent-cut-off");
        let store = Store::new(&root);
        let run = split_run();
        store.save(&run).unwrap();
        let record = root.join(DIR).join("r1").join("run.json");
        let before = fs::read(&record).unwrap();
        let mut next = run.clone();
        let mut moved = next.proposals[1].clone();
        moved.batch = "B/2".into();
        moved.status = "violation".into();
        next.set_proposal(moved);
        store.save(&next).unwrap();
        assert_eq!(store.load("r1").unwrap(), next);
        fs::write(&record, before).unwrap();
        assert_eq!(store.load("r1").unwrap(), run);
    }

    #[test]
    fn a_batch_id_never_leads_out_of_the_folder() {
        assert_eq!(part_name("b12"), "p-b12.json");
        for id in ["", "../x", "a/b", "B1", "a.b", &"x".repeat(61)] {
            let name = part_name(id);
            assert!(
                name.starts_with("h-") && valid_id(name.trim_end_matches(".json")),
                "{id}: {name}"
            );
        }
        assert_ne!(part_name("B1"), part_name("b1"));
    }
}
