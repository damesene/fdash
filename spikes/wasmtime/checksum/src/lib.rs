//! SHA-256 of the selected files as a report: `plugins/checksum` in Rust.

wit_bindgen::generate!({
    inline: r#"
        package fdash:checksum;

        world checksum {
            include fdash:plugin/base@0.5.0;
            export fdash:plugin/commands@0.5.0;
            export fdash:plugin/tasks@0.5.0;
        }
    "#,
    path: "../../../packages/contracts/wit",
    world: "fdash:checksum/checksum",
    generate_all,
});

use base64::Engine as _;
use exports::fdash::plugin::commands::{
    self, Action, CommandRequest, Message, MessageLevel, TaskStart,
};
use exports::fdash::plugin::lifecycle::{self, Activation, HelloReply, HostHello};
use exports::fdash::plugin::tasks::{self, TaskRequest, TaskResult};
use fdash::plugin::job::{self, ProgressPhase, ProgressUpdate};
use fdash::plugin::types::{
    CallInfo, ColumnKind, EntryKind, ErrorCode, MountStep, PathSegment, PluginError, Report,
    ReportColumn, VfsPath,
};
use fdash::plugin::{bytes, files};
use serde_json::{Value, json};
use sha2::{Digest as _, Sha256};

/// One piece of a file. The plugin keeps one at a time: the link already reads ahead while a piece is hashed.
const PIECE: u32 = 1 << 20;

struct Plugin;

fn invalid(message: &str) -> PluginError {
    PluginError {
        code: ErrorCode::InvalidInput,
        message: message.to_owned(),
        details: None,
    }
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
    let input: Value = serde_json::from_str(input).map_err(|_| invalid("No files to hash"))?;
    let paths = input["paths"]
        .as_array()
        .and_then(|all| all.iter().map(path_from).collect::<Option<Vec<_>>>());
    let paths = paths
        .filter(|paths| !paths.is_empty())
        .ok_or_else(|| invalid("No files to hash"))?;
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
        let stream = files::read(call.id, path.clone(), None, None).await?;
        loop {
            let piece = bytes::read(stream, PIECE).await?;
            if piece.is_empty() {
                break;
            }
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

impl lifecycle::Guest for Plugin {
    async fn hello(_hello: HostHello) -> Result<HelloReply, PluginError> {
        let requires = ["commands", "tasks", "files.read", "job.progress"]
            .map(str::to_owned)
            .to_vec();
        Ok(HelloReply {
            sdk_version: "0.5.0".to_owned(),
            requires,
            uses: Vec::new(),
        })
    }

    async fn activate(_activation: Activation) -> Result<(), PluginError> {
        Ok(())
    }

    async fn deactivate() -> Result<(), PluginError> {
        Ok(())
    }
}

impl commands::Guest for Plugin {
    async fn invoke(_call: CallInfo, request: CommandRequest) -> Result<Action, PluginError> {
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
            task_id: "hash".to_owned(),
            input: json!({ "paths": paths }).to_string(),
            label: Some(label),
        }))
    }
}

impl tasks::Guest for Plugin {
    async fn run(call: CallInfo, request: TaskRequest) -> Result<TaskResult, PluginError> {
        checksum(&call, &request.input).await
    }
}

export!(Plugin);
