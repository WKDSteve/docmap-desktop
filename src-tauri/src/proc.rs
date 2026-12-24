//! Every process this app starts for its own work, through `appkit_core::child`.
//!
//! The engine, a headless Neovim, `git clone` and `gh repo list` are children
//! of the app, and the helper of appkit is what makes that visible from
//! outside (`appkit/docs/PROCESSES.md`):
//!
//! - no console window, and its three streams are pipes of the app;
//! - it ends with the app: on Windows it is in a job object with
//!   `KILL_ON_JOB_CLOSE` (also when the app crashes or is killed), on Linux and
//!   macOS it leads a process group that is ended with the call;
//! - a time limit for the whole call and a size limit per output stream; when
//!   one is passed the child and everything it started are ended;
//! - an argv and an absolute program path, never a shell line;
//! - a line in the process log for the first call of each caller and program
//!   (`processes.log` in the app's log folder, see [`log_to`]).
//!
//! `Command::output()` used to wait forever, and nothing bound a child to the
//! app: a configuration that stops to ask something, a credential prompt
//! nobody can see or a hung binary kept a pool thread and a process for as long
//! as they liked, and outlived the window.
//!
//! The commands of this app are synchronous functions on a blocking thread; the
//! helper is async. [`run`] bridges the two (see [`block_on`]).

use std::ffi::{OsStr, OsString};
use std::future::Future;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock, PoisonError};
use std::time::Duration;

use appkit_core::child::{self, Environment, Leftovers, Start};

use crate::apperr::AppError;

/// The most a child may write to stdout by default: an engine answer of a large
/// project is a few megabytes, a report of a run a few kilobytes.
pub const MAX_STDOUT: usize = 64 * 1024 * 1024;
/// The most a child may write to stderr by default.
pub const MAX_STDERR: usize = 8 * 1024 * 1024;

/// Why [`run`] has no output to hand back. Not an [`AppError`] itself: which
/// sentence fits depends on the program (a Neovim that does not answer is most
/// likely waiting for input), so the caller picks it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ProcError {
    /// It could not be started, was ended for writing too much, or a pipe
    /// failed; the reason, verbatim.
    Failed(String),
    /// It was ended after this many seconds without finishing.
    Timeout(u64),
    /// The person cancelled it ([`Cancel::cancel`]); it was ended with what it
    /// started.
    Cancelled,
}

impl ProcError {
    /// `err.proc.run`, `err.proc.timeout` or `err.proc.cancelled`, naming
    /// `program`.
    pub fn into_app(self, program: &str) -> AppError {
        match self {
            ProcError::Failed(e) => AppError::new("err.proc.run")
                .with("program", program)
                .detail(e),
            ProcError::Timeout(secs) => AppError::new("err.proc.timeout")
                .with("program", program)
                .with("secs", secs),
            ProcError::Cancelled => AppError::new("err.proc.cancelled").with("program", program),
        }
    }

    /// The same for a headless Neovim, whose silence asks a question of its
    /// own: does the configuration stop to wait for input?
    pub fn into_nvim(self, program: &str) -> AppError {
        match self {
            ProcError::Timeout(secs) => AppError::new("err.nvim.timeout")
                .with("program", program)
                .with("secs", secs),
            other => other.into_app(program),
        }
    }

    fn from_child(e: child::ProcError) -> ProcError {
        match e {
            child::ProcError::Timeout(limit) => ProcError::Timeout(limit.as_secs()),
            other => ProcError::Failed(other.to_string()),
        }
    }
}

/// What a finished child left: its exit code (`None` when a signal ended it)
/// and what it wrote.
#[derive(Debug, Clone, Default)]
pub struct Output {
    pub code: Option<i32>,
    pub stdout: Vec<u8>,
    pub stderr: Vec<u8>,
}

impl Output {
    /// Exit code 0.
    pub fn success(&self) -> bool {
        self.code == Some(0)
    }
}

/// Told to every child on Windows: `cmd.exe` then looks a bare program name up on `PATH` only, never in the current
/// folder. The engine asks git through `cmd.exe` after a `cd` into the project, and a `git.bat` in that folder would run
/// in its place: code of a project, only because it was looked at. `cmd.exe` asks only whether the variable is there.
pub const NO_CURRENT_DIR: &str = "NoDefaultCurrentDirectoryInExePath";

/// One process to start: the program, its argv, what changes in the app's
/// environment, and the limits. The shape of `std::process::Command` where the
/// call sites need it, so a test can read the arguments.
#[derive(Debug, Clone)]
pub struct Cmd {
    caller: &'static str,
    program: OsString,
    args: Vec<OsString>,
    set: Vec<(OsString, OsString)>,
    memory: Option<u64>,
    max_stdout: usize,
    max_stderr: usize,
}

impl Cmd {
    /// `caller` says in plain words who asks (`docmap-desktop generate`), for
    /// the log. `program` is a path, or a name that is looked up on `PATH`
    /// when the call starts (`git`, `gh`, `nvim`).
    pub fn new(caller: &'static str, program: impl AsRef<OsStr>) -> Cmd {
        Cmd {
            caller,
            program: program.as_ref().to_owned(),
            args: Vec::new(),
            set: Vec::new(),
            memory: None,
            max_stdout: MAX_STDOUT,
            max_stderr: MAX_STDERR,
        }
    }

    pub fn arg(&mut self, arg: impl AsRef<OsStr>) -> &mut Cmd {
        self.args.push(arg.as_ref().to_owned());
        self
    }

    pub fn args<I, S>(&mut self, args: I) -> &mut Cmd
    where
        I: IntoIterator<Item = S>,
        S: AsRef<OsStr>,
    {
        self.args
            .extend(args.into_iter().map(|a| a.as_ref().to_owned()));
        self
    }

    /// `name` set to `value` on top of the app's own environment.
    pub fn env(&mut self, name: impl AsRef<OsStr>, value: impl AsRef<OsStr>) -> &mut Cmd {
        self.set
            .push((name.as_ref().to_owned(), value.as_ref().to_owned()));
        self
    }

    pub fn envs<I, K, V>(&mut self, vars: I) -> &mut Cmd
    where
        I: IntoIterator<Item = (K, V)>,
        K: AsRef<OsStr>,
        V: AsRef<OsStr>,
    {
        for (k, v) in vars {
            self.env(k, v);
        }
        self
    }

    /// The child may not hold more than `bytes` (`Start::memory`: Windows and
    /// Linux; macOS has no such limit: its kernel refuses `RLIMIT_AS` and `RLIMIT_DATA` with `EINVAL` at any size,
    /// measured 2026-12-23 in the CI of appkit).
    pub fn memory(&mut self, bytes: Option<u64>) -> &mut Cmd {
        self.memory = bytes;
        self
    }

    /// Other size limits for stdout and stderr than [`MAX_STDOUT`] and
    /// [`MAX_STDERR`].
    pub fn max_output(&mut self, stdout: usize, stderr: usize) -> &mut Cmd {
        self.max_stdout = stdout;
        self.max_stderr = stderr;
        self
    }

    #[cfg(test)]
    pub fn get_program(&self) -> &OsStr {
        &self.program
    }

    #[cfg(test)]
    pub fn get_args(&self) -> impl Iterator<Item = &OsStr> {
        self.args.iter().map(OsString::as_os_str)
    }

    #[cfg(test)]
    pub fn get_envs(&self) -> impl Iterator<Item = (&OsStr, &OsStr)> {
        self.set.iter().map(|(k, v)| (k.as_os_str(), v.as_os_str()))
    }

    fn start(&self) -> Result<Start, ProcError> {
        let program = resolve(Path::new(&self.program)).ok_or_else(|| {
            ProcError::Failed(format!(
                "{} was not found (neither a file nor a program on PATH)",
                Path::new(&self.program).display()
            ))
        })?;
        let mut set = self.set.clone();
        if cfg!(windows) {
            set.push((NO_CURRENT_DIR.into(), "1".into()));
        }
        let mut start = Start::new(self.caller, program)
            .args(self.args.iter().cloned())
            .env(Environment::Inherited {
                set,
                remove: Vec::new(),
            });
        if let Some(bytes) = self.memory {
            start = start.memory(bytes);
        }
        Ok(start)
    }
}

/// The absolute path of a child of the app (`git`, `gh`, `nvim`, the engine):
/// itself when it is absolute, else the first match on `PATH`. On Windows a
/// bare name takes `.exe` only, as `std::process::Command` did before the
/// helper: with all of `PATHEXT` an earlier `git.bat` or `gh.cmd` on `PATH`
/// would run through a hidden `cmd.exe`, and a `gh.js` would fail to start
/// instead of falling through to `gh.exe`. The helper starts nothing by a bare
/// name, so the lookup happens here, once per call, visibly.
pub fn resolve(program: &Path) -> Option<PathBuf> {
    let extensions = if cfg!(windows) && program.extension().is_none() {
        vec![OsString::from(".exe")]
    } else {
        vec![OsString::new()]
    };
    resolve_on(program, &std::env::var_os("PATH")?, &extensions)
}

/// The absolute path of the user's own command (the editor): like [`resolve`],
/// but a bare name takes every extension of `PATHEXT`, as a shell would, so a
/// `code.cmd` wrapper is found. It is started visibly in its own console
/// (`launch`), never as a hidden child.
pub fn resolve_command(program: &Path) -> Option<PathBuf> {
    let extensions: Vec<OsString> = if cfg!(windows) && program.extension().is_none() {
        std::env::var("PATHEXT")
            .unwrap_or_else(|_| ".COM;.EXE;.BAT;.CMD".to_string())
            .split(';')
            .filter(|e| !e.is_empty())
            .map(OsString::from)
            .collect()
    } else {
        vec![OsString::new()]
    };
    resolve_on(program, &std::env::var_os("PATH")?, &extensions)
}

/// The lookup of [`resolve`] and [`resolve_command`] on a given `PATH`, with
/// the extensions a bare name may take (an empty one: the name as it is).
fn resolve_on(program: &Path, path: &OsStr, extensions: &[OsString]) -> Option<PathBuf> {
    if program.is_absolute() {
        return program.is_file().then(|| program.to_path_buf());
    }
    // A relative path with a folder in it is not a name to look up.
    if program.components().count() != 1 {
        return None;
    }
    std::env::split_paths(path)
        .filter(|dir| dir.is_absolute())
        .flat_map(|dir| {
            extensions.iter().map(move |ext| {
                let mut name = program.as_os_str().to_owned();
                name.push(ext);
                dir.join(name)
            })
        })
        .find(|candidate| candidate.is_file())
}

/// Run `cmd` to its end and collect its output, or end it (with everything it
/// started) after `limit`.
pub fn run(cmd: &Cmd, limit: Duration) -> Result<Output, ProcError> {
    run_cancellable(cmd, limit, None)
}

/// [`run`], and ended early when `cancel` is cancelled.
pub fn run_cancellable(
    cmd: &Cmd,
    limit: Duration,
    cancel: Option<&Cancel>,
) -> Result<Output, ProcError> {
    // Stopped before it started: nothing is started at all.
    if cancel.is_some_and(Cancel::is_cancelled) {
        return Err(ProcError::Cancelled);
    }
    let start = cmd.start()?;
    let call = child::run(child::Run {
        start,
        stdin: Vec::new(),
        timeout: limit,
        max_stdout: cmd.max_stdout,
        max_stderr: cmd.max_stderr,
        leftovers: Leftovers::End,
    });
    let cancelled = cancel.map(Cancel::watch);
    let out = block_on(async move {
        match cancelled {
            // Dropping the call drops the child, and with it its job (Windows)
            // or its process group (Unix): the clone and its helpers end.
            Some(mut cancelled) => tokio::select! {
                out = call => out.map_err(ProcError::from_child),
                _ = cancelled.wait_for(|c| *c) => Err(ProcError::Cancelled),
            },
            None => call.await.map_err(ProcError::from_child),
        }
    })?;
    Ok(Output {
        code: out.code,
        stdout: out.stdout,
        stderr: out.stderr,
    })
}

/// Which stream a line of [`run_lines`] came from.
pub use appkit_core::child::Stream;

/// Run `cmd` to its end and hand every line of its stdout and stderr to `on_line` as it arrives, nothing collected;
/// ended (with everything it started) after `limit`. For a long call whose output a person watches while it runs
/// (`docmap-desktop report`: progress on stderr for minutes, the report on stdout). The exit code; `None` when a
/// signal ended the child.
pub fn run_lines(
    cmd: &Cmd,
    limit: Duration,
    on_line: impl FnMut(Stream, &str),
) -> Result<Option<i32>, ProcError> {
    let start = cmd.start()?;
    let call = child::run_lines(
        child::Run {
            start,
            stdin: Vec::new(),
            timeout: limit,
            max_stdout: cmd.max_stdout,
            max_stderr: cmd.max_stderr,
            leftovers: Leftovers::End,
        },
        on_line,
    );
    block_on(async move { call.await.map_err(ProcError::from_child) })
}

/// A switch that ends a running call ([`run_cancellable`]) from elsewhere: the
/// person cancels an import while `git clone` runs.
#[derive(Debug, Clone)]
pub struct Cancel(Arc<tokio::sync::watch::Sender<bool>>);

impl Default for Cancel {
    fn default() -> Cancel {
        Cancel(Arc::new(tokio::sync::watch::channel(false).0))
    }
}

impl Cancel {
    pub fn cancel(&self) {
        self.0.send_replace(true);
    }

    pub fn is_cancelled(&self) -> bool {
        *self.0.borrow()
    }

    fn watch(&self) -> tokio::sync::watch::Receiver<bool> {
        self.0.subscribe()
    }
}

/// Wait for `future` on a thread that is not async.
///
/// The commands of this app run on Tauri's blocking pool, the local server on
/// threads of its own, the tests on test threads. On a thread of a runtime
/// (the blocking pool, or a worker that a synchronous `async` command blocks
/// anyway) `block_in_place` hands the worker's tasks on and the runtime's own
/// handle waits; elsewhere Tauri's runtime does. Either way the child's pipes
/// and timers belong to a runtime that lives as long as the app.
fn block_on<F: Future>(future: F) -> F::Output {
    match tokio::runtime::Handle::try_current() {
        Ok(handle) => tokio::task::block_in_place(move || handle.block_on(future)),
        Err(_) => tauri::async_runtime::block_on(future),
    }
}

static LOG: OnceLock<PathBuf> = OnceLock::new();
static LOG_LOCK: Mutex<()> = Mutex::new(());
/// The size at which the process log starts over.
const LOG_LIMIT: u64 = 1024 * 1024;

/// Send the helper's lines to `file` (the app's log folder): a release build
/// has no console, so stderr reaches nobody. Once, at start-up; the folder is
/// made when the first line is written.
pub fn log_to(file: PathBuf) {
    if LOG.set(file).is_ok() {
        child::set_log(write_log);
    }
}

fn write_log(line: &str) {
    use std::io::Write;
    let Some(file) = LOG.get() else { return };
    let _guard = LOG_LOCK.lock().unwrap_or_else(PoisonError::into_inner);
    if let Some(dir) = file.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let too_big = std::fs::metadata(file).is_ok_and(|m| m.len() > LOG_LIMIT);
    let opened = if too_big {
        std::fs::File::create(file)
    } else {
        std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(file)
    };
    if let Ok(mut f) = opened {
        let secs = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let _ = writeln!(f, "{secs} {line}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;

    /// What the engine does to ask git, `cmd /c cd /d <project> && git ...`, with a program of the project's folder
    /// under a name of its own. A shell that already has the variable proves nothing here; the CI has it not.
    #[cfg(windows)]
    #[test]
    fn a_program_in_the_project_folder_is_not_run_for_a_bare_name() {
        let dir = crate::testutil::fresh_dir("docmap-no-current-dir");
        std::fs::write(
            dir.join("docmap-probe.bat"),
            "@echo ran from the project\r\n",
        )
        .unwrap();
        let mut cmd = Cmd::new("docmap-desktop test", "cmd");
        cmd.args(["/d", "/c", "cd", "/d"])
            // `cd` does not enter a verbatim path
            .arg(dir.to_string_lossy().trim_start_matches(r"\\?\"))
            .args(["&&", "echo", "entered", "&&", "docmap-probe"]);
        let out = run(&cmd, Duration::from_secs(30)).unwrap();
        let said = String::from_utf8_lossy(&out.stdout);
        assert!(said.contains("entered"), "{said}");
        assert!(!out.success(), "{said}");
        assert!(!said.contains("ran from the project"), "{said}");
    }

    /// Not a test of its own: the child of the two memory tests below. Started
    /// as this test binary with `DOCMAP_TEST_HOLD_MB` set, it takes that much
    /// memory, touches every page and says so; without the variable it does
    /// nothing.
    #[test]
    fn child_holds_memory() {
        let Some(mb) = std::env::var("DOCMAP_TEST_HOLD_MB")
            .ok()
            .and_then(|v| v.parse::<usize>().ok())
        else {
            return;
        };
        let mut held: Vec<Vec<u8>> = Vec::new();
        for _ in 0..mb {
            let mut block = vec![0u8; 1024 * 1024];
            for page in block.chunks_mut(4096) {
                page[0] = 1;
            }
            held.push(block);
        }
        println!("held {} MB", held.len());
    }

    #[cfg(any(windows, target_os = "linux"))]
    fn holding(mb: usize, memory: u64) -> Cmd {
        let mut cmd = Cmd::new("docmap-desktop test", std::env::current_exe().unwrap());
        cmd.args([
            "--exact",
            "proc::tests::child_holds_memory",
            "--nocapture",
            "--test-threads=1",
        ])
        .env("DOCMAP_TEST_HOLD_MB", mb.to_string())
        .memory(Some(memory));
        cmd
    }

    #[cfg(any(windows, target_os = "linux"))]
    #[test]
    fn a_child_within_its_memory_limit_runs() {
        let out = run(&holding(8, 1024 * 1024 * 1024), Duration::from_secs(60)).unwrap();
        let text = String::from_utf8_lossy(&out.stdout);
        assert!(out.success(), "{text}");
        assert!(text.contains("held 8 MB"), "{text}");
    }

    #[cfg(any(windows, target_os = "linux"))]
    #[test]
    fn a_child_that_takes_more_than_its_limit_does_not_get_it() {
        // 2 GB asked for under a limit of 256 MB: the allocation fails in the child (the Rust
        // runtime aborts on that), so it neither succeeds nor says it held the memory.
        let out = run(&holding(2048, 256 * 1024 * 1024), Duration::from_secs(60)).unwrap();
        let text = String::from_utf8_lossy(&out.stdout);
        assert!(!out.success(), "{text}");
        assert!(!text.contains("held 2048 MB"), "{text}");
    }

    /// Not a test of its own: the sleeping child of the test below. Started as this test binary with
    /// `DOCMAP_TEST_SLEEP_PID` set, it writes its process id to that file and sleeps; without the
    /// variable it does nothing.
    #[test]
    fn child_sleeps() {
        let Ok(file) = std::env::var("DOCMAP_TEST_SLEEP_PID") else {
            return;
        };
        std::fs::write(&file, std::process::id().to_string()).unwrap();
        std::thread::sleep(Duration::from_secs(120));
    }

    /// Not a test of its own: the app of the test below. Started as this test binary with
    /// `DOCMAP_TEST_HOST_PID` set, it starts [`child_sleeps`] through [`run`], the way the app starts
    /// the engine, Neovim or git, and waits for it.
    #[test]
    fn host_starts_a_sleeping_child() {
        let Ok(file) = std::env::var("DOCMAP_TEST_HOST_PID") else {
            return;
        };
        let mut cmd = Cmd::new("docmap-desktop test", std::env::current_exe().unwrap());
        cmd.args([
            "--exact",
            "proc::tests::child_sleeps",
            "--nocapture",
            "--test-threads=1",
        ])
        .env("DOCMAP_TEST_SLEEP_PID", file);
        let _ = run(&cmd, Duration::from_secs(120));
    }

    #[cfg(windows)]
    fn alive(pid: u32) -> bool {
        let out = std::process::Command::new("tasklist")
            .args(["/FI", &format!("PID eq {pid}"), "/FO", "CSV", "/NH"])
            .output()
            .unwrap();
        String::from_utf8_lossy(&out.stdout).contains(&format!("\"{pid}\""))
    }
    #[cfg(target_os = "linux")]
    fn alive(pid: u32) -> bool {
        // A process that ended and was not reaped yet is a zombie: gone as far as this question goes.
        std::fs::read_to_string(format!("/proc/{pid}/stat"))
            .map(|s| {
                !s.rsplit(')')
                    .next()
                    .unwrap_or("")
                    .trim_start()
                    .starts_with('Z')
            })
            .unwrap_or(false)
    }

    // What stays when the app ends without its own exit path: a crash, or `taskkill /F` of the app.
    // Every child goes through `run` (tools/check-process-starts.py), so it is in the job object of
    // the app (Windows) and ends with it. Closing the window ends the process the same way, after
    // `RunEvent::Exit`.
    #[cfg(any(windows, target_os = "linux"))]
    #[test]
    fn a_child_ends_when_the_app_is_killed() {
        let dir = crate::testutil::fresh_dir("docmap-proc-host-killed");
        let file = dir.join("child.pid");
        let mut host = std::process::Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "proc::tests::host_starts_a_sleeping_child",
                "--nocapture",
                "--test-threads=1",
            ])
            .env("DOCMAP_TEST_HOST_PID", &file)
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
            .unwrap();
        let deadline = Instant::now() + Duration::from_secs(60);
        let pid = loop {
            if let Some(pid) = std::fs::read_to_string(&file)
                .ok()
                .and_then(|s| s.trim().parse::<u32>().ok())
            {
                break pid;
            }
            assert!(Instant::now() < deadline, "the child never started");
            std::thread::sleep(Duration::from_millis(100));
        };
        assert!(alive(pid), "the child runs while the app does");
        host.kill().unwrap();
        host.wait().unwrap();
        let deadline = Instant::now() + Duration::from_secs(15);
        while alive(pid) && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(100));
        }
        let left = alive(pid);
        if left {
            #[cfg(windows)]
            let _ = std::process::Command::new("taskkill")
                .args(["/F", "/PID", &pid.to_string()])
                .output();
            #[cfg(not(windows))]
            let _ = std::process::Command::new("kill")
                .args(["-9", &pid.to_string()])
                .output();
        }
        assert!(!left, "the child {pid} outlived the killed app");
    }

    #[cfg(windows)]
    fn shell(line: &str) -> Cmd {
        let mut c = Cmd::new("docmap-desktop test", "cmd");
        c.args(["/c", line]);
        c
    }
    #[cfg(not(windows))]
    fn shell(line: &str) -> Cmd {
        let mut c = Cmd::new("docmap-desktop test", "sh");
        c.args(["-c", line]);
        c
    }

    #[test]
    fn a_finished_process_returns_its_output() {
        let out = run(&shell("echo hello"), Duration::from_secs(20)).unwrap();
        assert!(out.success());
        assert!(String::from_utf8_lossy(&out.stdout).contains("hello"));
    }

    #[test]
    fn a_process_that_does_not_finish_is_killed_and_reported() {
        #[cfg(windows)]
        let line = "ping -n 30 127.0.0.1 >nul";
        #[cfg(not(windows))]
        let line = "sleep 30";
        let started = Instant::now();
        let err = run(&shell(line), Duration::from_millis(1300)).unwrap_err();
        assert_eq!(err, ProcError::Timeout(1));
        assert!(
            started.elapsed() < Duration::from_secs(10),
            "must not wait for the child"
        );
    }

    #[test]
    fn a_process_that_writes_more_than_its_limit_is_ended() {
        let mut cmd = shell("echo 0123456789012345678901234567890123456789");
        cmd.max_output(16, 1024);
        let err = run(&cmd, Duration::from_secs(20)).unwrap_err();
        let ProcError::Failed(text) = &err else {
            panic!("{err:?}")
        };
        assert!(text.contains("stdout"), "{text}");
    }

    // The import's Cancel: the call comes back at once, and the child with
    // what it started is ended (the job, or the process group, goes with it).
    #[test]
    fn a_cancelled_call_returns_at_once() {
        #[cfg(windows)]
        let line = "ping -n 30 127.0.0.1 >nul";
        #[cfg(not(windows))]
        let line = "sleep 30";
        let cancel = Cancel::default();
        let later = cancel.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(500));
            later.cancel();
        });
        let started = Instant::now();
        let err =
            run_cancellable(&shell(line), Duration::from_secs(60), Some(&cancel)).unwrap_err();
        assert_eq!(err, ProcError::Cancelled);
        assert!(started.elapsed() < Duration::from_secs(10));
        assert_eq!(err.into_app("git").key(), "err.proc.cancelled");
    }

    #[test]
    fn a_call_stopped_before_it_starts_starts_nothing() {
        let cancel = Cancel::default();
        cancel.cancel();
        let missing = Cmd::new("docmap-desktop test", "docmap-desktop-no-such-program-x");
        // Not "not found": the program is never looked for.
        assert_eq!(
            run_cancellable(&missing, Duration::from_secs(5), Some(&cancel)).unwrap_err(),
            ProcError::Cancelled
        );
    }

    // The same, from a thread of Tauri's blocking pool, where every command of
    // this app calls it: the bridge must neither panic nor deadlock there.
    #[test]
    fn a_call_from_the_blocking_pool_runs() {
        let out = tauri::async_runtime::block_on(tauri::async_runtime::spawn_blocking(|| {
            run(&shell("echo pool"), Duration::from_secs(20))
        }))
        .unwrap()
        .unwrap();
        assert!(String::from_utf8_lossy(&out.stdout).contains("pool"));
    }

    #[test]
    fn a_program_that_cannot_start_is_a_failure_with_the_reason() {
        let cmd = Cmd::new("docmap-desktop test", "docmap-desktop-no-such-program-x");
        let err = run(&cmd, Duration::from_secs(5)).unwrap_err();
        let ProcError::Failed(text) = &err else {
            panic!("{err:?}")
        };
        assert!(text.contains("not found"), "{text}");
        let app = err.into_app("x");
        assert_eq!(app.key(), "err.proc.run");
        assert_eq!(app.param("program"), Some("x"));
    }

    #[test]
    fn a_name_is_found_on_path_and_a_relative_path_is_not_looked_up() {
        #[cfg(windows)]
        let name = "cmd";
        #[cfg(not(windows))]
        let name = "sh";
        let found = resolve(Path::new(name)).expect("the shell is on PATH");
        assert!(
            found.is_absolute() && found.is_file(),
            "{}",
            found.display()
        );
        assert_eq!(resolve(Path::new("sub/cmd")), None);
        assert_eq!(resolve(&found), Some(found.clone()));
    }

    #[cfg(windows)]
    #[test]
    fn a_child_takes_the_exe_of_a_name_and_skips_a_batch_file_earlier_on_path() {
        let root =
            crate::testutil::temp_root().join(format!("docmap-resolve-{}", std::process::id()));
        let (early, late) = (root.join("early"), root.join("late"));
        std::fs::create_dir_all(&early).unwrap();
        std::fs::create_dir_all(&late).unwrap();
        std::fs::write(early.join("tool.bat"), "@echo off\r\n").unwrap();
        std::fs::write(early.join("tool.js"), "").unwrap();
        std::fs::write(late.join("tool.exe"), "").unwrap();
        let path = std::env::join_paths([&early, &late]).unwrap();
        let child = resolve_on(Path::new("tool"), &path, &[OsString::from(".exe")]);
        let command = resolve_on(
            Path::new("tool"),
            &path,
            &[".js", ".bat", ".exe"].map(OsString::from),
        );
        let _ = std::fs::remove_dir_all(&root);
        // A child of the app: the .exe, never the batch file or script before it.
        assert_eq!(child, Some(late.join("tool.exe")));
        // The user's command (the editor) still finds what a shell would.
        assert_eq!(command, Some(early.join("tool.js")));
    }
}
