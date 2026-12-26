//! What a test puts into `InMemoryVfs` and looks at.

use std::sync::Arc;
use std::sync::atomic::Ordering;

use bytes::Bytes;
use fdash_domain::VfsPath;

use super::super::recording::lock;
use super::super::tree::{Child, Node, NodeKind};
use super::{InMemoryVfs, STEP};

/// What a test puts in and looks at, past every check.
///
/// # Panics
/// On a text that is not a path, and where a parent is not a directory.
impl InMemoryVfs {
    /// Creates a directory and missing parents.
    pub fn seed_dir(&self, path: &str) -> &Self {
        let _step = lock(&STEP);
        self.make_directories(&self.path(path));
        self
    }

    fn make_directories(&self, path: &VfsPath) {
        let mut directory = Arc::clone(&self.top);
        for name in path.segments() {
            let mut children = lock(directory.as_directory().expect("a directory"));
            let child = children.children.entry(self.key(name));
            let next = child.or_insert_with(|| Child {
                name: name.clone(),
                node: Node::directory(self.clock.now()),
            });
            let next = Arc::clone(&next.node);
            drop(children);
            directory = next;
        }
    }

    /// Creates a file and missing parents.
    pub fn seed_file(&self, path: &str, content: impl Into<Bytes>) -> &Self {
        self.seed_file_at(path, content, self.clock.now())
    }

    /// [`InMemoryVfs::seed_file`] with a modification time.
    pub fn seed_file_at(&self, path: &str, content: impl Into<Bytes>, mtime_ms: i64) -> &Self {
        let path = self.path(path);
        let folder = path.parent().expect("a file path");
        let _step = lock(&STEP);
        self.make_directories(&folder);
        let content = content.into();
        let mode = None;
        let node = Node::new(NodeKind::File {
            content,
            mtime_ms,
            mode,
        });
        let target = self.target(&path).expect("a file path");
        target.put(node, None);
        self
    }

    /// Changes a file in place: it stays the same item, where `seed_file` puts a new one.
    pub fn edit_file(&self, path: &str, content: impl Into<Bytes>) {
        self.edit_file_at(path, content, self.clock.now());
    }

    /// [`InMemoryVfs::edit_file`] with a modification time.
    pub fn edit_file_at(&self, path: &str, content: impl Into<Bytes>, mtime_ms: i64) {
        let _step = lock(&STEP);
        let target = self.target(&self.path(path)).expect("a file path");
        let file = target.existing().expect("a file");
        let mode = match &file.kind {
            NodeKind::File { mode, .. } => Some(*mode),
            _ => None,
        };
        let mode = mode.expect("a file");
        let content = content.into();
        let kind = NodeKind::File {
            content,
            mtime_ms,
            mode,
        };
        target.put(file.edited(kind), None);
    }

    /// Gives the item at `path` the `identity` of a removed one, as filesystems reuse file numbers.
    pub fn reuse_identity(&self, path: &str, identity: &str) {
        let node = self.resolve(&self.path(path)).expect("an item");
        identity.clone_into(&mut lock(&node.identity));
    }

    /// Says that the file at `path` has so many names (hard links).
    pub fn set_links(&self, path: &str, links: u64) {
        let node = self.resolve(&self.path(path)).expect("an item");
        node.links.store(links, Ordering::Relaxed);
    }

    /// Gives the item at `path` the creation time of a removed one, where a filesystem repeats it.
    pub fn repeat_born(&self, path: &str, born: u64) {
        let node = self.resolve(&self.path(path)).expect("an item");
        node.born.store(born, Ordering::Relaxed);
    }

    /// Content of a file as text, or `None` when it is missing or not a file.
    pub fn read_text(&self, path: &str) -> Option<String> {
        let node = self.resolve(&self.path(path)).ok()?;
        match &node.kind {
            NodeKind::File { content, .. } => Some(String::from_utf8_lossy(content).into_owned()),
            _ => None,
        }
    }

    pub fn exists(&self, path: &str) -> bool {
        self.resolve(&self.path(path)).is_ok()
    }
}
