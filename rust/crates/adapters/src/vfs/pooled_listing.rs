//! A listing in parts whose disk calls run on the threads for files (ADR-0057).

use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use fdash_application::ports::{BlockingVfs, EntryParts, ListOptions, ListingReader};
use fdash_domain::{DomainError, DomainErrorCode, VfsPath};
use futures_util::{StreamExt as _, TryFutureExt as _, stream};
use tokio::task::AbortHandle;
use tokio::time::sleep;

use super::file_threads::FileThreads;

/// How long a listing waits until its next part is wanted. It holds the folder open, which Windows then lets nobody
/// rename, not even one above it.
const LONGEST_WAIT: Duration = Duration::from_secs(45);

/// The folder is opened when the first part is asked for.
pub(super) fn listing_parts(
    vfs: Arc<dyn BlockingVfs>,
    threads: Arc<FileThreads>,
    dir: VfsPath,
    options: ListOptions,
) -> EntryParts {
    let parts = async move {
        let open = {
            let dir = dir.clone();
            move || vfs.open_listing(&dir, &options)
        };
        let listing = WaitingListing::new(threads.run(open).await?, &threads);
        Ok(parts_of(listing, threads, dir))
    };
    parts.try_flatten_stream().boxed()
}

/// Reads one part after another, each on a thread for files when it is asked for: between them a listing holds none.
fn parts_of(listing: WaitingListing, threads: Arc<FileThreads>, dir: VfsPath) -> EntryParts {
    stream::try_unfold(listing, move |listing| {
        let (threads, dir) = (Arc::clone(&threads), dir.clone());
        async move {
            let mut reader = listing.take().ok_or_else(|| waited_too_long(&dir))?;
            let read = move || Ok(reader.next_part()?.map(|part| (part, reader)));
            let next = threads.run(read).await?;
            Ok(next.map(|(part, reader)| (part, WaitingListing::new(reader, &threads))))
        }
    })
    .boxed()
}

fn waited_too_long(dir: &VfsPath) -> DomainError {
    let message = "The listing was not read any further for too long";
    let error = DomainError::new(DomainErrorCode::Cancelled, message);
    error.with_details([("path", dir.to_string().into())])
}

type Slot = Arc<Mutex<Option<Box<dyn ListingReader>>>>;

/// A listing nobody reads now, closed after [`LONGEST_WAIT`].
struct WaitingListing {
    reader: Slot,
    closing: AbortHandle,
}

impl WaitingListing {
    fn new(reader: Box<dyn ListingReader>, threads: &Arc<FileThreads>) -> Self {
        let reader: Slot = Arc::new(Mutex::new(Some(reader)));
        let (late, threads) = (Arc::clone(&reader), Arc::clone(threads));
        let closing = tokio::spawn(async move {
            sleep(LONGEST_WAIT).await;
            let late = taken(&late);
            // Closing a folder may wait for the disk. Nobody is there to be told of a failure.
            let _closed = threads
                .run(move || {
                    drop(late);
                    Ok(())
                })
                .await;
        });
        Self {
            reader,
            closing: closing.abort_handle(),
        }
    }

    /// To read on, unless it is closed.
    fn take(&self) -> Option<Box<dyn ListingReader>> {
        taken(&self.reader)
    }
}

impl Drop for WaitingListing {
    fn drop(&mut self) {
        self.closing.abort();
        drop(self.take());
    }
}

fn taken(slot: &Slot) -> Option<Box<dyn ListingReader>> {
    slot.lock().unwrap_or_else(PoisonError::into_inner).take()
}
