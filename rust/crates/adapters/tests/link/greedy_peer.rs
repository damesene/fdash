//! No counterpart: a child that keeps the rules of the frames and tries to fill the memory of the core
//! (ADR-0014, amendment of 2026-12-24). Each attack runs in a process of its own, whose memory is looked at.

use std::process::Command;

use fdash_application::ports::{IncomingStream, LinkEvent, Program};
use fdash_json::Json;
use fdash_os::process::resident_bytes;

use super::{FIXTURES, file, run, spec, start};

/// More than what a link may keep, with what the system's allocator adds.
const MOST_BYTES: u64 = 400 << 20;

fn memory() -> u64 {
    resident_bytes(std::process::id()).expect("the memory of this process")
}

const REFUSED: &str = "Too much of its streams is unread";
const DONE: &str = "done";

const REFUSED_MESSAGE: &str = "Too much of what it sent is not handled yet";
const TOO_LARGE: &str =
    "A message of 32000003 bytes is too large, because its values would take more than 256 MiB";

/// Takes what a greedy child sends and reads none of its streams, until `expected` ends that. Its
/// messages stay unhandled.
async fn endure(attack: &str, times: &str, expected: &str) {
    let mut asked = spec(Program::Node {
        entry: file(&format!("{FIXTURES}/greedy-peer.mjs")),
        runtime_args: Vec::new(),
        permissions: None,
    });
    asked.args = vec![attack.to_owned(), times.to_owned()];
    let before = memory();
    let mut child = start(&asked);
    let mut unhandled = Vec::new();
    let mut unread: Vec<Box<dyn IncomingStream>> = Vec::new();
    let end = loop {
        match child.started.events.recv().await.expect("the link goes on") {
            LinkEvent::Stream(stream) if attack == "pinnedReads" && stream.id() == 2 => {
                drop(stream);
                // The child waits for it: its reader has gone.
                assert!(child.send("{}"), "the link is open");
            }
            LinkEvent::Stream(stream) => unread.push(stream),
            LinkEvent::Message(Json::Text(_), _) => break DONE.to_owned(),
            LinkEvent::Message(message, held) => unhandled.push((message, held)),
            LinkEvent::Invalid(problem) => break problem,
            other => panic!("the link ended without a reason: {other:?}"),
        }
    };
    let grown = memory().saturating_sub(before);
    let kept = (unread.len(), unhandled.len());
    assert!(
        grown < MOST_BYTES,
        "{grown} bytes for {kept:?} streams and messages"
    );
    assert_eq!(end, expected);
}

#[test]
#[ignore = "what the next test runs to have its memory for itself, not a test"]
fn a_core_endures() {
    let attack = std::env::var("FDASH_TEST_ATTACK").expect("the attack");
    let mut words = attack.splitn(3, ' ');
    let [attack, times, end] = [(); 3].map(|()| words.next().expect("three parts"));
    run(endure(attack, times, end));
}

#[test]
fn a_peer_cannot_fill_the_memory_within_the_rules_of_the_link() {
    for (attack, end) in [
        ("tinyParts 8", REFUSED),
        ("pinnedReads 4000", DONE),
        ("emptyStreams 2000000", REFUSED),
        ("smallMessages 4000000", REFUSED_MESSAGE),
        ("nestedMessage 8000000", TOO_LARGE),
        ("nestedMessage 100000", DONE),
    ] {
        let output = Command::new(std::env::current_exe().expect("this program"))
            .args([
                "--ignored",
                "--exact",
                "greedy_peer::a_core_endures",
                "--nocapture",
            ])
            .env("FDASH_TEST_ATTACK", format!("{attack} {end}"))
            .output()
            .expect("the test runs");
        let errors = String::from_utf8_lossy(&output.stderr);
        assert!(output.status.success(), "{attack}: {errors}");
    }
}
