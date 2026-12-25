//! The operation `unpack`: every entry of the archive (its one input) below the directory output, folders first, each
//! file streamed from the archive into its partial file. Unsafe names (`..`, absolute paths) are skipped with a
//! warning; an archive that is encrypted or compressed in an unknown way is refused before anything is written.

use fdash_zip_format::{CHUNK, EntryReader, FormatError, NodeId, NodeKind, Range, ReadAt, Tree};

use crate::mounts::{copy, read_tree};
use crate::names::from_segment;
use fdash_plugin_sdk::failure;
use fdash_plugin_sdk::job::{self, ProgressPhase, ProgressUpdate};
use fdash_plugin_sdk::log::{self, LogLevel};
use fdash_plugin_sdk::operations::OperationRequest;
use fdash_plugin_sdk::types::{ErrorCode, PluginError, VfsPath};
use fdash_plugin_sdk::{files, outputs};
use fdash_plugin_sdk::{files::read, outputs::create};

struct Archive {
    call: u32,
    path: VfsPath,
}

impl ReadAt for Archive {
    type Error = PluginError;
    async fn read(&self, offset: u64, length: u64) -> Result<Vec<u8>, PluginError> {
        let stream = read(self.call, self.path.clone(), Some(offset), Some(length)).await?;
        stream.collect(length).await
    }
}

/// How a job begins.
pub(crate) fn start_progress(call: u32, items: u64, bytes: u64) {
    let update = ProgressUpdate {
        phase: Some(ProgressPhase::Working),
        items_done: Some(0),
        items_total: Some(items),
        bytes_done: Some(0),
        bytes_total: Some(bytes),
        current: None,
    };
    job::progress(call, &update);
}

pub(crate) async fn run(call: u32, request: OperationRequest) -> Result<(), PluginError> {
    let (Some(path), Some(output)) = (
        request.inputs.into_iter().next(),
        request.outputs.into_iter().next(),
    ) else {
        return Err(failure(
            ErrorCode::InvalidInput,
            "Unpacking needs one archive and one folder",
        ));
    };
    let archive = Archive { call, path };
    let size = files::stat(call, archive.path.clone()).await?.size;
    let tree = read_tree(&archive, size.unwrap_or(0)).await?;
    if tree.has_encrypted_files() {
        return Err(failure(
            ErrorCode::Unsupported,
            "Encrypted zip archives are not supported",
        ));
    }
    let (items, bytes) =
        count_files(&tree).map_err(|error| failure(ErrorCode::Unsupported, error.0))?;
    if tree.skipped() > 0 {
        let skipped = tree.skipped();
        let message = format!("Skipped {skipped} entries with unsafe or conflicting names");
        log::write(LogLevel::Warn, &message, None);
    }
    start_progress(call, items, bytes);
    write_all(&archive, &tree, output).await
}

/// The largest number the core takes; an archive may claim more for its files together.
const MAX_BYTES: u64 = (1 << 53) - 1;

/// The files and their bytes; fails for the first one, in the order they are written, that cannot be read.
fn count_files(tree: &Tree) -> Result<(u64, u64), FormatError> {
    let (mut items, mut bytes) = (0, 0_u64);
    let mut waiting = vec![Tree::ROOT];
    while let Some(node) = waiting.pop().and_then(|id| tree.node(id)) {
        match &node.kind {
            NodeKind::File { data, .. } => {
                data.check_method()?;
                items += 1;
                bytes = bytes.saturating_add(data.uncompressed_size).min(MAX_BYTES);
            }
            NodeKind::Directory { children, .. } => waiting.extend(children.iter().rev()),
        }
    }
    Ok((items, bytes))
}

/// `target` follows the folder that is being written; the stack holds what is left of it and of those above it.
async fn write_all(archive: &Archive, tree: &Tree, mut target: VfsPath) -> Result<(), PluginError> {
    let children = |id: NodeId| {
        let children = tree.node(id).and_then(|node| node.children());
        children.unwrap_or_default().iter()
    };
    let mut open = vec![children(Tree::ROOT)];
    while let Some(folder) = open.last_mut() {
        let Some(id) = folder.next() else {
            open.pop();
            target.segments.pop();
            continue;
        };
        let Some(node) = tree.node(*id) else {
            continue;
        };
        target.segments.push(from_segment(&node.name));
        match &node.kind {
            NodeKind::Directory { .. } => {
                outputs::mkdir(archive.call, target.clone()).await?;
                open.push(children(*id));
            }
            NodeKind::File { data, mtime_ms } => {
                let output = create(archive.call, target.clone(), Some(*mtime_ms)).await?;
                if let Some(output) = output {
                    let reader = EntryReader::new(archive, *data, Range::default(), CHUNK);
                    copy(reader, output).await?;
                }
                target.segments.pop();
            }
        }
    }
    Ok(())
}
