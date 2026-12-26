//! Lists a whole folder part by part, as it is read (ADR-0057).

use fdash_domain::{DomainError, UserIdentity, VfsPath};
use futures_util::StreamExt as _;

use crate::listing_pages::entry_parts;
use crate::ports::{CancelSource, EntryParts, ListOptions};

use_case! {
    /// A whole folder in parts: together what [`ListDirectory`](super::ListDirectory) answers over all its pages.
    ListDirectoryParts
}

impl ListDirectoryParts {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        dir: &VfsPath,
        show_hidden: bool,
    ) -> Result<EntryParts, DomainError> {
        let provider = self.deps.readable_provider(identity, dir).await?;
        // Whoever drops the parts wants no more of them, also of the one that is read now.
        let gone = CancelSource::new();
        let options = ListOptions {
            signal: Some(gone.signal()),
            ..ListOptions::default()
        };
        let gone = gone.cancel_on_drop();
        let parts = entry_parts(provider, dir.clone(), options).map(move |part| {
            let _held = &gone;
            let mut entries = part?;
            entries.retain(|entry| show_hidden || !entry.is_hidden);
            Ok(entries)
        });
        Ok(parts.boxed())
    }
}
