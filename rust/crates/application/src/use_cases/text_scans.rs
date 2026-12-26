//! Line numbers of a text file for a plugin page that shows a part of it (ADR-0051).

use std::num::NonZeroU64;
use std::sync::Arc;

use async_trait::async_trait;
use fdash_domain::{DomainError, Entry, UserIdentity, VfsPath, mount_chain};
use futures_util::FutureExt as _;

use super::file_capability::{CapabilityKind, FileCapability, check_reader};
use super::{FileUrlGrant, UseCaseDeps};
use crate::plugins::mount_plugins_launch;
use crate::ports::{ScannedFile, TextEncoding, TextMatch, TextPart, TextSearch, WantedMatches};
use crate::text_scans::{
    FoundLine, FoundText, NewsSender, ScanNewsStream, ScanSubject, ScanWatch, TextAt, TextScans,
    told_in_background,
};

use_case! {
    /// A capability for the scans of one text file (`text.url`), given as `CreateFileUrl` gives one for its content.
    CreateTextUrl
}

impl CreateTextUrl {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        plugin_id: &str,
        path: &VfsPath,
    ) -> Result<FileUrlGrant, DomainError> {
        let kind = CapabilityKind::Text;
        FileCapability::grant(&self.deps, identity, plugin_id, path, kind).await
    }
}

/// The line that holds a byte, or the start of a line of a number, by capability. The token is checked as
/// `ReadContentByCapability` checks one, and the scan ends when its plugin may no longer read files.
#[derive(Debug, Clone)]
pub struct ReadTextLines {
    deps: Arc<UseCaseDeps>,
    scans: Arc<TextScans>,
}

/// The answer: the line, and the size of the file that was looked at.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TextLineFound {
    pub line: FoundLine,
    pub size: u64,
}

impl ReadTextLines {
    pub(super) fn new(deps: &Arc<UseCaseDeps>, scans: &Arc<TextScans>) -> Self {
        Self {
            deps: Arc::clone(deps),
            scans: Arc::clone(scans),
        }
    }

    pub async fn execute(
        &self,
        token: &str,
        encoding: TextEncoding,
        at: TextAt,
    ) -> Result<ScanNewsStream<TextLineFound>, DomainError> {
        let (subject, plugin_id) = subject_of(&self.deps, token, encoding).await?;
        let (deps, scans) = (Arc::clone(&self.deps), Arc::clone(&self.scans));
        Ok(told_in_background(&*self.deps.tasks, |news| {
            async move {
                let watch = Reader {
                    deps,
                    plugin_id,
                    news: news.clone(),
                };
                let line = scans.line(&subject, at, &watch).await?;
                let size = subject.file.size;
                news.found(TextLineFound { line, size });
                Ok(())
            }
            .boxed()
        }))
    }
}

/// The matches of a text in the file, by capability, with the checks and the end of [`ReadTextLines`].
#[derive(Debug, Clone)]
pub struct ReadTextMatches {
    deps: Arc<UseCaseDeps>,
    scans: Arc<TextScans>,
}

/// What is searched for, and where a match has to begin.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TextQuery {
    /// Of one line.
    pub query: String,
    pub match_case: bool,
    /// The beginning of the file when `None`.
    pub from: Option<u64>,
    /// The end of the file when `None`.
    pub to: Option<u64>,
    /// The last matches first.
    pub is_back: bool,
    /// Answers how many there are in each part of the file when `None`.
    pub limit: Option<NonZeroU64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TextFinding {
    Match(TextMatch),
    /// A part of the file, and how many matches begin in it.
    Part {
        byte: u64,
        bytes: u64,
        matches: u64,
    },
    /// The last one: the size of the file that was looked at, and how many matches there are when they were counted.
    End {
        size: u64,
        matches: Option<u64>,
    },
}

/// The parts of a file whose matches are counted, unless they would be more than [`MAX_PARTS`].
const PART_BYTES: u64 = 1 << 20;
const MAX_PARTS: u64 = 8192;

impl ReadTextMatches {
    pub(super) fn new(deps: &Arc<UseCaseDeps>, scans: &Arc<TextScans>) -> Self {
        Self {
            deps: Arc::clone(deps),
            scans: Arc::clone(scans),
        }
    }

    pub async fn execute(
        &self,
        token: &str,
        encoding: TextEncoding,
        query: TextQuery,
    ) -> Result<ScanNewsStream<TextFinding>, DomainError> {
        let (subject, plugin_id) = subject_of(&self.deps, token, encoding).await?;
        let (deps, scans) = (Arc::clone(&self.deps), Arc::clone(&self.scans));
        Ok(told_in_background(&*self.deps.tasks, |news| {
            async move {
                let watch = Reader {
                    deps,
                    plugin_id,
                    news: news.clone(),
                };
                let size = subject.file.size;
                let part_bytes = part_bytes(size);
                let mut count = query.limit.is_none().then_some(0);
                let search = search_of(query, size, part_bytes);
                if !search.within.is_empty() {
                    let take = |found| match found {
                        FoundText::Matches(matches) => {
                            for each in matches {
                                news.found(TextFinding::Match(each));
                            }
                        }
                        FoundText::Parts(parts) => {
                            for TextPart { byte, matches } in parts {
                                count = count.map(|count| count + matches);
                                let bytes = part_bytes.min(size.saturating_sub(byte));
                                news.found(TextFinding::Part {
                                    byte,
                                    bytes,
                                    matches,
                                });
                            }
                        }
                    };
                    scans.search(&subject, &search, &watch, take).await?;
                }
                let matches = count;
                news.found(TextFinding::End { size, matches });
                Ok(())
            }
            .boxed()
        }))
    }
}

fn search_of(query: TextQuery, size: u64, part_bytes: u64) -> TextSearch {
    let to = query.to.unwrap_or(size).min(size);
    let from = query.from.unwrap_or(0).min(to);
    TextSearch {
        query: query.query,
        match_case: query.match_case,
        within: from..to,
        wanted: match query.limit {
            None => WantedMatches::Parts { part_bytes },
            Some(limit) if query.is_back => WantedMatches::Last(limit.get()),
            Some(limit) => WantedMatches::First(limit.get()),
        },
    }
}

fn part_bytes(size: u64) -> u64 {
    let mut bytes = PART_BYTES;
    while size.div_ceil(bytes) > MAX_PARTS {
        bytes *= 2;
    }
    bytes
}

/// The file a token grants scans of, as it is now, and the plugin the token was given to.
async fn subject_of(
    deps: &UseCaseDeps,
    token: &str,
    encoding: TextEncoding,
) -> Result<(ScanSubject, String), DomainError> {
    let capability = FileCapability::check(deps, token, CapabilityKind::Text).await?;
    let identity = capability.identity();
    let file = deps.readable_file(&identity, &capability.path).await?;
    let path = &file.entry.path;
    let archive = match mount_chain(path).first() {
        Some(outermost) => {
            let archive = &outermost.source;
            let provider = deps.readable_provider(&identity, archive).await?;
            Some(scanned(provider.stat(archive).await?))
        }
        None => None,
    };
    let plugins = mount_plugins_launch(&*deps.job_plugins, path, &identity).await?;
    let subject = ScanSubject {
        file: scanned(file.entry),
        archive,
        encoding,
        plugins,
    };
    Ok((subject, capability.plugin_id))
}

fn scanned(entry: Entry) -> ScannedFile {
    ScannedFile {
        path: entry.path,
        size: entry.size.unwrap_or(0),
        mtime_ms: entry.mtime_ms,
        identity: entry.identity,
    }
}

/// The page that asked.
struct Reader<T> {
    deps: Arc<UseCaseDeps>,
    plugin_id: String,
    news: NewsSender<T>,
}

#[async_trait]
impl<T: Send> ScanWatch for Reader<T> {
    fn waits(&self) {
        self.news.waits();
    }

    fn has_read(&self, read: u64, of: u64) {
        self.news.has_read(read, of);
    }

    async fn check(&self) -> Result<(), DomainError> {
        check_reader(&self.deps, &self.plugin_id).await
    }
}
