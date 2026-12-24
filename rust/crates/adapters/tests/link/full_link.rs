//! No counterpart: Node queues what does not fit into a pipe. A Rust thread that has to know that its
//! messages are written waits in the write, as long as the parent does not read.

use std::sync::mpsc;
use std::thread;
use std::time::Duration;

use fdash_json::Json;
use fdash_os::process::{self, Child, ChildSpec, ExitStatus, LinkEnds, Signal};

use super::{LIMIT, rust_peer};

/// Time for the child to fill the link and to wait.
const FILLED: Duration = Duration::from_millis(500);

/// A child that waits until 8 MB of messages are written. Nobody reads them yet.
fn child_at_a_full_link() -> (Child, LinkEnds) {
    let spec = ChildSpec {
        program: rust_peer().into(),
        env: std::env::vars_os().collect(),
        ..ChildSpec::default()
    };
    let (child, ends) = process::spawn(&spec).expect("the process starts");
    let ask = r#"{"type":"vanish","bytes":8000}"#;
    ends.messages.write(ask).expect("the child reads");
    thread::sleep(FILLED);
    (child, ends)
}

/// How the child ended; a child that does not end fails the test.
fn end_of(child: Child) -> ExitStatus {
    let (ended, end) = mpsc::channel();
    thread::spawn(move || ended.send(child.wait()));
    let status = end.recv_timeout(LIMIT).expect("the child ends in time");
    status.expect("a status")
}

#[test]
fn a_late_reader_gets_everything_in_order() {
    let (child, ends) = child_at_a_full_link();
    let mut reader = ends.messages.reader();
    let mut indexes = Vec::new();
    loop {
        let message = reader.read_message().expect("a whole message");
        let message = message.expect("the last message comes before the end");
        let text = str::from_utf8(&message).expect("a text");
        let message = Json::parse(text).expect("a message");
        let object = message.as_object().expect("an object");
        if object.get("type") == Some(&"last".into()) {
            break;
        }
        indexes.extend(object.get("index").map(Json::to_text));
    }
    assert!(
        indexes
            .into_iter()
            .eq((0..1000).map(|index| index.to_string()))
    );
    assert_eq!(end_of(child), ExitStatus::Code(0));
}

#[test]
fn the_waiting_ends_with_the_link() {
    let (child, ends) = child_at_a_full_link();
    drop(ends);
    // The exit code of a child that learnt that its messages are lost.
    assert_eq!(end_of(child), ExitStatus::Code(4));
}

#[test]
fn a_kill_ends_a_child_that_waits() {
    let (child, _ends) = child_at_a_full_link();
    child.kill(Signal::Kill).expect("the child is killed");
    assert_eq!(end_of(child), ExitStatus::Signal(9));
}
