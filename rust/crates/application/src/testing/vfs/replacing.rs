//! A file of the in-memory tree that gets a new version.

use std::fmt;
use std::sync::Arc;
use std::sync::atomic::Ordering;

use fdash_domain::{DomainError, DomainErrorCode, VfsPath};

use super::super::recording::lock;
use super::super::tree::{Node, NodeKind, length};
use super::reading::check_signal;
use super::target::Target;
use super::{InMemoryVfs, STEP, refused};
use crate::ports::{CancelSignal, Clock, FileReplacement, NewTime, NotCarried, OriginalFile};

/// Remembers the item it opened: another one, or the same one edited, is not replaced.
pub(super) struct MemoryReplacement {
    path: VfsPath,
    target: Target,
    old: Arc<Node>,
    top: Arc<Node>,
    capacity: Option<u64>,
    clock: Arc<dyn Clock>,
    partial: Option<Target>,
    content: Vec<u8>,
    sealed: Option<Arc<Node>>,
}

impl fmt::Debug for MemoryReplacement {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        let mut shown = formatter.debug_struct("MemoryReplacement");
        shown.field("path", &self.path).finish_non_exhaustive()
    }
}

impl MemoryReplacement {
    pub(super) fn open(vfs: &InMemoryVfs, path: &VfsPath) -> Result<Self, DomainError> {
        let _step = lock(&STEP);
        let target = vfs.writable_target(path, None)?;
        let old = target
            .existing()
            .ok_or_else(|| refused(DomainErrorCode::NotFound, "Not found", path))?;
        if !matches!(old.kind, NodeKind::File { .. }) {
            let message = "Not a file of its own";
            return Err(refused(DomainErrorCode::ValidationError, message, path));
        }
        Ok(Self {
            path: path.clone(),
            target,
            old,
            top: Arc::clone(&vfs.top),
            capacity: vfs.capacity,
            clock: Arc::clone(&vfs.clock),
            partial: None,
            content: Vec::new(),
            sealed: None,
        })
    }

    fn file(&self) -> (&[u8], i64, Option<u32>) {
        match &self.old.kind {
            NodeKind::File {
                content,
                mtime_ms,
                mode,
            } => (content, *mtime_ms, *mode),
            _ => (&[], 0, None),
        }
    }
}

impl FileReplacement for MemoryReplacement {
    fn original(&self) -> OriginalFile {
        let (content, mtime_ms, mode) = self.file();
        OriginalFile {
            size: u64::try_from(content.len()).unwrap_or(u64::MAX),
            mtime_ms,
            links: Some(self.old.links.load(Ordering::Relaxed)),
            is_read_only: mode.is_some_and(|mode| mode & 0o222 == 0),
            may_write: true,
        }
    }

    fn read_original(&self, buffer: &mut [u8], position: u64) -> Result<usize, DomainError> {
        let position = usize::try_from(position).unwrap_or(usize::MAX);
        let rest = self.file().0.get(position..).unwrap_or_default();
        let read = rest.len().min(buffer.len());
        let (to, _) = buffer.split_at_mut(read);
        to.copy_from_slice(rest.split_at(read).0);
        Ok(read)
    }

    fn begin(&mut self, partial: &VfsPath) -> Result<(), DomainError> {
        let _step = lock(&STEP);
        let name = partial.name();
        let name = name.ok_or_else(|| {
            let message = "A new version is written beside the file";
            refused(DomainErrorCode::ValidationError, message, partial)
        })?;
        let place = Target {
            parent: Arc::clone(&self.target.parent),
            name: name.clone(),
            key: name.as_bytes().to_vec(),
        };
        if place.existing().is_some() {
            let message = "Already exists";
            return Err(refused(DomainErrorCode::AlreadyExists, message, partial));
        }
        let kind = NodeKind::File {
            content: Vec::new().into(),
            mtime_ms: self.clock.now(),
            mode: None,
        };
        place.put(Node::new(kind), Some(self.clock.now()));
        self.partial = Some(place);
        self.content.clear();
        Ok(())
    }

    fn write(&mut self, bytes: &[u8]) -> Result<(), DomainError> {
        self.sealed = None;
        self.content.extend_from_slice(bytes);
        Ok(())
    }

    fn seal(
        &mut self,
        time: NewTime,
        signal: &CancelSignal,
    ) -> Result<Vec<NotCarried>, DomainError> {
        check_signal(Some(signal), "Write cancelled")?;
        let _step = lock(&STEP);
        let content = std::mem::take(&mut self.content).into();
        let used = self.top.used_bytes() + length(&content);
        if self.capacity.is_some_and(|capacity| used > capacity) {
            let message = "Not enough space";
            return Err(refused(DomainErrorCode::NoSpace, message, &self.path));
        }
        let (_, old_time, mode) = self.file();
        let node = Node::new(NodeKind::File {
            content,
            mtime_ms: match time {
                NewTime::Keep => old_time,
                NewTime::At(ms) => ms,
            },
            mode,
        });
        node.mark_changed();
        if let Some(partial) = &self.partial {
            partial.put(Arc::clone(&node), None);
        }
        self.sealed = Some(node);
        Ok(Vec::new())
    }

    fn put_in_place(mut self: Box<Self>) -> Result<(), DomainError> {
        let _step = lock(&STEP);
        let now = self.target.existing();
        if !now.is_some_and(|now| Arc::ptr_eq(&now, &self.old)) {
            let changed = DomainError::new(DomainErrorCode::IoError, "The file was changed");
            return Err(changed.with_details([
                ("path", self.path.to_string().into()),
                ("reason", "changed".into()),
            ]));
        }
        let (Some(node), Some(_)) = (&self.sealed, &self.partial) else {
            let message = "The new version is not ready";
            return Err(refused(DomainErrorCode::IoError, message, &self.path));
        };
        self.target.put(Arc::clone(node), Some(self.clock.now()));
        if let Some(partial) = self.partial.take() {
            partial.remove(self.clock.now());
        }
        Ok(())
    }
}

impl Drop for MemoryReplacement {
    fn drop(&mut self) {
        if let Some(partial) = self.partial.take() {
            partial.remove(self.clock.now());
        }
    }
}
