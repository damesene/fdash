//! A mounted root as a `VfsProvider`: read only, answered by the plugin.

use std::sync::Arc;

use async_trait::async_trait;
use fdash_domain::{
    DirectoryListing, DomainError, DomainErrorCode, Entry, EntryKind, EntryName, RootCapabilities,
    Symlink, VfsPath,
};

use super::told_bytes::ToldLength;
use super::{MountCalls, MountEntryInfo};
use crate::ports::{
    ByteSource, ListOptions, OpenedContent, ReadOptions, RenameOptions, VfsProvider, WriteOptions,
};

/// Mounts are read-only in v1; names inside archives are compared exactly.
const CAPABILITIES: RootCapabilities = RootCapabilities {
    writable: false,
    case_sensitive: true,
    supports_symlinks: false,
    supports_posix_permissions: false,
    name_rules: None,
};

/// A mounted root (an archive opened as a folder, brief 5.1) as a `VfsProvider`: every read goes to the
/// plugin's provider code through [`MountCalls`], and fails when it gives another number of bytes than it
/// told; every mutation fails with `ROOT_READ_ONLY`. Links
/// inside archives have no target, so copies skip them with a warning (brief 7.5).
#[derive(Debug, Clone)]
pub struct PluginMountProvider {
    root: VfsPath,
    plugin_id: String,
    calls: Arc<dyn MountCalls>,
    /// The source file's modification time, shown for the mount's root folder.
    root_mtime_ms: i64,
}

impl PluginMountProvider {
    pub fn new(
        root: VfsPath,
        plugin_id: String,
        calls: Arc<dyn MountCalls>,
        root_mtime_ms: i64,
    ) -> Self {
        Self {
            root,
            plugin_id,
            calls,
            root_mtime_ms,
        }
    }

    fn entry(&self, path: VfsPath, info: &MountEntryInfo) -> Entry {
        let is_file = info.kind == EntryKind::File;
        let is_directory = info.kind == EntryKind::Directory;
        Entry {
            is_hidden: info.name.is_hidden(),
            path,
            kind: info.kind,
            size: info.size.filter(|_| is_file),
            mtime_ms: info.mtime_ms.unwrap_or(self.root_mtime_ms),
            mode: None,
            symlink: (info.kind == EntryKind::Symlink).then(Symlink::default),
            child_count: info.child_count.filter(|_| is_directory),
            identity: None,
            born: None,
            born_uncertain: false,
            links: None,
        }
    }

    fn check(&self, path: &VfsPath) -> Result<(), DomainError> {
        if path.root_key() == self.root.root_key() {
            return Ok(());
        }
        let message = "The path is not in this mount";
        Err(about(DomainErrorCode::OutsideRoot, message, path))
    }

    fn read_only(&self, path: &VfsPath) -> DomainError {
        let name = self.root.mount().and_then(|mount| mount.source.name());
        let name = name.map_or_default(EntryName::to_string);
        let message = format!("'{name}' is read-only");
        about(DomainErrorCode::RootReadOnly, message, path)
    }
}

fn about(code: DomainErrorCode, message: impl Into<String>, path: &VfsPath) -> DomainError {
    DomainError::new(code, message).with_details([("path", path.to_string().into())])
}

#[async_trait]
impl VfsProvider for PluginMountProvider {
    fn root(&self) -> &VfsPath {
        &self.root
    }

    fn capabilities(&self) -> &RootCapabilities {
        &CAPABILITIES
    }

    async fn list(
        &self,
        dir: &VfsPath,
        options: ListOptions,
    ) -> Result<DirectoryListing, DomainError> {
        self.check(dir)?;
        if options.signal.is_some_and(|signal| signal.is_cancelled()) {
            let message = "Listing cancelled";
            return Err(DomainError::new(DomainErrorCode::Cancelled, message));
        }
        let page = self.calls.list(dir.segments(), options.cursor).await?;
        let entries = page.entries.iter();
        Ok(DirectoryListing {
            entries: entries
                .map(|info| self.entry(dir.child(&info.name), info))
                .collect(),
            cursor: page.cursor,
        })
    }

    async fn stat(&self, path: &VfsPath) -> Result<Entry, DomainError> {
        self.check(path)?;
        if !path.is_root() {
            let info = self.calls.stat(path.segments()).await?;
            return Ok(self.entry(path.clone(), &info));
        }
        Ok(Entry {
            path: path.clone(),
            kind: EntryKind::Directory,
            size: None,
            mtime_ms: self.root_mtime_ms,
            mode: None,
            is_hidden: false,
            symlink: None,
            child_count: None,
            identity: None,
            born: None,
            born_uncertain: false,
            links: None,
        })
    }

    /// Items of a mount are nowhere on disk: nothing can lie inside them but the mount itself.
    async fn folder_lineage(&self, _: &VfsPath) -> Result<Vec<String>, DomainError> {
        Ok(Vec::new())
    }

    async fn read(
        &self,
        path: &VfsPath,
        options: ReadOptions,
    ) -> Result<OpenedContent<ByteSource>, DomainError> {
        self.check(path)?;
        if path.is_root() {
            return Err(about(DomainErrorCode::ValidationError, "Not a file", path));
        }
        // The caller knows the size only of a part that it announced (an entry may be older).
        let has_end = options.range.is_some_and(|range| range.end.is_some());
        let size = if has_end && !options.at_most {
            None
        } else {
            self.calls.stat(path.segments()).await?.size
        };
        let data = self.calls.read(path.segments(), options.range).await?;
        Ok(OpenedContent {
            data: ToldLength::of(options, size).hold(data, path, &self.plugin_id),
            opened: None,
        })
    }

    async fn free_space(&self, _: &VfsPath) -> Result<Option<u64>, DomainError> {
        Ok(None)
    }

    async fn mkdir(&self, path: &VfsPath, _: Option<&VfsPath>) -> Result<(), DomainError> {
        Err(self.read_only(path))
    }

    async fn write(
        &self,
        path: &VfsPath,
        _: &mut ByteSource,
        _: WriteOptions,
    ) -> Result<(), DomainError> {
        Err(self.read_only(path))
    }

    async fn symlink(&self, path: &VfsPath, _: &VfsPath) -> Result<(), DomainError> {
        Err(self.read_only(path))
    }

    async fn rename(
        &self,
        from: &VfsPath,
        _: &VfsPath,
        _: RenameOptions,
    ) -> Result<(), DomainError> {
        Err(self.read_only(from))
    }

    async fn sync(&self, _: &[VfsPath]) -> Result<(), DomainError> {
        Ok(())
    }

    async fn remove(&self, path: &VfsPath, _: bool) -> Result<(), DomainError> {
        Err(self.read_only(path))
    }

    async fn dispose(&self) {
        self.calls.close().await;
    }
}
