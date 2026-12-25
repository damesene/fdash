//! The calls of a mounted root into its plugin, and what they answer.

use std::fmt;
use std::sync::Arc;

use async_trait::async_trait;
use fdash_domain::{DomainError, EntryKind, EntryName};

use crate::ports::{ByteRange, ByteSource};

/// The calls a mounted root makes into the plugin code of its VFS provider (WIT `vfs`), wherever
/// that code runs: the plugin host for browsing (through `PluginHostCoordinator`), a plugin sandbox
/// of a plan job for copying out (ADR-0013). Paths are relative to the mount's root.
#[async_trait]
pub trait MountCalls: fmt::Debug + Send + Sync {
    async fn stat(&self, path: &[EntryName]) -> Result<MountEntryInfo, DomainError>;

    async fn list(
        &self,
        path: &[EntryName],
        cursor: Option<String>,
    ) -> Result<MountPage, DomainError>;

    async fn read(
        &self,
        path: &[EntryName],
        range: Option<ByteRange>,
    ) -> Result<ByteSource, DomainError>;

    /// Tells the plugin the mount is gone; never fails.
    async fn close(&self);
}

/// One item inside a mount, as the provider describes it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MountEntryInfo {
    pub name: EntryName,
    pub kind: EntryKind,
    pub size: Option<u64>,
    pub mtime_ms: Option<i64>,
    pub child_count: Option<u64>,
}

/// One page of a folder inside a mount; more follow while `cursor` is set.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct MountPage {
    pub entries: Vec<MountEntryInfo>,
    pub cursor: Option<String>,
}

/// The source file of a mount, read at any offset through the core (WIT `source.read`): through the
/// configured root, or through the outer mount for an archive inside an archive.
#[async_trait]
pub trait MountSource: fmt::Debug + Send + Sync {
    async fn read(&self, offset: u64, length: u64) -> Result<ByteSource, DomainError>;
}

/// A mount as the process running its provider knows it: the number the core gave it (WIT
/// `mount-id`) and how its source is read. A process that has not opened mount `id` (it was
/// restarted) answers `PLUGIN_ERROR` with [`MOUNT_CLOSED_REASON`]; the caller opens it again.
#[derive(Debug, Clone)]
pub struct MountHandle {
    pub id: u64,
    pub source: Arc<dyn MountSource>,
}

/// `details.reason` of a call on a mount the plugin process does not have open.
pub const MOUNT_CLOSED_REASON: &str = "mountClosed";

/// `details.reason` of a listing refused because the archive changed; the mount was closed.
pub const SOURCE_CHANGED_REASON: &str = "sourceChanged";
