//! No counterpart: Node queues what does not fit into a pipe. A Rust thread that has to know that its
//! messages are written waits in the write, as long as the parent does not read.

use std::sync::mpsc;
use std::thread;
use std::time::Duration;

use fdash_contracts::{LinkFrameDecoder, LinkFrameEncoder, LinkFrameEvent, LinkFrameKind};
use fdash_json::Json;
use fdash_os::process::{self, Child, ChildSpec, ExitStatus, LinkEnds, Signal};

use super::{LIMIT, rust_peer};

/// Time for the child to fill the link and to wait.
const FILLED: Duration = Duration::from_millis(500);

fn start_peer() -> (Child, LinkEnds) {
    let spec = ChildSpec {
        program: rust_peer().into(),
        env: std::env::vars_os().collect(),
        ..ChildSpec::default()
    };
    process::spawn(&spec).expect("the process starts")
}

/// A child that waits until 8 MB of messages are written. Nobody reads them yet.
fn child_at_a_full_link() -> (Child, LinkEnds) {
    let (child, ends) = start_peer();
    let ask = r#"{"type":"vanish","bytes":8000}"#;
    let header = header(&mut LinkFrameEncoder::default(), ask.len());
    let frame = [&header, ask.as_bytes()].concat();
    ends.to_peer.write_all(&frame).expect("the child reads");
    thread::sleep(FILLED);
    (child, ends)
}

/// The header of a message.
fn header(encoder: &mut LinkFrameEncoder, length: usize) -> Vec<u8> {
    let header = encoder.header(LinkFrameKind::Message, 0, length);
    header.expect("a good frame").to_vec()
}

/// How the child ended; a child that does not end fails the test.
fn end_of(child: Child) -> ExitStatus {
    let (ended, end) = mpsc::channel();
    thread::spawn(move || ended.send(child.wait()));
    let status = end.recv_timeout(LIMIT).expect("the child ends in time");
    status.expect("a status")
}

fn type_of(message: &Json) -> Option<&Json> {
    message.as_object()?.get("type")
}

/// Everything the child sends until its end.
fn messages(ends: &LinkEnds) -> Vec<Json> {
    let mut decoder = LinkFrameDecoder::default();
    let (mut messages, mut message) = (Vec::new(), Vec::new());
    let mut buffer = vec![0; 1 << 16];
    loop {
        let read = ends.from_peer.read(&mut buffer).expect("the link goes on");
        if read == 0 {
            return messages;
        }
        let mut rest = buffer.get(..read).unwrap_or_default();
        while let Some(event) = decoder.next(&mut rest) {
            if event == LinkFrameEvent::Close {
                return messages;
            }
            let LinkFrameEvent::Message { bytes, last } = event else {
                panic!("no message but {event:?}");
            };
            message.extend_from_slice(bytes);
            if last {
                let text = String::from_utf8(std::mem::take(&mut message)).expect("a text");
                messages.push(Json::parse(&text).expect("a message"));
            }
        }
    }
}

#[test]
fn a_late_reader_gets_everything_in_order() {
    let (child, ends) = child_at_a_full_link();
    let mut messages = messages(&ends).into_iter();
    let last = messages.next_back().expect("a message");
    assert_eq!(type_of(&last), Some(&"last".into()));
    let indexes = messages.filter_map(|message| {
        let object = message.as_object()?;
        object.get("index").map(Json::to_text)
    });
    assert!(indexes.eq((0..1000).map(|index| index.to_string())));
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

/// The child checks its parent as the parent checks the child.
#[test]
fn a_child_ends_when_its_parent_sends_something_else_than_frames() {
    let mut second = LinkFrameEncoder::default();
    header(&mut second, 1);
    let mut too_long = header(&mut LinkFrameEncoder::default(), 1);
    too_long.truncate(8);
    too_long.extend([0xff; 4]);
    let not_json = [header(&mut LinkFrameEncoder::default(), 1), b"{".to_vec()].concat();
    for bytes in [
        b"text\n".to_vec(),
        header(&mut second, 1),
        too_long,
        not_json,
    ] {
        let (child, ends) = start_peer();
        ends.to_peer.write_all(&bytes).expect("the child reads");
        // The exit code of a child that was sent something invalid.
        assert_eq!(end_of(child), ExitStatus::Code(6), "{bytes:?}");
    }
}
