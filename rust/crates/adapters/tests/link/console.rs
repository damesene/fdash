//! Only Windows opens a console for a child whose parent has none: a server that runs as a service or
//! a scheduled task must not make a window appear for each worker.

use std::os::windows::process::CommandExt as _;
use std::process::{Command, Stdio};

use fdash_application::ports::Program;

use super::{file, run, spec, start};

const DETACHED_PROCESS: u32 = 8;

#[test]
#[ignore = "the parent without a console that the next test starts, not a test"]
fn parent_without_a_console() {
    run(async {
        let mut child = start(&spec(Program::Node {
            entry: file("packages/adapters-node/test-fixtures/console-probe.mjs"),
            runtime_args: vec!["--disable-warning=ExperimentalWarning".to_owned()],
            permissions: None,
        }));
        let report = child
            .message("visible", fdash_json::Json::Bool(false))
            .await;
        println!("{}", fdash_json::Json::Object(report).to_text());
    });
}

#[test]
fn no_console_window_opens_when_the_parent_has_none() {
    let output = Command::new(std::env::current_exe().expect("this program"))
        .args([
            "--ignored",
            "--exact",
            "console::parent_without_a_console",
            "--nocapture",
        ])
        .creation_flags(DETACHED_PROCESS)
        .stdin(Stdio::null())
        .output()
        .expect("the parent runs");
    let text = String::from_utf8_lossy(&output.stdout);
    // No window at all; Node leaves a hidden one (`ConsoleWindowClass`), and a console shown in the
    // Terminal app would have a stand-in (`PseudoConsoleWindow`).
    let expected = r#"{"kind":"","visible":false}"#;
    let errors = String::from_utf8_lossy(&output.stderr);
    assert!(text.contains(expected), "{text}\n{errors}");
}
