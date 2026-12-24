//! Archives opened as read-only folders. Only the central directory is read when one opens; the bytes of a file are
//! inflated as a stream from ranged reads of the archive.

use std::cell::RefCell;
use std::collections::HashMap;

use fdash_zip_format::{
    CHUNK, Data, EntryReader, Error, Node, NodeId, NodeKind, Range, ReadAt, Segment, Tree,
    read_index,
};

use crate::exports::fdash::plugin::vfs::MountRequest;
use crate::fdash::plugin::source;
use crate::fdash::plugin::types::{Entry, EntryKind, ErrorCode, Listing, PathSegment, PluginError};
use crate::names::{from_segment, to_segment};
use crate::sdk::errors::failure;
use crate::sdk::paging::page;
use crate::sdk::streams::{Incoming, Outgoing};

struct Mount {
    name: PathSegment,
    tree: Tree,
}

thread_local! {
    static MOUNTS: RefCell<HashMap<u32, Mount>> = RefCell::default();
}

/// The archive of a mount, read for a call.
struct Source {
    call: u32,
    mount: u32,
}

impl ReadAt for Source {
    type Error = PluginError;
    async fn read(&self, offset: u64, length: u64) -> Result<Vec<u8>, PluginError> {
        let stream = source::read(self.call, self.mount, offset, length).await?;
        Incoming::new(stream).collect(length).await
    }
}

/// A broken archive is the user's input, not a plugin bug: it fails with its message.
pub(crate) fn archive_failure(error: Error<PluginError>) -> PluginError {
    match error {
        Error::Format(error) => failure(ErrorCode::InvalidInput, error.0),
        Error::Source(error) => error,
    }
}

pub(crate) async fn open(call: u32, request: MountRequest) -> Result<(), PluginError> {
    if request.provider_id != "zip" {
        return Err(failure(
            ErrorCode::Unsupported,
            format!("Unknown provider '{}'", request.provider_id),
        ));
    }
    let source = Source {
        call,
        mount: request.mount,
    };
    let mut tree = Tree::default();
    read_index(&source, request.source_size, CHUNK, |record| {
        tree.add(record);
    })
    .await
    .map_err(archive_failure)?;
    let mount = Mount {
        name: request.source_name,
        tree,
    };
    MOUNTS.with_borrow_mut(|mounts| mounts.insert(request.mount, mount));
    Ok(())
}

pub(crate) fn close(mount: u32) {
    MOUNTS.with_borrow_mut(|mounts| mounts.remove(&mount));
}

/// What `run` finds in an open mount at `path`; `missing` when there is nothing.
fn at<T>(
    mount: u32,
    path: &[PathSegment],
    missing: &str,
    run: impl FnOnce(&Mount, &Node) -> Result<T, PluginError>,
) -> Result<T, PluginError> {
    MOUNTS.with_borrow(|mounts| {
        let mount = mounts
            .get(&mount)
            .ok_or_else(|| failure(ErrorCode::NotFound, "This mount is not open"))?;
        let names: Vec<Segment> = path.iter().map(to_segment).collect();
        let node = mount.tree.find(&names).and_then(|id| mount.tree.node(id));
        run(
            mount,
            node.ok_or_else(|| failure(ErrorCode::NotFound, missing))?,
        )
    })
}

fn entry(node: &Node, name: PathSegment, with_count: bool) -> Entry {
    match &node.kind {
        NodeKind::File { data, mtime_ms } => Entry {
            name,
            kind: EntryKind::File,
            size: Some(data.uncompressed_size),
            mtime_ms: Some(*mtime_ms),
            child_count: None,
        },
        NodeKind::Directory {
            mtime_ms, children, ..
        } => Entry {
            name,
            kind: EntryKind::Directory,
            size: None,
            mtime_ms: *mtime_ms,
            child_count: u32::try_from(children.len()).ok().filter(|_| with_count),
        },
    }
}

const NO_ENTRY: &str = "No such entry in the archive";
const NO_FOLDER: &str = "No such folder in the archive";

pub(crate) fn stat(mount: u32, path: &[PathSegment]) -> Result<Entry, PluginError> {
    at(mount, path, NO_ENTRY, |mount, node| {
        let name = path.last().unwrap_or(&mount.name).clone();
        Ok(entry(node, name, false))
    })
}

pub(crate) fn list(
    mount: u32,
    path: &[PathSegment],
    cursor: Option<&str>,
) -> Result<Listing, PluginError> {
    at(mount, path, NO_FOLDER, |mount, node| {
        let children = node
            .children()
            .ok_or_else(|| failure(ErrorCode::NotFound, NO_FOLDER))?;
        let (range, cursor) = page(children.len(), cursor)?;
        let show = |id: &NodeId| {
            let node = mount.tree.node(*id)?;
            Some(entry(node, from_segment(&node.name), true))
        };
        let entries = children.get(range).unwrap_or_default();
        Ok(Listing {
            entries: entries.iter().filter_map(show).collect(),
            cursor,
        })
    })
}

/// Answers with the stream; the bytes follow, while other calls are answered.
pub(crate) async fn read(
    call: u32,
    mount: u32,
    path: &[PathSegment],
    offset: Option<u64>,
    length: Option<u64>,
) -> Result<u32, PluginError> {
    let data: Data = at(mount, path, NO_ENTRY, |_, node| match node.kind {
        NodeKind::File { data, .. } => Ok(data),
        NodeKind::Directory { .. } => {
            Err(failure(ErrorCode::InvalidInput, "A folder has no content"))
        }
    })?;
    let stream = Outgoing::open(call).await?;
    let id = stream.id();
    let reader = EntryReader::new(
        Source { call, mount },
        data,
        Range { offset, length },
        CHUNK,
    );
    wit_bindgen::spawn_local(async move {
        // A failure ends the stream as failed, which fdash reports.
        let _ = copy(reader, stream).await;
    });
    Ok(id)
}

/// Writes an entry's data into a stream and ends it.
pub(crate) async fn copy<R: ReadAt<Error = PluginError>>(
    mut reader: EntryReader<R>,
    stream: Outgoing,
) -> Result<(), PluginError> {
    while let Some(piece) = reader.next().await.map_err(archive_failure)? {
        stream.write(piece).await?;
    }
    stream.finish().await
}
