//! Follows a folder's listing over all its pages.

use std::collections::HashSet;
use std::sync::Arc;

use fdash_domain::{DomainError, DomainErrorCode, Entry, VfsPath};
use futures_util::{StreamExt as _, stream};

use crate::ports::{BlockingVfs, EntryParts, ListOptions, VfsProvider};

/// Follows a folder's listing from page to page. Every caller that needs more than one page asks it for
/// the next one: a provider that hands out a cursor a second time (a plugin's mistake) would be read
/// forever, so that fails with `PLUGIN_ERROR`.
#[derive(Debug, Default)]
pub(crate) struct PageCursors {
    seen: HashSet<String>,
}

impl PageCursors {
    /// Takes the cursor that the page asked for with `asked` came with, and answers the one to ask for
    /// next; `None` after the last page.
    pub(crate) fn follow(
        &mut self,
        dir: &VfsPath,
        asked: Option<String>,
        next: Option<String>,
    ) -> Result<Option<String>, DomainError> {
        self.seen.extend(asked);
        if next.as_ref().is_some_and(|next| self.seen.contains(next)) {
            let message = "The listing of this folder repeats itself";
            let error = DomainError::new(DomainErrorCode::PluginError, message);
            return Err(error.with_details([("path", dir.to_string().into())]));
        }
        Ok(next)
    }
}

/// Every entry of a folder in parts, each read when it is asked for.
pub(crate) fn entry_parts(
    provider: Arc<dyn VfsProvider>,
    dir: VfsPath,
    options: ListOptions,
) -> EntryParts {
    if let Some(parts) = provider.list_in_parts(&dir, options.clone()) {
        return parts;
    }
    let start = Some((options, PageCursors::default()));
    stream::try_unfold(start, move |state| {
        let (provider, dir) = (Arc::clone(&provider), dir.clone());
        async move {
            let Some((mut options, mut cursors)) = state else {
                return Ok(None);
            };
            let page = provider.list(&dir, options.clone()).await?;
            options.cursor = cursors.follow(&dir, options.cursor, page.cursor)?;
            let next = options.cursor.is_some().then_some((options, cursors));
            Ok(Some((page.entries, next)))
        }
    })
    .boxed()
}

/// Every entry of a folder, over all pages of its listing.
pub async fn list_all_entries(
    provider: &dyn VfsProvider,
    dir: &VfsPath,
    mut options: ListOptions,
) -> Result<Vec<Entry>, DomainError> {
    let mut cursors = PageCursors::default();
    let mut entries = Vec::new();
    loop {
        let page = provider.list(dir, options.clone()).await?;
        entries.extend(page.entries);
        options.cursor = cursors.follow(dir, options.cursor, page.cursor)?;
        if options.cursor.is_none() {
            return Ok(entries);
        }
    }
}

/// [`list_all_entries`] for the job worker.
pub fn list_all_entries_blocking(
    vfs: &dyn BlockingVfs,
    dir: &VfsPath,
    mut options: ListOptions,
) -> Result<Vec<Entry>, DomainError> {
    let mut cursors = PageCursors::default();
    let mut entries = Vec::new();
    loop {
        let page = vfs.list(dir, &options)?;
        entries.extend(page.entries);
        options.cursor = cursors.follow(dir, options.cursor, page.cursor)?;
        if options.cursor.is_none() {
            return Ok(entries);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::PageCursors;
    use crate::testing::test_path;
    use fdash_domain::DomainErrorCode;

    /// The cursors asked for when the page after `cursor` names the one `next` gives, and how it ended.
    fn asked(
        next: impl Fn(&str) -> Option<&'static str>,
    ) -> (Vec<String>, Option<DomainErrorCode>) {
        let dir = test_path("/media/many");
        let mut cursors = PageCursors::default();
        let mut cursor = None;
        let mut asked = Vec::new();
        // A loop ends the test here instead of hanging it.
        while asked.len() < 10 {
            let now = cursor.clone().unwrap_or_else(|| "start".to_owned());
            asked.push(now.clone());
            match cursors.follow(&dir, cursor, next(&now).map(str::to_owned)) {
                Ok(Some(following)) => cursor = Some(following),
                Ok(None) => return (asked, None),
                Err(error) => return (asked, Some(error.code)),
            }
        }
        (asked, None)
    }

    #[test]
    fn ends_after_the_last_page() {
        let next = |cursor: &str| (cursor == "start").then_some("a");
        assert_eq!(asked(next), (vec!["start".into(), "a".into()], None));
    }

    #[test]
    fn refuses_a_cursor_that_repeats_at_once_or_after_other_pages() {
        let refused = Some(DomainErrorCode::PluginError);
        let same = asked(|_| Some("a"));
        assert_eq!(same, (vec!["start".into(), "a".into()], refused));
        let circle = asked(|cursor| {
            Some(match cursor {
                "a" => "b",
                "b" => "c",
                _ => "a",
            })
        });
        let pages = ["start", "a", "b", "c"].map(str::to_owned).to_vec();
        assert_eq!(circle, (pages, refused));
    }
}
