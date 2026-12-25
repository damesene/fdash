//! Counterpart of the content in `stream-transport.perf.test.ts`: segment n holds the byte n % 251.
//! Every chunk is a part of one buffer made once, as a bare pipe sends one buffer, so that a timing
//! measures the link and not the making of chunks.

use bytes::Bytes;

pub(crate) const CHUNK: usize = 1 << 20;
const SEGMENT: usize = 1 << 16;
const PER_CHUNK: usize = CHUNK / SEGMENT;
const PERIOD: usize = 251;

#[derive(Debug, Clone)]
pub(crate) struct Pattern(Bytes);

impl Pattern {
    pub(crate) fn new() -> Self {
        let segments = (0..PERIOD + PER_CHUNK).map(|segment| pattern_at(segment * SEGMENT));
        let bytes = segments.flat_map(|byte| std::iter::repeat_n(byte, SEGMENT));
        Self(bytes.collect::<Vec<u8>>().into())
    }

    pub(crate) fn chunk(&self, index: usize) -> Bytes {
        let start = index * PER_CHUNK % PERIOD * SEGMENT;
        self.0.slice(start..start + CHUNK)
    }
}

pub(crate) fn pattern_at(offset: usize) -> u8 {
    u8::try_from(offset / SEGMENT % PERIOD).unwrap_or_default()
}
