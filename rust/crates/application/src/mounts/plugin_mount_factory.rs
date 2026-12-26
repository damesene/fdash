//! Opens files as folders through the VFS providers of enabled plugins.

use std::fmt;
use std::sync::Arc;
use std::sync::atomic::{AtomicU32, Ordering};

use async_trait::async_trait;
use fdash_domain::{
    DomainError, DomainErrorCode, EntryKind, EntryName, UserIdentity, VfsPath, mount_chain,
};
use fdash_json::Json;
use futures_util::future::BoxFuture;
use futures_util::{StreamExt as _, stream};

use super::{
    MOUNT_CLOSED_REASON, MountCalls, MountEntryInfo, MountHandle, MountPage, MountSource,
    PluginMountProvider, SOURCE_CHANGED_REASON,
};
use crate::plugins::PluginHosts;
use crate::ports::{
    ByteRange, ByteSource, CloseMount, GuestExport, ListMount, MountOpenRequest, OpenMount,
    PluginRegistry, PluginVfsProviderFactory, ReadMount, ReadOptions, RootRegistry, StatMount,
    VfsProvider,
};

/// Closes the mount with this root directory: its outermost source changed or vanished.
pub type CloseChangedMount = Arc<dyn Fn(VfsPath) -> BoxFuture<'static, ()> + Send + Sync>;

#[derive(Clone)]
pub struct PluginMountFactoryDeps {
    pub plugins: Arc<dyn PluginRegistry>,
    pub hosts: Arc<dyn PluginHosts>,
    /// Configured roots: where the outermost source of a mount is watched (stat on each listing).
    pub roots: Arc<dyn RootRegistry>,
    /// Whom provider calls act for; mounts are shared, so the instance owner in v1 (ADR-0020).
    pub caller: UserIdentity,
    pub on_source_changed: CloseChangedMount,
}

impl fmt::Debug for PluginMountFactoryDeps {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("PluginMountFactoryDeps")
            .finish_non_exhaustive()
    }
}

/// Opens files as folders through the VFS providers of enabled plugins, in their plugin hosts (brief
/// 8.6, ADR-0003). The core numbers the mounts and serves the plugin's `source.read` from the provider
/// of the root holding the source file, so archives nest. A host restarted meanwhile (idle shutdown, a
/// crash) has forgotten the mount: it is opened again and the call repeated. Watching works through the
/// outermost source (brief 9): every listing compares its size and modification time with those seen
/// at the open; a change closes the mount.
#[derive(Debug)]
pub struct PluginMountFactory {
    deps: Arc<PluginMountFactoryDeps>,
    /// Counted up from 1 and around; the numbers of WIT `mount-id` have 32 bits.
    last_mount: AtomicU32,
}

impl PluginMountFactory {
    pub fn new(deps: PluginMountFactoryDeps) -> Self {
        Self {
            deps: Arc::new(deps),
            last_mount: AtomicU32::new(0),
        }
    }

    fn next_mount(&self) -> u64 {
        loop {
            let id = self.last_mount.fetch_add(1, Ordering::Relaxed);
            if let Some(id) = id.checked_add(1) {
                return id.into();
            }
        }
    }
}

#[async_trait]
impl PluginVfsProviderFactory for PluginMountFactory {
    async fn open(&self, request: MountOpenRequest) -> Result<Arc<dyn VfsProvider>, DomainError> {
        let MountOpenRequest { root, spec, source } = request;
        let mut declarations = self.deps.plugins.vfs_providers().await?.into_iter();
        let id = &spec.provider_id;
        let declaration = declarations.find(|declaration| declaration.provider_id == *id);
        let Some(declaration) = declaration else {
            let message = format!("No enabled plugin opens files with '{id}'");
            return Err(DomainError::new(DomainErrorCode::NotFound, message)
                .with_details([("providerId", id.as_str().into())]));
        };
        let file = source.stat(&spec.source).await?;
        let (EntryKind::File, Some(source_size)) = (file.kind, file.size) else {
            let message = "Only a file can be opened as a folder";
            return Err(DomainError::new(DomainErrorCode::ValidationError, message));
        };
        let watched = self.deps.outermost(&root).await?;
        let (_, provider_id) = id.as_str().split_once('.').unwrap_or_default();
        let name = spec.source.name().cloned();
        let calls = HostMountCalls {
            deps: Arc::clone(&self.deps),
            plugin_id: declaration.plugin_id.clone(),
            open: OpenMount {
                mount: MountHandle {
                    id: self.next_mount(),
                    source: Arc::new(SourceFile {
                        provider: source,
                        path: spec.source,
                        size: source_size,
                    }),
                },
                provider_id: provider_id.to_owned(),
                source_name: match name {
                    Some(name) => name,
                    None => EntryName::parse("archive")?,
                },
                source_size,
            },
            root: root.clone(),
            watched,
        };
        let opened = calls.call(calls.open.clone()).await;
        opened.map_err(|error| open_failure(error, &calls.open.source_name))?;
        let provider =
            PluginMountProvider::new(root, declaration.plugin_id, Arc::new(calls), file.mtime_ms);
        Ok(Arc::new(provider))
    }
}

/// Size and modification time of a file, to see that it changed.
type FileState = (Option<u64>, i64);

impl PluginMountFactoryDeps {
    /// The state of the file in a configured root that the mount chain starts at.
    async fn outermost(&self, root: &VfsPath) -> Result<FileState, DomainError> {
        let chain = mount_chain(root);
        let Some(outer) = chain.first().map(|mount| &mount.source) else {
            let message = "Not a mounted root";
            return Err(DomainError::new(DomainErrorCode::ValidationError, message));
        };
        let entry = self.roots.provider(outer.root_id())?.stat(outer).await?;
        Ok((entry.size, entry.mtime_ms))
    }
}

/// A file as plugin code reads it.
#[derive(Debug)]
pub(crate) struct SourceFile {
    pub(crate) provider: Arc<dyn VfsProvider>,
    pub(crate) path: VfsPath,
    /// As the plugin was told it. A read past it is shorter; a file that ends before it changed.
    pub(crate) size: u64,
}

#[async_trait]
impl MountSource for SourceFile {
    async fn read(&self, offset: u64, length: u64) -> Result<ByteSource, DomainError> {
        let end = offset.saturating_add(length).min(self.size);
        let options = ReadOptions::between(offset.min(end), end);
        Ok(self.provider.read(&self.path, options).await?.data)
    }
}

/// The provider calls of one mount in its plugin host, opening it again after a host restart.
#[derive(Debug)]
struct HostMountCalls {
    deps: Arc<PluginMountFactoryDeps>,
    plugin_id: String,
    open: OpenMount,
    root: VfsPath,
    /// The outermost source when the mount was opened.
    watched: FileState,
}

impl HostMountCalls {
    fn mount(&self) -> MountHandle {
        self.open.mount.clone()
    }

    async fn call<E: GuestExport>(&self, export: E) -> Result<E::Answer, DomainError> {
        let hosts = &self.deps.hosts;
        let caller = (&self.deps.caller).into();
        hosts.call(&self.plugin_id, export, &caller).await
    }

    async fn call_open_mount<E: GuestExport + Clone>(
        &self,
        export: E,
    ) -> Result<E::Answer, DomainError> {
        match self.call(export.clone()).await {
            Err(error) if has_reason(&error, MOUNT_CLOSED_REASON) => {
                self.call(self.open.clone()).await?;
                self.call(export).await
            }
            answer => answer,
        }
    }
}

#[async_trait]
impl MountCalls for HostMountCalls {
    async fn stat(&self, path: &[EntryName]) -> Result<MountEntryInfo, DomainError> {
        let (mount, path) = (self.mount(), path.to_vec());
        self.call_open_mount(StatMount { mount, path }).await
    }

    async fn list(
        &self,
        path: &[EntryName],
        cursor: Option<String>,
    ) -> Result<MountPage, DomainError> {
        if cursor.is_none() && self.deps.outermost(&self.root).await != Ok(self.watched) {
            (self.deps.on_source_changed)(self.root.clone()).await;
            let message = "The archive changed or was removed; it was closed";
            return Err(DomainError::new(DomainErrorCode::NotFound, message)
                .with_details([("reason", SOURCE_CHANGED_REASON.into())]));
        }
        self.call_open_mount(ListMount {
            mount: self.mount(),
            path: path.to_vec(),
            cursor,
        })
        .await
    }

    async fn read(
        &self,
        path: &[EntryName],
        range: Option<ByteRange>,
    ) -> Result<ByteSource, DomainError> {
        let bytes = self.call_open_mount(ReadMount {
            mount: self.mount(),
            path: path.to_vec(),
            range,
        });
        let bytes = bytes.await?.0;
        // Keeps the host running until the consumer finished or dropped the bytes.
        let lease = self.deps.hosts.lease(&self.plugin_id);
        let leased = stream::unfold((bytes, lease), |(mut bytes, lease)| async {
            let chunk = bytes.next().await?;
            Some((chunk, (bytes, lease)))
        });
        Ok(leased.boxed())
    }

    async fn close(&self) {
        let mount = self.mount();
        // A host that is gone has forgotten the mount already.
        drop(self.call(CloseMount { mount }).await);
    }
}

fn has_reason(error: &DomainError, reason: &str) -> bool {
    let details = error.details.as_ref();
    let found = details.and_then(|details| details.get("reason"));
    found == Some(&Json::from(reason))
}

/// A provider that cannot read the file says the file is not in its format (`UNSUPPORTED`).
fn open_failure(error: DomainError, name: &EntryName) -> DomainError {
    if !has_reason(&error, "invalidInput") && !has_reason(&error, "unsupported") {
        return error;
    }
    let message = format!("'{name}' cannot be opened: {}", error.message);
    DomainError {
        details: error.details,
        ..DomainError::new(DomainErrorCode::Unsupported, message)
    }
}

#[cfg(test)]
mod tests {
    use futures_util::TryStreamExt as _;

    use super::{Arc, DomainError, MountSource as _, SourceFile};
    use crate::testing::{FakeClock, InMemoryVfs, TestTasks, test_path};

    #[test]
    fn a_source_ends_where_the_plugin_was_told_and_fails_when_it_shrank() {
        let vfs = InMemoryVfs::new(&test_path("/media"), Arc::new(FakeClock::new(1)));
        vfs.seed_file("/a.zip", "0123456789");
        let vfs = Arc::new(vfs);
        let source = SourceFile {
            provider: Arc::clone(&vfs) as _,
            path: test_path("/media/a.zip"),
            size: 10,
        };
        let read = |offset, length| -> Result<Vec<u8>, DomainError> {
            TestTasks::default().run(async {
                let chunks: Vec<_> = source.read(offset, length).await?.try_collect().await?;
                Ok(chunks.concat())
            })
        };
        assert_eq!(read(2, 3).unwrap(), b"234");
        assert_eq!(read(8, 99).unwrap(), b"89");
        assert_eq!(read(3, u64::MAX).unwrap(), b"3456789");
        assert_eq!(read(10, 5).unwrap(), b"");
        assert_eq!(read(50, 5).unwrap(), b"");
        vfs.seed_file("/a.zip", "0123");
        assert_eq!(read(0, 4).unwrap(), b"0123");
        let details = read(2, 99).unwrap_err().details.unwrap();
        assert_eq!(details.get("reason"), Some(&"changed".into()));
        assert_eq!(read(50, 5).unwrap(), b"");
    }
}
