//! The files and outputs of an operation.

use super::streams::{Incoming, Outgoing};
use crate::fdash::plugin::outputs::OutputDecision;
use crate::fdash::plugin::types::{Entry, PluginError, VfsPath};
use crate::fdash::plugin::{files, outputs};

pub(crate) async fn read(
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
pub(crate) struct Entries {
    call: u32,
    folder: VfsPath,
    page: std::vec::IntoIter<Entry>,
    /// None: the last page is here.
    next: Option<Option<String>>,
}

impl Entries {
    pub(crate) fn new(call: u32, folder: VfsPath) -> Self {
        Self {
            call,
            folder,
            page: Vec::new().into_iter(),
            next: Some(None),
        }
    }

    pub(crate) async fn next(&mut self) -> Result<Option<Entry>, PluginError> {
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

    pub(crate) fn folder(&self) -> &VfsPath {
        &self.folder
    }
}

/// Starts an output file; None when the plan's conflict policy keeps the one that exists.
pub(crate) async fn create(
    call: u32,
    path: VfsPath,
    mtime_ms: Option<i64>,
) -> Result<Option<Outgoing>, PluginError> {
    let stream = Outgoing::open(call).await?;
    match outputs::begin(call, path, stream.id(), mtime_ms).await? {
        OutputDecision::Write => Ok(Some(stream)),
        OutputDecision::Skip => Ok(None),
    }
}
