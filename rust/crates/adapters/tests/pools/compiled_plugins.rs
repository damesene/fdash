//! No counterpart: the files of compiled WebAssembly plugins, with a compiler process that the test plays.

use std::fs;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use bytes::Bytes;
use fdash_adapters::plugins::{CompileFor, CompiledPlugins, PluginCompiler as _};
use fdash_application::plugins::PluginRuntime;
use fdash_application::ports::{
    ExitStatus, HOST_UNAVAILABLE, IncomingStream, KillSignal, LinkEvent, PluginHostSpec,
    ProcessLauncher, ProcessSpec, Program, StartedProcess,
};
use fdash_application::testing::{Recording, RecordingLogger};
use fdash_contracts::CompiledPlugin;
use fdash_domain::{DomainError, DomainErrorCode};
use fdash_os::compiled_plugin::FileKey;
use tempfile::TempDir;
use tokio::time::Instant;

use crate::fake_process::{FakeLauncher, FakeProcess};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Compiler {
    /// Answers `compiled <component>`.
    Works,
    Refuses,
    Crashes,
    Hangs,
}

#[derive(Debug, Clone)]
struct CompilerLauncher {
    launcher: FakeLauncher,
    compiler: Arc<Mutex<Compiler>>,
    requests: Recording<String>,
}

impl ProcessLauncher for CompilerLauncher {
    fn spawn(&self, spec: &ProcessSpec) -> Result<StartedProcess, DomainError> {
        let started = self.launcher.spawn(spec)?;
        let process = self.launcher.processes.all().pop().expect("a process");
        let compiler = *self.compiler.lock().expect("no panic");
        tokio::spawn(play(process, compiler, self.requests.clone()));
        Ok(started)
    }
}

async fn play(process: Arc<FakeProcess>, compiler: Compiler, requests: Recording<String>) {
    let mut events = process.listen();
    let mut component = None;
    while let Some(event) = events.recv().await {
        match event {
            LinkEvent::Message(message, ..) => requests.push(message.to_text()),
            LinkEvent::Stream(stream) => component = Some(read(stream).await),
            _ => return,
        }
        let Some(component) = component.take_if(|_| !requests.all().is_empty()) else {
            continue;
        };
        match compiler {
            Compiler::Works => {
                let mut stream = process.open_stream();
                process.say(&format!(
                    r#"{{"type":"compiled","stream":{}}}"#,
                    stream.id()
                ));
                let code = [b"compiled ", &*component].concat();
                stream.write(code.into()).await.expect("a link");
                stream.end().await.expect("a link");
            }
            Compiler::Refuses => process.say(r#"{"type":"failed","reason":"no component"}"#),
            Compiler::Crashes => process.exit(ExitStatus::Code(134)),
            Compiler::Hangs => {}
        }
    }
}

async fn read(mut stream: Box<dyn IncomingStream>) -> Vec<u8> {
    let mut bytes = Vec::new();
    while let Some(chunk) = stream.next().await {
        bytes.extend_from_slice(&chunk.expect("a whole component"));
    }
    bytes
}

struct Setup {
    folder: TempDir,
    launcher: CompilerLauncher,
    logger: Arc<RecordingLogger>,
    plugins: CompiledPlugins,
}

impl Setup {
    fn new(compiler: Compiler) -> Self {
        let folder = TempDir::new().expect("a folder");
        for id in ["a", "b", "c"] {
            let package = folder.path().join(id).join("dist");
            fs::create_dir_all(&package).expect("a folder");
            fs::write(package.join("server.wasm"), format!("component {id}")).expect("a file");
        }
        let launcher = CompilerLauncher {
            launcher: FakeLauncher::default(),
            compiler: Arc::new(Mutex::new(compiler)),
            requests: Recording::default(),
        };
        let logger = Arc::new(RecordingLogger::default());
        let plugins = Self::run(&folder, &launcher, &logger);
        Self {
            folder,
            launcher,
            logger,
            plugins,
        }
    }

    /// One run of the server.
    fn run(
        folder: &TempDir,
        launcher: &CompilerLauncher,
        logger: &Arc<RecordingLogger>,
    ) -> CompiledPlugins {
        CompiledPlugins::new(
            Arc::new(launcher.clone()),
            "/app/fdash".to_owned(),
            b"wasmtime".to_vec(),
            folder.path().join("cache"),
            Arc::clone(logger) as _,
        )
    }

    fn become_later_run(&mut self) {
        self.plugins = Self::run(&self.folder, &self.launcher, &self.logger);
    }

    fn plugin(&self, id: &str) -> PluginHostSpec {
        PluginHostSpec {
            plugin_id: id.to_owned(),
            version: "1.0.0".to_owned(),
            location: self.folder.path().join(id).display().to_string(),
            server_entry: "dist/server.wasm".to_owned(),
            runtime: PluginRuntime::Wasm,
        }
    }

    async fn compiled(&self, id: &str) -> Result<CompiledPlugin, DomainError> {
        let plugin = self.plugin(id);
        self.plugins.compiled(&plugin, CompileFor::Use).await
    }

    fn compiled_times(&self) -> usize {
        self.launcher.launcher.specs.all().len()
    }

    fn messages(&self) -> Vec<String> {
        let records = self.logger.records.all().into_iter();
        records.map(|record| record.message.clone()).collect()
    }
}

fn file(compiled: &CompiledPlugin) -> PathBuf {
    PathBuf::from(&*compiled.file.to_string_lossy())
}

/// What its process would load.
fn content(compiled: &CompiledPlugin) -> Option<Vec<u8>> {
    let bytes = fs::read(file(compiled)).expect("a file");
    let key = FileKey::from_hex(&compiled.key).expect("a key");
    key.open(&bytes).map(<[u8]>::to_vec)
}

/// What the plugin is told to be the matter with it.
fn message_of(result: Result<CompiledPlugin, DomainError>) -> String {
    message(result, DomainErrorCode::PluginError, "loadFailed")
}

/// What is the matter with the machine.
fn trouble_of(result: Result<CompiledPlugin, DomainError>) -> String {
    message(result, DomainErrorCode::IoError, HOST_UNAVAILABLE)
}

fn message(
    result: Result<CompiledPlugin, DomainError>,
    code: DomainErrorCode,
    reason: &str,
) -> String {
    let error = result.expect_err("it fails");
    assert_eq!(error.code, code);
    let details = error.details.expect("details");
    let told = details.get("reason").expect("a reason").to_text();
    assert_eq!(told, format!("\"{reason}\""));
    error.message
}

const AGAIN: &str = "A compiled plugin was changed by another program; compiling it again";
const DONE: &str = "Compiled a plugin";

#[tokio::test]
async fn a_component_is_compiled_once_whoever_asks() {
    let setup = Setup::new(Compiler::Works);
    let (first, second) = tokio::join!(setup.compiled("a"), setup.compiled("a"));
    let first = first.expect("it compiles");
    assert_eq!(second.as_ref(), Ok(&first));
    assert_eq!(
        content(&first).as_deref(),
        Some(&b"compiled component a"[..])
    );
    let [spec] = setup.launcher.launcher.specs.all().try_into().expect("one");
    assert_eq!(spec.program, Program::Executable("/app/fdash".to_owned()));
    assert_eq!(spec.args, ["--fdash-compile-plugin"]);
    assert_eq!(spec.env, []);

    assert_eq!(format!("{first:?}"), "CompiledPlugin(..)");

    let other = setup.plugin("b");
    let other = setup.plugins.compiled(&other, CompileFor::Later).await;
    let other = other.expect("it compiles");
    assert_ne!((&other.file, &other.key), (&first.file, &first.key));
    let requests = setup.launcher.requests.all();
    let expected = [false, true]
        .map(|later| format!(r#"{{"type":"compile","stream":1,"background":{later}}}"#));
    assert_eq!(requests, expected);
    assert_eq!(setup.messages(), [DONE, DONE]);
}

/// Cut off, with other bytes, of another plugin, or not a file that can be read.
#[tokio::test]
async fn a_file_that_the_server_did_not_write_is_compiled_again() {
    let setup = Setup::new(Compiler::Works);
    let first = setup.compiled("a").await.expect("it compiles");
    let foreign = setup.compiled("b").await.expect("it compiles");
    let foreign = fs::read(file(&foreign)).expect("a file");
    let whole = fs::read(file(&first)).expect("a file");
    let mut changed = whole.clone();
    *changed.last_mut().expect("bytes") ^= 1;
    for (times, wrong) in (3..).zip([&whole[..40], &[], &changed, &foreign]) {
        fs::write(file(&first), wrong).expect("a file");
        let again = setup.compiled("a").await.expect("it compiles");
        assert_eq!(again, first);
        assert_eq!(
            content(&again).as_deref(),
            Some(&b"compiled component a"[..])
        );
        assert_eq!(setup.compiled_times(), times);
        assert_eq!(
            setup.messages().last_chunk(),
            Some(&[AGAIN, DONE].map(String::from))
        );
    }
    fs::remove_file(file(&first)).expect("a file");
    let again = setup.compiled("a").await.expect("it compiles");
    assert!(content(&again).is_some());
    let warnings = setup
        .messages()
        .iter()
        .filter(|text| *text == AGAIN)
        .count();
    assert_eq!(warnings, 4, "a missing file is no reason to warn");
}

#[tokio::test]
async fn the_files_of_an_earlier_run_are_removed_and_never_used() {
    let mut setup = Setup::new(Compiler::Works);
    let [old, unused] = ["a", "b"].map(|id| setup.compiled(id));
    let (old, unused) = (
        old.await.expect("it compiles"),
        unused.await.expect("it compiles"),
    );
    setup.become_later_run();
    let new = setup.compiled("a").await.expect("it compiles");
    assert_eq!(new.file, old.file);
    assert_ne!(new.key, old.key);
    assert_eq!(content(&old), None, "the old key opens nothing any more");
    assert!(content(&new).is_some());
    assert!(!file(&unused).exists());
    assert_eq!(setup.messages(), [DONE; 3]);
}

#[tokio::test]
async fn a_changed_plugin_is_another_component() {
    let setup = Setup::new(Compiler::Works);
    let old = setup.compiled("a").await.expect("it compiles");
    let entry = setup.folder.path().join("a/dist/server.wasm");
    fs::write(entry, "component a2").expect("a file");
    let new = setup.compiled("a").await.expect("it compiles");
    assert_ne!(old.file, new.file);
    assert_eq!(
        content(&new).as_deref(),
        Some(&b"compiled component a2"[..])
    );
}

/// The system may have ended it for lack of memory.
#[tokio::test(start_paused = true)]
async fn a_compiler_that_crashes_is_tried_again_after_a_minute() {
    let setup = Setup::new(Compiler::Crashes);
    let crashed = "fdash could not compile the plugin: The compiler crashed (exit code 134)";
    assert_eq!(trouble_of(setup.compiled("a").await), crashed);
    *setup.launcher.compiler.lock().expect("no panic") = Compiler::Works;
    assert_eq!(
        trouble_of(setup.compiled("a").await),
        format!("{crashed}. It is not tried again within a minute")
    );
    assert_eq!(setup.compiled_times(), 1);
    tokio::time::advance(Duration::from_mins(1)).await;
    assert!(content(&setup.compiled("a").await.expect("it compiles")).is_some());
}

/// A folder in the place of the file refuses the write as a full disk does.
#[tokio::test(start_paused = true)]
async fn a_compiled_form_that_cannot_be_written_is_not_the_fault_of_the_plugin() {
    let setup = Setup::new(Compiler::Works);
    let first = setup.compiled("a").await.expect("it compiles");
    fs::remove_file(file(&first)).expect("a file");
    fs::create_dir(file(&first)).expect("a folder");
    fs::write(file(&first).join("in the way"), "").expect("a file");
    let trouble = trouble_of(setup.compiled("a").await);
    let expected = "fdash could not compile the plugin: its compiled form cannot be written (";
    assert!(trouble.starts_with(expected), "{trouble}");
    assert!(!setup.messages().contains(&AGAIN.to_owned()));
    fs::remove_dir_all(file(&first)).expect("a folder");
    tokio::time::advance(Duration::from_mins(1)).await;
    setup.compiled("a").await.expect("it compiles");
}

/// The whole file is read again only when it changed; the process that loads it checks it anyway.
#[tokio::test(start_paused = true)]
async fn an_unchanged_file_is_not_read_again() {
    let setup = Setup::new(Compiler::Works);
    let first = setup.compiled("a").await.expect("it compiles");
    for _ in 0..2 {
        tokio::time::advance(Duration::from_secs(3)).await;
        setup.compiled("a").await.expect("it is there");
    }
    let path = file(&first);
    let modified = fs::metadata(&path).and_then(|about| about.modified());
    let mut bytes = fs::read(&path).expect("a file");
    *bytes.last_mut().expect("bytes") ^= 1;
    fs::write(&path, &bytes).expect("a file");
    let changed = fs::File::options().write(true).open(&path);
    let changed = changed.expect("a file");
    changed
        .set_modified(modified.expect("a time"))
        .expect("the time of before");
    drop(changed);
    setup.compiled("a").await.expect("it looks the same");
    assert_eq!(setup.compiled_times(), 1);
    assert_eq!(content(&first), None);
}

#[tokio::test]
async fn a_component_that_is_none_is_told_to_the_caller() {
    let setup = Setup::new(Compiler::Refuses);
    assert_eq!(
        message_of(setup.compiled("a").await),
        "The server entry failed to load: no component"
    );
    let again = message_of(setup.compiled("a").await);
    let expected = "The server entry failed to load: no component. It is not tried again until the plugin changes or fdash restarts";
    assert_eq!(again, expected);
    assert_eq!(setup.compiled_times(), 1);
    *setup.launcher.compiler.lock().expect("no panic") = Compiler::Works;
    let entry = setup.folder.path().join("a/dist/server.wasm");
    fs::write(entry, "a component").expect("a file");
    setup.compiled("a").await.expect("it compiles");
}

#[tokio::test(start_paused = true)]
async fn a_compiler_that_hangs_is_killed() {
    let setup = Setup::new(Compiler::Hangs);
    let start = Instant::now();
    assert_eq!(
        message_of(setup.compiled("a").await),
        "The server entry failed to load: The compiler did not finish in time"
    );
    assert!(start.elapsed() >= Duration::from_mins(5));
    let process = setup.launcher.launcher.processes.all().remove(0);
    assert_eq!(process.signals.all(), [KillSignal::Kill]);
    assert!(message_of(setup.compiled("a").await).contains("not tried again"));
    assert_eq!(setup.compiled_times(), 1);
}

/// Other programs come first then, so it may be the machine that was too slow.
#[tokio::test(start_paused = true)]
async fn a_compiler_that_hangs_in_the_background_is_tried_again() {
    let setup = Setup::new(Compiler::Hangs);
    let plugin = setup.plugin("a");
    let later = setup.plugins.compiled(&plugin, CompileFor::Later).await;
    assert_eq!(
        trouble_of(later),
        "fdash could not compile the plugin: The compiler did not finish in time"
    );
    *setup.launcher.compiler.lock().expect("no panic") = Compiler::Works;
    tokio::time::sleep(Duration::from_mins(1)).await;
    setup.compiled("a").await.expect("it compiles");
}

/// Of another program that has it open, or without the right to read it.
#[cfg(any(unix, windows))]
#[tokio::test]
async fn a_component_that_cannot_be_read_now_is_not_the_fault_of_the_plugin() {
    let setup = Setup::new(Compiler::Works);
    let entry = setup.folder.path().join("a/dist/server.wasm");
    fs::remove_file(&entry).expect("a file");
    unreadable(&entry);
    let told = trouble_of(setup.compiled("a").await);
    assert!(told.contains("its file cannot be read"), "{told}");
}

/// Something no user may read as a file, root neither: a folder on Windows, a link to itself elsewhere.
#[cfg(windows)]
fn unreadable(at: &std::path::Path) {
    fs::create_dir(at).expect("a folder");
}

#[cfg(unix)]
fn unreadable(at: &std::path::Path) {
    std::os::unix::fs::symlink(at, at).expect("a link");
}

/// Waits for what another task does.
async fn until(mut is_so: impl FnMut() -> bool) {
    while !is_so() {
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
}

#[tokio::test]
async fn a_plugin_removed_meanwhile_harms_nothing() {
    let setup = Setup::new(Compiler::Hangs);
    let plugin = setup.plugin("a");
    let plugins = setup.plugins.clone();
    let compiling = tokio::spawn(async move { plugins.compiled(&plugin, CompileFor::Later).await });
    until(|| !setup.launcher.requests.all().is_empty()).await;
    fs::remove_dir_all(setup.folder.path().join("a")).expect("the plugin is gone");
    let process = setup.launcher.launcher.processes.all().remove(0);
    let mut stream = process.open_stream();
    process.say(&format!(
        r#"{{"type":"compiled","stream":{}}}"#,
        stream.id()
    ));
    stream
        .write(Bytes::from_static(b"code"))
        .await
        .expect("a link");
    stream.end().await.expect("a link");
    let compiled = compiling.await.expect("no panic").expect("it was compiled");
    assert_eq!(content(&compiled).as_deref(), Some(&b"code"[..]));

    assert_eq!(
        message_of(setup.compiled("a").await),
        "The server entry failed to load: its file cannot be read (ENOENT)"
    );
}

#[tokio::test]
async fn a_compile_goes_on_when_its_caller_goes_away() {
    let setup = Setup::new(Compiler::Works);
    let plugin = setup.plugin("a");
    {
        let compiling = setup.plugins.compiled(&plugin, CompileFor::Use);
        tokio::pin!(compiling);
        // Only begins it.
        let begun = tokio::time::timeout(Duration::ZERO, &mut compiling).await;
        assert!(begun.is_err());
    }
    until(|| setup.messages() == [DONE]).await;
    setup.compiled("a").await.expect("it is compiled");
    assert_eq!(setup.compiled_times(), 1);
}

#[tokio::test(start_paused = true)]
async fn only_two_plugins_are_compiled_at_a_time() {
    let setup = Setup::new(Compiler::Hangs);
    let all = async {
        tokio::join!(
            setup.compiled("a"),
            setup.compiled("b"),
            setup.compiled("c")
        )
    };
    tokio::pin!(all);
    let minute = Duration::from_mins(1);
    assert!(tokio::time::timeout(minute, &mut all).await.is_err());
    assert_eq!(setup.compiled_times(), 2);
    // The third has its turn when one ends.
    all.await.2.expect_err("it hangs too");
    assert_eq!(setup.compiled_times(), 3);
}
