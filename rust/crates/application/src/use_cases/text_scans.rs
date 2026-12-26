//! Line numbers of a text file for a plugin page that shows a part of it (ADR-0051).

use std::sync::Arc;

use async_trait::async_trait;
use fdash_domain::{DomainError, Entry, UserIdentity, VfsPath, mount_chain};
use futures_util::FutureExt as _;

use super::file_capability::{CapabilityKind, FileCapability, check_reader};
use super::{FileUrlGrant, UseCaseDeps};
use crate::plugins::mount_plugins_launch;
use crate::ports::{ScannedFile, TextEncoding};
use crate::text_scans::{
    FoundLine, NewsSender, ScanNewsStream, ScanSubject, ScanWatch, TextAt, TextScans,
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
