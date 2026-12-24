//! Counterpart of `fake-archive-provider-factory.ts`.

use std::sync::Arc;

use async_trait::async_trait;
use fdash_domain::{DomainError, DomainErrorCode, RootKey};
use fdash_json::Json;
use futures_util::TryStreamExt as _;

use super::{InMemoryVfs, Recording};
use crate::ports::{Clock, MountOpenRequest, PluginVfsProviderFactory, ReadOptions, VfsProvider};

/// A stand-in for a plugin archive provider. An "archive" is a file whose content is JSON mapping
/// inner paths to file contents (`null` for a directory): `{"/dir": null, "/dir/a.txt": "hi"}`.
/// The source is read through `request.source`, as the real adapter does, so archives nest.
#[derive(Debug)]
pub struct FakeArchiveFactory {
    clock: Arc<dyn Clock>,
    pub opened: Recording<RootKey>,
    pub disposed: Recording<RootKey>,
}

impl FakeArchiveFactory {
    pub fn new(clock: Arc<dyn Clock>) -> Self {
        Self {
            clock,
            opened: Recording::default(),
            disposed: Recording::default(),
        }
    }
}

#[async_trait]
impl PluginVfsProviderFactory for FakeArchiveFactory {
    async fn open(&self, request: MountOpenRequest) -> Result<Arc<dyn VfsProvider>, DomainError> {
        let source = &request.spec.source;
        let content = request.source.read(source, ReadOptions::default()).await?;
        let parts: Vec<_> = content.data.try_collect().await?;
        let text = String::from_utf8(parts.concat()).ok();
        let archive = text.and_then(|text| Json::parse(&text).ok());
        let Some(Json::Object(items)) = archive else {
            let message = "Not an archive";
            return Err(DomainError::new(DomainErrorCode::Unsupported, message));
        };
        let vfs = InMemoryVfs::new(&request.root, Arc::clone(&self.clock))
            .with_capabilities(|capabilities| capabilities.writable = false)
            .with_disposal_in(self.disposed.clone());
        for (path, content) in &items {
            let path = path.to_string_lossy();
            match content.as_text() {
                Some(text) => vfs.seed_file(&path, text.to_string_lossy().into_owned()),
                None => vfs.seed_dir(&path),
            };
        }
        self.opened.push(request.root.root_key().clone());
        Ok(Arc::new(vfs))
    }
}
