//! The cache of renditions on disk, with a limited size (ADR-0034).

// Every function here that reads or writes files runs on a thread for such work (`run_blocking`),
// except `open`, which is startup code.
#![expect(
    clippy::disallowed_methods,
    reason = "implements the cache port; runs in run_blocking"
)]

use std::collections::HashMap;
use std::fmt::Write as _;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

use async_trait::async_trait;
use bytes::Bytes;
use fdash_application::ports::{
    ByteSource, CachedRendition, Clock, Logger, RenditionCache, RenditionInfo, byte_source,
};
use fdash_domain::{DomainError, DomainErrorCode, RenditionFormat};
use sha2::{Digest as _, Sha256};

use super::rendition_index::{
    Evicted, IndexRow, find, forget, insert_failure, insert_ready, mark_used, prepare_index,
    total_bytes,
};
use crate::server::sqlite::connect;
use crate::server::{SqliteDatabase, SqliteError};
use crate::system::{error_code, rename_with_retry, run_blocking};

/// A read refreshes an entry's use time at most this often, so serving does not write each time.
const TOUCH_INTERVAL_MS: i64 = 60_000;

/// Characters kept of the reason of a failure.
const MAX_REASON_LENGTH: usize = 64;

#[derive(Debug, Clone)]
pub struct FsRenditionCacheOptions {
    /// `<config>/cache/renditions`.
    pub dir: PathBuf,
    /// Rendition bytes kept at most (default 1 GiB, `renditions.cacheMegabytes`).
    pub max_bytes: u64,
    pub clock: Arc<dyn Clock>,
    pub logger: Arc<dyn Logger>,
}

/// Renditions on disk (ADR-0034): one file per rendition below the cache folder, named by the
/// SHA-256 of its key, and an index in SQLite (`index.db` in the same folder) with what each
/// rendition is, its placeholder, its size and when it was last used, plus remembered failures.
/// Keeps the bytes at or below `max_bytes` by evicting the entries used longest ago. Deleting the
/// folder empties the cache; an index of another version is discarded at start. Only the server
/// process opens it.
#[derive(Debug)]
pub struct FsRenditionCache {
    options: FsRenditionCacheOptions,
    index: SqliteDatabase,
    /// Rendition bytes held now. Changed only on the thread of the index.
    total: Arc<AtomicU64>,
}

impl FsRenditionCache {
    /// Opens (or creates) the cache in `options.dir`. It blocks: startup code.
    pub fn open(options: FsRenditionCacheOptions) -> Result<Self, SqliteError> {
        let unusable = |error: io::Error| SqliteError::new(error_code(&error));
        fs::create_dir_all(&options.dir).map_err(unusable)?;
        let connection = connect(&options.dir.join("index.db"))?;
        prepare_index(&connection)?;
        let total = Arc::new(AtomicU64::new(total_bytes(&connection)?));
        Ok(Self {
            options,
            index: SqliteDatabase::with(connection)?,
            total,
        })
    }

    pub fn total_bytes(&self) -> u64 {
        self.total.load(Ordering::Relaxed)
    }

    /// It blocks: shutdown code.
    pub fn close(&self) {
        self.index.close();
    }

    async fn find(&self, key: &str) -> Result<Option<IndexRow>, SqliteError> {
        let key = key.to_owned();
        self.index.run(move |index| find(index, &key)).await
    }

    /// Forgets a rendition of `bytes` whose file is gone.
    async fn forget(&self, key: &str, bytes: u64) -> Result<(), SqliteError> {
        let (key, total) = (key.to_owned(), Arc::clone(&self.total));
        let forgotten = self.index.run(move |index| {
            forget(index, &key)?;
            let left = total.load(Ordering::Relaxed).saturating_sub(bytes);
            total.store(left, Ordering::Relaxed);
            Ok(())
        });
        forgotten.await
    }

    async fn remove_files(&self, evicted: Vec<Evicted>) -> Result<(), DomainError> {
        let (dir, logger) = (self.options.dir.clone(), Arc::clone(&self.options.logger));
        let remove = move || {
            for Evicted { key, format } in evicted {
                let removed = fs::remove_file(rendition_file(&dir, &key, format));
                if let Err(error) = removed.or_else(ignore_missing) {
                    let reason = error_code(&error).into();
                    logger.warn(
                        "An evicted rendition could not be deleted",
                        [("reason", reason)],
                    );
                }
            }
            Ok(())
        };
        run_blocking(remove).await
    }

    fn warn(&self, message: &str, error: SqliteError) {
        self.options
            .logger
            .warn(message, [("reason", error.message.into())]);
    }
}

#[async_trait]
impl RenditionCache for FsRenditionCache {
    async fn lookup(&self, keys: &[String]) -> HashMap<String, CachedRendition> {
        let keys = keys.to_vec();
        let lookup = self.index.run(move |index| {
            let mut found = HashMap::new();
            for key in keys {
                if let Some(row) = find(index, &key)? {
                    found.insert(key, row.entry);
                }
            }
            Ok(found)
        });
        lookup.await.unwrap_or_else(|error| {
            self.warn("The index of renditions could not be read", error);
            HashMap::new()
        })
    }

    async fn read(&self, key: &str) -> Result<(RenditionInfo, ByteSource), DomainError> {
        let not_cached = || DomainError::new(DomainErrorCode::NotFound, "Not cached");
        let found = self.find(key).await.map_err(unusable)?;
        let Some(IndexRow {
            entry: CachedRendition::Ready { info, bytes },
            used_at,
        }) = found
        else {
            return Err(not_cached());
        };
        let file = rendition_file(&self.options.dir, key, info.format);
        let Ok(content) = run_blocking(move || Ok(fs::read(file))).await? else {
            // The file went away (deleted by hand, a full disk at write time): forget the entry.
            self.forget(key, bytes).await.map_err(unusable)?;
            return Err(not_cached());
        };
        let now = self.options.clock.now();
        if now.saturating_sub(used_at) > TOUCH_INTERVAL_MS {
            let key = key.to_owned();
            let marked = self
                .index
                .run(move |index| mark_used(index, &key, now))
                .await;
            marked.map_err(unusable)?;
        }
        Ok((info, byte_source(content)))
    }

    async fn store(
        &self,
        key: &str,
        info: &RenditionInfo,
        bytes: Bytes,
    ) -> Result<(), DomainError> {
        let max_bytes = self.options.max_bytes;
        let length = bytes.len() as u64;
        if length > max_bytes {
            return Ok(());
        }
        let file = rendition_file(&self.options.dir, key, info.format);
        run_blocking(move || write_file(&file, &bytes)).await?;
        let (key, info) = (key.to_owned(), info.clone());
        let (now, total) = (self.options.clock.now(), Arc::clone(&self.total));
        let insert = self.index.run(move |index| {
            let mut held = total.load(Ordering::Relaxed);
            let transaction = index.transaction()?;
            let limits = (&mut held, max_bytes);
            let evicted = insert_ready(&transaction, &key, (&info, length), now, limits)?;
            transaction.commit()?;
            total.store(held, Ordering::Relaxed);
            Ok(evicted)
        });
        let evicted = insert.await.map_err(unusable)?;
        if evicted.is_empty() {
            return Ok(());
        }
        self.remove_files(evicted).await
    }

    async fn store_failure(&self, key: &str, reason: &str) {
        let key = key.to_owned();
        let reason: String = reason.chars().take(MAX_REASON_LENGTH).collect();
        let now = self.options.clock.now();
        let insert = self
            .index
            .transaction(move |index| insert_failure(index, &key, &reason, now));
        if let Err(error) = insert.await {
            self.warn("A failed rendition could not be remembered", error);
        }
    }
}

/// Writes a rendition; a reader never sees a part of it.
fn write_file(file: &Path, bytes: &Bytes) -> Result<(), DomainError> {
    let mut partial = file.as_os_str().to_owned();
    partial.push(".partial");
    let partial = PathBuf::from(partial);
    let written = file
        .parent()
        .map_or(Ok(()), fs::create_dir_all)
        .and_then(|()| fs::write(&partial, bytes))
        .and_then(|()| rename_with_retry(&partial, file));
    written.map_err(|error| {
        drop(fs::remove_file(&partial));
        let message = "The rendition could not be written";
        DomainError::new(DomainErrorCode::IoError, message)
            .with_details([("reason", error_code(&error).into())])
    })
}

fn ignore_missing(error: io::Error) -> io::Result<()> {
    match error.kind() {
        io::ErrorKind::NotFound => Ok(()),
        _ => Err(error),
    }
}

/// Where the rendition of a key is: `<first two digits>/<SHA-256 of the key>.<format>`.
fn rendition_file(dir: &Path, key: &str, format: RenditionFormat) -> PathBuf {
    let mut name = String::new();
    for byte in Sha256::digest(key) {
        // Writing to a text cannot fail.
        let _ = write!(name, "{byte:02x}");
    }
    let folder: String = name.chars().take(2).collect();
    dir.join(folder).join(format!("{name}.{format}"))
}

fn unusable(error: SqliteError) -> DomainError {
    let message = "The index of renditions could not be used";
    DomainError::new(DomainErrorCode::IoError, message)
        .with_details([("reason", error.message.into())])
}
