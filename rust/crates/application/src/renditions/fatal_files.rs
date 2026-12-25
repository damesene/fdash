//! No counterpart: files whose render ended their plugin's process (ADR-0040). Three of those within ten
//! minutes disable the plugin, so one damaged file, asked for again and again, would take the pictures of
//! all others away.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use async_trait::async_trait;
use fdash_domain::DomainError;

use super::renderer::{RenditionRequest, rendition_key};
use crate::bounded_cache::BoundedCache;
use crate::mounts::MountSource;
use crate::ports::ByteSource;

/// Files remembered.
const MOST_FILES: usize = 10_000;

/// Failures that end the plugin's process: it crashed, or was killed for giving no answer in time.
const FATAL_FAILURES: [&str; 2] = ["crashed", "timeout"];

/// The files that ended their plugin's process, whatever the size of the picture was. In memory only: a
/// busy machine may be to blame for a timeout, and a restart gives the file another chance.
#[derive(Debug)]
pub(super) struct FatalFiles(BoundedCache<String, ()>);

impl FatalFiles {
    pub(super) fn new() -> Self {
        Self(BoundedCache::new(MOST_FILES))
    }

    pub(super) fn contains(&self, request: &RenditionRequest) -> bool {
        self.0.get(&key(request)).is_some()
    }

    /// Remembers the file when `reason` is such a failure and the plugin had begun to read it: a plugin
    /// that could not start says nothing about the file.
    pub(super) fn failed(&self, request: &RenditionRequest, reason: &str, source: &WatchedSource) {
        if FATAL_FAILURES.contains(&reason) && source.was_read.load(Ordering::Relaxed) {
            self.0.insert(key(request), ());
        }
    }
}

/// This revision of the file and this version of the plugin, in any size.
fn key(request: &RenditionRequest) -> String {
    rendition_key(&request.with_edge(0))
}

/// The file a plugin renders, and whether it has asked for any of it.
#[derive(Debug)]
pub(super) struct WatchedSource {
    source: Arc<dyn MountSource>,
    was_read: AtomicBool,
}

impl WatchedSource {
    pub(super) fn new(source: Arc<dyn MountSource>) -> Self {
        let was_read = AtomicBool::new(false);
        Self { source, was_read }
    }
}

#[async_trait]
impl MountSource for WatchedSource {
    async fn read(&self, offset: u64, length: u64) -> Result<ByteSource, DomainError> {
        self.was_read.store(true, Ordering::Relaxed);
        self.source.read(offset, length).await
    }
}
