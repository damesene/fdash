//! The link in memory keeps the promises of `MessageTransport`.

use fdash_application::ports::{
    IncomingStream, LinkEvent, LinkEvents, MessageTransport, StreamError,
};
use fdash_application::testing::{run, transport_pair};
use fdash_json::Json;

fn next(events: &mut LinkEvents) -> LinkEvent {
    run(events.recv()).unwrap()
}

fn stream(events: &mut LinkEvents) -> Box<dyn IncomingStream> {
    match next(events) {
        LinkEvent::Stream(stream) => stream,
        other => unreachable_event(&other),
    }
}

#[expect(clippy::panic, reason = "ends the test")]
fn unreachable_event(event: &LinkEvent) -> ! {
    panic!("{event:?} instead of a stream")
}

#[test]
fn messages_and_streams_arrive_until_either_end_closes_the_link() {
    let [(near, _near_events), (far, mut events)] = transport_pair();
    assert!(near.send(r#"{"a":1}"#.to_owned()));
    let message = next(&mut events);
    let expected = Json::parse(r#"{"a":1}"#).unwrap();
    assert!(matches!(message, LinkEvent::Message(json, _) if json == expected));

    let mut outgoing = near.open_stream();
    run(outgoing.write("ab".into())).unwrap();
    run(outgoing.write("cd".into())).unwrap();
    run(outgoing.end()).unwrap();
    let mut incoming = stream(&mut events);
    assert_eq!(run(incoming.next()), Some(Ok("ab".into())));
    assert_eq!(incoming.next_blocking(), Some(Ok("cd".into())));
    assert_eq!(run(incoming.next()), None);
    assert_eq!(run(incoming.next()), None);

    far.close();
    assert!(matches!(next(&mut events), LinkEvent::Disconnected));
    assert!(!near.send("1".to_owned()));
    assert!(run(near.open_stream().write("x".into())).is_err());
}

#[test]
fn a_stream_without_its_end_fails() {
    let [(near, _near_events), (_far, mut events)] = transport_pair();
    drop(near.open_stream());
    let mut aborted = stream(&mut events);
    assert_eq!(run(aborted.next()), Some(Err(StreamError::Aborted)));
    assert_eq!(run(aborted.next()), None);

    near.open_stream().fail(7);
    let mut failed = stream(&mut events);
    assert_eq!(run(failed.next()), Some(Err(StreamError::Failed(7))));
    assert_eq!(run(failed.next()), None);

    let _open = near.open_stream();
    let mut cut = stream(&mut events);
    near.close();
    assert_eq!(run(cut.next()), Some(Err(StreamError::Disconnected)));
}
