//! No counterpart: a file of the in-memory tree that is written in pieces.

use std::sync::Arc;

use fdash_domain::{DomainError, VfsPath};

use super::InMemoryVfs;
use super::blocking::check_signal;
use crate::ports::{FileWriter, WriteOptions};

/// Appears in the tree when it is finished.
#[derive(Debug)]
pub(super) struct NewFile {
    vfs: Arc<InMemoryVfs>,
    path: VfsPath,
    options: WriteOptions,
    content: Vec<u8>,
}

impl NewFile {
    pub(super) fn new(vfs: Arc<InMemoryVfs>, path: &VfsPath, options: &WriteOptions) -> Self {
        Self {
            vfs,
            path: path.clone(),
            options: options.clone(),
            content: Vec::new(),
        }
    }
}

impl FileWriter for NewFile {
    fn write(&mut self, bytes: &[u8]) -> Result<(), DomainError> {
        check_signal(self.options.signal.as_ref(), "Write cancelled")?;
        self.content.extend_from_slice(bytes);
        Ok(())
    }

    fn finish(self: Box<Self>) -> Result<(), DomainError> {
        self.vfs
            .put_file(&self.path, self.content.into(), &self.options)
    }
}
