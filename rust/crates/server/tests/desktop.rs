//! Counterpart of the start and the end in `apps/desktop/src/core/core-main.process.test.ts`: the real
//! executable as the core of the desktop app, over its link.

#![expect(
    clippy::disallowed_methods,
    clippy::expect_used,
    clippy::panic,
    reason = "tests start processes and end where their own setup is wrong"
)]

use std::fs;
use std::net::TcpListener;
use std::path::Path;
use std::process::Command;
use std::time::Duration;

use fdash_adapters::process::ChildProcessLauncher;
use fdash_application::ports::{
    ExitStatus, LinkEvent, ProcessLauncher as _, ProcessSpec, Program, StartedProcess,
};
use fdash_contracts::{Contract as _, DesktopLinkCoreMessage};
use fdash_json::Json;
use tokio::time::timeout;

/// Long enough for a loaded machine; no test waits for it when it passes.
const PATIENCE: Duration = Duration::from_secs(20);

/// The core, as the app starts it; `env` stands for what the app got from the user's session.
struct Core(StartedProcess);

impl Drop for Core {
    fn drop(&mut self) {
        // It ends with its link when the test failed.
        self.0.process.close();
    }
}

impl Core {
    fn spawn(env: &[(&str, &str)]) -> Self {
        let launcher = ChildProcessLauncher::new("node".into(), std::env::vars_os().collect());
        let env = env.iter().copied().chain([("FDASH_LOG_LEVEL", "error")]);
        let started = launcher.spawn(&ProcessSpec {
            program: Program::Executable(env!("CARGO_BIN_EXE_fdash-server").to_owned()),
            args: vec!["desktop".to_owned()],
            env: env
                .map(|(name, value)| (name.to_owned(), value.to_owned()))
                .collect(),
            same_group: false,
        });
        Self(started.expect("it starts"))
    }

    fn send(&self, message: &str) {
        assert!(self.0.process.send(message.to_owned()), "the link is open");
    }

    /// Sends what a core needs, with the state in `folder/state` and `folder/home` as the home folder.
    fn send_start(&self, folder: &Path) {
        fs::create_dir_all(folder.join("home")).expect("a folder");
        let text = |name: &str| Json::from(folder.join(name).display().to_string()).to_text();
        self.send(&format!(
            r#"{{"type":"start","stateDir":{},"appDir":{},"homeDir":{},"node":"node","version":"9.9.9"}}"#,
            text("state"),
            text("app"),
            text("home"),
        ));
    }

    async fn next(&mut self) -> LinkEvent {
        let event = timeout(PATIENCE, self.0.events.recv()).await;
        event.expect("an event in time").expect("the exit is last")
    }

    async fn message(&mut self) -> DesktopLinkCoreMessage {
        match self.next().await {
            LinkEvent::Message(message) => {
                DesktopLinkCoreMessage::parse(message).expect("a message of the link")
            }
            other => panic!("no message but {other:?}"),
        }
    }

    #[track_caller]
    fn assert_ready(message: DesktopLinkCoreMessage) {
        let DesktopLinkCoreMessage::Ready(ready) = message else {
            panic!("not ready but {message:?}");
        };
        assert_eq!(ready.version, "9.9.9");
    }

    async fn exit_code(&mut self) -> ExitStatus {
        loop {
            if let LinkEvent::Exited(status) = self.next().await {
                return status;
            }
        }
    }
}

#[tokio::test]
async fn writes_a_first_configuration_is_ready_and_ends_when_asked() {
    let folder = tempfile::tempdir().expect("a folder");
    let mut core = Core::spawn(&[]);
    core.send_start(folder.path());
    Core::assert_ready(core.message().await);
    let state = folder.path().join("state");
    let config = fs::read_to_string(state.join("fdash.yaml")).expect("a configuration");
    assert!(config.contains("- id: home"), "{config}");
    assert!(state.join("fdash.db").exists(), "the state is beside it");
    core.send(r#"{"type":"shutdown"}"#);
    assert_eq!(core.exit_code().await, ExitStatus::Code(0));
}

#[tokio::test]
async fn ends_when_the_app_is_gone() {
    let folder = tempfile::tempdir().expect("a folder");
    let mut early = Core::spawn(&[]);
    early.0.process.close();
    assert_eq!(early.exit_code().await, ExitStatus::Code(0));
    let mut core = Core::spawn(&[]);
    core.send_start(folder.path());
    Core::assert_ready(core.message().await);
    core.0.process.close();
    assert_eq!(core.exit_code().await, ExitStatus::Code(0));
}

#[tokio::test]
async fn says_why_it_cannot_start() {
    let folder = tempfile::tempdir().expect("a folder");
    fs::create_dir(folder.path().join("state")).expect("a folder");
    let config = folder.path().join("state").join("fdash.yaml");
    fs::write(&config, "server:\n  port: many\n").expect("a file");
    let mut core = Core::spawn(&[]);
    core.send_start(folder.path());
    let DesktopLinkCoreMessage::Failed(failed) = core.message().await else {
        panic!("it must not start");
    };
    let message = failed.message.to_string_lossy();
    assert!(message.contains("server.port"), "{message}");
    assert_eq!(core.exit_code().await, ExitStatus::Code(1));
    let kept = fs::read_to_string(&config).expect("the file");
    assert_eq!(kept, "server:\n  port: many\n");
}

/// The port of the file is taken, so a core that opened it could not start.
#[tokio::test]
async fn opens_no_port() {
    let folder = tempfile::tempdir().expect("a folder");
    let taken = TcpListener::bind("127.0.0.1:0").expect("a port");
    let port = taken.local_addr().expect("its address").port();
    let root = Json::from(folder.path().display().to_string()).to_text();
    let config = format!(
        "server:\n  host: 127.0.0.1\n  port: {port}\nroots:\n  - id: media\n    path: {root}\n"
    );
    fs::create_dir(folder.path().join("state")).expect("a folder");
    fs::write(folder.path().join("state").join("fdash.yaml"), config).expect("a file");
    let mut core = Core::spawn(&[]);
    core.send_start(folder.path());
    Core::assert_ready(core.message().await);
}

/// The variables of a server must not reach a desktop app that runs beside it.
#[tokio::test]
async fn reads_no_roots_from_the_environment() {
    let folder = tempfile::tempdir().expect("a folder");
    let mut core = Core::spawn(&[("FDASH_ROOTS", "not a list of roots")]);
    core.send_start(folder.path());
    Core::assert_ready(core.message().await);
}

#[test]
fn needs_the_app() {
    let mut command = Command::new(env!("CARGO_BIN_EXE_fdash-server"));
    let output = command.arg("desktop").output().expect("it starts");
    let errors = String::from_utf8_lossy(&output.stderr);
    assert_eq!(output.status.code(), Some(64), "{errors}");
    assert!(errors.contains("must be started by the app"), "{errors}");
}
