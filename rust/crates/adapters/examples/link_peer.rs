//! Counterpart of `packages/adapters-node/test-fixtures/binary-peer.mjs`: a child for the tests of the
//! link, started by this core and by the Node core. Sends and receives patterned streams on request.

use std::io;
use std::process::ExitCode;
use std::sync::Arc;
use std::thread;
use std::time::Duration;

use bytes::Bytes;
use fdash_adapters::process::connect_to_parent;
use fdash_application::ports::{IncomingStream, LinkEvent, MessageTransport, StreamError};
use fdash_json::Json;
use fdash_os::process::CHANNEL_FD_VARIABLE;

/// Messages of a child before its last. They fit into the buffer of the channel.
const REPORTS: usize = 1000;
const CHUNK: usize = 1 << 20;
/// Segment n of the content holds the byte n % 251.
const SEGMENT: usize = 1 << 16;

fn pattern_at(offset: usize) -> u8 {
    u8::try_from(offset / SEGMENT % 251).unwrap_or_default()
}

fn chunk(index: usize) -> Bytes {
    let offsets = (index * CHUNK..).step_by(SEGMENT).take(CHUNK / SEGMENT);
    offsets
        .flat_map(|offset| std::iter::repeat_n(pattern_at(offset), SEGMENT))
        .collect::<Vec<u8>>()
        .into()
}

fn receive(stream: &mut dyn IncomingStream) -> Result<(usize, bool), StreamError> {
    let mut count = 0;
    let mut intact = true;
    while let Some(part) = stream.next_blocking() {
        let part = part?;
        let expected = [pattern_at(count), pattern_at(count + part.len() - 1)];
        intact &= [part.first(), part.last()] == expected.each_ref().map(Some);
        count += part.len();
    }
    Ok((count, intact))
}

fn number(message: &Json, name: &str) -> Option<usize> {
    match message.as_object()?.get(name)? {
        Json::Number(number) => format!("{number}").parse().ok(),
        _ => None,
    }
}

fn is_type(message: &Json, name: &str) -> bool {
    let kind = message.as_object().and_then(|object| object.get("type"));
    kind == Some(&Json::from(name))
}

fn send_stream(link: &dyn MessageTransport, message: &Json) {
    let bytes = number(message, "bytes").unwrap_or_default();
    let mut stream = link.open_stream();
    link.send(format!("{{\"type\":\"sending\",\"id\":{}}}", stream.id()));
    for index in 0..bytes.div_ceil(CHUNK) {
        let mut chunk = chunk(index);
        chunk.truncate(bytes - index * CHUNK);
        if stream.write_blocking(chunk).is_err() {
            return;
        }
    }
    let abort = message.as_object().and_then(|object| object.get("abort"));
    if abort != Some(&Json::Bool(true)) {
        // On a closed link the stream has failed anyway.
        let _closed = stream.end_blocking();
    }
}

fn answer_stream(link: &dyn MessageTransport, stream: &mut dyn IncomingStream) {
    let id = stream.id();
    link.send(match receive(stream) {
        Ok((bytes, intact)) => {
            format!("{{\"type\":\"received\",\"id\":{id},\"bytes\":{bytes},\"intact\":{intact}}}")
        }
        Err(error) => {
            format!("{{\"type\":\"streamFailed\",\"id\":{id},\"message\":\"{error}\"}}")
        }
    });
}

#[expect(
    clippy::disallowed_methods,
    reason = "main reads the environment and answers an exit code"
)]
fn main() -> io::Result<ExitCode> {
    let channel = std::env::var(CHANNEL_FD_VARIABLE).unwrap_or_default();
    let (link, mut events) = connect_to_parent(&channel)?;
    let link = Arc::new(link);
    link.send("{\"type\":\"ready\"}".to_owned());
    while let Some(event) = events.blocking_recv() {
        let link = Arc::clone(&link);
        match event {
            LinkEvent::Message(message) if is_type(&message, "sendAndExit") => {
                // As a job that writes a download.
                send_stream(&*link, &message);
                link.close();
                let written = link.close_and_wait(Duration::from_secs(5));
                return Ok(ExitCode::from(if written { 0 } else { 4 }));
            }
            LinkEvent::Message(message) if is_type(&message, "send") => {
                thread::spawn(move || send_stream(&*link, &message));
            }
            LinkEvent::Message(message) if is_type(&message, "finish") => {
                // Many, so that a busy parent has not read them all when this process ends.
                for _ in 0..REPORTS {
                    link.send("{\"type\":\"report\"}".to_owned());
                }
                link.send("{\"type\":\"last\"}".to_owned());
                // As a job does after its result, before the process ends.
                link.close();
                let written = link.close_and_wait(Duration::from_secs(5));
                return Ok(ExitCode::from(if written { 0 } else { 4 }));
            }
            LinkEvent::Message(message) if is_type(&message, "vanish") => {
                // With `bytes` in each they do not fit into the buffer of the channel.
                let text = "x".repeat(number(&message, "bytes").unwrap_or_default());
                for index in 0..REPORTS {
                    link.send(format!(
                        "{{\"type\":\"report\",\"index\":{index},\"text\":\"{text}\"}}"
                    ));
                }
                link.send("{\"type\":\"last\"}".to_owned());
                let sent = link.wait_until_sent();
                // At once, as if it was killed: nothing more is written.
                std::process::exit(if sent { 0 } else { 4 });
            }
            LinkEvent::Message(message) => {
                link.send(format!(
                    "{{\"type\":\"echo\",\"message\":{}}}",
                    message.to_text()
                ));
            }
            LinkEvent::Stream(mut stream) => {
                thread::spawn(move || answer_stream(&*link, &mut *stream));
            }
            LinkEvent::Disconnected | LinkEvent::Exited(_) => return Ok(ExitCode::SUCCESS),
        }
    }
    Ok(ExitCode::from(5))
}
