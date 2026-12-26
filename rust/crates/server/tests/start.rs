//! The executable reads what it is asked for and ends without a panic.

#![expect(
    clippy::disallowed_methods,
    clippy::expect_used,
    reason = "starts the executable as a user does"
)]

use std::fs;
use std::path::Path;
use std::process::{Command, Output};

fn fdash_server(arguments: &[&str]) -> Output {
    let mut command = Command::new(env!("CARGO_BIN_EXE_fdash-server"));
    command.args(arguments).output().expect("it starts")
}

#[track_caller]
fn assert_ends(arguments: &[&str], code: i32, reason: &str) {
    let output = fdash_server(arguments);
    let errors = String::from_utf8_lossy(&output.stderr);
    assert_eq!(output.status.code(), Some(code), "{errors}");
    assert!(errors.contains(reason), "{errors}");
    assert_eq!(String::from_utf8_lossy(&output.stdout), "");
}

#[test]
fn a_worker_needs_a_server() {
    assert_ends(
        &["--fdash-job=job-1"],
        64,
        "must be started by the fdash server",
    );
}

#[test]
fn unknown_arguments_are_refused() {
    assert_ends(&["--port", "80"], 64, "Unknown arguments: --port 80");
}

/// A server that must not start, with its state in `folder`.
#[track_caller]
fn assert_does_not_start(folder: &Path, reason: &str) {
    let mut command = Command::new(env!("CARGO_BIN_EXE_fdash-server"));
    command.env("FDASH_CONFIG", folder.join("fdash.toml"));
    command.env("FDASH_APP_DIR", folder);
    let output = command.output().expect("it starts");
    let errors = String::from_utf8_lossy(&output.stderr);
    assert_eq!(output.status.code(), Some(1), "{errors}");
    assert!(errors.contains(reason), "{errors}");
}

#[test]
fn a_mistake_in_the_configuration_stops_the_start() {
    let folder = tempfile::tempdir().expect("a folder");
    fs::write(
        folder.path().join("fdash.toml"),
        "[server]\nport = 'many'\n",
    )
    .expect("a file");
    assert_does_not_start(folder.path(), "server.port");
}

/// Without roots it stops, and says where those of an older version are.
#[test]
fn an_old_configuration_is_named_when_there_are_no_roots() {
    let folder = tempfile::tempdir().expect("a folder");
    fs::write(folder.path().join("fdash.yaml"), "roots: []\n").expect("a file");
    assert_does_not_start(folder.path(), "fdash.yaml is not read any more");
}

/// It is never silently replaced (brief 10.2).
#[test]
fn a_broken_state_file_stops_the_start() {
    let folder = tempfile::tempdir().expect("a folder");
    let media = folder.path().join("media").display().to_string();
    fs::create_dir(&media).expect("a folder");
    let roots = format!("[[roots]]\nid = 'media'\npath = '{media}'\n");
    fs::write(folder.path().join("fdash.toml"), roots).expect("a file");
    let user = folder.path().join("users").join("owner");
    fs::create_dir_all(&user).expect("a folder");
    fs::write(user.join("settings.json"), "{ broken").expect("a file");
    assert_does_not_start(folder.path(), "settings.json");
    let kept = fs::read_to_string(user.join("settings.json")).expect("the file");
    assert_eq!(kept, "{ broken");
}
