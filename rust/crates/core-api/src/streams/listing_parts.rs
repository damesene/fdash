//! The answer of a listing in parts (ADR-0057).

use std::fmt::Write as _;

use bytes::Bytes;
use fdash_application::ports::{ByteSource, EntryParts};
use fdash_contracts::{
    ListDirectoryPartsQuery, ListDirectoryPartsQueryHidden, ListingItem, ListingItemEnd,
    ListingItemError, ListingItemSame, ListingItemStart, ListingTag,
};
use fdash_domain::{DomainError, Entry, EntryKind, VfsPath};
use futures_util::{StreamExt as _, stream};
use sha2::{Digest as _, Sha256};

use super::failed;
use super::json_lines::{json_lines, lines_of};
use super::request::StreamRequest;
use super::response::{ResponseBody, StreamResponse};
use crate::dispatch::{ApiErrors, Context};
use crate::mapping::{path_from_query, to_listing_part};
use crate::wire::to_path_dto;

/// Bytes in a tag of the digest of the entries, and of that of their numbers of children.
const ENTRIES_BYTES: usize = 16;
const COUNTS_BYTES: usize = 8;

/// `GET /fs/list/parts`: a whole folder, each part read when the one before is sent.
pub(super) async fn listing_parts(api: &Context, request: StreamRequest) -> StreamResponse {
    let answer = parts(api, request).await;
    answer.unwrap_or_else(|error| failed(api, &error))
}

async fn parts(api: &Context, request: StreamRequest) -> Result<StreamResponse, DomainError> {
    let head = request.head;
    let (mut input, _) = request.prepared(api).await?;
    let query = input.query::<ListDirectoryPartsQuery>()?;
    let path = path_from_query(&query.path)?;
    let show_hidden = query.hidden == Some(ListDirectoryPartsQueryHidden::True);
    let listings = &api.use_cases.list_directory_parts;
    let parts = listings.execute(input.caller()?, &path, show_hidden);
    let mut parts = parts.await?;
    if head {
        return Ok(json_lines(ResponseBody::Empty));
    }
    let mut answer = Answer::new(&path);
    if let Some(known) = query.known {
        return Ok(json_lines(ResponseBody::Whole(
            answer.unless_known(parts, &known).await?,
        )));
    }
    // A failure before anything else is one of the request.
    let first = match parts.next().await.transpose()? {
        Some(entries) => answer.part(&entries),
        None => Bytes::new(),
    };
    let start = [answer.start.clone(), first];
    let start = stream::iter(start.map(Ok));
    let body = start.chain(answer.rest(parts, api.errors.clone())).boxed();
    Ok(json_lines(ResponseBody::Stream(body)))
}

/// The lines of an answer, and what they had so far.
struct Answer {
    start: Bytes,
    count: u64,
    /// Of the entries without their numbers of children, and of these.
    entries: Sha256,
    counts: Sha256,
    /// Whether every folder has its number.
    is_counted: bool,
}

impl Answer {
    fn new(path: &VfsPath) -> Self {
        let path = to_path_dto(path);
        Self {
            start: lines_of(&[ListingItem::Start(ListingItemStart { path })]),
            count: 0,
            entries: Sha256::new(),
            counts: Sha256::new(),
            is_counted: true,
        }
    }

    /// The line of the next entries; nothing for none.
    fn part(&mut self, entries: &[Entry]) -> Bytes {
        let Some(mut part) = to_listing_part(entries) else {
            return Bytes::new();
        };
        self.count += entries.len() as u64;
        let is_uncounted =
            |entry: &Entry| entry.kind == EntryKind::Directory && entry.child_count.is_none();
        self.is_counted &= !entries.iter().any(is_uncounted);
        let counts = part.child_counts.take();
        let line = lines_of(&[ListingItem::Part(part.clone())]);
        self.entries.update(&line);
        if counts.is_none() {
            return line;
        }
        for (at, entry) in (self.count..).zip(entries) {
            if let Some(count) = entry.child_count {
                self.counts.update(at.to_le_bytes());
                self.counts.update(count.to_le_bytes());
            }
        }
        part.child_counts = counts;
        lines_of(&[ListingItem::Part(part)])
    }

    /// Of the entries so far.
    fn tag(&self) -> ListingTag {
        let hex = |digest: &Sha256, bytes| {
            let mut text = String::with_capacity(2 * bytes);
            for byte in digest.clone().finalize().iter().take(bytes) {
                // Writing into a text never fails.
                let _ = write!(text, "{byte:02x}");
            }
            text
        };
        let entries = hex(&self.entries, ENTRIES_BYTES);
        format!("{entries}-{}", hex(&self.counts, COUNTS_BYTES))
    }

    /// Whether the client has these entries already. How many folders are counted before the time for it is over differs
    /// from one listing to the next, so without all numbers only the entries count: a folder with other items has another
    /// time as well.
    fn is_known(&self, known: &ListingTag) -> bool {
        let tag = self.tag();
        let entries = |tag: &str| tag.split_once('-').map(|(entries, _)| entries.to_owned());
        tag == *known || (!self.is_counted && entries(&tag) == entries(known))
    }

    fn end(&self) -> Bytes {
        let (count, tag) = (self.count, self.tag());
        lines_of(&[ListingItem::End(ListingItemEnd { count, tag })])
    }

    /// What follows the first part.
    fn rest(self, parts: EntryParts, errors: ApiErrors) -> ByteSource {
        let state = Some((self, parts));
        stream::unfold(state, move |state| {
            let errors = errors.clone();
            async move {
                let (mut answer, mut parts) = state?;
                Some(match parts.next().await {
                    Some(Ok(entries)) => (Ok(answer.part(&entries)), Some((answer, parts))),
                    Some(Err(error)) => {
                        let error = errors.body(&error).error;
                        let line = lines_of(&[ListingItem::Error(ListingItemError { error })]);
                        (Ok(line), None)
                    }
                    None => (Ok(answer.end()), None),
                })
            }
        })
        .boxed()
    }

    /// The whole answer, or that the listing is still the one of `known`; nothing can be sent before that is certain.
    async fn unless_known(
        mut self,
        mut parts: EntryParts,
        known: &ListingTag,
    ) -> Result<Bytes, DomainError> {
        let mut lines = self.start.to_vec();
        while let Some(entries) = parts.next().await.transpose()? {
            lines.extend_from_slice(&self.part(&entries));
        }
        if self.is_known(known) {
            let tag = known.clone();
            return Ok(lines_of(&[ListingItem::Same(ListingItemSame { tag })]));
        }
        lines.extend_from_slice(&self.end());
        Ok(lines.into())
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering};

    use fdash_application::testing::{RecordingLogger, test_path};
    use fdash_domain::DomainErrorCode;
    use futures_util::{FutureExt as _, TryStreamExt as _};

    use super::*;
    use crate::mapping::OsPaths;

    /// Nothing here waits.
    fn block_on<T>(future: impl Future<Output = T>) -> T {
        future.now_or_never().unwrap()
    }

    fn file(name: &str) -> Entry {
        Entry {
            path: test_path(&format!("/media/{name}")),
            kind: EntryKind::File,
            size: Some(1),
            mtime_ms: 0,
            mode: None,
            is_hidden: false,
            symlink: None,
            child_count: None,
            identity: None,
            born: None,
            born_uncertain: false,
            links: None,
        }
    }

    fn listed(parts: Vec<Result<Vec<Entry>, DomainError>>) -> EntryParts {
        stream::iter(parts).boxed()
    }

    fn answer() -> Answer {
        Answer::new(&test_path("/media"))
    }

    fn errors() -> ApiErrors {
        ApiErrors {
            logger: Arc::new(RecordingLogger::default()),
            os_paths: OsPaths::default(),
        }
    }

    fn text_of(lines: &[Bytes]) -> String {
        String::from_utf8(lines.concat()).unwrap()
    }

    fn unless_known(names: &[&str], known: &str) -> String {
        asked_again(names.iter().map(|name| file(name)).collect(), known)
    }

    fn asked_again(entries: Vec<Entry>, known: &str) -> String {
        let known = known.to_owned();
        let lines = answer().unless_known(listed(vec![Ok(entries)]), &known);
        text_of(&[block_on(lines).unwrap()])
    }

    /// Folders with so many children, or whose children were not counted.
    fn folders(counts: &[Option<u64>], mtime_ms: i64) -> Vec<Entry> {
        let folders = counts.iter().enumerate().map(|(index, count)| Entry {
            kind: EntryKind::Directory,
            size: None,
            mtime_ms,
            child_count: *count,
            ..file(&format!("folder {index}"))
        });
        folders.collect()
    }

    #[test]
    fn a_folder_counted_less_far_than_before_is_still_the_same() {
        let tag_of = |entries: &[Entry]| {
            let mut answer = answer();
            answer.part(entries);
            answer.tag()
        };
        let is_same = |now: Vec<Entry>, known: &str| {
            let answer = asked_again(now, known);
            answer == format!("{{\"type\":\"same\",\"tag\":\"{known}\"}}\n")
        };
        let all = tag_of(&folders(&[Some(1), Some(2)], 0));
        let some = tag_of(&folders(&[Some(1), None], 0));
        assert!(is_same(folders(&[Some(1), None], 0), &all));
        assert!(is_same(folders(&[None, None], 0), &some));
        // Another number, all numbers for the first time, another time.
        assert!(!is_same(folders(&[Some(1), Some(3)], 0), &all));
        assert!(!is_same(folders(&[Some(1), Some(2)], 0), &some));
        assert!(!is_same(folders(&[Some(1), None], 1), &all));
    }

    #[test]
    fn the_tag_of_an_unchanged_folder_is_answered_alone() {
        let mut same = answer();
        same.part(&[file("a"), file("b")]);
        let tag = same.tag();
        assert_eq!(
            unless_known(&["a", "b"], &tag),
            format!("{{\"type\":\"same\",\"tag\":\"{tag}\"}}\n")
        );
        let changed = unless_known(&["a", "c"], &tag);
        let kinds: Vec<_> = changed
            .lines()
            .map(|line| line.get(..12).unwrap())
            .collect();
        assert_eq!(
            kinds,
            [r#"{"type":"sta"#, r#"{"type":"par"#, r#"{"type":"end"#]
        );
        assert!(!changed.contains(&tag));
    }

    #[test]
    fn each_part_is_read_only_when_it_is_wanted() {
        let read = Arc::new(AtomicUsize::new(0));
        let count = Arc::clone(&read);
        let names = stream::iter(["a", "b", "c"]);
        let parts = names.map(move |name| {
            count.fetch_add(1, Ordering::Relaxed);
            Ok(vec![file(name)])
        });
        let mut lines = answer().rest(parts.boxed(), errors());
        block_on(lines.next()).unwrap().unwrap();
        assert_eq!(read.load(Ordering::Relaxed), 1);
        let rest: Vec<_> = block_on(lines.try_collect()).unwrap();
        assert!(text_of(&rest).contains(r#""count":3"#));
    }

    #[test]
    fn a_failure_in_the_middle_is_the_last_line() {
        let gone = DomainError::new(DomainErrorCode::NotFound, "Gone");
        let parts = listed(vec![Ok(vec![file("a")]), Err(gone)]);
        let lines: Vec<_> = block_on(answer().rest(parts, errors()).try_collect()).unwrap();
        let lines = text_of(&lines);
        let last = lines.lines().last().unwrap();
        assert_eq!(
            last,
            r#"{"type":"error","error":{"code":"NOT_FOUND","message":"Gone"}}"#
        );
    }
}
