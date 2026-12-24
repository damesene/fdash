//! No counterpart: the format of Node's IPC channel with `serialization: "json"`.
//!
//! Each message is one JSON text and a line feed. On Windows libuv puts every write into a frame with a
//! 16-byte header; a message may be split over several.

use std::fmt;
use std::io;
use std::sync::Arc;

use super::PipeEnd;

const READ_BYTES: usize = 64 * 1024;
/// Whether libuv frames the bytes of a channel.
const FRAMED: bool = cfg!(windows);
const HEADER_BYTES: usize = 16;
/// The header's flag "data follows"; the others announce handles, which fdash never sends.
const HAS_DATA: u32 = 1;

/// The channel for messages, for several threads: one reads, one writes.
#[derive(Debug, Clone)]
pub struct Channel {
    pipe: Arc<PipeEnd>,
}

#[derive(Debug)]
pub enum MessageError {
    Io(io::Error),
    /// The peer does not speak the format.
    Format(&'static str),
}

impl fmt::Display for MessageError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Io(error) => write!(formatter, "the channel failed: {error}"),
            Self::Format(problem) => write!(formatter, "not a message channel: {problem}"),
        }
    }
}

impl std::error::Error for MessageError {}

impl Channel {
    pub(super) fn new(pipe: PipeEnd) -> Self {
        Self {
            pipe: Arc::new(pipe),
        }
    }

    /// Writes one message; `json` holds no line feed, as JSON writers make it.
    pub fn write(&self, json: &str) -> io::Result<()> {
        self.pipe.write_all(&encode(json, FRAMED)?)
    }

    /// The reading side. There must be only one.
    pub fn reader(&self) -> ChannelReader {
        ChannelReader {
            pipe: Arc::clone(&self.pipe),
            chunk: vec![0; READ_BYTES],
            decoder: Decoder::new(FRAMED),
        }
    }

    /// Waits until the peer has taken everything that was written, where its end could otherwise be seen
    /// before that: Node learns on Windows that a process ended while messages of it are still unread.
    /// Nothing but the end of the peer or of this process ends the wait.
    pub fn wait_until_read(&self) {
        // It fails when the peer is gone, which reads nothing more.
        #[cfg(windows)]
        let _gone = self.pipe.flush();
    }

    /// Ends the channel: the peer sees its end after what was written, a waiting read or write returns.
    pub fn close(&self) {
        self.pipe.close();
    }
}

#[derive(Debug)]
pub struct ChannelReader {
    pipe: Arc<PipeEnd>,
    chunk: Vec<u8>,
    decoder: Decoder,
}

impl ChannelReader {
    /// Waits for the next message; `None` when the channel has ended.
    pub fn read_message(&mut self) -> Result<Option<Vec<u8>>, MessageError> {
        loop {
            if let Some(line) = self.decoder.line() {
                return Ok(Some(line));
            }
            let read = self.pipe.read(&mut self.chunk).map_err(MessageError::Io)?;
            if read == 0 {
                return Ok(None);
            }
            let chunk = self.chunk.get(..read).unwrap_or_default();
            self.decoder.push(chunk).map_err(MessageError::Format)?;
        }
    }
}

fn encode(json: &str, framed: bool) -> io::Result<Vec<u8>> {
    let mut bytes = Vec::with_capacity(HEADER_BYTES + json.len() + 1);
    if framed {
        let length = u32::try_from(json.len() + 1).map_err(io::Error::other)?;
        for word in [HAS_DATA, 0, length, 0] {
            bytes.extend(word.to_le_bytes());
        }
    }
    bytes.extend_from_slice(json.as_bytes());
    bytes.push(b'\n');
    Ok(bytes)
}

/// Takes messages out of the bytes of a channel, however they are split.
#[derive(Debug)]
struct Decoder {
    framed: bool,
    header: Vec<u8>,
    /// Bytes of the current frame still to come.
    remaining: usize,
    text: Vec<u8>,
    /// Where the next message begins in `text`, and how far it was searched for its end.
    start: usize,
    searched: usize,
}

impl Decoder {
    fn new(framed: bool) -> Self {
        Self {
            framed,
            header: Vec::with_capacity(HEADER_BYTES),
            remaining: 0,
            text: Vec::new(),
            start: 0,
            searched: 0,
        }
    }

    fn push(&mut self, mut chunk: &[u8]) -> Result<(), &'static str> {
        if !self.framed {
            self.text.extend_from_slice(chunk);
            return Ok(());
        }
        while !chunk.is_empty() {
            let wanted = if self.remaining > 0 {
                self.remaining
            } else {
                HEADER_BYTES - self.header.len()
            };
            let (part, rest) = chunk.split_at(wanted.min(chunk.len()));
            chunk = rest;
            if self.remaining > 0 {
                self.text.extend_from_slice(part);
                self.remaining -= part.len();
                continue;
            }
            self.header.extend_from_slice(part);
            if self.header.len() == HEADER_BYTES {
                self.remaining = frame_length(&self.header)?;
                self.header.clear();
            }
        }
        Ok(())
    }

    fn line(&mut self) -> Option<Vec<u8>> {
        let unread = self.text.get(self.searched..).unwrap_or_default();
        let Some(at) = unread.iter().position(|byte| *byte == b'\n') else {
            self.text.drain(..self.start);
            self.start = 0;
            self.searched = self.text.len();
            return None;
        };
        let end = self.searched + at;
        let line = self.text.get(self.start..end).unwrap_or_default().to_vec();
        self.start = end + 1;
        self.searched = self.start;
        Some(line)
    }
}

fn frame_length(header: &[u8]) -> Result<usize, &'static str> {
    let mut words = header
        .as_chunks::<4>()
        .0
        .iter()
        .map(|word| u32::from_le_bytes(*word));
    if words.next() != Some(HAS_DATA) {
        return Err("a frame that is not data");
    }
    let length = words.nth(1).unwrap_or_default();
    usize::try_from(length).map_err(|_| "a frame that is too long")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn decode(framed: bool, bytes: &[u8], step: usize) -> Vec<String> {
        let mut decoder = Decoder::new(framed);
        let mut lines = Vec::new();
        for chunk in bytes.chunks(step) {
            decoder.push(chunk).expect("a valid channel");
            while let Some(line) = decoder.line() {
                lines.push(String::from_utf8(line).expect("a text"));
            }
        }
        lines
    }

    #[test]
    fn messages_come_whole_however_the_bytes_are_split() {
        for framed in [false, true] {
            let mut bytes = encode("{\"a\":1}", framed).expect("a message");
            bytes.extend(encode("[]", framed).expect("a message"));
            bytes.extend(encode("\"ž\"", framed).expect("a message"));
            for step in 1..=bytes.len() {
                let expected = ["{\"a\":1}", "[]", "\"ž\""];
                assert_eq!(decode(framed, &bytes, step), expected, "{framed} {step}");
            }
        }
    }

    #[test]
    fn a_message_may_span_frames() {
        let whole = encode("[1,2,3]", true).expect("a message");
        let mut bytes = Vec::new();
        for part in whole.get(HEADER_BYTES..).expect("a body").chunks(3) {
            for word in [1, 0, u32::try_from(part.len()).expect("short"), 0] {
                bytes.extend(word.to_le_bytes());
            }
            bytes.extend(part);
        }
        assert_eq!(decode(true, &bytes, 5), ["[1,2,3]"]);
    }

    #[test]
    fn a_frame_with_a_handle_is_refused() {
        let mut bytes = encode("[]", true).expect("a message");
        bytes[0] = 3;
        assert!(Decoder::new(true).push(&bytes).is_err());
    }
}
