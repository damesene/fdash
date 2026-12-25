//! Counterpart of `raw-pipe.mjs` and of the streams of `binary-peer.mjs` in
//! `packages/adapters-node/test-fixtures`: the other process of the timing tests of the link
//! (`tests/link/timing.rs`). The first argument says what it does.

use std::io::{self, Read as _, Write as _};
use std::process::ExitCode;
use std::sync::Arc;

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use fdash_adapters::process::connect_to_parent;
use fdash_application::ports::{IncomingStream, LinkEvent, MessageTransport, StreamError};
use fdash_json::Json;

#[path = "../tests/support/pattern.rs"]
mod pattern;

use pattern::{CHUNK, Pattern, pattern_at};

#[expect(clippy::disallowed_methods, reason = "main reads the arguments")]
fn main() -> io::Result<ExitCode> {
    let mut arguments = std::env::args().skip(1);
    let mode = arguments.next().unwrap_or_default();
    let count = arguments.next().and_then(|count| count.parse().ok());
    let chunks: usize = count.unwrap_or_default();
    match mode.as_str() {
        "link" => return serve_link(),
        "send" => send(chunks, &Pattern::new().chunk(0))?,
        "send-base64" => {
            let text = STANDARD.encode(Pattern::new().chunk(0));
            let message = format!("{{\"type\":\"data\",\"base64\":\"{text}\"}}\n");
            send(chunks, message.as_bytes())?;
        }
        "receive" => receive()?,
        _ => return Ok(ExitCode::from(64)),
    }
    Ok(ExitCode::SUCCESS)
}

/// Writes `part` so many times to the output, after a byte on the input asked for it.
fn send(times: usize, part: &[u8]) -> io::Result<()> {
    io::stdin().read_exact(&mut [0])?;
    let mut output = io::stdout().lock();
    for _ in 0..times {
        output.write_all(part)?;
    }
    output.flush()
}

/// Says that it is ready, reads the input to its end and says so.
fn receive() -> io::Result<()> {
    let say = |byte: u8| {
        let mut output = io::stdout().lock();
        output.write_all(&[byte])?;
        output.flush()
    };
    say(b'r')?;
    let mut input = io::stdin().lock();
    let mut buffer = vec![0; CHUNK];
    while input.read(&mut buffer)? > 0 {}
    say(b'e')
}

/// Answers `{"chunks":n}` with a stream of as many, and a stream with what came of it.
fn serve_link() -> io::Result<ExitCode> {
    let (link, mut events) = connect_to_parent()?;
    let link = Arc::new(link);
    let pattern = Pattern::new();
    link.send("{\"type\":\"ready\"}".to_owned());
    while let Some(event) = events.blocking_recv() {
        match event {
            LinkEvent::Message(message, _) => {
                let (link, pattern) = (Arc::clone(&link), pattern.clone());
                std::thread::spawn(move || send_stream(&*link, &pattern, &message));
            }
            LinkEvent::Stream(mut stream) => {
                let link = Arc::clone(&link);
                std::thread::spawn(move || {
                    let (bytes, intact) = consume(&mut *stream).unwrap_or_default();
                    let answer = format!("\"bytes\":{bytes},\"intact\":{intact}");
                    link.send(format!("{{\"type\":\"received\",{answer}}}"));
                });
            }
            LinkEvent::Invalid(_) | LinkEvent::Disconnected | LinkEvent::Exited(_) => break,
        }
    }
    Ok(ExitCode::SUCCESS)
}

fn send_stream(link: &dyn MessageTransport, pattern: &Pattern, message: &Json) {
    let chunks = message.as_object().and_then(|object| object.get("chunks"));
    let chunks = chunks.map_or(0, |count| count.to_text().parse().unwrap_or(0));
    let mut stream = link.open_stream();
    for index in 0..chunks {
        if stream.write_blocking(pattern.chunk(index)).is_err() {
            return;
        }
    }
    // On a closed link the stream has failed anyway.
    let _closed = stream.end_blocking();
}

fn consume(stream: &mut dyn IncomingStream) -> Result<(usize, bool), StreamError> {
    let (mut count, mut intact) = (0, true);
    while let Some(part) = stream.next_blocking() {
        let part = part?;
        let expected = [pattern_at(count), pattern_at(count + part.len() - 1)];
        intact &= [part.first(), part.last()] == expected.each_ref().map(Some);
        count += part.len();
    }
    Ok((count, intact))
}
