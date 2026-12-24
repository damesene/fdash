//! Counterpart of what `#prepareTarget` of `in-memory-vfs.ts` answers.

use std::sync::{Arc, MutexGuard};

use fdash_domain::EntryName;

use super::super::recording::lock;
use super::super::tree::{Child, Directory, Node};

/// An existing directory and the name of an item in it.
pub(super) struct Target {
    pub(super) parent: Arc<Node>,
    pub(super) name: EntryName,
    pub(super) key: Vec<u8>,
}

impl Target {
    fn directory(&self) -> MutexGuard<'_, Directory> {
        lock(
            self.parent
                .as_directory()
                .expect("checked when it was made"),
        )
    }

    pub(super) fn existing(&self) -> Option<Arc<Node>> {
        let directory = self.directory();
        let child = directory.children.get(&self.key);
        child.map(|child| Arc::clone(&child.node))
    }

    /// Sets the item; `now` is the new time of the directory.
    pub(super) fn put(&self, node: Arc<Node>, now: Option<i64>) {
        let name = self.name.clone();
        let mut directory = self.directory();
        directory.mtime_ms = now.unwrap_or(directory.mtime_ms);
        let child = Child { name, node };
        directory.children.insert(self.key.clone(), child);
    }

    pub(super) fn remove(&self, now: i64) {
        let mut directory = self.directory();
        directory.mtime_ms = now;
        directory.children.remove(&self.key);
    }
}
