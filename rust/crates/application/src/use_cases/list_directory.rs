//! Counterpart of `packages/application/src/use-cases/list-directory.ts`.

use fdash_domain::{DirectoryListing, DomainError, Entry, NameFilter, UserIdentity, VfsPath};

use crate::listing_pages::PageCursors;
use crate::ports::{CancelSignal, ListOptions};

#[derive(Debug, Clone, Default)]
pub struct ListDirectoryOptions {
    /// Include hidden items (dot files).
    pub show_hidden: bool,
    pub cursor: Option<String>,
    pub limit: Option<usize>,
    /// Only entries whose display name matches this query (`NameFilter`, the client's "type to
    /// filter"), applied before paging: a page holds at least `limit` matches unless it is the last.
    pub filter: Option<String>,
    pub signal: Option<CancelSignal>,
}

use_case! {
    /// One page of a directory listing (brief 9), without hidden items unless asked for.
    ListDirectory
}

impl ListDirectory {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        dir: &VfsPath,
        options: ListDirectoryOptions,
    ) -> Result<DirectoryListing, DomainError> {
        let provider = self.deps.readable_provider(identity, dir).await?;
        let filter = options.filter.as_deref().map(NameFilter::new);
        let matches = |entry: &Entry| {
            let name = entry.path.name().map(ToString::to_string);
            let filter = filter.as_ref();
            filter.is_none_or(|filter| filter.matches(&name.unwrap_or_default()))
        };
        let keep = |entry: &Entry| (options.show_hidden || !entry.is_hidden) && matches(entry);
        // With a filter `limit` counts matches, so the provider's pages have their own size.
        let page_limit = options.limit.filter(|_| filter.is_none());
        let is_enough =
            |found: usize| filter.is_none() || options.limit.is_some_and(|wanted| found >= wanted);
        let mut cursors = PageCursors::default();
        let mut entries = Vec::new();
        let mut cursor = options.cursor;
        loop {
            let page = ListOptions {
                signal: options.signal.clone(),
                cursor: cursor.clone(),
                limit: page_limit,
                ..ListOptions::default()
            };
            let page = provider.list(dir, page).await?;
            entries.extend(page.entries.into_iter().filter(keep));
            cursor = cursors.follow(dir, cursor, page.cursor)?;
            if cursor.is_none() || is_enough(entries.len()) {
                return Ok(DirectoryListing { entries, cursor });
            }
        }
    }
}
