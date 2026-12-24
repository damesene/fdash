//! Counterpart of `packages/adapters-node/src/plugins/vfs-calls.ts`: the VFS provider calls (WIT `vfs`)
//! on a plugin process, the plugin host for browsing, a job's sandbox for copying out.
//!
//! The process serves `source.read` of a mount from `vfs.open` until `vfs.close`. A call on a mount that
//! the process does not have open (it was restarted) fails with reason `mountClosed` without reaching
//! the plugin, so the caller opens the mount again. Results are checked with the domain's name rules.

use std::time::Duration;

use fdash_application::mounts::{MOUNT_CLOSED_REASON, MountEntryInfo, MountPage};
use fdash_application::ports::{
    CloseMount, GuestBytes, ListMount, OpenMount, ReadMount, StatMount,
};
use fdash_contracts::plugin_runtime::{
    Entry, MountRequest, PathSegment, VfsCloseParams, VfsListDirParams, VfsOpenParams,
    VfsReadParams, VfsStatParams,
};
use fdash_domain::{DomainError, EntryName, UserIdentity};

use super::PluginProcess;
use super::mapping::{from_runtime_kind, from_runtime_segment, plugin_error, to_runtime_segment};
use super::stream_bytes::stream_bytes;

fn runtime_segments(path: &[EntryName]) -> Vec<PathSegment> {
    path.iter().map(to_runtime_segment).collect()
}

impl PluginProcess {
    pub async fn open_mount(
        &self,
        open: OpenMount,
        caller: &UserIdentity,
        limit: Duration,
    ) -> Result<(), DomainError> {
        let mount = open.mount.id;
        self.remember_mount(mount, open.mount.source);
        let request = MountRequest {
            mount,
            provider_id: open.provider_id.into(),
            source_name: to_runtime_segment(&open.source_name),
            source_size: open.source_size,
        };
        let opened = self
            .call(caller, Some(limit), |call| VfsOpenParams { call, request })
            .await;
        if opened.is_err() {
            self.forget_mount(mount);
        }
        opened.map(drop)
    }

    pub async fn stat_mount(
        &self,
        stat: &StatMount,
        caller: &UserIdentity,
        limit: Duration,
    ) -> Result<MountEntryInfo, DomainError> {
        let mount = self.check_open(stat.mount.id)?;
        let path = runtime_segments(&stat.path);
        let entry = self
            .call(caller, Some(limit), |call| VfsStatParams {
                call,
                mount,
                path,
            })
            .await?;
        entry_info(entry, self.plugin_id())
    }

    pub async fn list_mount(
        &self,
        list: ListMount,
        caller: &UserIdentity,
        limit: Duration,
    ) -> Result<MountPage, DomainError> {
        let mount = self.check_open(list.mount.id)?;
        let path = runtime_segments(&list.path);
        let listing = self
            .call(caller, Some(limit), |call| VfsListDirParams {
                call,
                mount,
                path,
                cursor: list.cursor.map(Into::into),
            })
            .await?;
        let entries = listing.entries.into_iter();
        let entries = entries.map(|entry| entry_info(entry, self.plugin_id()));
        Ok(MountPage {
            entries: entries.collect::<Result<_, _>>()?,
            cursor: listing
                .cursor
                .map(|cursor| cursor.to_string_lossy().into_owned()),
        })
    }

    pub async fn read_mount(
        &self,
        read: ReadMount,
        caller: &UserIdentity,
        limit: Duration,
    ) -> Result<GuestBytes, DomainError> {
        let mount = self.check_open(read.mount.id)?;
        let path = runtime_segments(&read.path);
        let start = read.range.map_or(0, |range| range.start);
        let end = read.range.and_then(|range| range.end);
        let params = |call| VfsReadParams {
            call,
            mount,
            path,
            offset: (start > 0).then_some(start),
            length: end.map(|end| end.saturating_sub(start)),
        };
        let answered = self
            .call_with_stream(caller, Some(limit), params, |stream| Some(*stream))
            .await?;
        let stream = answered.stream.ok_or_else(|| {
            let message = "The plugin answered a read without its bytes";
            plugin_error(message, self.plugin_id())
        })?;
        Ok(GuestBytes(stream_bytes(stream, self.plugin_id())))
    }

    /// Tells the plugin that the mount is gone; never fails.
    pub async fn close_mount(&self, close: &CloseMount, caller: &UserIdentity, limit: Duration) {
        let mount = close.mount.id;
        if !self.has_mount(mount) {
            return;
        }
        self.forget_mount(mount);
        // Whatever it answers, the mount is closed.
        let _answer = self
            .call(caller, Some(limit), |call| VfsCloseParams { call, mount })
            .await;
    }

    fn check_open(&self, mount: u64) -> Result<u64, DomainError> {
        if self.has_mount(mount) {
            return Ok(mount);
        }
        let error = plugin_error("The mount is not open in the plugin process", "");
        Err(error.with_details([
            ("pluginId", self.plugin_id().into()),
            ("reason", MOUNT_CLOSED_REASON.into()),
        ]))
    }
}

fn entry_info(entry: Entry, plugin_id: &str) -> Result<MountEntryInfo, DomainError> {
    let name = from_runtime_segment(entry.name).map_err(|error| {
        let message = format!("The plugin answered an invalid name: {}", error.message);
        plugin_error(message, plugin_id)
    })?;
    Ok(MountEntryInfo {
        name,
        kind: from_runtime_kind(entry.kind),
        size: entry.size,
        mtime_ms: entry.mtime_ms,
        child_count: entry.child_count,
    })
}
