//! Proof that the plugin runtime WIT (`packages/contracts/wit`) builds a Rust guest (ADR-0023).
//! A tiny plugin that implements every guest interface of the `plugin` world and calls host
//! imports. Built locally with `build.sh`; CI has no wasm target.

wit_bindgen::generate!({ path: "../../packages/contracts/wit", world: "plugin" });

use exports::fdash::plugin::{
    columns::{self, ColumnEntry},
    commands::{self, Action, CommandRequest, Message, MessageLevel},
    events::{self, HostEvent},
    lifecycle::{self, Activation, HelloReply, HostHello},
    operations::{self, OperationRequest},
    renditions::{self, Rendition, RenditionRequest},
    settings_validation::{self, SettingProblem},
    tasks::{self, TaskRequest, TaskResult},
    vfs::{self, MountInfo, MountRequest},
};
use fdash::plugin::bytes;
use fdash::plugin::kv::{self, KvScope};
use fdash::plugin::log::{self as host_log, LogLevel};
use fdash::plugin::types::{
    CallInfo, Entry, EntryKind, ErrorCode, Json, Listing, MkdirOp, MountId, Operation, PathSegment, Plan,
    PluginError, StreamId, VfsPath, ConflictPolicy,
};

const GREETING: &[u8] = b"Hello from a Rust plugin\n";

struct Plugin;

fn unsupported(what: &str) -> PluginError {
    PluginError { code: ErrorCode::Unsupported, message: format!("{what} is not supported"), details: None }
}

fn is_greeting(path: &[PathSegment]) -> bool {
    matches!(path, [PathSegment::Text(name)] if name == "hello.txt")
}

fn greeting_entry() -> Entry {
    Entry {
        name: PathSegment::Text("hello.txt".into()),
        kind: EntryKind::File,
        size: Some(GREETING.len() as u64),
        mtime_ms: None,
        child_count: None,
        writable: None,
    }
}

impl lifecycle::Guest for Plugin {
    async fn hello(hello: HostHello) -> Result<HelloReply, PluginError> {
        let needed = ["commands", "vfs.provider", "kv.global"];
        let requires = needed.iter().map(|c| c.to_string()).collect();
        let uses = hello.capabilities.into_iter().filter(|c| c == "kv.user").collect();
        Ok(HelloReply { api_version: "0.6.0".into(), requires, uses })
    }

    async fn activate(activation: Activation) -> Result<(), PluginError> {
        host_log::write(LogLevel::Info, &format!("activated by {}", activation.event), None);
        Ok(())
    }

    async fn deactivate() -> Result<(), PluginError> {
        Ok(())
    }
}

impl events::Guest for Plugin {
    async fn deliver(_event: HostEvent) {}
}

impl commands::Guest for Plugin {
    async fn invoke(call: CallInfo, request: CommandRequest) -> Result<Action, PluginError> {
        let previous = kv::get(call.id, KvScope::Global, "count".into()).await?;
        let count = previous.and_then(|text| text.parse::<u64>().ok()).unwrap_or(0) + 1;
        kv::set(call.id, KvScope::Global, "count".into(), count.to_string()).await?;
        let text = format!("{} for {}: call {count}", request.command_id, call.caller.display_name);
        Ok(Action::ShowMessage(Message { level: MessageLevel::Info, text }))
    }
}

impl columns::Guest for Plugin {
    async fn compute(_call: CallInfo, _column_id: String, entries: Vec<ColumnEntry>) -> Result<Vec<Json>, PluginError> {
        Ok(entries.iter().map(|e| e.size.map_or("null".into(), |s| s.to_string())).collect())
    }
}

impl settings_validation::Guest for Plugin {
    async fn validate(_call: CallInfo, settings: Json) -> Result<Vec<SettingProblem>, PluginError> {
        if settings.trim_start().starts_with('{') {
            Ok(vec![])
        } else {
            Ok(vec![SettingProblem { key: String::new(), message: "settings must be an object".into() }])
        }
    }
}

impl tasks::Guest for Plugin {
    async fn run(_call: CallInfo, request: TaskRequest) -> Result<TaskResult, PluginError> {
        let path = VfsPath { root_id: "media".into(), mounts: vec![], segments: vec![PathSegment::Text(request.task_id)] };
        let plan = Plan {
            title: "Create one folder".into(),
            operations: vec![Operation::Mkdir(MkdirOp { path })],
            conflict_policy: ConflictPolicy::Skip,
        };
        Ok(TaskResult { plan: Some(plan), report: None })
    }
}

impl vfs::Guest for Plugin {
    async fn open(_call: CallInfo, _request: MountRequest) -> Result<MountInfo, PluginError> {
        Ok(MountInfo { root: Some(Listing { entries: vec![greeting_entry()], cursor: None }) })
    }

    async fn stat(_call: CallInfo, _mount: MountId, path: Vec<PathSegment>) -> Result<Entry, PluginError> {
        if is_greeting(&path) {
            return Ok(greeting_entry());
        }
        Err(PluginError { code: ErrorCode::NotFound, message: "no such entry".into(), details: None })
    }

    async fn list_dir(_call: CallInfo, _mount: MountId, path: Vec<PathSegment>, _cursor: Option<String>) -> Result<Listing, PluginError> {
        let entries = if path.is_empty() { vec![greeting_entry()] } else { vec![] };
        Ok(Listing { entries, cursor: None })
    }

    async fn read(call: CallInfo, _mount: MountId, path: Vec<PathSegment>, offset: Option<u64>, length: Option<u64>) -> Result<StreamId, PluginError> {
        if !is_greeting(&path) {
            return Err(PluginError { code: ErrorCode::NotFound, message: "no such file".into(), details: None });
        }
        let start = (offset.unwrap_or(0) as usize).min(GREETING.len());
        let end = length.map_or(GREETING.len(), |l| (start + l as usize).min(GREETING.len()));
        let stream = bytes::open(call.id).await?;
        if let Err(error) = bytes::write(stream, GREETING[start..end].to_vec()).await {
            // A stream that is not finished has to be given up.
            bytes::abort(stream);
            return Err(error);
        }
        bytes::finish(stream).await?;
        Ok(stream)
    }

    async fn close(_call: CallInfo, _mount: MountId) -> Result<(), PluginError> {
        Ok(())
    }
}

impl operations::Guest for Plugin {
    async fn run(_call: CallInfo, request: OperationRequest) -> Result<(), PluginError> {
        Err(unsupported(&request.operation_id))
    }
}

impl renditions::Guest for Plugin {
    async fn render(_call: CallInfo, _request: RenditionRequest) -> Result<Rendition, PluginError> {
        Err(unsupported("render"))
    }
}

export!(Plugin);
