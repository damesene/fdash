//! Counterpart of the first part of `apps/worker/src/main.process.test.ts`: the executable reads what it is
//! asked for and ends without a panic.

#![expect(
    clippy::disallowed_methods,
    clippy::expect_used,
    reason = "starts the executable as a user does"
)]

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

#[test]
fn the_server_says_what_is_missing() {
    assert_ends(&[], 1, "not ported yet");
}
