//! Reading a file of `InMemoryVfs`, and how it fails.

use fdash_domain::{DomainError, DomainErrorCode};

use crate::ports::{ByteReader, BytesReader, CancelSignal};

pub(super) fn check_signal(
    signal: Option<&CancelSignal>,
    message: &str,
) -> Result<(), DomainError> {
    if signal.is_some_and(CancelSignal::is_cancelled) {
        return Err(DomainError::new(DomainErrorCode::Cancelled, message));
    }
    Ok(())
}

pub(super) fn shrank() -> DomainError {
    DomainError::new(
        DomainErrorCode::IoError,
        "The file shrank while it was read",
    )
    .with_details([("reason", "changed".into())])
}

/// Like a real provider: a range past the end of the file fails when it is read there (it shrank).
#[derive(Debug)]
pub(super) struct FileReader {
    pub(super) bytes: BytesReader,
    pub(super) shrank: bool,
}

impl ByteReader for FileReader {
    fn read(&mut self, buffer: &mut [u8]) -> Result<usize, DomainError> {
        let read = self.bytes.read(buffer)?;
        if read == 0 && self.shrank && !buffer.is_empty() {
            return Err(shrank());
        }
        Ok(read)
    }
}
