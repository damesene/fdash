//! Counterpart of `packages/adapters-node/src/renditions/fs-rendition-cache.test.ts`.

#![expect(
    clippy::disallowed_methods,
    clippy::unwrap_used,
    reason = "a test looks at files and ends where its setup is wrong"
)]

use std::fs;
use std::path::PathBuf;
use std::sync::Arc;

use bytes::Bytes;
use fdash_adapters::renditions::{FsRenditionCache, FsRenditionCacheOptions};
use fdash_application::ports::{CachedRendition, Placeholder, RenditionCache, RenditionInfo};
use fdash_application::testing::{FakeClock, RecordingLogger};
use fdash_domain::{DomainErrorCode, PixelSize, RenditionFormat};
use futures_util::TryStreamExt as _;
use tempfile::TempDir;

fn run<T>(case: impl Future<Output = T>) -> T {
    let runtime = tokio::runtime::Builder::new_current_thread().build();
    runtime.unwrap().block_on(case)
}

fn info() -> RenditionInfo {
    RenditionInfo {
        format: RenditionFormat::Webp,
        size: PixelSize {
            width: 4,
            height: 2,
        },
        source_size: Some(PixelSize {
            width: 4000,
            height: 2000,
        }),
        placeholder: Some(Placeholder {
            format: "thumbhash".into(),
            value: "AQI=".into(),
        }),
    }
}

struct Setup {
    folder: TempDir,
    clock: Arc<FakeClock>,
}

impl Setup {
    fn new() -> Self {
        Self {
            folder: tempfile::tempdir().unwrap(),
            clock: Arc::new(FakeClock::new(1_000)),
        }
    }

    fn dir(&self) -> PathBuf {
        self.folder.path().join("renditions")
    }

    fn open(&self, max_bytes: u64) -> FsRenditionCache {
        let options = FsRenditionCacheOptions {
            dir: self.dir(),
            max_bytes,
            clock: self.clock.clone(),
            logger: Arc::new(RecordingLogger::default()),
        };
        FsRenditionCache::open(options).unwrap()
    }

    /// Rendition files below the cache folder (not the index).
    fn files(&self) -> Vec<PathBuf> {
        let mut files = Vec::new();
        for folder in fs::read_dir(self.dir()).unwrap() {
            let folder = folder.unwrap().path();
            if folder.is_dir() {
                files.extend(
                    fs::read_dir(folder)
                        .unwrap()
                        .map(|file| file.unwrap().path()),
                );
            }
        }
        files
    }
}

async fn store(cache: &FsRenditionCache, key: &str, bytes: &'static [u8]) {
    let stored = cache.store(key, &info(), Bytes::from_static(bytes)).await;
    stored.unwrap();
}

/// The keys of `keys` that are cached.
async fn cached(cache: &FsRenditionCache, keys: &[&str]) -> Vec<String> {
    let keys: Vec<String> = keys.iter().copied().map(ToOwned::to_owned).collect();
    let found = cache.lookup(&keys).await;
    let mut found: Vec<String> = found.into_keys().collect();
    found.sort();
    found
}

#[test]
fn renditions_and_failures_are_found_again_after_a_restart() {
    let setup = Setup::new();
    run(async {
        let first = setup.open(1_000);
        store(&first, "a", &[1, 2, 3]).await;
        first.store_failure("b", "invalidInput").await;
        first.close();
        let cache = setup.open(1_000);
        let found = cache.lookup(&["a", "b", "c"].map(ToOwned::to_owned)).await;
        assert_eq!(found.len(), 2);
        let (info, bytes) = (info(), 3);
        assert_eq!(found["a"], CachedRendition::Ready { info, bytes });
        let reason = "invalidInput".to_owned();
        assert_eq!(found["b"], CachedRendition::Failed { reason });
        let (info, bytes) = cache.read("a").await.unwrap();
        assert_eq!(info, self::info());
        let bytes: Vec<Bytes> = bytes.try_collect().await.unwrap();
        assert_eq!(bytes, [Bytes::from_static(&[1, 2, 3])]);
        let failed = cache.read("b").await.map(drop).unwrap_err();
        assert_eq!(failed.code, DomainErrorCode::NotFound);
        assert_eq!(cache.total_bytes(), 3);
        cache.close();
    });
}

#[test]
fn the_renditions_used_longest_ago_are_evicted_once_the_limit_is_passed() {
    let setup = Setup::new();
    run(async {
        let cache = setup.open(10);
        store(&cache, "old", &[0; 4]).await;
        setup.clock.advance(120_000);
        store(&cache, "used", &[0; 4]).await;
        setup.clock.advance(120_000);
        // Reading `old` makes it the most recently used one.
        cache.read("old").await.map(drop).unwrap();
        setup.clock.advance(120_000);
        store(&cache, "new", &[0; 4]).await;
        assert_eq!(
            cached(&cache, &["old", "used", "new"]).await,
            ["new", "old"]
        );
        assert_eq!(cache.total_bytes(), 8);
        assert_eq!(setup.files().len(), 2);
        // Stored again, a rendition counts once.
        store(&cache, "new", &[0; 6]).await;
        assert_eq!(cached(&cache, &["old", "new"]).await, ["new", "old"]);
        assert_eq!(cache.total_bytes(), 10);
        cache.close();
    });
}

#[test]
fn an_entry_whose_file_was_deleted_is_forgotten_and_without_its_folder_the_cache_is_empty() {
    let setup = Setup::new();
    run(async {
        let cache = setup.open(1_000);
        store(&cache, "a", &[0; 3]).await;
        for file in setup.files() {
            fs::remove_file(file).unwrap();
        }
        assert!(cache.read("a").await.is_err());
        assert_eq!(cached(&cache, &["a"]).await, Vec::<String>::new());
        assert_eq!(cache.total_bytes(), 0);
        cache.close();
        fs::remove_dir_all(setup.dir()).unwrap();
        let fresh = setup.open(1_000);
        assert_eq!(cached(&fresh, &["a"]).await, Vec::<String>::new());
        fresh.close();
    });
}

#[test]
fn a_rendition_larger_than_the_whole_cache_is_not_kept() {
    let setup = Setup::new();
    run(async {
        let cache = setup.open(2);
        store(&cache, "a", &[0; 3]).await;
        assert_eq!(cached(&cache, &["a"]).await, Vec::<String>::new());
        cache.close();
    });
}
