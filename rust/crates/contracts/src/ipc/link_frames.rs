//! The frames of a process link, written and read. `packages/contracts/src/ipc/link-frames.ts` describes the
//! format and its rules.

use crate::generated::{
    LINK_ABORT, LINK_CLOSE, LINK_CREDIT, LINK_DATA, LINK_END, LINK_FRAME_HEADER_BYTES,
    LINK_FRAME_MARK, LINK_MESSAGE, LINK_WINDOW_BYTES, MAX_ABORT_REASON, MAX_LINK_DATA_BYTES,
    MAX_LINK_MESSAGE_BYTES, MAX_STREAM_ID,
};

/// Mark, kind, sequence, stream and length.
const HEADER: usize = 12;
const _: () = assert!(HEADER as u64 == LINK_FRAME_HEADER_BYTES);
#[expect(clippy::cast_possible_truncation, reason = "checked by the next line")]
const MARK: u8 = LINK_FRAME_MARK as u8;
const _: () = assert!(MARK as u64 == LINK_FRAME_MARK);

/// The id a sender uses after `id`: ids run from 1 to [`MAX_STREAM_ID`] and wrap to 1.
pub fn next_stream_id(id: u32) -> u32 {
    if u64::from(id) >= MAX_STREAM_ID {
        1
    } else {
        id + 1
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LinkFrameKind {
    /// A whole message.
    Message,
    /// Bytes of a stream.
    Data,
    /// The stream ended normally.
    End,
    /// The sender failed the stream.
    Abort,
    /// The receiver of a stream took bytes; as many more may be sent.
    Credit,
    /// The sender sends nothing more.
    Close,
}

impl LinkFrameKind {
    const ALL: [Self; 6] = [
        Self::Message,
        Self::Data,
        Self::End,
        Self::Abort,
        Self::Credit,
        Self::Close,
    ];

    /// Its number and the most its length may be.
    const fn format(self) -> (u64, u64) {
        match self {
            Self::Message => (LINK_MESSAGE, MAX_LINK_MESSAGE_BYTES),
            Self::Data => (LINK_DATA, MAX_LINK_DATA_BYTES),
            Self::End => (LINK_END, 0),
            Self::Abort => (LINK_ABORT, MAX_ABORT_REASON),
            Self::Credit => (LINK_CREDIT, LINK_WINDOW_BYTES),
            Self::Close => (LINK_CLOSE, 0),
        }
    }

    fn numbered(number: u8) -> Result<Self, String> {
        let mut kinds = Self::ALL.into_iter();
        kinds
            .find(|kind| kind.format().0 == u64::from(number))
            .ok_or_else(|| format!("Frame of the unknown kind {number}"))
    }

    fn check(self, stream: u32, length: u32) -> Result<(), String> {
        let (number, most) = self.format();
        let is_id = stream != 0 && u64::from(stream) <= MAX_STREAM_ID;
        let expected = match self {
            Self::Message | Self::Close => stream == 0,
            _ => is_id,
        };
        if !expected {
            return Err(format!("Frame of kind {number} with stream id {stream}"));
        }
        let least = if self == Self::Abort { 0 } else { most.min(1) };
        if !(least..=most).contains(&u64::from(length)) {
            return Err(format!("Frame of kind {number} with length {length}"));
        }
        Ok(())
    }
}

/// Makes the headers of one direction, in the order in which the frames are written.
#[derive(Debug, Default)]
pub struct LinkFrameEncoder {
    sequence: u16,
}

impl LinkFrameEncoder {
    /// The next header; `length` is the granted number of bytes for [`LinkFrameKind::Credit`]
    /// and the reason for [`LinkFrameKind::Abort`]. Fails for fields outside the format: a bug of the sender, never input from a peer.
    pub fn header(
        &mut self,
        kind: LinkFrameKind,
        stream: u32,
        length: usize,
    ) -> Result<[u8; HEADER], String> {
        let number = kind.format().0;
        let length = u32::try_from(length)
            .map_err(|_| format!("Frame of kind {number} with length {length}"))?;
        kind.check(stream, length)?;
        let [high, low] = self.sequence.to_be_bytes();
        self.sequence = self.sequence.wrapping_add(1);
        let kind = u8::try_from(number).unwrap_or_default();
        let [s0, s1, s2, s3] = stream.to_be_bytes();
        let [l0, l1, l2, l3] = length.to_be_bytes();
        Ok([MARK, kind, high, low, s0, s1, s2, s3, l0, l1, l2, l3])
    }
}

/// What a [`LinkFrameDecoder`] found. Payloads are views of the chunk they came in.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LinkFrameEvent<'a> {
    /// The next bytes of a message; `last` with those that complete it.
    Message {
        bytes: &'a [u8],
        last: bool,
    },
    Data {
        stream: u32,
        bytes: &'a [u8],
    },
    End {
        stream: u32,
    },
    Abort {
        stream: u32,
        /// 0 when the sender does not say why.
        reason: u8,
    },
    Credit {
        stream: u32,
        bytes: u32,
    },
    /// The peer sends nothing more. Nothing follows.
    Close,
    /// The bytes are not frames of a link. Reported once; nothing follows.
    Invalid {
        reason: String,
    },
}

#[derive(Debug)]
enum State {
    /// The first bytes of a header.
    Header {
        bytes: [u8; HEADER],
        filled: usize,
    },
    /// Stream 0 is a message.
    Payload {
        stream: u32,
        remaining: usize,
    },
    Ended,
}

const BETWEEN_FRAMES: State = State::Header {
    bytes: [0; HEADER],
    filled: 0,
};

/// Reads the frames of one direction, however the chunks split them.
#[derive(Debug)]
pub struct LinkFrameDecoder {
    state: State,
    sequence: u16,
}

impl Default for LinkFrameDecoder {
    fn default() -> Self {
        Self {
            state: BETWEEN_FRAMES,
            sequence: 0,
        }
    }
}

impl LinkFrameDecoder {
    /// The next event in `chunk`, which is moved past what was read; `None` when the chunk is used up.
    pub fn next<'a>(&mut self, chunk: &mut &'a [u8]) -> Option<LinkFrameEvent<'a>> {
        while let Some(first) = chunk.first() {
            match &mut self.state {
                State::Ended => return None,
                State::Payload { stream, remaining } => {
                    let stream = *stream;
                    let (bytes, rest) = chunk.split_at((*remaining).min(chunk.len()));
                    *chunk = rest;
                    *remaining -= bytes.len();
                    let last = *remaining == 0;
                    if last {
                        self.state = BETWEEN_FRAMES;
                    }
                    return Some(match stream {
                        0 => LinkFrameEvent::Message { bytes, last },
                        stream => LinkFrameEvent::Data { stream, bytes },
                    });
                }
                // Before the header is whole: what somebody prints may be shorter than one.
                State::Header { filled: 0, .. } if *first != MARK => {
                    return Some(self.fail("Bytes that are no frame of the link".to_owned()));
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
                        let header = *bytes;
                        match self.begin(header) {
                            Ok(None) => {}
                            Ok(event) => return event,
                            Err(reason) => return Some(self.fail(reason)),
                        }
                    }
                }
            }
        }
        None
    }

    /// Starts the frame with this header; a frame without payload is an event of its own.
    fn begin(&mut self, header: [u8; HEADER]) -> Result<Option<LinkFrameEvent<'static>>, String> {
        let [_, kind, high, low, s0, s1, s2, s3, l0, l1, l2, l3] = header;
        let sequence = u16::from_be_bytes([high, low]);
        if sequence != self.sequence {
            let expected = self.sequence;
            return Err(format!(
                "Frame {sequence} where frame {expected} was to come"
            ));
        }
        let kind = LinkFrameKind::numbered(kind)?;
        let stream = u32::from_be_bytes([s0, s1, s2, s3]);
        let length = u32::from_be_bytes([l0, l1, l2, l3]);
        kind.check(stream, length)?;
        self.sequence = sequence.wrapping_add(1);
        self.state = BETWEEN_FRAMES;
        Ok(Some(match kind {
            LinkFrameKind::Message | LinkFrameKind::Data => {
                let remaining = usize::try_from(length).map_err(|error| error.to_string())?;
                self.state = State::Payload { stream, remaining };
                return Ok(None);
            }
            LinkFrameKind::End => LinkFrameEvent::End { stream },
            LinkFrameKind::Abort => LinkFrameEvent::Abort {
                stream,
                reason: u8::try_from(length).unwrap_or_default(),
            },
            LinkFrameKind::Credit => LinkFrameEvent::Credit {
                stream,
                bytes: length,
            },
            LinkFrameKind::Close => {
                self.state = State::Ended;
                LinkFrameEvent::Close
            }
        }))
    }

    fn fail(&mut self, reason: String) -> LinkFrameEvent<'static> {
        self.state = State::Ended;
        LinkFrameEvent::Invalid { reason }
    }
}
