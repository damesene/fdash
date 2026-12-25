//! The operation `pack`: the inputs (files and folders, with everything below them) into one new archive, the file
//! output. The archive is written while the inputs are read, so neither is held in memory; names keep their exact
//! bytes. Files of already compressed formats are stored, the rest deflated.

use fdash_zip_format::{Writer, WriterError, is_precompressed};

use crate::names::{child, to_segment};
use crate::unpack::start_progress;
use fdash_plugin_sdk::Outgoing;
use fdash_plugin_sdk::failure;
use fdash_plugin_sdk::files;
use fdash_plugin_sdk::files::{Entries, read};
use fdash_plugin_sdk::log::{self, LogLevel};
use fdash_plugin_sdk::operations::OperationRequest;
use fdash_plugin_sdk::outputs::create;
use fdash_plugin_sdk::types::{Entry, EntryKind, ErrorCode, PathSegment, PluginError, VfsPath};

/// The time of an item that has none (a folder an archive only implies): 1980-01-01, the first a zip knows. The
/// JavaScript plugin takes the present; a component has no clock.
const NO_TIME_MS: i64 = 315_532_800_000;

struct Item {
    path: VfsPath,
    /// How many of the path's last names it has inside the archive.
    depth: usize,
    /// None: a folder.
    size: Option<u64>,
    mtime_ms: i64,
}

pub(crate) async fn run(call: u32, request: OperationRequest) -> Result<(), PluginError> {
    let output = request.outputs.into_iter().next();
    let Some(output) = output.filter(|_| !request.inputs.is_empty()) else {
        return Err(failure(
            ErrorCode::InvalidInput,
            "Packing needs files and one archive to write",
        ));
    };
    let mut items = Vec::new();
    for input in request.inputs {
        if input.segments.is_empty() {
            return Err(failure(ErrorCode::InvalidInput, "A root cannot be packed"));
        }
        collect(call, input, &mut items).await?;
    }
    let bytes = items.iter().filter_map(|item| item.size).sum();
    start_progress(call, items.len() as u64, bytes);
    match create(call, output, None).await? {
        None => Ok(()),
        Some(output) => write(call, items, output).await,
    }
}

/// The input and everything below it, folders before their content. Links and devices are skipped.
async fn collect(call: u32, input: VfsPath, items: &mut Vec<Item>) -> Result<(), PluginError> {
    let mut open: Vec<Entries> = Vec::new();
    let mut next = Some(input);
    loop {
        if let Some(path) = next.take() {
            let entry = files::stat(call, path.clone()).await?;
            let is_folder = entry.kind == EntryKind::Directory;
            if is_folder || entry.kind == EntryKind::File {
                items.push(item(path.clone(), open.len() + 1, &entry));
            } else {
                let message = "Skipped an item that is not a file or folder";
                log::write(LogLevel::Warn, message, None);
            }
            if is_folder {
                open.push(Entries::new(call, path));
            }
        }
        let Some(folder) = open.last_mut() else {
            return Ok(());
        };
        match folder.next().await? {
            Some(entry) => next = Some(child(folder.folder(), entry.name)),
            None => {
                open.pop();
            }
        }
    }
}

fn item(path: VfsPath, depth: usize, entry: &Entry) -> Item {
    Item {
        path,
        depth,
        size: (entry.kind == EntryKind::File).then(|| entry.size.unwrap_or(0)),
        mtime_ms: entry.mtime_ms.unwrap_or(NO_TIME_MS),
    }
}

fn writer_failure(error: WriterError) -> PluginError {
    failure(ErrorCode::PluginError, error.0)
}

async fn write(call: u32, items: Vec<Item>, output: Outgoing) -> Result<(), PluginError> {
    let mut writer = Writer::default();
    for item in items {
        let from = item.path.segments.len().saturating_sub(item.depth);
        let names: &[PathSegment] = item.path.segments.get(from..).unwrap_or_default();
        let names: Vec<_> = names.iter().map(to_segment).collect();
        let Some(size) = item.size else {
            let header = writer.directory(&names, item.mtime_ms);
            output.write(header.map_err(writer_failure)?).await?;
            continue;
        };
        let store = names.last().is_some_and(is_precompressed);
        let header = writer.begin_file(&names, item.mtime_ms, size, store);
        output.write(header.map_err(writer_failure)?).await?;
        let mut data = read(call, item.path, None, None).await?;
        while let Some(piece) = data.next().await? {
            output.write(writer.data(piece)).await?;
        }
        output
            .write(writer.end_file().map_err(writer_failure)?)
            .await?;
    }
    output.write(writer.finish()).await?;
    output.finish().await
}
