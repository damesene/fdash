//! Built-in zip plugin: browse `.zip` archives as read-only folders, copy files out of them, unpack them (at once, or
//! later through a job that waits for Start) and pack files and folders into new archives. The same as
//! `plugins/archive-zip` in JavaScript; the format is in `../format`.

wit_bindgen::generate!({
    inline: r#"
        package fdash:archive-zip;

        world archive-zip {
            include fdash:plugin/base@0.5.0;
            export fdash:plugin/commands@0.5.0;
            export fdash:plugin/vfs@0.5.0;
            export fdash:plugin/operations@0.5.0;
        }
    "#,
    path: "../../../../packages/contracts/wit",
    world: "fdash:archive-zip/archive-zip",
    generate_all,
});

mod commands;
mod mounts;
mod names;
mod pack;
mod sdk;
mod unpack;

use exports::fdash::plugin::commands::{Action, CommandRequest};
use exports::fdash::plugin::lifecycle::{Activation, HelloReply, HostHello};
use exports::fdash::plugin::operations::OperationRequest;
use exports::fdash::plugin::vfs::{MountInfo, MountRequest};
use exports::fdash::plugin::{commands as guest_commands, lifecycle, operations, vfs};
use fdash::plugin::types::{CallInfo, Entry, ErrorCode, Listing, PathSegment, PluginError};
use sdk::errors::failure;

struct Plugin;

fn owned(names: &[&str]) -> Vec<String> {
    names.iter().map(|name| (*name).to_owned()).collect()
}

impl lifecycle::Guest for Plugin {
    async fn hello(_hello: HostHello) -> Result<HelloReply, PluginError> {
        Ok(HelloReply {
            sdk_version: "0.5.0".to_owned(),
            requires: owned(&[
                "commands",
                "vfs.provider",
                "operation.streams",
                "files.read",
                "job.progress",
                "jobs.drafts",
            ]),
            uses: owned(&["operation.download", "forms"]),
        })
    }

    async fn activate(_activation: Activation) -> Result<(), PluginError> {
        Ok(())
    }

    async fn deactivate() -> Result<(), PluginError> {
        Ok(())
    }
}

impl guest_commands::Guest for Plugin {
    async fn invoke(_call: CallInfo, request: CommandRequest) -> Result<Action, PluginError> {
        commands::invoke(request)
    }
}

impl vfs::Guest for Plugin {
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

impl operations::Guest for Plugin {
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

export!(Plugin);
