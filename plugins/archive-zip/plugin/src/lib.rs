//! Built-in zip plugin: browse `.zip` archives as read-only folders, copy files out of them, unpack them (at once, or
//! later through a job that waits for Start) and pack files and folders into new archives. The format is in `../format`.

mod commands;
mod mounts;
mod names;
mod pack;
mod unpack;

use fdash_plugin_sdk::commands::{Action, CommandRequest, Commands};
use fdash_plugin_sdk::failure;
use fdash_plugin_sdk::operations::{OperationRequest, Operations};
use fdash_plugin_sdk::types::{CallInfo, Entry, ErrorCode, Listing, PathSegment, PluginError};
use fdash_plugin_sdk::vfs::{MountInfo, MountRequest, Vfs};

struct Plugin;

impl fdash_plugin_sdk::Plugin for Plugin {
    const REQUIRES: &'static [&'static str] = &[
        "commands",
        "vfs.provider",
        "operation.streams",
        "files.read",
        "job.progress",
        "jobs.drafts",
    ];
    const USES: &'static [&'static str] = &["operation.download", "forms"];
}

impl Commands for Plugin {
    async fn invoke(_call: CallInfo, request: CommandRequest) -> Result<Action, PluginError> {
        commands::invoke(request)
    }
}

impl Vfs for Plugin {
    async fn open(call: CallInfo, request: MountRequest) -> Result<MountInfo, PluginError> {
        mounts::open(call.id, request).await?;
        Ok(MountInfo { root: None })
    }

    async fn stat(
        _call: CallInfo,
        mount: u32,
        path: Vec<PathSegment>,
    ) -> Result<Entry, PluginError> {
        mounts::stat(mount, &path)
    }

    async fn list_dir(
        _call: CallInfo,
        mount: u32,
        path: Vec<PathSegment>,
        cursor: Option<String>,
    ) -> Result<Listing, PluginError> {
        mounts::list(mount, &path, cursor.as_deref())
    }

    async fn read(
        call: CallInfo,
        mount: u32,
        path: Vec<PathSegment>,
        offset: Option<u64>,
        length: Option<u64>,
    ) -> Result<u32, PluginError> {
        mounts::read(call.id, mount, &path, offset, length).await
    }

    async fn close(_call: CallInfo, mount: u32) -> Result<(), PluginError> {
        mounts::close(mount);
        Ok(())
    }
}

impl Operations for Plugin {
    async fn run(call: CallInfo, request: OperationRequest) -> Result<(), PluginError> {
        match request.operation_id.as_str() {
            "unpack" => unpack::run(call.id, request).await,
            "pack" => pack::run(call.id, request).await,
            other => Err(failure(
                ErrorCode::Unsupported,
                format!("Unknown operation '{other}'"),
            )),
        }
    }
}

fdash_plugin_sdk::export!(Plugin: commands, vfs, operations);
