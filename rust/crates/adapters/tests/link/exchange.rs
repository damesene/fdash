//! Messages in both directions, and how a link ends.

use fdash_application::ports::ExitStatus;
use fdash_json::Json;

use super::processes::until_gone;
use super::{executable, fixture, peers, run, rust_peer, spec, start};

#[test]
fn a_child_echoes_messages_and_exits_when_the_link_closes() {
    let children = [fixture("echo-child.mjs")].into_iter().chain(peers());
    for program in children {
        run(async {
            let mut child = start(&spec(program));
            child.of_type("ready").await;
            let text = r#"{"text":"ž \ud800 \\ \n","list":[1.5,null,[]]}"#;
            assert!(child.send(text));
            let echo = child.of_type("echo").await;
            let sent = Json::parse(text).expect("a message");
            assert_eq!(echo.get("message"), Some(&sent));
            child.started.process.close();
            assert!(!child.send("{}"));
            assert_eq!(child.exit().await, ExitStatus::Code(0));
        });
    }
}

#[test]
fn a_large_message_arrives_whole() {
    for program in peers() {
        run(async {
            let mut child = start(&spec(program));
            child.of_type("ready").await;
            let text = "x".repeat(3 << 20);
            child.send(&format!("{{\"text\":\"{text}\"}}"));
            let echo = child.of_type("echo").await;
            let message = echo.get("message").and_then(Json::as_object);
            let answered = message.and_then(|message| message.get("text"));
            let same = answered.is_some_and(|answered| *answered == Json::from(text));
            assert!(same, "the text has changed");
        });
    }
}

#[test]
fn the_last_message_of_a_child_that_closes_its_link_arrives() {
    for program in [fixture("closing-peer.mjs"), executable(rust_peer())] {
        run(async {
            let mut child = start(&spec(program));
            child.of_type("ready").await;
            child.send(r#"{"type":"finish"}"#);
            child.of_type("last").await;
            assert_eq!(child.exit().await, ExitStatus::Code(0));
        });
    }
}

#[test]
fn a_message_that_was_waited_for_arrives_although_the_child_ends_at_once() {
    run(async {
        let mut child = start(&spec(executable(rust_peer())));
        child.of_type("ready").await;
        child.send(r#"{"type":"vanish"}"#);
        // The child has ended before anything is read.
        until_gone(child.started.process.pid()).await;
        child.of_type("last").await;
        assert_eq!(child.exit().await, ExitStatus::Code(0));
    });
}
