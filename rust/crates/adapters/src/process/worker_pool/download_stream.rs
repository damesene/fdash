//! Counterpart of the download stream in `packages/adapters-node/src/process/supervised-worker.ts`.

use fdash_application::ports::IncomingStream;
use fdash_domain::{DomainError, JobKind};

use super::supervised_worker::protocol_error;

/// The file stream of a download job (ADR-0033): the message that announces it and the stream itself
/// may come in either order.
#[derive(Debug)]
pub(super) struct DownloadStream {
    kind: JobKind,
    announced: Option<u64>,
    arrived: Vec<Box<dyn IncomingStream>>,
}

impl DownloadStream {
    pub(super) const fn new(kind: JobKind) -> Self {
        let arrived = Vec::new();
        Self {
            kind,
            announced: None,
            arrived,
        }
    }

    /// The worker names the stream of the file; the stream when it is there already.
    pub(super) fn announce(
        &mut self,
        id: u64,
    ) -> Result<Option<Box<dyn IncomingStream>>, DomainError> {
        if self.kind != JobKind::Download {
            let message = "A download stream in a job that is no download";
            return Err(protocol_error(message));
        }
        if self.announced.replace(id).is_some() {
            let message = "The worker announced the download's file twice";
            return Err(protocol_error(message));
        }
        Ok(self.file())
    }

    /// The stream when it is the announced file. A stream of any other job is dropped: unread bytes
    /// would hold up the link.
    pub(super) fn arrive(
        &mut self,
        stream: Box<dyn IncomingStream>,
    ) -> Option<Box<dyn IncomingStream>> {
        if self.kind == JobKind::Download {
            self.arrived.push(stream);
        }
        self.file()
    }

    fn file(&mut self) -> Option<Box<dyn IncomingStream>> {
        let id = self.announced?;
        let mut arrived = std::mem::take(&mut self.arrived).into_iter();
        arrived.find(|stream| u64::from(stream.id()) == id)
    }
}
