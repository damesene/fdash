//! Little-endian values and ranged reads.

use crate::error::{Error, FormatError};

/// Where the archive's bytes come from.
#[expect(
    async_fn_in_trait,
    reason = "a plugin runs on one thread, so no future has to be Send"
)]
pub trait ReadAt {
    type Error;
    /// `length` bytes at `offset`; fewer only at the end.
    async fn read(&self, offset: u64, length: u64) -> Result<Vec<u8>, Self::Error>;
}

impl<R: ReadAt> ReadAt for &R {
    type Error = R::Error;
    async fn read(&self, offset: u64, length: u64) -> Result<Vec<u8>, Self::Error> {
        (**self).read(offset, length).await
    }
}

/// The largest whole number JavaScript counts exactly; fdash's messages carry no larger ones.
const MAX_SAFE: u64 = (1 << 53) - 1;

fn array<const N: usize>(bytes: &[u8], at: usize) -> [u8; N] {
    let found = bytes.get(at..).and_then(|rest| rest.first_chunk::<N>());
    debug_assert!(found.is_some(), "the caller checks the length");
    found.copied().unwrap_or([0; N])
}

pub(crate) fn u16_at(bytes: &[u8], at: usize) -> u16 {
    u16::from_le_bytes(array(bytes, at))
}

pub(crate) fn u32_at(bytes: &[u8], at: usize) -> u32 {
    u32::from_le_bytes(array(bytes, at))
}

pub(crate) fn u64_at(bytes: &[u8], at: usize) -> Result<u64, FormatError> {
    let value = u64::from_le_bytes(array(bytes, at));
    if value > MAX_SAFE {
        return Err(FormatError::new(
            "The zip archive is corrupt: a size or offset is too large",
        ));
    }
    Ok(value)
}

/// Exactly `length` bytes, or "truncated".
pub(crate) async fn read_exact<R: ReadAt>(
    read: &R,
    offset: u64,
    length: u64,
) -> Result<Vec<u8>, Error<R::Error>> {
    if length == 0 {
        return Ok(Vec::new());
    }
    let mut bytes = read.read(offset, length).await.map_err(Error::Source)?;
    let length = usize::try_from(length).unwrap_or(usize::MAX);
    if bytes.len() < length {
        return Err(FormatError::truncated().into());
    }
    bytes.truncate(length);
    Ok(bytes)
}

/// Appends little-endian values to a record.
pub(crate) trait Put {
    fn put16(&mut self, value: u16) -> &mut Self;
    fn put32(&mut self, value: u32) -> &mut Self;
    fn put64(&mut self, value: u64) -> &mut Self;
    fn put(&mut self, bytes: &[u8]) -> &mut Self;
}

impl Put for Vec<u8> {
    fn put16(&mut self, value: u16) -> &mut Self {
        self.put(&value.to_le_bytes())
    }
    fn put32(&mut self, value: u32) -> &mut Self {
        self.put(&value.to_le_bytes())
    }
    fn put64(&mut self, value: u64) -> &mut Self {
        self.put(&value.to_le_bytes())
    }
    fn put(&mut self, bytes: &[u8]) -> &mut Self {
        self.extend_from_slice(bytes);
        self
    }
}
