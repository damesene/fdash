//! A listing in parts whose disk calls run on the threads for files (ADR-0057).

use std::sync::Arc;

use fdash_application::ports::{BlockingVfs, EntryParts, ListOptions, ListingReader};
use fdash_domain::VfsPath;
use futures_util::{StreamExt as _, TryFutureExt as _, stream};

use super::file_threads::FileThreads;

/// The folder is opened when the first part is asked for.
pub(super) fn listing_parts(
    vfs: Arc<dyn BlockingVfs>,
    threads: Arc<FileThreads>,
    dir: VfsPath,
    options: ListOptions,
) -> EntryParts {
    let parts = async move {
        let open = move || vfs.open_listing(&dir, &options);
        let listing = threads.run(open).await?;
        Ok(parts_of(listing, threads))
    };
    parts.try_flatten_stream().boxed()
}

/// Reads one part after another, each on a thread for files when it is asked for: between them a listing holds none.
fn parts_of(listing: Box<dyn ListingReader>, threads: Arc<FileThreads>) -> EntryParts {
    stream::try_unfold(listing, move |mut listing| {
        let threads = Arc::clone(&threads);
        async move {
            let read = move || Ok(listing.next_part()?.map(|part| (part, listing)));
            threads.run(read).await
        }
    })
    .boxed()
}
