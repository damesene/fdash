//! Files that a task may read and the inputs of an operation.

use crate::Incoming;
use crate::bindings::host::fdash::plugin::files;
pub use crate::bindings::host::fdash::plugin::files::{list_dir, stat};
use crate::types::{Entry, PluginError, VfsPath};

/// The bytes from `offset` (the start), at most `length` (all).
pub async fn read(
    call: u32,
    path: VfsPath,
    offset: Option<u64>,
    length: Option<u64>,
) -> Result<Incoming, PluginError> {
    files::read(call, path, offset, length)
        .await
        .map(Incoming::new)
}

/// The entries of a folder, page by page.
#[derive(Debug)]
pub struct Entries {
    call: u32,
    folder: VfsPath,
    page: std::vec::IntoIter<Entry>,
    /// None: the last page is here.
    next: Option<Option<String>>,
}

impl Entries {
    pub fn new(call: u32, folder: VfsPath) -> Self {
        Self {
            call,
            folder,
            page: Vec::new().into_iter(),
            next: Some(None),
        }
    }

    pub async fn next(&mut self) -> Result<Option<Entry>, PluginError> {
        loop {
            if let Some(entry) = self.page.next() {
                return Ok(Some(entry));
            }
            let Some(cursor) = self.next.take() else {
                return Ok(None);
            };
            let page = files::list_dir(self.call, self.folder.clone(), cursor).await?;
            self.next = page.cursor.map(Some);
            self.page = page.entries.into_iter();
        }
    }

    pub fn folder(&self) -> &VfsPath {
        &self.folder
    }
}
