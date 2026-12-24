//! Counterpart of `packages/contracts/src/ipc/framing.ts`, which describes the format and its rules.

use std::fmt;

use crate::generated::{
    FRAME_ABORT, FRAME_END, FRAME_HEADER_BYTES, MAX_FRAME_PAYLOAD, MAX_STREAM_ID,
};

/// A header is a stream id and a length, each a big-endian `u32`.
const HEADER: usize = size_of::<u64>();
const _: () = assert!(HEADER as u64 == FRAME_HEADER_BYTES);

/// The id a sender uses after `id`: ids run from 1 to [`MAX_STREAM_ID`] and wrap to 1.
pub fn next_stream_id(id: u32) -> u32 {
    if u64::from(id) >= MAX_STREAM_ID {
        1
    } else {
        id + 1
    }
}

/// A stream id or length outside the format: a bug of the sender, never input from a peer.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FrameRangeError {
    StreamId(u32),
    Length(u32),
}

impl fmt::Display for FrameRangeError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::StreamId(id) => write!(formatter, "Stream id {id} is outside 1..{MAX_STREAM_ID}"),
            Self::Length(length) => {
                write!(
                    formatter,
                    "Frame length {length} is outside 0..{MAX_FRAME_PAYLOAD}"
                )
            }
        }
    }
}

impl std::error::Error for FrameRangeError {}

/// The header of a frame of stream `stream_id` with `length` payload bytes ([`FRAME_END`] or
/// [`FRAME_ABORT`] for the frames that end a stream).
pub fn encode_frame_header(stream_id: u32, length: u32) -> Result<[u8; HEADER], FrameRangeError> {
    if stream_id == 0 || u64::from(stream_id) > MAX_STREAM_ID {
        return Err(FrameRangeError::StreamId(stream_id));
    }
    let wide = u64::from(length);
    if wide != FRAME_ABORT && wide > MAX_FRAME_PAYLOAD {
        return Err(FrameRangeError::Length(length));
    }
    Ok(((u64::from(stream_id) << 32) | wide).to_be_bytes())
}

/// What a [`FrameDecoder`] found in the bytes of a pipe.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FrameEvent<'a> {
    /// Payload bytes of a stream: a view of the chunk they came in.
    Data { stream_id: u32, bytes: &'a [u8] },
    /// The stream ended normally.
    End { stream_id: u32 },
    /// The sender failed the stream.
    Abort { stream_id: u32 },
    /// The bytes are not frames of this format; the receiver closes the link. Reported once.
    Invalid { reason: String },
}

#[derive(Debug)]
enum State {
    /// The first bytes of a header that is split across chunks.
    Header {
        bytes: [u8; HEADER],
        filled: usize,
    },
    Payload {
        stream_id: u32,
        remaining: usize,
    },
    Failed,
}

/// Reads frames from the chunks of one pipe, in order, however the chunks split them. After
/// [`FrameEvent::Invalid`] it ignores everything.
#[derive(Debug)]
pub struct FrameDecoder {
    state: State,
}

impl Default for FrameDecoder {
    fn default() -> Self {
        Self {
            state: State::between_frames(),
        }
    }
}

impl State {
    fn between_frames() -> Self {
        Self::Header {
            bytes: [0; HEADER],
            filled: 0,
        }
    }
}

impl FrameDecoder {
    /// Whether the decoder met bytes that are not frames.
    pub fn failed(&self) -> bool {
        matches!(self.state, State::Failed)
    }

    /// The next event in `chunk`, which is moved past what was read; `None` when the chunk is used up.
    pub fn next<'a>(&mut self, chunk: &mut &'a [u8]) -> Option<FrameEvent<'a>> {
        while !chunk.is_empty() {
            match &mut self.state {
                State::Failed => return None,
                State::Payload {
                    stream_id,
                    remaining,
                } => {
                    let stream_id = *stream_id;
                    let (bytes, rest) = chunk.split_at((*remaining).min(chunk.len()));
                    *chunk = rest;
                    *remaining -= bytes.len();
                    if *remaining == 0 {
                        self.state = State::between_frames();
                    }
                    return Some(FrameEvent::Data { stream_id, bytes });
                }
                State::Header { bytes, filled } => {
                    let wanted = bytes.iter_mut().skip(*filled);
                    let taken = wanted
                        .zip(chunk.iter())
                        .map(|(to, from)| *to = *from)
                        .count();
                    *chunk = chunk.get(taken..).unwrap_or_default();
                    *filled += taken;
                    if *filled == HEADER {
                        let header = u64::from_be_bytes(*bytes);
                        if let Some(event) = self.begin(header) {
                            return Some(event);
                        }
                    }
                }
            }
        }
        None
    }

    /// Starts the frame with this header; a frame without payload is an event of its own.
    fn begin(&mut self, header: u64) -> Option<FrameEvent<'static>> {
        let [stream, length] = [header >> 32, header & u64::from(u32::MAX)];
        let stream_id = u32::try_from(stream)
            .ok()
            .filter(|id| *id != 0 && stream <= MAX_STREAM_ID);
        let Some(stream_id) = stream_id else {
            return Some(self.fail(format!("Frame with the reserved stream id {stream}")));
        };
        self.state = State::between_frames();
        match length {
            FRAME_END => Some(FrameEvent::End { stream_id }),
            FRAME_ABORT => Some(FrameEvent::Abort { stream_id }),
            1..=MAX_FRAME_PAYLOAD => {
                let remaining = usize::try_from(length).ok()?;
                self.state = State::Payload {
                    stream_id,
                    remaining,
                };
                None
            }
            _ => Some(self.fail(format!(
                "Frame of {length} bytes, more than {MAX_FRAME_PAYLOAD}"
            ))),
        }
    }

    fn fail(&mut self, reason: String) -> FrameEvent<'static> {
        self.state = State::Failed;
        FrameEvent::Invalid { reason }
    }
}
