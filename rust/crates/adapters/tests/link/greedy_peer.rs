//! No counterpart: a child that keeps the rules of the frames and tries to fill the memory of the core
//! (ADR-0014, amendment of 2026-12-24). Each attack runs in a process of its own, whose memory is looked at.

use std::process::{Child, Command, Stdio};

use fdash_application::ports::{IncomingStream, KillSignal, LinkEvent, Program};
use fdash_json::Json;
use fdash_os::process::resident_bytes;

use super::{FIXTURES, Peer, file, run, spec, start};

/// More than what a link may keep, with what the system's allocator adds.
const MOST_BYTES: u64 = 400 << 20;

fn memory() -> u64 {
    resident_bytes(std::process::id()).expect("the memory of this process")
}

const REFUSED: &str = "Too much of its streams is unread";
const DONE: &str = "done";

const REFUSED_MESSAGE: &str = "Too much of what it sent is not handled yet";
const TOO_LARGE: &str = "A message of 32000003 bytes is too large, because its values would take more than 256 MiB: select fewer items";

/// How many messages `{"a":0}` a link holds: each counts its 7 bytes, an object and a fixed part.
const MOST_MESSAGES: usize = (256 << 20) / (7 + 128 + 1024);

/// A child that sends this many small messages at least, and those that fill its link.
async fn full_link(attack: &str, times: usize) -> (Peer, Vec<LinkEvent>) {
    let mut asked = spec(Program::Node {
        entry: file(&format!("{FIXTURES}/greedy-peer.mjs")),
        runtime_args: Vec::new(),
        permissions: None,
    });
    asked.args = vec![attack.to_owned(), times.to_string()];
    let mut child = start(&asked);
    let mut unhandled = Vec::new();
    while unhandled.len() < MOST_MESSAGES {
        let event = child.started.events.recv().await.expect("a message");
        assert!(matches!(event, LinkEvent::Message(..)), "{event:?}");
        unhandled.push(event);
    }
    (child, unhandled)
}

#[test]
fn a_full_link_goes_on_when_its_messages_are_handled() {
    run(async {
        let (mut child, unhandled) = full_link("smallMessages", 600_000).await;
        assert!(child.started.events.try_recv().is_err());
        drop(unhandled);
        let mut more = 0;
        loop {
            match child.started.events.recv().await.expect("the link goes on") {
                LinkEvent::Message(Json::Text(_), _) => break,
                LinkEvent::Message(..) => more += 1,
                other => panic!("the link ended: {other:?}"),
            }
        }
        assert!(MOST_MESSAGES + more >= 600_000, "{more}");
    });
}

/// It would otherwise be told only when the link gives up waiting, and what was on the way would be lost.
#[test]
fn the_end_of_a_killed_child_with_a_full_link_is_told_at_once() {
    run(async {
        let (mut child, _unhandled) = full_link("smallMessages", 4_000_000).await;
        child.started.process.kill(KillSignal::Kill);
        let mut ends = Vec::new();
        let mut last_messages = 0;
        while !matches!(ends.last(), Some(LinkEvent::Exited(_))) {
            match child.started.events.recv().await.expect("the end") {
                LinkEvent::Message(..) => last_messages += 1,
                end => ends.push(end),
            }
        }
        assert!(matches!(&*ends, [LinkEvent::Disconnected, _]), "{ends:?}");
        assert_ne!(last_messages, 0);
    });
}

/// The first of them is a part of a stream, which must not hide what follows.
#[test]
fn the_last_words_of_a_killed_child_with_a_full_link_arrive() {
    run(async {
        let (mut child, _unhandled) = full_link("lastWords", MOST_MESSAGES).await;
        let mut last = Vec::new();
        while !matches!(last.last(), Some(LinkEvent::Exited(_))) {
            last.push(child.started.events.recv().await.expect("the end"));
        }
        let [
            LinkEvent::Stream(_),
            LinkEvent::Message(..),
            LinkEvent::Message(..),
            LinkEvent::Disconnected,
            LinkEvent::Exited(_),
        ] = &*last
        else {
            panic!("{last:?}");
        };
    });
}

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
    // Side by side, because a link waits before it refuses.
    let attacks = [
        ("tinyParts 8", REFUSED),
        ("emptyStreams 2000000", REFUSED),
        ("smallMessages 4000000", REFUSED_MESSAGE),
        ("pinnedReads 4000", DONE),
        ("nestedMessage 8000000", TOO_LARGE),
        ("nestedMessage 100000", DONE),
    ];
    let (side_by_side, others) = attacks.split_at(3);
    let running: Vec<_> = side_by_side.iter().map(|attack| begin(*attack)).collect();
    for (attack, child) in side_by_side.iter().zip(running) {
        assert_endured(attack.0, child);
    }
    for attack in others {
        assert_endured(attack.0, begin(*attack));
    }
}

fn begin((attack, end): (&str, &str)) -> Child {
    Command::new(std::env::current_exe().expect("this program"))
        .args([
            "--ignored",
            "--exact",
            "greedy_peer::a_core_endures",
            "--nocapture",
        ])
        .env("FDASH_TEST_ATTACK", format!("{attack} {end}"))
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("the test runs")
}

fn assert_endured(attack: &str, child: Child) {
    let output = child.wait_with_output().expect("the test ends");
    let errors = String::from_utf8_lossy(&output.stderr);
    assert!(output.status.success(), "{attack}: {errors}");
}
