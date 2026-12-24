//! Counterpart of `packages/adapters-node/src/plugins/fs-plugin-asset-reader.ts`.

#![expect(
    clippy::disallowed_methods,
    reason = "runs on a thread for file work (`run_blocking`)"
)]

use std::fs::{self, File};
use std::io::Read as _;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use async_trait::async_trait;
use bytes::Bytes;
use fdash_application::ports::{ByteSource, PluginAsset, PluginAssetReader};
use fdash_domain::{DomainError, DomainErrorCode};
use futures_util::{StreamExt as _, stream};

use crate::system::{error_code, run_blocking};

const READ_CHUNK: usize = 256 * 1024;

/// Reads files of plugin pages from the plugin folder (brief 8.7). The file must resolve, links
/// followed, to a regular file inside the plugin folder; anything else is `NOT_FOUND`, so a link in a
/// package never exposes another file. Read lazily: nothing stays open until the body is read.
#[derive(Debug, Clone, Copy, Default)]
pub struct FsPluginAssetReader;

#[async_trait]
impl PluginAssetReader for FsPluginAssetReader {
    async fn read(&self, location: &str, file: &[String]) -> Result<PluginAsset, DomainError> {
        let (base, segments) = (PathBuf::from(location), file.to_vec());
        let found = run_blocking(move || {
            find(&base, &segments).ok_or_else(|| {
                DomainError::new(DomainErrorCode::NotFound, "No such plugin file")
                    .with_details([("file", segments.join("/").into())])
            })
        });
        let found = found.await?;
        Ok(PluginAsset {
            size: found.size,
            mtime_ms: found.mtime_ms,
            data: contents(found.path, found.size),
        })
    }
}

struct Found {
    path: PathBuf,
    size: u64,
    mtime_ms: i64,
}

fn find(base: &Path, segments: &[String]) -> Option<Found> {
    let file = segments
        .iter()
        .fold(base.to_owned(), |path, name| path.join(name));
    let (path, base) = (fs::canonicalize(file).ok()?, fs::canonicalize(base).ok()?);
    if path == base || !path.starts_with(base) {
        return None;
    }
    let info = fs::metadata(&path).ok().filter(fs::Metadata::is_file)?;
    let since_epoch = info.modified().ok()?.duration_since(UNIX_EPOCH);
    Some(Found {
        path,
        size: info.len(),
        mtime_ms: i64::try_from(since_epoch.unwrap_or_default().as_millis()).ok()?,
    })
}

/// The first `size` bytes of the file (the size announced to the client).
fn contents(path: PathBuf, size: u64) -> ByteSource {
    let reading = Reading {
        path,
        file: None,
        left: size,
    };
    stream::try_unfold(reading, |mut reading| async move {
        if reading.left == 0 {
            return Ok(None);
        }
        let read = run_blocking(move || {
            let chunk = reading.next().map_err(|error| {
                DomainError::new(DomainErrorCode::IoError, "The plugin file cannot be read")
                    .with_details([("reason", error_code(&error).into())])
            })?;
            Ok((!chunk.is_empty()).then_some((chunk, reading)))
        });
        read.await
    })
    .boxed()
}

struct Reading {
    path: PathBuf,
    file: Option<File>,
    left: u64,
}

impl Reading {
    fn next(&mut self) -> std::io::Result<Bytes> {
        let file = match &mut self.file {
            Some(file) => file,
            closed => closed.insert(File::open(&self.path)?),
        };
        let length = usize::try_from(self.left).map_or(READ_CHUNK, |left| left.min(READ_CHUNK));
        let mut chunk = vec![0; length];
        let read = file.read(&mut chunk)?;
        chunk.truncate(read);
        self.left = self
            .left
            .saturating_sub(u64::try_from(read).unwrap_or(u64::MAX));
        Ok(chunk.into())
    }
}
