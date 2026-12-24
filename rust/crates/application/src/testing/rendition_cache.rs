//! Counterpart of `in-memory-rendition-cache.ts`.

use std::collections::HashMap;
use std::sync::Mutex;

use async_trait::async_trait;
use bytes::Bytes;
use fdash_domain::{DomainError, DomainErrorCode};

use super::Recording;
use super::recording::lock;
use crate::ports::{ByteSource, CachedRendition, RenditionCache, RenditionInfo, byte_source};

/// A [`RenditionCache`] in memory, without a size limit.
#[derive(Debug, Default)]
pub struct InMemoryRenditionCache {
    entries: Mutex<HashMap<String, (CachedRendition, Bytes)>>,
    /// The key of every read.
    pub reads: Recording<String>,
}

impl InMemoryRenditionCache {
    /// What is cached under each key.
    pub fn entries(&self) -> HashMap<String, CachedRendition> {
        let entries = lock(&self.entries);
        let entries = entries.iter();
        entries
            .map(|(key, (entry, _))| (key.clone(), entry.clone()))
            .collect()
    }
}

#[async_trait]
impl RenditionCache for InMemoryRenditionCache {
    async fn lookup(&self, keys: &[String]) -> HashMap<String, CachedRendition> {
        let mut entries = self.entries();
        entries.retain(|key, _| keys.contains(key));
        entries
    }

    async fn read(&self, key: &str) -> Result<(RenditionInfo, ByteSource), DomainError> {
        let entries = lock(&self.entries);
        let Some((CachedRendition::Ready { info, .. }, bytes)) = entries.get(key) else {
            return Err(DomainError::new(DomainErrorCode::NotFound, "Not cached"));
        };
        self.reads.push(key.to_owned());
        Ok((info.clone(), byte_source(bytes.clone())))
    }

    async fn store(
        &self,
        key: &str,
        info: &RenditionInfo,
        bytes: Bytes,
    ) -> Result<(), DomainError> {
        let entry = CachedRendition::Ready {
            info: info.clone(),
            bytes: u64::try_from(bytes.len()).unwrap_or(u64::MAX),
        };
        lock(&self.entries).insert(key.to_owned(), (entry, bytes));
        Ok(())
    }

    async fn store_failure(&self, key: &str, reason: &str) {
        let reason = reason.to_owned();
        let entry = (CachedRendition::Failed { reason }, Bytes::new());
        lock(&self.entries).insert(key.to_owned(), entry);
    }
}
