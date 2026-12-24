//! Raw deflate, fed and drained in pieces.

use flate2::{Compress, Compression, Decompress, FlushCompress, FlushDecompress, Status};

use crate::error::FormatError;

/// How much one step gives at most.
const PIECE: usize = 128 << 10;

/// Data to inflate that is corrupt, cut short or followed by more.
const CORRUPT: FormatError = FormatError::new("The entry is corrupt (invalid compressed data)");

pub enum Inflated {
    Data(Vec<u8>),
    /// Everything put in is used up: [`Inflate::put`] more or [`Inflate::end`].
    Hungry,
}

/// Inflates raw deflate data (zip method 8).
pub struct Inflate {
    state: Decompress,
    input: Vec<u8>,
    at: usize,
    ended: bool,
}

impl Default for Inflate {
    fn default() -> Self {
        Self {
            state: Decompress::new(false),
            input: Vec::new(),
            at: 0,
            ended: false,
        }
    }
}

impl Inflate {
    /// The next compressed bytes, once the last ones are used up.
    pub fn put(&mut self, input: Vec<u8>) {
        debug_assert!(self.at == self.input.len(), "input is left");
        self.input = input;
        self.at = 0;
    }

    /// Gives what there is as soon as there is something.
    pub fn step(&mut self) -> Result<Inflated, FormatError> {
        loop {
            let input = self.input.get(self.at..).unwrap_or_default();
            if self.ended && !input.is_empty() {
                return Err(CORRUPT);
            }
            if self.ended {
                return Ok(Inflated::Hungry);
            }
            let mut output = Vec::with_capacity(PIECE);
            let before = self.state.total_in();
            let status = self
                .state
                .decompress_vec(input, &mut output, FlushDecompress::None)
                .map_err(|_| CORRUPT)?;
            let used = self.state.total_in() - before;
            self.at += usize::try_from(used).unwrap_or(usize::MAX);
            self.ended = status == Status::StreamEnd;
            if !output.is_empty() {
                return Ok(Inflated::Data(output));
            }
            if used == 0 && !self.ended {
                return Ok(Inflated::Hungry);
            }
        }
    }

    /// No more input comes: the data must have ended.
    pub fn end(&self) -> Result<(), FormatError> {
        if self.ended { Ok(()) } else { Err(CORRUPT) }
    }
}

/// Compresses to raw deflate data (zip method 8).
pub struct Deflate(Compress);

impl Default for Deflate {
    fn default() -> Self {
        Self(Compress::new(Compression::default(), false))
    }
}

impl Deflate {
    /// Compresses `input` and appends to `output` what is ready.
    pub fn push(&mut self, input: &[u8], output: &mut Vec<u8>) {
        self.run(input, output, FlushCompress::None);
    }

    /// Appends the rest.
    pub fn end(&mut self, output: &mut Vec<u8>) {
        self.run(&[], output, FlushCompress::Finish);
    }

    fn run(&mut self, mut input: &[u8], output: &mut Vec<u8>, flush: FlushCompress) {
        loop {
            output.reserve(PIECE.min(input.len() / 2 + 1024));
            let (before_in, before_out) = (self.0.total_in(), self.0.total_out());
            // The only error compressing knows is a call after the end, which `Writer` never makes.
            let status = self
                .0
                .compress_vec(input, output, flush)
                .unwrap_or(Status::StreamEnd);
            let used = usize::try_from(self.0.total_in() - before_in).unwrap_or(usize::MAX);
            input = input.get(used..).unwrap_or_default();
            let idle = used == 0 && self.0.total_out() == before_out;
            let done = match flush {
                FlushCompress::None => input.is_empty() && output.len() < output.capacity(),
                _ => false,
            };
            if status == Status::StreamEnd || done || (idle && output.len() < output.capacity()) {
                return;
            }
        }
    }
}
