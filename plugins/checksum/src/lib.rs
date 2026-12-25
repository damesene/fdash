//! SHA-256 of the selected files as a report.

use base64::Engine as _;
use fdash_plugin_sdk::commands::{
    Action, CommandRequest, Commands, Message, MessageLevel, TaskStart,
};
use fdash_plugin_sdk::job::{self, ProgressPhase, ProgressUpdate};
use fdash_plugin_sdk::tasks::{TaskRequest, TaskResult, Tasks};
use fdash_plugin_sdk::types::{
    CallInfo, ColumnKind, EntryKind, ErrorCode, MountStep, PathSegment, PluginError, Report,
    ReportColumn, VfsPath,
};
use fdash_plugin_sdk::{failure, files};
use serde_json::{Value, json};
use sha2::{Digest as _, Sha256};

struct Plugin;

const COMMAND: &str = "checksum.sha256";
const TASK: &str = "hash";

fn no_files() -> PluginError {
    failure(ErrorCode::InvalidInput, "No files to hash")
}

fn segment_json(segment: &PathSegment) -> Value {
    match segment {
        PathSegment::Text(val) => json!({ "tag": "text", "val": val }),
        PathSegment::Bytes(val) => json!({ "tag": "bytes", "val": val }),
    }
}

fn path_json(path: &VfsPath) -> Value {
    let segments = |all: &[PathSegment]| all.iter().map(segment_json).collect::<Vec<_>>();
    let mounts = path.mounts.iter();
    let mounts = mounts
        .map(|step| json!({ "source": segments(&step.source), "providerId": step.provider_id }));
    json!({ "rootId": path.root_id, "mounts": mounts.collect::<Vec<_>>(), "segments": segments(&path.segments) })
}

fn text(value: &Value) -> Option<String> {
    value.as_str().map(str::to_owned)
}

fn segments_from(value: &Value) -> Option<Vec<PathSegment>> {
    let segment = |value: &Value| match value["tag"].as_str()? {
        "text" => Some(PathSegment::Text(text(&value["val"])?)),
        "bytes" => Some(PathSegment::Bytes(text(&value["val"])?)),
        _ => None,
    };
    value.as_array()?.iter().map(segment).collect()
}

fn path_from(value: &Value) -> Option<VfsPath> {
    let step = |step: &Value| {
        Some(MountStep {
            source: segments_from(&step["source"])?,
            provider_id: text(&step["providerId"])?,
        })
    };
    Some(VfsPath {
        root_id: text(&value["rootId"])?,
        mounts: value["mounts"]
            .as_array()?
            .iter()
            .map(step)
            .collect::<Option<_>>()?,
        segments: segments_from(&value["segments"])?,
    })
}

/// The last name for display: of one that is not UTF-8 the printable ASCII, every other byte as `\xNN`.
fn display_name(path: &VfsPath) -> String {
    match path.segments.last() {
        None => path.root_id.clone(),
        Some(PathSegment::Text(name)) => name.clone(),
        Some(PathSegment::Bytes(name)) => {
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(name)
                .unwrap_or_default();
            let shown = |byte: u8| match byte {
                0x20..0x7f if byte != b'\\' => char::from(byte).to_string(),
                _ => format!("\\x{byte:02x}"),
            };
            bytes.into_iter().map(shown).collect()
        }
    }
}

fn kind_name(kind: EntryKind) -> &'static str {
    match kind {
        EntryKind::File => "file",
        EntryKind::Directory => "directory",
        EntryKind::Symlink => "symlink",
        EntryKind::Other => "other",
    }
}

async fn checksum(call: &CallInfo, input: &str) -> Result<TaskResult, PluginError> {
    let input: Value = serde_json::from_str(input).map_err(|_| no_files())?;
    let paths = input
        .get("paths")
        .and_then(Value::as_array)
        .and_then(|all| all.iter().map(path_from).collect::<Option<Vec<_>>>());
    let paths = paths
        .filter(|paths| !paths.is_empty())
        .ok_or_else(no_files)?;
    let mut entries = Vec::with_capacity(paths.len());
    for path in &paths {
        entries.push(files::stat(call.id, path.clone()).await?);
    }
    let sizes = entries.iter().filter(|entry| entry.kind == EntryKind::File);
    let bytes_total: u64 = sizes.filter_map(|entry| entry.size).sum();
    let items = entries.len() as u64;
    let progress = |done: u64, bytes_done: u64| {
        job::progress(
            call.id,
            &ProgressUpdate {
                phase: Some(ProgressPhase::Working),
                items_done: Some(done),
                items_total: Some(items),
                bytes_done: Some(bytes_done),
                bytes_total: Some(bytes_total),
                current: None,
            },
        );
    };
    let mut bytes_done = 0;
    let mut rows = Vec::new();
    for (index, (path, entry)) in (0_u64..).zip(paths.iter().zip(&entries)) {
        let name = display_name(path);
        if entry.kind != EntryKind::File {
            let kind = kind_name(entry.kind);
            rows.push(
                json!({ "name": name, "size": null, "sha256": format!("({kind}, not hashed)") }),
            );
            continue;
        }
        let mut hash = Sha256::new();
        let mut size = 0;
        // One piece at a time: the link already reads ahead while it is hashed.
        let mut data = files::read(call.id, path.clone(), None, None).await?;
        while let Some(piece) = data.next().await? {
            hash.update(&piece);
            size += piece.len() as u64;
            bytes_done += piece.len() as u64;
            progress(index, bytes_done);
        }
        let digest: String = hash
            .finalize()
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect();
        rows.push(json!({ "name": name, "size": size, "sha256": digest }));
        progress(index + 1, bytes_done);
    }
    let column = |id: &str, title: &str, kind| ReportColumn {
        id: id.to_owned(),
        title: title.to_owned(),
        kind,
    };
    let report = Report {
        title: Some("SHA-256 checksums".to_owned()),
        columns: vec![
            column("name", "Name", ColumnKind::Text),
            column("size", "Size", ColumnKind::Number),
            column("sha256", "SHA-256", ColumnKind::Text),
        ],
        rows: Value::Array(rows).to_string(),
    };
    Ok(TaskResult {
        plan: None,
        report: Some(report),
    })
}

impl fdash_plugin_sdk::Plugin for Plugin {
    const REQUIRES: &'static [&'static str] = &["commands", "tasks", "files.read", "job.progress"];
}

impl Commands for Plugin {
    async fn invoke(_call: CallInfo, request: CommandRequest) -> Result<Action, PluginError> {
        if request.command_id != COMMAND {
            let message = format!("Unknown command '{}'", request.command_id);
            return Err(failure(ErrorCode::Unsupported, message));
        }
        let count = request.selection.len();
        if count == 0 {
            let text = "Select the files to hash first.".to_owned();
            return Ok(Action::ShowMessage(Message {
                level: MessageLevel::Info,
                text,
            }));
        }
        let paths: Vec<_> = request.selection.iter().map(path_json).collect();
        let label = if count == 1 {
            "SHA-256 of 1 file".to_owned()
        } else {
            format!("SHA-256 of {count} files")
        };
        Ok(Action::StartTask(TaskStart {
            task_id: TASK.to_owned(),
            input: json!({ "paths": paths }).to_string(),
            label: Some(label),
        }))
    }
}

impl Tasks for Plugin {
    async fn run(call: CallInfo, request: TaskRequest) -> Result<TaskResult, PluginError> {
        if request.task_id != TASK {
            let message = format!("Unknown task '{}'", request.task_id);
            return Err(failure(ErrorCode::Unsupported, message));
        }
        checksum(&call, &request.input).await
    }
}

fdash_plugin_sdk::export!(Plugin: commands, tasks);
