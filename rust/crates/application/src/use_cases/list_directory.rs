//! Counterpart of `packages/application/src/use-cases/list-directory.ts`.

use fdash_domain::{DirectoryListing, DomainError, UserIdentity, VfsPath};

use super::not_ported::not_ported;
use crate::ports::CancelSignal;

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
        not_ported("ListDirectory", (&self.deps, identity, dir, options)).await
    }
}
