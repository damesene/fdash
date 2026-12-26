//! The WebAssembly test plugin (ADR-0037): the Rust twin of the JavaScript plugin `tasks` in
//! `tooling/conformance/plugins/`, so the conformance suite runs the same
//! assertions against both runtimes. Same commands and tasks, same answers; `pid` and `write` do
//! not exist here, because a component has no process and no file access to try.
//!
//! Built by `build.sh` into `plugin.wasm` (committed; CI has no wasm target).

wit_bindgen::generate!({
    inline: r#"
        package fdash:test-plugin;

        world test-plugin {
            include fdash:plugin/base@0.6.1;
            export fdash:plugin/commands@0.6.1;
            export fdash:plugin/tasks@0.6.1;
            export fdash:plugin/operations@0.6.1;
            export fdash:plugin/screens@0.6.1;
        }
    "#,
    path: "../../packages/contracts/wit",
    world: "fdash:test-plugin/test-plugin",
    generate_all,
});

use exports::fdash::plugin::{
    commands::{self, Action, CommandRequest, Message, MessageLevel, TaskStart},
    lifecycle::{self, Activation, HelloReply, HostHello},
    operations::{self, OperationRequest},
    screens::{self, ScreenRequest},
    tasks::{self, TaskRequest, TaskResult},
};
use fdash::plugin::job::{self, Choice, ProgressUpdate, Question};
use fdash::plugin::kv::{self, KvScope};
use fdash::plugin::types::{
    CallInfo, ColumnKind, ConflictPolicy, EditChange, EditFileOp, EditPiece, ErrorCode, ExpectedFile,
    FileContent, FilePart, MkdirOp, MountStep, OldPiece, Operation, PathSegment, Plan,
    PluginError, PluginOperationOp, Report, ReportColumn, TransferOp, VfsPath,
};
use fdash::plugin::log::{self, LogLevel};
use fdash::plugin::http::{self, HttpRequest};
use fdash::plugin::{bytes, files, outputs, screen, settings, source};
use serde_json::{Value, json};
use sha2::{Digest as _, Sha256};
use std::cell::Cell;

struct Plugin;

fn error(code: ErrorCode, message: impl Into<String>) -> PluginError {
    PluginError { code, message: message.into(), details: None }
}

/// Spins until the process is killed: the host's timeout and the job's cancel must end it.
fn hang() -> ! {
    loop {
        std::hint::spin_loop();
    }
}

/// Asks for memory until there is none left. It never uses it, so a host without a limit does not either.
fn hog() -> ! {
    let mut kept: Vec<Vec<u8>> = vec![];
    loop {
        kept.push(std::hint::black_box(Vec::with_capacity(16 << 20)));
    }
}

// Imports called without waiting for them, which the bindings do not offer: the memory they share is the plugin's,
// but the host has a copy for each call.
#[link(wasm_import_module = "fdash:plugin/bytes@0.6.1")]
unsafe extern "C" {
    #[link_name = "[async-lower]open"]
    fn begin_open(call: u32, result: *mut u8) -> i32;
    #[link_name = "[async-lower]read"]
    fn begin_read(stream: u32, limit: u32, result: *mut u8) -> i32;
    #[link_name = "[async-lower]write"]
    fn begin_write(stream: u32, data: *const u8, length: usize, result: *mut u8) -> i32;
}

/// Room for the result of any of them, never read while a call may still write it.
fn result_area() -> &'static mut [u64; 16] {
    Box::leak(Box::new([0; 16]))
}

/// 2 GB of writes that nobody reads, from one buffer of 16 MB.
fn pile_writes(stream: u32) -> ! {
    let (data, result) = (vec![1u8; 16 << 20], result_area());
    for _ in 0..128 {
        unsafe { begin_write(stream, data.as_ptr(), data.len(), result.as_mut_ptr().cast()) };
    }
    hang()
}

/// Reads of streams that never come.
fn pile_reads() -> ! {
    let result = result_area();
    for stream in 0..1_000_000 {
        unsafe { begin_read(1_000 + stream, 1, result.as_mut_ptr().cast()) };
    }
    hang()
}

#[link(wasm_import_module = "fdash:plugin/kv@0.6.1")]
unsafe extern "C" {
    #[link_name = "[async-lower]get"]
    fn begin_get(call: u32, scope: u32, key: *const u8, length: usize, result: *mut u8) -> i32;
}

/// Asks a thousand times for 60 KB that take 2.7 MB once they are read, and takes no answer.
async fn pile_answers(call: u32) -> Result<Action, PluginError> {
    const KEY: &str = "lists";
    kv::set(call, KvScope::User, KEY.into(), json!(vec![[0]; 15_000]).to_string()).await?;
    let user = KvScope::User as u32;
    for _ in 0..1_000 {
        unsafe { begin_get(call, user, KEY.as_ptr(), KEY.len(), result_area().as_mut_ptr().cast()) };
    }
    hang()
}

/// A line with fields, one of them named like one of fdash's own.
fn log_fields() {
    let fields = json!({ "count": 3, "pluginId": "other", "jobId": "other" });
    log::write(LogLevel::Warn, "a plugin says", Some(&fields.to_string()));
}

/// 1 GB of log.
fn pile_logs() -> ! {
    let line = "x".repeat(1 << 20);
    for _ in 0..1_024 {
        log::write(LogLevel::Info, &line, None);
    }
    hang()
}

/// Opens streams and leaves them open. Answers how many it got.
fn pile_streams(call: u32) -> usize {
    let opened = (0..100_000).filter(|_| {
        let result = result_area().as_mut_ptr().cast::<u8>();
        unsafe {
            begin_open(call, result);
            // The case of the result: 0 is `ok`.
            result.read_volatile() == 0
        }
    });
    opened.count()
}

fn segment_json(segment: &PathSegment) -> Value {
    match segment {
        PathSegment::Text(val) => json!({ "tag": "text", "val": val }),
        PathSegment::Bytes(val) => json!({ "tag": "bytes", "val": val }),
    }
}

/// A path in the JSON form of the runtime interface (ADR-0023), for a task's input.
fn path_json(path: &VfsPath) -> Value {
    let mounts: Vec<Value> = path
        .mounts
        .iter()
        .map(|m| json!({ "source": m.source.iter().map(segment_json).collect::<Vec<_>>(), "providerId": m.provider_id }))
        .collect();
    json!({ "rootId": path.root_id, "mounts": mounts, "segments": path.segments.iter().map(segment_json).collect::<Vec<_>>() })
}

fn segment_from(value: &Value) -> Result<PathSegment, PluginError> {
    let val = value["val"].as_str().ok_or_else(|| error(ErrorCode::InvalidInput, "bad segment"))?.to_string();
    match value["tag"].as_str() {
        Some("text") => Ok(PathSegment::Text(val)),
        Some("bytes") => Ok(PathSegment::Bytes(val)),
        _ => Err(error(ErrorCode::InvalidInput, "bad segment tag")),
    }
}

fn segments_from(value: &Value) -> Result<Vec<PathSegment>, PluginError> {
    value.as_array().map_or(Ok(vec![]), |items| items.iter().map(segment_from).collect())
}

fn path_from(value: &Value) -> Result<VfsPath, PluginError> {
    let root_id = value["rootId"].as_str().ok_or_else(|| error(ErrorCode::InvalidInput, "bad path"))?;
    let mounts = match value["mounts"].as_array() {
        Some(items) => items
            .iter()
            .map(|m| {
                Ok(MountStep {
                    source: segments_from(&m["source"])?,
                    provider_id: m["providerId"].as_str().unwrap_or_default().to_string(),
                })
            })
            .collect::<Result<Vec<_>, PluginError>>()?,
        None => vec![],
    };
    Ok(VfsPath { root_id: root_id.to_string(), mounts, segments: segments_from(&value["segments"])? })
}

fn name_of(path: &VfsPath) -> String {
    match path.segments.last() {
        Some(PathSegment::Text(name)) | Some(PathSegment::Bytes(name)) => name.clone(),
        None => path.root_id.clone(),
    }
}

/// A folder in which the operation of this plugin makes another.
fn operation_plan(request: CommandRequest) -> Result<Plan, PluginError> {
    let mut folder = request.cwd.ok_or_else(|| error(ErrorCode::InvalidInput, "no folder shown"))?;
    folder.segments.push(PathSegment::Text("from-operation".into()));
    let operation = PluginOperationOp {
        operation_id: "make".into(),
        input: "null".into(),
        inputs: request.selection,
        declared_outputs: vec![folder],
    };
    Ok(Plan {
        title: "Make".into(),
        operations: vec![Operation::PluginOperation(operation)],
        conflict_policy: ConflictPolicy::Ask,
    })
}

fn mkdir_plan(title: &str, path: VfsPath) -> Plan {
    Plan {
        title: title.to_string(),
        operations: vec![Operation::Mkdir(MkdirOp { path })],
        conflict_policy: ConflictPolicy::Skip,
    }
}

/// As many moves as a selection of fdash may have, between folders `depth` deep.
fn large_plan(depth: usize) -> Plan {
    let path = |root: &str| VfsPath {
        root_id: root.into(),
        mounts: vec![],
        segments: vec![PathSegment::Text("a name of thirty-nine characters or so.".into()); depth],
    };
    Plan {
        title: "Move everything".into(),
        operations: vec![Operation::Move(TransferOp { from: path("a"), to: path("b") }); 50_000],
        conflict_policy: ConflictPolicy::Skip,
    }
}

fn report(title: Option<&str>, columns: &[(&str, &str, ColumnKind)], rows: Value) -> TaskResult {
    let columns = columns
        .iter()
        .map(|(id, title, kind)| ReportColumn { id: id.to_string(), title: title.to_string(), kind: *kind })
        .collect();
    TaskResult { plan: None, report: Some(Report { title: title.map(str::to_string), columns, rows: rows.to_string() }) }
}

impl lifecycle::Guest for Plugin {
    async fn hello(_hello: HostHello) -> Result<HelloReply, PluginError> {
        Ok(HelloReply { api_version: "0.6.1".into(), requires: vec![], uses: vec![] })
    }

    async fn activate(_activation: Activation) -> Result<(), PluginError> {
        Ok(())
    }

    async fn deactivate() -> Result<(), PluginError> {
        Ok(())
    }
}

impl commands::Guest for Plugin {
    async fn invoke(call: CallInfo, request: CommandRequest) -> Result<Action, PluginError> {
        let name = request.command_id.split_once('.').map_or("", |(_, name)| name);
        match name {
            "echo" => Ok(Action::ShowMessage(Message {
                level: MessageLevel::Info,
                text: format!("selected {}", request.selection.len()),
            })),
            "log" => {
                log_fields();
                Ok(Action::ShowMessage(Message { level: MessageLevel::Info, text: "logged".into() }))
            }
            "crash" => panic!("crash requested"),
            "hang" => hang(),
            "hog" => hog(),
            "pile-writes" => pile_writes(bytes::open(call.id).await?),
            "pile-reads" => pile_reads(),
            "pile-logs" => pile_logs(),
            "pile-answers" => pile_answers(call.id).await,
            "large-plan" => Ok(Action::SubmitPlan(large_plan(6))),
            "too-large-plan" => Ok(Action::SubmitPlan(large_plan(8))),
            "pile-streams" => Ok(Action::ShowMessage(Message {
                level: MessageLevel::Info,
                text: format!("opened {}", pile_streams(call.id)),
            })),
            "plan" => {
                let mut path = request.cwd.ok_or_else(|| error(ErrorCode::InvalidInput, "no folder shown"))?;
                path.segments.push(PathSegment::Text("from-plugin".into()));
                Ok(Action::SubmitPlan(mkdir_plan("Create from-plugin", path)))
            }
            "make" => Ok(Action::SubmitPlan(operation_plan(request)?)),
            _ => match name.strip_prefix("task-").or_else(|| name.strip_prefix("start-")) {
                Some(task) => {
                    let selection: Vec<Value> = request.selection.iter().map(path_json).collect();
                    Ok(Action::StartTask(TaskStart {
                        task_id: task.to_string(),
                        input: json!({ "selection": selection }).to_string(),
                        label: Some(format!("Test {task}")),
                    }))
                }
                None => Err(error(ErrorCode::NotFound, format!("unknown command {name}"))),
            },
        }
    }
}

async fn read_all(call: &CallInfo, path: &VfsPath) -> Result<u64, PluginError> {
    read_to_end(files::read(call.id, path.clone(), None, None).await?).await
}

async fn read_to_end(stream: u32) -> Result<u64, PluginError> {
    let mut size = 0u64;
    loop {
        let chunk = bytes::read(stream, 65_536).await?;
        if chunk.is_empty() {
            return Ok(size);
        }
        size += chunk.len() as u64;
    }
}

fn progress(call: &CallInfo, done: u64, total: u64, current: Option<String>) {
    let update = ProgressUpdate {
        phase: None,
        items_done: Some(done),
        items_total: Some(total),
        bytes_done: None,
        bytes_total: None,
        current,
    };
    job::progress(call.id, &update);
}

async fn hash(call: &CallInfo, selection: &[VfsPath]) -> Result<TaskResult, PluginError> {
    let total = selection.len() as u64;
    let mut rows = vec![];
    for (done, path) in selection.iter().enumerate() {
        progress(call, done as u64, total, Some(name_of(path)));
        rows.push(json!({ "name": name_of(path), "size": read_all(call, path).await? }));
    }
    progress(call, total, total, None);
    let columns = [("name", "Name", ColumnKind::Text), ("size", "Size", ColumnKind::Number)];
    Ok(report(Some("Sizes"), &columns, Value::Array(rows)))
}

/// Puts another title between the first `<` and `>` of each file, and keeps every other byte.
async fn retag(call: &CallInfo, selection: &[VfsPath]) -> Result<TaskResult, PluginError> {
    let mut operations = vec![];
    for path in selection {
        let entry = files::stat(call.id, path.clone()).await?;
        let size = entry.size.unwrap_or_default();
        let stream = files::read(call.id, path.clone(), Some(0), Some(64)).await?;
        let mut head = vec![];
        loop {
            let chunk = bytes::read(stream, 64).await?;
            if chunk.is_empty() {
                break;
            }
            head.extend(chunk);
        }
        let at = |mark: u8| {
            let place = head.iter().position(|byte| *byte == mark);
            place.ok_or_else(|| error(ErrorCode::InvalidInput, "no title"))
        };
        let (start, end) = (at(b'<')? + 1, at(b'>')?);
        let digest = Sha256::digest(&head[..end]);
        let part = FilePart {
            offset: 0,
            length: end as u64,
            sha256: digest.iter().map(|byte| format!("{byte:02x}")).collect(),
        };
        let expected = ExpectedFile { size, mtime_ms: entry.mtime_ms.unwrap_or_default(), parts: vec![part] };
        let after = "new title".to_string();
        let pieces = vec![
            EditPiece::Old(OldPiece { offset: 0, length: start as u64 }),
            EditPiece::New(FileContent::Text(after.clone())),
            EditPiece::Old(OldPiece { offset: end as u64, length: size - end as u64 }),
        ];
        let before = String::from_utf8_lossy(&head[start..end]).into_owned();
        let changes = vec![EditChange { label: "Title".into(), before: Some(before), after: Some(after) }];
        let edit = EditFileOp { path: path.clone(), expected, pieces, changes, keep_time: false };
        operations.push(Operation::EditFile(edit));
    }
    let title = "Change titles".to_string();
    let plan = Plan { title, operations, conflict_policy: ConflictPolicy::Skip };
    Ok(TaskResult { plan: Some(plan), report: None })
}

/// Whether each folder can be changed.
async fn folders(call: &CallInfo, selection: &[VfsPath]) -> Result<TaskResult, PluginError> {
    let mut rows = vec![];
    for path in selection {
        rows.push(json!({ "writable": files::stat(call.id, path.clone()).await?.writable }));
    }
    Ok(report(None, &[("writable", "Writable", ColumnKind::Text)], Value::Array(rows)))
}

fn answers(answers: impl IntoIterator<Item = String>) -> TaskResult {
    let rows = answers.into_iter().map(|answer| json!({ "answer": answer })).collect();
    report(None, &[("answer", "Answer", ColumnKind::Text)], Value::Array(rows))
}

/// The code of the error that each file ends with when it is read.
async fn codes(call: &CallInfo, selection: &[VfsPath]) -> TaskResult {
    let mut rows = vec![];
    for path in selection {
        rows.push(told(read_all(call, path).await, |_| "read".into()));
    }
    answers(rows)
}

/// Reads a file up to the size it has now and to its end, asks after the first pieces and goes on.
async fn reread(call: &CallInfo, path: &VfsPath) -> Result<TaskResult, PluginError> {
    let size = files::stat(call.id, path.clone()).await?.size;
    let streams = [
        files::read(call.id, path.clone(), Some(0), size).await?,
        files::read(call.id, path.clone(), None, None).await?,
    ];
    for stream in streams {
        bytes::read(stream, 65_536).await?;
    }
    let question = Question {
        title: "Wait".into(),
        message: "Go on?".into(),
        choices: vec![Choice { id: "on".into(), label: "Go on".into() }],
        default_choice: None,
        form: None,
    };
    job::ask(call.id, question).await?;
    let mut rows = vec![];
    for stream in streams {
        rows.push(told(read_to_end(stream).await, |_| "read".into()));
    }
    Ok(answers(rows))
}

/// How many bytes reads that reach or begin past the end of a file of 5 bytes give.
async fn ends(call: &CallInfo, path: &VfsPath) -> Result<TaskResult, PluginError> {
    let mut rows = vec![];
    for offset in [0, 3, 5, 50] {
        let stream = files::read(call.id, path.clone(), Some(offset), Some(99)).await?;
        rows.push(told(read_to_end(stream).await, |size| size.to_string()));
    }
    Ok(answers(rows))
}

async fn ask(call: &CallInfo) -> Result<TaskResult, PluginError> {
    let question = Question {
        title: "Pick".into(),
        message: "Which one?".into(),
        choices: vec![Choice { id: "a".into(), label: "A".into() }, Choice { id: "b".into(), label: "B".into() }],
        default_choice: None,
        form: None,
    };
    let answer = job::ask(call.id, question).await?;
    Ok(report(None, &[("choice", "Choice", ColumnKind::Text)], json!([{ "choice": answer.choice }])))
}

thread_local! {
    /// The highest count given out by this process.
    static LAST_RUN: Cell<u64> = const { Cell::new(0) };
}

/// Calls run side by side: another one may have read the same stored count while this one waited for it, so the count
/// is raised in one step without waiting.
async fn count_runs(call: &CallInfo) -> Result<TaskResult, PluginError> {
    let previous = kv::get(call.id, KvScope::User, "runs".into()).await?;
    let stored = previous.and_then(|text| text.parse::<u64>().ok()).unwrap_or(0);
    let runs = LAST_RUN.get().max(stored) + 1;
    LAST_RUN.set(runs);
    kv::set(call.id, KvScope::User, "runs".into(), runs.to_string()).await?;
    Ok(report(None, &[("runs", "Runs", ColumnKind::Number)], json!([{ "runs": runs }])))
}

fn code_name(code: ErrorCode) -> &'static str {
    match code {
        ErrorCode::PermissionDenied => "permissionDenied",
        ErrorCode::InvalidInput => "invalidInput",
        ErrorCode::NotFound => "notFound",
        ErrorCode::Unsupported => "unsupported",
        ErrorCode::IoError => "ioError",
        ErrorCode::NoSpace => "noSpace",
        ErrorCode::Busy => "busy",
        ErrorCode::Changed => "changed",
        ErrorCode::Cancelled => "cancelled",
        _ => "another error",
    }
}

/// Asks the core for a file it may see and for what lies outside of the roots, as the plugin `intruder` of the
/// conformance suite does.
async fn foreign(call: &CallInfo, inside: &VfsPath) -> TaskResult {
    let at = |names: &[&str]| VfsPath {
        segments: names.iter().map(|name| PathSegment::Text((*name).into())).collect(),
        ..inside.clone()
    };
    let paths = [
        ("inside", inside.clone()),
        ("unknown root", VfsPath { root_id: "secret".into(), mounts: vec![], segments: vec![] }),
        ("folder above", at(&["..", "config", "secret.json"])),
        ("folder above in one name", at(&["../config/secret.json"])),
        ("folder above behind a file", at(&["secret.json", "..", "..", "config", "secret.json"])),
    ];
    let mut answers = serde_json::Map::new();
    for (what, path) in paths {
        let answer = match files::stat(call.id, path).await {
            Ok(_) => "REACHED",
            Err(refused) => code_name(refused.code),
        };
        answers.insert(what.into(), answer.into());
    }
    let answer = Value::Object(answers).to_string();
    report(None, &[("answer", "Answer", ColumnKind::Text)], json!([{ "answer": answer }]))
}

fn told<T>(answer: Result<T, PluginError>, text: impl FnOnce(T) -> String) -> String {
    answer.map_or_else(|refused| code_name(refused.code).into(), text)
}

/// Calls every function that fdash offers and tells what each answered. The selection: a folder with a file. `url`: a
/// server that answers a request with its body.
async fn functions(call: &CallInfo, selection: &[VfsPath], url: &str) -> Result<TaskResult, PluginError> {
    let [folder, file] = selection else {
        return Err(error(ErrorCode::InvalidInput, "a folder and a file"));
    };
    let mut rows = vec![];
    let mut tell = |function: &str, answer: String| rows.push(json!({ "function": function, "answer": answer }));

    log::write(LogLevel::Info, "every function", None);
    tell("log.write", "told".into());
    progress(call, 1, 1, None);
    tell("job.progress", "told".into());
    let (user, key) = (KvScope::User, "functions/a");
    tell("kv.set", told(kv::set(call.id, user, key.into(), "[1]".into()).await, |()| "done".into()));
    tell("kv.get", told(kv::get(call.id, user, key.into()).await, |value| value.unwrap_or_default()));
    tell("kv.list", told(kv::list(call.id, user, Some("functions/".into())).await, |keys| keys.join(",")));
    tell("kv.delete", told(kv::delete(call.id, user, key.into()).await, |()| "done".into()));
    tell("settings.get", told(settings::get(call.id).await, |value| value));
    tell("files.stat", told(files::stat(call.id, file.clone()).await, |entry| format!("{:?}", entry.size)));
    let listing = files::list_dir(call.id, folder.clone(), None).await;
    tell("files.listDir", told(listing, |listing| listing.entries.len().to_string()));

    let read = files::read(call.id, file.clone(), Some(1), Some(3)).await?;
    tell("files.read", "a stream".into());
    tell("bytes.read", told(bytes::read(read, 2).await, |piece| String::from_utf8_lossy(&piece).into_owned()));
    bytes::cancel(read);
    tell("bytes.cancel", "told".into());

    let body = bytes::open(call.id).await?;
    tell("bytes.open", "a stream".into());
    // Nobody asked for it: the core drops what comes.
    tell("bytes.write", told(bytes::write(body, b"echo".to_vec()).await, |()| "done".into()));
    tell("bytes.finish", told(bytes::finish(body).await, |()| "done".into()));
    let request = HttpRequest {
        method: "POST".into(),
        url: url.into(),
        headers: vec![],
        body: Some("echo".into()),
        timeout_ms: Some(10_000),
    };
    let mut text = Vec::new();
    let answer = match http::fetch(call.id, request).await {
        Ok(response) => {
            loop {
                let piece = bytes::read(response.body, 65_536).await?;
                if piece.is_empty() {
                    break;
                }
                text.extend(piece);
            }
            format!("{} {}", response.status, String::from_utf8_lossy(&text))
        }
        Err(refused) => refused.message,
    };
    tell("http.fetch", answer);

    let dropped = bytes::open(call.id).await?;
    bytes::abort(dropped);
    tell("bytes.abort", "told".into());
    // Only for an operation and a mount; a task is refused.
    tell("outputs.mkdir", told(outputs::mkdir(call.id, folder.clone()).await, |()| "done".into()));
    let output = bytes::open(call.id).await?;
    let begun = outputs::begin(call.id, file.clone(), output, None).await;
    bytes::abort(output);
    tell("outputs.begin", told(begun, |_| "done".into()));
    // Only for an opened screen, which this task is not.
    tell("screen.next", told(screen::next(call.id, Some(1)).await, |said| said.len().to_string()));
    screen::update(call.id, "{}");
    tell("screen.update", "told".into());
    tell("source.read", told(source::read(call.id, 1, 0, 1).await, |_| "a stream".into()));
    let columns = [("function", "Function", ColumnKind::Text), ("answer", "Answer", ColumnKind::Text)];
    Ok(report(None, &columns, Value::Array(rows)))
}

impl tasks::Guest for Plugin {
    async fn run(call: CallInfo, request: TaskRequest) -> Result<TaskResult, PluginError> {
        let input: Value = serde_json::from_str(&request.input).map_err(|e| error(ErrorCode::InvalidInput, e.to_string()))?;
        let selection = match input["selection"].as_array() {
            Some(items) => items.iter().map(path_from).collect::<Result<Vec<_>, _>>()?,
            None => vec![],
        };
        match request.task_id.as_str() {
            "hash" | "sizes" => hash(&call, &selection).await,
            "folders" => folders(&call, &selection).await,
            "plan" => {
                let at = selection.first().ok_or_else(|| error(ErrorCode::InvalidInput, "nothing selected"))?;
                let path =
                    VfsPath { root_id: at.root_id.clone(), mounts: vec![], segments: vec![PathSegment::Text("from-task".into())] };
                Ok(TaskResult { plan: Some(mkdir_plan("Create from-task", path)), report: None })
            }
            "retag" => retag(&call, &selection).await,
            "functions" => functions(&call, &selection, input["url"].as_str().unwrap_or_default()).await,
            "codes" => Ok(codes(&call, &selection).await),
            "ends" => {
                let path = selection.first().ok_or_else(|| error(ErrorCode::InvalidInput, "nothing selected"))?;
                ends(&call, path).await
            }
            "reread" => {
                let path = selection.first().ok_or_else(|| error(ErrorCode::InvalidInput, "nothing selected"))?;
                reread(&call, path).await
            }
            "ask" => ask(&call).await,
            "clean-up" => {
                let answered = ask(&call).await;
                kv::set(call.id, KvScope::User, "asked".into(), "false".into()).await?;
                answered
            }
            "kv" => count_runs(&call).await,
            "log" => {
                log_fields();
                Ok(TaskResult { plan: None, report: None })
            }
            "crash" => panic!("crash requested"),
            "hang" => hang(),
            "hog" => hog(),
            "foreign" => {
                let inside = selection.first().ok_or_else(|| error(ErrorCode::InvalidInput, "nothing selected"))?;
                Ok(foreign(&call, inside).await)
            }
            "escape" => {
                files::stat(call.id, VfsPath { root_id: "secret".into(), mounts: vec![], segments: vec![] }).await?;
                Ok(TaskResult { plan: None, report: None })
            }
            _ => Err(error(ErrorCode::NotFound, "unknown task")),
        }
    }
}

impl operations::Guest for Plugin {
    async fn run(call: CallInfo, request: OperationRequest) -> Result<(), PluginError> {
        let folder = request.outputs.into_iter().next();
        let mut inside = folder.ok_or_else(|| error(ErrorCode::InvalidInput, "no output"))?;
        inside.segments.push(PathSegment::Text("inside".into()));
        outputs::mkdir(call.id, inside).await
    }
}

/// Shows what it was opened with and every message it got, as the JavaScript plugin `screens` of the conformance suite does.
impl screens::Guest for Plugin {
    async fn run(call: CallInfo, request: ScreenRequest) -> Result<(), PluginError> {
        let mut version = 0;
        let mut show = |id: &str, said: Value, answers: &Value| {
            version += 1;
            let element = json!({ "type": "text", "id": id, "text": said.to_string() });
            let update = json!({ "version": version, "answers": answers, "elements": [element] });
            screen::update(call.id, &update.to_string());
        };
        let none = screen::next(call.id, Some(10)).await?;
        let opening: Value = serde_json::from_str(&request.opening).unwrap_or_default();
        show("opened", json!({ "screenId": request.screen_id, "opening": opening, "none": none }), &json!(0));
        loop {
            for said in screen::next(call.id, None).await? {
                let message: Value = serde_json::from_str(&said).unwrap_or_default();
                show("said", message.clone(), &message["n"]);
                match (message["type"].as_str(), message["id"].as_str()) {
                    (Some("press"), Some("crash")) => panic!("crash requested"),
                    (Some("press"), Some("fail")) => return Err(error(ErrorCode::NotFound, "No more")),
                    (Some("press"), Some("hang")) => std::future::pending::<()>().await,
                    (Some("press"), Some("end")) => return Ok(()),
                    _ => {}
                }
            }
        }
    }
}

export!(Plugin);
