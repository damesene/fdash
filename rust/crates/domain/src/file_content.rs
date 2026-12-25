//! The content of a `WriteFile` operation, shared by the copies of a plan, with its digest made once.

use std::fmt;
use std::ops::Deref;
use std::sync::{Arc, OnceLock};

/// The content of a `WriteFile` operation. It never changes and a copy shares it, together with its
/// digest: a job's plan is written into a message on every change of the job, but hashed once.
#[derive(Clone)]
pub struct FileContent(Arc<Shared>);

struct Shared {
    bytes: Box<[u8]>,
    digest: OnceLock<Box<str>>,
}

impl FileContent {
    pub fn new(bytes: impl Into<Box<[u8]>>) -> Self {
        Self(Arc::new(Shared {
            bytes: bytes.into(),
            digest: OnceLock::new(),
        }))
    }

    pub fn as_bytes(&self) -> &[u8] {
        &self.0.bytes
    }

    /// The digest `compute` makes of the bytes, computed by the first caller only. There is one kind of
    /// digest, that of the plan messages (SHA-256 in hexadecimal digits).
    pub fn digest(&self, compute: impl FnOnce(&[u8]) -> String) -> &str {
        let digest = &self.0.digest;
        digest.get_or_init(|| compute(self.as_bytes()).into())
    }
}

impl Deref for FileContent {
    type Target = [u8];

    fn deref(&self) -> &[u8] {
        self.as_bytes()
    }
}

impl PartialEq for FileContent {
    fn eq(&self, other: &Self) -> bool {
        self.as_bytes() == other.as_bytes()
    }
}

impl Eq for FileContent {}

/// Only the size: contents are never logged.
impl fmt::Debug for FileContent {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "FileContent({} bytes)", self.len())
    }
}

#[cfg(test)]
mod tests {
    use super::FileContent;

    #[test]
    fn a_content_is_hashed_once_however_often_it_is_copied() {
        let content = FileContent::new(*b"abc");
        let copy = content.clone();
        assert_eq!(copy.digest(|bytes| format!("{}", bytes.len())), "3");
        assert_eq!(content.digest(|_| "again".to_owned()), "3");
        assert_eq!(content, FileContent::new(*b"abc"));
        assert_ne!(content, FileContent::new(*b"abd"));
    }
}
