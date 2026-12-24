//! Counterpart of `fork-process-launcher.process.test.ts` and of the functional part of
//! `stream-transport.perf.test.ts` in `packages/adapters-node/src/process`: links between real
//! processes. Each case runs with a child in Node and one in Rust where both can do it.
//!
//! The Node children are those of the TypeScript tests and today's plugin host, as `tsc -b` built them.

#![expect(
    clippy::disallowed_methods,
    clippy::expect_used,
    clippy::panic,
    reason = "a test starts processes and fails with a panic"
)]

#[cfg(windows)]
mod console;
mod desktop_app;
mod exchange;
mod full_link;
mod greedy_peer;
mod node_parent;
mod plugin_host;
mod processes;
mod streams;

use std::path::{Path, PathBuf};
use std::time::Duration;

use fdash_adapters::process::ChildProcessLauncher;
use fdash_application::ports::{
    ExitStatus, IncomingStream, LinkEvent, ProcessLauncher, ProcessSpec, Program, StartedProcess,
};
use fdash_json::{Json, JsonObject};

/// Longer than any case takes, also on a busy machine.
const LIMIT: Duration = Duration::from_secs(60);

/// Runs a case on a runtime like the server's.
fn run<T>(case: impl Future<Output = T>) -> T {
    tokio::runtime::Builder::new_current_thread()
        .enable_time()
        .build()
        .expect("a runtime")
        .block_on(async { tokio::time::timeout(LIMIT, case).await })
        .expect("the case ends in time")
}

fn repository() -> PathBuf {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..");
    let root = std::path::absolute(root).expect("a path");
    // Node's permission model compares paths as texts.
    root.components().collect()
}

/// A file of the repository that must exist; built ones need `pnpm exec tsc -b`.
fn file(path: &str) -> String {
    let file = repository().join(path).components().collect::<PathBuf>();
    let normal = std::fs::canonicalize(&file)
        .unwrap_or_else(|_| panic!("{path} is missing: run `pnpm exec tsc -b`"));
    let text = normal.to_str().expect("a readable path");
    text.strip_prefix(r"\\?\").unwrap_or(text).to_owned()
}

/// The example `link_peer`.
fn rust_peer() -> String {
    example("link_peer")
}

/// An example of this crate, which `cargo test` builds next to this test.
fn example(name: &str) -> String {
    let test = std::env::current_exe().expect("the path of this test");
    let file = format!("{name}{}", std::env::consts::EXE_SUFFIX);
    let folders = test
        .ancestors()
        .map(|folder| folder.join("examples").join(&file));
    let found = folders.into_iter().find(|path| path.is_file());
    let found = found.unwrap_or_else(|| panic!("cargo has not built the example {name}"));
    found.to_str().expect("a readable path").to_owned()
}

fn executable(path: String) -> Program {
    Program::Executable(path)
}

fn fixture(name: &str) -> Program {
    Program::Node {
        entry: file(&format!("packages/adapters-node/test-fixtures/{name}")),
        runtime_args: vec!["--conditions=@fdash-app/source".to_owned()],
        permissions: None,
    }
}

/// The same peer in both languages.
fn peers() -> [Program; 2] {
    [fixture("binary-peer.mjs"), executable(rust_peer())]
}

fn spec(program: Program) -> ProcessSpec {
    ProcessSpec {
        program,
        args: Vec::new(),
        env: Vec::new(),
        same_group: false,
    }
}

/// A started process that a failing test does not leave behind.
struct Peer {
    started: StartedProcess,
    streams: Vec<Box<dyn IncomingStream>>,
    messages: Vec<Json>,
}

impl Drop for Peer {
    fn drop(&mut self) {
        self.started
            .process
            .kill(fdash_application::ports::KillSignal::Kill);
    }
}

fn launcher() -> ChildProcessLauncher {
    ChildProcessLauncher::new("node".into(), std::env::vars_os().collect())
}

fn start(spec: &ProcessSpec) -> Peer {
    Peer {
        started: launcher().spawn(spec).expect("the process starts"),
        streams: Vec::new(),
        messages: Vec::new(),
    }
}

impl Peer {
    fn send(&self, message: &str) -> bool {
        self.started.process.send(message.to_owned())
    }

    /// The next event, for a caller that waits for something else; messages and streams are kept.
    async fn step(&mut self) -> Option<LinkEvent> {
        match self.started.events.recv().await.expect("the link goes on") {
            LinkEvent::Message(message) => self.messages.push(message),
            LinkEvent::Stream(stream) => self.streams.push(stream),
            event => return Some(event),
        }
        None
    }

    /// The next message with `value` as its field `name`.
    async fn message(&mut self, name: &str, value: impl Into<Json>) -> JsonObject {
        let value = value.into();
        loop {
            let wanted = |message: &Json| {
                message.as_object().and_then(|object| object.get(name)) == Some(&value)
            };
            if let Some(at) = self.messages.iter().position(wanted) {
                let Json::Object(object) = self.messages.remove(at) else {
                    panic!("a message is an object");
                };
                return object;
            }
            if let Some(event) = self.step().await {
                panic!("the link ended while a message was awaited: {event:?}");
            }
        }
    }

    async fn of_type(&mut self, name: &str) -> JsonObject {
        self.message("type", name).await
    }

    async fn stream(&mut self) -> Box<dyn IncomingStream> {
        while self.streams.is_empty() {
            if let Some(event) = self.step().await {
                panic!("the link ended while a stream was awaited: {event:?}");
            }
        }
        self.streams.remove(0)
    }

    /// How the process ended; the link was reported gone before, exactly once.
    async fn exit(&mut self) -> ExitStatus {
        let mut disconnects = 0;
        loop {
            match self.step().await {
                Some(LinkEvent::Exited(status)) => {
                    assert_eq!(disconnects, 1);
                    return status;
                }
                Some(LinkEvent::Disconnected) => disconnects += 1,
                _ => {}
            }
        }
    }
}

fn number(object: &JsonObject, name: &str) -> f64 {
    match object.get(name) {
        Some(Json::Number(number)) => *number,
        other => panic!("{name} is {other:?}"),
    }
}
