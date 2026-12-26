//! The real executable as the core of the desktop app, over its link.

#![expect(
    clippy::disallowed_methods,
    clippy::expect_used,
    clippy::panic,
    reason = "tests start processes and end where their own setup is wrong"
)]

#[path = "../../adapters/tests/support/node_build.rs"]
mod node_build;

use std::fs;
use std::net::TcpListener;
use std::path::Path;
use std::process::Command;
use std::time::Duration;

use fdash_adapters::process::ChildProcessLauncher;
use fdash_application::ports::{
    ExitStatus, IncomingStream, LinkEvent, ProcessLauncher as _, ProcessSpec, Program,
    StartedProcess,
};
use fdash_contracts::{API_VERSION, Contract as _, DesktopLinkCoreMessage};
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
        Self::spawn_with(env!("CARGO_BIN_EXE_fdash-server"), &["desktop"], env)
    }

    fn spawn_with(program: &str, args: &[&str], env: &[(&str, &str)]) -> Self {
        let launcher = ChildProcessLauncher::new("node".into(), std::env::vars_os().collect());
        let env = env.iter().copied().chain([("FDASH_LOG_LEVEL", "error")]);
        let started = launcher.spawn(&ProcessSpec {
            program: Program::Executable(program.to_owned()),
            args: args.iter().map(|&arg| arg.to_owned()).collect(),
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

    /// The next text for window `id`, however it comes, as JSON text.
    async fn window_text(&mut self, id: &str) -> String {
        let (mut announced, mut streams) = (None, Vec::new());
        loop {
            match self.next().await {
                LinkEvent::Stream(stream) => streams.push(stream),
                LinkEvent::Message(message, _) => {
                    match DesktopLinkCoreMessage::parse(message).expect("a message of the link") {
                        DesktopLinkCoreMessage::WindowMessage(said) => {
                            assert_eq!(said.window_id, id);
                            return said.text.to_string_lossy().into_owned();
                        }
                        DesktopLinkCoreMessage::WindowStream(said) => announced = Some(said.stream),
                        DesktopLinkCoreMessage::StreamCredit(_) => {}
                        other => panic!("no text but {other:?}"),
                    }
                }
                other => panic!("no text but {other:?}"),
            }
            let place = streams
                .iter()
                .position(|stream| Some(u64::from(stream.id())) == announced);
            if let Some(place) = place {
                let text = whole(streams.swap_remove(place)).await;
                return String::from_utf8(text).expect("a text");
            }
        }
    }

    /// Sends one message of the page of window `id`.
    fn say(&self, id: &str, text: &str) {
        let text = Json::from(text).to_text();
        let message = format!(r#"{{"type":"window.message","windowId":"{id}","text":{text}}}"#);
        self.send(&message);
    }

    async fn message(&mut self) -> DesktopLinkCoreMessage {
        match self.next().await {
            LinkEvent::Message(message, _) => {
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

async fn whole(mut stream: Box<dyn IncomingStream>) -> Vec<u8> {
    let mut bytes = Vec::new();
    while let Some(part) = timeout(PATIENCE, stream.next()).await.expect("in time") {
        bytes.extend_from_slice(&part.expect("no failure"));
    }
    bytes
}

/// A plugin with a page that may read files.
const VIEWER: &str = r#"{
    "id": "viewer", "name": "Viewer", "version": "1.0.0", "api": "^0.6.0", "description": "Views",
    "capabilities": { "requires": ["frame.v2"], "uses": [] },
    "permissions": { "fs": "read", "network": [] },
    "contributes": { "viewers": [
        { "id": "viewer.text", "title": "Text", "page": "ui/index.html", "extensions": [".txt"], "mobile": true }
    ] }
}"#;

/// The root `media` in `folder/media`, the configuration that names it, and a built web app.
fn prepare(folder: &Path) {
    let media = folder.join("media");
    fs::create_dir_all(&media).expect("a folder");
    fs::write(media.join("a.txt"), "hello").expect("a file");
    let root = Json::from(media.display().to_string()).to_text();
    fs::create_dir_all(folder.join("state")).expect("a folder");
    let config = format!("[[roots]]\nid = \"media\"\npath = {root}\n");
    fs::write(folder.join("state").join("fdash.toml"), config).expect("a file");
    let web = folder.join("app").join("apps/web/dist");
    fs::create_dir_all(web.join("assets")).expect("a folder");
    fs::write(web.join("index.html"), "<p>page</p>").expect("a file");
    fs::write(web.join("assets").join("a.js"), "code").expect("a file");
    let plugin = folder.join("app").join("plugins/viewer");
    fs::create_dir_all(plugin.join("ui")).expect("a folder");
    fs::write(plugin.join("ui").join("index.html"), "<p>plugin</p>").expect("a file");
    fs::write(plugin.join("manifest.json"), VIEWER).expect("a file");
}

/// A core that is ready in a prepared folder.
async fn started_in(folder: &Path) -> Core {
    prepare(folder);
    let mut core = Core::spawn(&[]);
    core.send_start(folder);
    Core::assert_ready(core.message().await);
    core
}

const LIST: &str =
    r#"{"type":"call","id":1,"route":"listDirectory","request":{"query":{"path":"/media"}}}"#;

#[tokio::test]
async fn serves_the_json_routes_of_a_window_and_no_others() {
    let folder = tempfile::tempdir().expect("a folder");
    let mut core = started_in(folder.path()).await;
    core.send(r#"{"type":"window.open","windowId":"1"}"#);
    // Neither a message nor a window that is not open is answered.
    core.say("1", r#"{"type":"nonsense"}"#);
    core.say("2", LIST);
    core.say("1", LIST);
    let listing = core.window_text("1").await;
    assert!(listing.contains(r#""displayName":"a.txt""#), "{listing}");
    let versions = format!(r#""versions":{{"apiVersion":"{API_VERSION}","build":"9.9.9"}}}}"#);
    assert!(listing.ends_with(&versions), "{listing}");
    for (route, code) in [
        ("content", "NOT_FOUND"),
        ("nothing", "NOT_FOUND"),
        ("listDirectory", "VALIDATION_ERROR"),
    ] {
        core.say(
            "1",
            &format!(r#"{{"type":"call","id":2,"route":"{route}","request":{{}}}}"#),
        );
        let refused = core.window_text("1").await;
        let expected = format!(r#"{{"ok":false,"error":{{"error":{{"code":"{code}""#);
        assert!(refused.contains(&expected), "{refused}");
    }
    // The kind of device, which HTTP has in a header.
    for (device, answer) in [
        ("phone", r#""ok":true"#),
        ("a phone", r#""code":"VALIDATION_ERROR""#),
    ] {
        let call = r#"{"type":"call","id":3,"route":"me","request":{"device":"#;
        core.say("1", &format!(r#"{call}"{device}"}}}}"#));
        let answered = core.window_text("1").await;
        assert!(answered.contains(answer), "{answered}");
    }
}

/// The drives are those of this machine, which are only asked for their names.
#[tokio::test]
async fn shows_the_drives_unless_the_configuration_switches_them_off() {
    let folder = tempfile::tempdir().expect("a folder");
    prepare(folder.path());
    let file = folder.path().join("state").join("fdash.toml");
    let config = fs::read_to_string(&file).expect("a configuration");
    let without = format!("{config}[desktop]\ndrives = false\n");
    let drive = if cfg!(windows) {
        let path = folder.path().display().to_string();
        path.get(..1).expect("a letter").to_ascii_lowercase()
    } else {
        "filesystem".to_owned()
    };
    for (config, is_shown) in [(config, true), (without, false)] {
        fs::write(&file, config).expect("a file");
        let mut core = Core::spawn(&[]);
        core.send_start(folder.path());
        Core::assert_ready(core.message().await);
        core.send(r#"{"type":"window.open","windowId":"1"}"#);
        core.say(
            "1",
            r#"{"type":"call","id":1,"route":"listRoots","request":{}}"#,
        );
        let roots = core.window_text("1").await;
        assert!(roots.contains(r#""rootId":"media""#), "{roots}");
        let root = format!(r#""rootId":"{drive}""#);
        assert_eq!(roots.contains(&root), is_shown, "{roots}");
    }
}

/// Both are longer than a message may be.
#[tokio::test]
async fn long_texts_come_and_go_as_streams() {
    let folder = tempfile::tempdir().expect("a folder");
    let mut core = started_in(folder.path()).await;
    for number in 0..3000 {
        fs::write(folder.path().join(format!("media/{number}.txt")), "").expect("a file");
    }
    core.send(r#"{"type":"window.open","windowId":"1"}"#);
    let mut stream = core.0.process.open_stream();
    let id = stream.id();
    core.send(&format!(
        r#"{{"type":"window.stream","windowId":"1","stream":{id}}}"#
    ));
    // Waits for the stream before it.
    core.say(
        "1",
        r#"{"type":"call","id":2,"route":"nothing","request":{}}"#,
    );
    let padded = format!("{}{LIST}", " ".repeat(300_000));
    stream.write(padded.into()).await.expect("the link is open");
    stream.end().await.expect("the link is open");
    let mut texts = [core.window_text("1").await, core.window_text("1").await];
    texts.sort_by_key(String::len);
    let [refused, listing] = texts;
    assert!(refused.contains("NOT_FOUND"), "{refused}");
    assert!(listing.len() > 300_000, "{}", listing.len());
    Json::parse(&listing).expect("the whole listing");
}

#[tokio::test]
async fn speaks_the_event_protocol_of_a_window() {
    let folder = tempfile::tempdir().expect("a folder");
    let mut core = started_in(folder.path()).await;
    core.send(r#"{"type":"window.open","windowId":"1"}"#);
    core.say("1", r#"{"type":"events.open","id":"e1"}"#);
    let hello = format!(r#"{{"type":"hello","apiVersion":"{API_VERSION}"}}"#);
    let hello = Json::from(hello).to_text();
    core.say(
        "1",
        &format!(r#"{{"type":"events.send","id":"e1","text":{hello}}}"#),
    );
    let welcome = core.window_text("1").await;
    assert!(
        welcome.starts_with(r#"{"type":"events.message","id":"e1","text":"{\"type\":\"welcome\""#),
        "{welcome}"
    );
    // The connection ends with a broken message, and the same name can be opened again.
    for _ in 0..2 {
        core.say("1", r#"{"type":"events.send","id":"e1","text":"not json"}"#);
        let closed = core.window_text("1").await;
        assert_eq!(
            closed,
            r#"{"type":"events.closed","id":"e1","reason":"Invalid message"}"#
        );
        core.say("1", r#"{"type":"events.open","id":"e1"}"#);
    }
}

/// The app starts it again (brief 8.4).
#[tokio::test]
async fn a_restart_ends_the_core_with_75() {
    let folder = tempfile::tempdir().expect("a folder");
    let mut core = started_in(folder.path()).await;
    core.send(r#"{"type":"window.open","windowId":"1"}"#);
    core.say(
        "1",
        r#"{"type":"call","id":1,"route":"requestRestart","request":{"body":{"mode":"now"}}}"#,
    );
    let answer = core.window_text("1").await;
    assert!(answer.contains(r#""outcome":{"ok":true"#), "{answer}");
    assert_eq!(core.exit_code().await, ExitStatus::Code(75));
}

#[tokio::test]
async fn serves_the_web_app_over_the_scheme() {
    let folder = tempfile::tempdir().expect("a folder");
    let mut core = started_in(folder.path()).await;
    for (path, status, body) in [
        ("/", 200, "<p>page</p>"),
        ("/assets/a.js?v=1", 200, "code"),
        ("/some/folder", 200, "<p>page</p>"),
        (
            "/%2E%2E/%2E%2E/%2E%2E/plugins/viewer/manifest.json",
            200,
            "<p>page</p>",
        ),
        ("/assets/gone.js", 404, "NOT_FOUND"),
        ("/api/v1/roots", 404, "NOT_FOUND"),
    ] {
        core.send(&format!(
            r#"{{"type":"scheme.request","id":1,"method":"GET","url":"fdash://app{path}","headers":[["accept","text/html"]]}}"#
        ));
        let (mut head, mut stream) = (None, None);
        while head.is_none() || stream.is_none() {
            match core.next().await {
                LinkEvent::Stream(came) => stream = Some(came),
                LinkEvent::Message(message, _) => {
                    head = DesktopLinkCoreMessage::parse(message).ok();
                }
                other => panic!("no answer but {other:?}"),
            }
        }
        let Some(DesktopLinkCoreMessage::SchemeHead(head)) = head else {
            panic!("no head but {head:?}");
        };
        assert_eq!(head.status, status, "{path}");
        let bytes = whole(stream.expect("a body")).await;
        let text = String::from_utf8(bytes).expect("a text");
        assert!(text.contains(body), "{text}");
    }
}

#[tokio::test]
async fn writes_a_first_configuration_is_ready_and_ends_when_asked() {
    let folder = tempfile::tempdir().expect("a folder");
    // That of an older version is left as it is.
    let old = folder.path().join("state").join("fdash.yaml");
    fs::create_dir(folder.path().join("state")).expect("a folder");
    fs::write(&old, "roots: []\n").expect("a file");
    let mut core = Core::spawn(&[]);
    core.send_start(folder.path());
    Core::assert_ready(core.message().await);
    let state = folder.path().join("state");
    let config = fs::read_to_string(state.join("fdash.toml")).expect("a configuration");
    assert!(config.contains("id = \"home\""), "{config}");
    assert!(state.join("fdash.db").exists(), "the state is beside it");
    assert_eq!(fs::read_to_string(&old).expect("the file"), "roots: []\n");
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
    let config = folder.path().join("state").join("fdash.toml");
    fs::write(&config, "[server]\nport = 'many'\n").expect("a file");
    let mut core = Core::spawn(&[]);
    core.send_start(folder.path());
    let DesktopLinkCoreMessage::Failed(failed) = core.message().await else {
        panic!("it must not start");
    };
    let message = failed.message.to_string_lossy();
    assert!(message.contains("server.port"), "{message}");
    assert_eq!(core.exit_code().await, ExitStatus::Code(1));
    let kept = fs::read_to_string(&config).expect("the file");
    assert_eq!(kept, "[server]\nport = 'many'\n");
}

/// The port of the file is taken, so a core that opened it could not start.
#[tokio::test]
async fn opens_no_port() {
    let folder = tempfile::tempdir().expect("a folder");
    let taken = TcpListener::bind("127.0.0.1:0").expect("a port");
    let port = taken.local_addr().expect("its address").port();
    let root = Json::from(folder.path().display().to_string()).to_text();
    let config = format!(
        "[server]\nhost = '127.0.0.1'\nport = {port}\n[[roots]]\nid = 'media'\npath = {root}\n"
    );
    fs::create_dir(folder.path().join("state")).expect("a folder");
    fs::write(folder.path().join("state").join("fdash.toml"), config).expect("a file");
    let mut core = Core::spawn(&[]);
    core.send_start(folder.path());
    Core::assert_ready(core.message().await);
}

/// Electron leaves files, sockets and its debugging port open in what it starts.
#[cfg(target_os = "linux")]
#[tokio::test]
async fn keeps_nothing_open_that_the_app_left_open() {
    let folder = tempfile::tempdir().expect("a folder");
    let left = folder.path().join("left-open");
    fs::write(&left, "").expect("a file");
    let left = left.display().to_string();
    let script = r#"exec 9<"$1"; exec "$0" desktop"#;
    let executable = env!("CARGO_BIN_EXE_fdash-server");
    let mut core = Core::spawn_with("/bin/sh", &["-c", script, executable, &left], &[]);
    core.send_start(folder.path());
    Core::assert_ready(core.message().await);
    let pid = core.0.process.pid();
    let open: Vec<_> = fs::read_dir(format!("/proc/{pid}/fd"))
        .expect("its descriptors")
        .filter_map(|entry| fs::read_link(entry.ok()?.path()).ok())
        .collect();
    let state = folder.path().join("state").join("fdash.db");
    assert!(open.contains(&state), "{open:?}");
    assert!(!open.contains(&left.into()), "{open:?}");
}

/// The variables of a server must not reach a desktop app that runs beside it.
#[tokio::test]
async fn reads_no_roots_from_the_environment() {
    let folder = tempfile::tempdir().expect("a folder");
    let mut core = Core::spawn(&[("FDASH_ROOTS", "not a list of roots")]);
    core.send_start(folder.path());
    Core::assert_ready(core.message().await);
}

/// Runs `fixture`, the app without Electron, with the core in a prepared folder, and answers its output.
#[track_caller]
fn run_app(fixture: &str) -> String {
    node_build::assert_built(&["packages/contracts", "apps/desktop"]);
    let folder = tempfile::tempdir().expect("a folder");
    prepare(folder.path());
    let output = Command::new("node")
        .arg(format!("tests/fixtures/{fixture}"))
        .arg(env!("CARGO_BIN_EXE_fdash-server"))
        .arg(folder.path())
        .output()
        .expect("node runs");
    let errors = String::from_utf8_lossy(&output.stderr);
    assert!(output.status.success(), "{:?} {errors}", output.status);
    String::from_utf8(output.stdout).expect("a text")
}

/// Content, plugin pages, capabilities, uploads, stopped readers and the limits.
#[test]
fn the_page_gets_files_over_the_scheme() {
    assert_eq!(run_app("desktop-requests.mjs"), "");
}

/// The app's own `CoreProcess` starts it from Node: pages, events, a restart, a crash, the end.
#[test]
fn the_app_runs_it_as_its_core() {
    let seen = run_app("desktop-app.mjs");
    let expected = r#"{
        "page": [200, "<p>page</p>"],
        "names": [["a.txt"], ["a.txt"], ["a.txt"]],
        "event": "welcome",
        "restart": true,
        "closedChannels": 3,
        "afterStop": 503,
        "problems": [],
        "missing": true,
        "log": [
            "The fdash core asked for a restart",
            "The fdash core exited unexpectedly",
            "The fdash core stopped",
            "The fdash core cannot start"
        ]
    }"#;
    assert_eq!(Json::parse(&seen), Json::parse(expected));
}

#[test]
fn needs_the_app() {
    let mut command = Command::new(env!("CARGO_BIN_EXE_fdash-server"));
    let output = command.arg("desktop").output().expect("it starts");
    let errors = String::from_utf8_lossy(&output.stderr);
    assert_eq!(output.status.code(), Some(64), "{errors}");
    assert!(errors.contains("must be started by the app"), "{errors}");
}
