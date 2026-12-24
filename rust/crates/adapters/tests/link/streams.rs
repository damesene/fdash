//! Raw bytes in both directions (ADR-0014).

use bytes::Bytes;
use fdash_application::ports::{
    ExitStatus, IncomingStream, KillSignal, OutgoingStream, StreamError,
};
use fdash_contracts::LINK_WINDOW_BYTES;
use fdash_json::Json;
use futures_util::future::join3;

use super::{number, peers, run, spec, start};

const CHUNK: usize = 1 << 20;
const SEGMENT: usize = 1 << 16;
/// More than the buffers of a link hold, so that both sides wait for each other.
const CHUNKS: usize = 24;

/// Segment n of the content holds the byte n % 251, as in the peers.
fn pattern_at(offset: usize) -> u8 {
    u8::try_from(offset / SEGMENT % 251).expect("below 251")
}

fn chunk(index: usize) -> Bytes {
    let segments =
        (0..CHUNK / SEGMENT).map(|segment| pattern_at(index * CHUNK + segment * SEGMENT));
    segments
        .flat_map(|byte| std::iter::repeat_n(byte, SEGMENT))
        .collect::<Vec<u8>>()
        .into()
}

async fn send_all(mut stream: Box<dyn OutgoingStream>) {
    for index in 0..CHUNKS {
        stream.write(chunk(index)).await.expect("the link is open");
    }
    stream.end().await.expect("the link is open");
}

async fn receive_all(stream: &mut dyn IncomingStream) {
    let mut count = 0;
    while let Some(part) = stream.next().await {
        let part = part.expect("the stream goes on");
        let intact = part
            .iter()
            .enumerate()
            .step_by(512)
            .all(|(at, byte)| *byte == pattern_at(count + at));
        assert!(intact, "changed after {count}");
        count += part.len();
    }
    assert_eq!(count, CHUNKS * CHUNK);
}

#[test]
fn streams_cross_both_ways_at_once() {
    for program in peers() {
        run(async {
            let mut child = start(&spec(program));
            child.of_type("ready").await;
            let [first, second] = [(), ()].map(|()| child.started.process.open_stream());
            assert_eq!([first.id(), second.id()], [1, 2]);
            let sending = [first, second].map(|stream| async move { send_all(stream).await });
            let [first, second] = sending;
            child.send(&format!(r#"{{"type":"send","bytes":{}}}"#, CHUNKS * CHUNK));
            let receiving = async {
                let mut stream = child.stream().await;
                receive_all(&mut *stream).await;
                for _ in 0..2 {
                    let received = child.of_type("received").await;
                    assert_eq!(received.get("intact"), Some(&Json::Bool(true)));
                    let expected = f64::from(u32::try_from(CHUNKS * CHUNK).expect("a size"));
                    assert!((number(&received, "bytes") - expected).abs() < 0.5);
                }
            };
            join3(first, second, receiving).await;
        });
    }
}

#[test]
fn an_aborted_stream_fails_at_the_other_side() {
    for program in peers() {
        run(async {
            let mut child = start(&spec(program));
            child.of_type("ready").await;
            let mut stream = child.started.process.open_stream();
            stream.write(chunk(0)).await.expect("the link is open");
            drop(stream);
            let failed = child.of_type("streamFailed").await;
            let message = failed.get("message").expect("a message");
            assert!(message.to_text().contains("Stream aborted by sender"));

            child.send(r#"{"type":"send","bytes":1048576,"abort":true}"#);
            let mut stream = child.stream().await;
            let mut last = None;
            while let Some(part) = stream.next().await {
                last = Some(part);
            }
            assert_eq!(last, Some(Err(StreamError::Aborted)));
        });
    }
}

#[test]
fn streams_fail_when_the_peer_dies() {
    for program in peers() {
        run(async {
            let mut child = start(&spec(program));
            child.of_type("ready").await;
            child.send(&format!(r#"{{"type":"send","bytes":{}}}"#, 1 << 30));
            let mut incoming = child.stream().await;
            let mut outgoing = child.started.process.open_stream();
            incoming.next().await.expect("bytes").expect("no error");
            child.started.process.kill(KillSignal::Kill);
            let mut last = None;
            while let Some(part) = incoming.next().await {
                last = Some(part);
            }
            assert_eq!(last, Some(Err(StreamError::Disconnected)));
            while outgoing.write(chunk(0)).await.is_ok() {}
            assert_eq!(child.exit().await, ExitStatus::Signal("SIGKILL".to_owned()));
        });
    }
}

#[test]
fn a_stream_that_is_dropped_does_not_hold_up_others() {
    for program in peers() {
        run(async {
            let mut child = start(&spec(program));
            child.of_type("ready").await;
            let request = format!(r#"{{"type":"send","bytes":{}}}"#, CHUNKS * CHUNK);
            child.send(&request);
            drop(child.stream().await);
            child.send(&request);
            let mut second = child.stream().await;
            receive_all(&mut *second).await;
        });
    }
}

/// A cancel and a heartbeat must come through while downloads wait for their readers.
#[test]
fn streams_that_nobody_reads_hold_up_neither_messages_nor_other_streams() {
    for program in peers() {
        run(async {
            let mut child = start(&spec(program));
            child.of_type("ready").await;
            let mut stopped = Vec::new();
            for _ in 0..6 {
                child.send(&format!(r#"{{"type":"send","bytes":{}}}"#, 1 << 30));
                stopped.push(child.stream().await);
            }
            child.send(r#"{"type":"cancel"}"#);
            child.of_type("echo").await;
            child.send(&format!(r#"{{"type":"send","bytes":{}}}"#, CHUNKS * CHUNK));
            receive_all(&mut *child.stream().await).await;
            send_all(child.started.process.open_stream()).await;
            child.of_type("received").await;
        });
    }
}

/// Bytes that nobody has read must outlive a sender that has finished and gone: a download over a slow
/// connection. The credit lets the sender finish at most this much without a reader.
#[test]
fn a_reader_slower_than_the_peer_gets_the_end_of_a_finished_stream() {
    let bytes = usize::try_from(LINK_WINDOW_BYTES).expect("a size");
    for program in peers() {
        run(async {
            let mut child = start(&spec(program));
            child.of_type("ready").await;
            child.send(&format!(r#"{{"type":"sendAndExit","bytes":{bytes}}}"#));
            let mut stream = child.stream().await;
            assert_eq!(child.exit().await, ExitStatus::Code(0));
            let mut count = 0;
            while let Some(part) = stream.next().await {
                count += part.expect("the peer finished the stream").len();
            }
            assert_eq!(count, bytes);
        });
    }
}
