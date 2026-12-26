//! `InMemoryVfs` for blocking code.

use std::sync::Arc;
use std::sync::atomic::Ordering;

use bytes::Bytes;
use fdash_domain::{
    DirectoryListing, DomainError, DomainErrorCode, Entry, EntryKind, RootCapabilities, VfsPath,
};

use super::super::recording::lock;
use super::super::tree::{Node, NodeKind, length};
use super::new_file::NewFile;
use super::replacing::MemoryReplacement;
use super::{InMemoryVfs, STEP, refused};
use crate::ports::{
    BlockingVfs, ByteReader, BytesReader, CancelSignal, FileReplacement, FileWriter, ListOptions, OpenedContent,
    OpenedFile, ReadOptions, RenameOptions, WriteOptions,
};

const CHUNK: usize = 64 * 1024;

impl BlockingVfs for InMemoryVfs {
    fn root(&self) -> &VfsPath {
        &self.root
    }

    fn capabilities(&self) -> &RootCapabilities {
        &self.capabilities
    }

    fn list(&self, dir: &VfsPath, options: &ListOptions) -> Result<DirectoryListing, DomainError> {
        check_signal(options.signal.as_ref(), "Listing cancelled")?;
        let _step = lock(&STEP);
        let node = self.resolve_directory(dir)?;
        let children = node.as_directory().map(|directory| {
            let directory = lock(directory);
            let mut children: Vec<_> = directory.children.values().cloned().collect();
            children.sort_by(|a, b| a.name.cmp(&b.name));
            children
        });
        let mut entries: Vec<Entry> = children
            .into_iter()
            .flatten()
            .map(|child| child.node.entry(dir.child(&child.name)))
            .collect();
        for entry in &mut entries {
            entry.child_count = entry.child_count.filter(|_| options.child_counts);
            entry.size = entry.size.filter(|_| self.tells_sizes);
        }
        let Some(page_size) = self.page_size else {
            let cursor = None;
            return Ok(DirectoryListing { entries, cursor });
        };
        let start = options.cursor.as_deref().map_or(Ok(0), str::parse);
        let start = start
            .ok()
            .filter(|start| *start <= entries.len())
            .ok_or_else(|| {
                let message = "Unknown listing cursor";
                refused(DomainErrorCode::ValidationError, message, dir)
            })?;
        let total = entries.len();
        let end = total.min(start + page_size.min(options.limit.unwrap_or(page_size)));
        entries.truncate(end);
        entries.drain(..start);
        let cursor = (end < total).then(|| end.to_string());
        Ok(DirectoryListing { entries, cursor })
    }

    fn stat(&self, path: &VfsPath) -> Result<Entry, DomainError> {
        let _step = lock(&STEP);
        let node = self.resolve(path)?;
        let identity = self.identity_of(&node);
        let born = identity.is_some().then(|| node.born(self.creation_times));
        let (born, born_uncertain) = born.unzip();
        let entry = node.entry(path.clone());
        let is_file = entry.kind == EntryKind::File;
        Ok(Entry {
            links: is_file.then(|| node.links.load(Ordering::Relaxed)),
            size: entry.size.filter(|_| self.tells_sizes),
            born,
            born_uncertain: born_uncertain.unwrap_or_default(),
            identity,
            ..entry
        })
    }

    fn folder_lineage(&self, dir: &VfsPath) -> Result<Vec<String>, DomainError> {
        let _step = lock(&STEP);
        let folders = std::iter::successors(Some(dir.clone()), VfsPath::parent);
        let nodes: Vec<_> = folders
            .map(|folder| self.resolve_directory(&folder))
            .collect::<Result<_, _>>()?;
        let identities = nodes.iter().filter_map(|node| self.identity_of(node));
        Ok(identities.collect())
    }

    fn read(
        &self,
        path: &VfsPath,
        options: ReadOptions,
    ) -> Result<OpenedContent<Box<dyn ByteReader>>, DomainError> {
        let (bytes, shrank, opened) = self.content(path, options)?;
        let bytes = BytesReader::new(bytes);
        Ok(OpenedContent {
            data: Box::new(FileReader { bytes, shrank }),
            opened: Some(opened),
        })
    }

    fn free_space(&self, _: &VfsPath) -> Result<Option<u64>, DomainError> {
        let _step = lock(&STEP);
        let used = self.top.used_bytes();
        Ok(self.capacity.map(|capacity| capacity.saturating_sub(used)))
    }

    fn mkdir(&self, path: &VfsPath, confine_to: Option<&VfsPath>) -> Result<(), DomainError> {
        let _step = lock(&STEP);
        let now = self.clock.now();
        let target = self.free_target(path, false, confine_to)?;
        target.put(Node::directory(now), Some(now));
        Ok(())
    }

    fn write(
        &self,
        path: &VfsPath,
        data: &mut dyn ByteReader,
        options: &WriteOptions,
    ) -> Result<(), DomainError> {
        self.check_write(path, options)?;
        let mut content = Vec::new();
        let mut chunk = vec![0; CHUNK];
        loop {
            check_signal(options.signal.as_ref(), "Write cancelled")?;
            let read = data.read(&mut chunk)?;
            if read == 0 {
                break;
            }
            content.extend(chunk.iter().take(read));
        }
        self.put_file(path, content.into(), options)
    }

    fn create(
        self: Arc<Self>,
        path: &VfsPath,
        options: &WriteOptions,
    ) -> Result<Box<dyn FileWriter>, DomainError> {
        self.check_write(path, options)?;
        Ok(Box::new(NewFile::new(self, path, options)))
    }

    fn open_to_replace(&self, path: &VfsPath) -> Result<Box<dyn FileReplacement>, DomainError> {
        Ok(Box::new(MemoryReplacement::open(self, path)?))
    }

    fn symlink(&self, path: &VfsPath, target: &VfsPath) -> Result<(), DomainError> {
        let _step = lock(&STEP);
        if !self.capabilities.supports_symlinks {
            let message = "This root does not support symlinks";
            return Err(refused(DomainErrorCode::Unsupported, message, path));
        }
        if target.root_key() != self.root.root_key() {
            let message = "A symlink target must be in the same root";
            return Err(refused(DomainErrorCode::OutsideRoot, message, target));
        }
        let mtime_ms = self.clock.now();
        let link = self.free_target(path, false, None)?;
        let target = target.clone();
        let node = Node::new(NodeKind::Symlink { target, mtime_ms });
        link.put(node, Some(mtime_ms));
        Ok(())
    }

    fn rename(
        &self,
        from: &VfsPath,
        to: &VfsPath,
        options: &RenameOptions,
    ) -> Result<(), DomainError> {
        let _step = lock(&STEP);
        let confine_to = options.confine_to.as_ref();
        let source = self.writable_target(from, confine_to)?;
        let node = source
            .existing()
            .ok_or_else(|| refused(DomainErrorCode::NotFound, "Not found", from))?;
        if from.is_ancestor_of(to) {
            let message = "Cannot move a directory into itself";
            return Err(refused(DomainErrorCode::Cycle, message, to));
        }
        let mut target = self.writable_target(to, confine_to)?;
        let is_itself = |other: &std::sync::Arc<Node>| std::sync::Arc::ptr_eq(other, &node);
        if !target.existing().as_ref().is_some_and(is_itself) {
            target = self.free_target(to, options.overwrite, confine_to)?;
        }
        let now = self.clock.now();
        source.remove(now);
        node.mark_changed();
        target.put(node, Some(now));
        Ok(())
    }

    fn sync(&self, paths: &[VfsPath]) -> Result<(), DomainError> {
        for path in paths {
            self.synced.push(path.clone());
        }
        Ok(())
    }

    fn remove(&self, path: &VfsPath, recursive: bool) -> Result<(), DomainError> {
        let _step = lock(&STEP);
        let target = self.writable_target(path, None)?;
        let node = target
            .existing()
            .ok_or_else(|| refused(DomainErrorCode::NotFound, "Not found", path))?;
        let directory = node.as_directory();
        if !recursive && directory.is_some_and(|directory| !lock(directory).children.is_empty()) {
            let path = path.to_string();
            return Err(
                DomainError::new(DomainErrorCode::IoError, "Directory is not empty")
                    .with_details([("path", path.into()), ("reason", "notEmpty".into())]),
            );
        }
        target.remove(self.clock.now());
        Ok(())
    }
}

impl InMemoryVfs {
    /// The bytes asked for, and whether some of them are past the end of the file.
    pub(super) fn content(
        &self,
        path: &VfsPath,
        options: ReadOptions,
    ) -> Result<(Bytes, bool, OpenedFile), DomainError> {
        let _step = lock(&STEP);
        let node = self.resolve(path)?;
        let NodeKind::File {
            content,
            mtime_ms,
            mode,
        } = &node.kind
        else {
            let message = "Cannot read a directory";
            return Err(refused(DomainErrorCode::ValidationError, message, path));
        };
        let place = |offset: u64| usize::try_from(offset).unwrap_or(usize::MAX);
        let range = options.range.unwrap_or_default();
        let wanted = range.end.map_or(content.len(), place);
        let end = wanted.min(content.len());
        let bytes = content.slice(place(range.start).min(end)..end);
        let opened = OpenedFile {
            size: length(content),
            mtime_ms: *mtime_ms,
            mode: *mode,
        };
        // Nothing is read for an empty range, wherever it lies.
        let shrank = wanted > place(range.start).max(content.len()) && !options.at_most;
        Ok((bytes, shrank, opened))
    }

    /// Refuses a write that cannot succeed, before anything is read for it.
    pub(super) fn check_write(
        &self,
        path: &VfsPath,
        options: &WriteOptions,
    ) -> Result<(), DomainError> {
        let _step = lock(&STEP);
        self.free_target(path, options.overwrite, options.confine_to.as_ref())
            .map(drop)
    }

    pub(super) fn put_file(
        &self,
        path: &VfsPath,
        content: Bytes,
        options: &WriteOptions,
    ) -> Result<(), DomainError> {
        let _step = lock(&STEP);
        let target = self.free_target(path, options.overwrite, options.confine_to.as_ref())?;
        let freed = target.existing().map_or(0, |node| node.used_bytes());
        let used = self.top.used_bytes() - freed + length(&content);
        if self.capacity.is_some_and(|capacity| used > capacity) {
            return Err(refused(DomainErrorCode::NoSpace, "Not enough space", path));
        }
        let now = self.clock.now();
        let keeps_mode = self.capabilities.supports_posix_permissions;
        let node = Node::new(NodeKind::File {
            content,
            mtime_ms: options.mtime_ms.unwrap_or(now),
            mode: options.mode.filter(|_| keeps_mode),
        });
        if options.mtime_ms.is_some() {
            node.mark_changed();
        }
        target.put(node, Some(now));
        Ok(())
    }
}

pub(super) fn check_signal(
    signal: Option<&CancelSignal>,
    message: &str,
) -> Result<(), DomainError> {
    if signal.is_some_and(CancelSignal::is_cancelled) {
        return Err(DomainError::new(DomainErrorCode::Cancelled, message));
    }
    Ok(())
}

pub(super) fn shrank() -> DomainError {
    DomainError::new(
        DomainErrorCode::IoError,
        "The file shrank while it was read",
    )
    .with_details([("reason", "changed".into())])
}

/// Like a real provider: a range past the end of the file fails when it is read there (it shrank).
#[derive(Debug)]
struct FileReader {
    bytes: BytesReader,
    shrank: bool,
}

impl ByteReader for FileReader {
    fn read(&mut self, buffer: &mut [u8]) -> Result<usize, DomainError> {
        let read = self.bytes.read(buffer)?;
        if read == 0 && self.shrank && !buffer.is_empty() {
            return Err(shrank());
        }
        Ok(read)
    }
}
