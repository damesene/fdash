//! Counterpart of `in-memory-vfs.ts`.

use std::fmt;
use std::sync::{Arc, Mutex};

use bytes::Bytes;
use fdash_domain::{DomainError, DomainErrorCode, EntryName, RootCapabilities, RootKey, VfsPath};

use super::Recording;
use super::recording::lock;
use super::tree::{Child, CreationTimes, Node, NodeKind};
use crate::ports::Clock;

mod blocking;
mod new_file;
mod provider;
mod target;

use target::Target;

/// Held during every step of every tree: one item can hang in two of them, and in the tests of a
/// worker more than one thread changes them.
static STEP: Mutex<()> = Mutex::new(());

/// What an `InMemoryVfs` says about identities.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Identities {
    /// Each item has one, wherever it is seen.
    Shared,
    /// Ones that differ from every other view of the same items (an overlay or pooled mount and its
    /// member folder).
    Own,
    /// A filesystem without inodes.
    None,
}

/// A complete in-memory provider for tests, async and blocking: a tree of directories, files and
/// symlinks honouring the ports' error contract, including read-only roots, case-insensitive roots, a
/// capacity limit, preserved times and modes, and moves between roots sharing a device.
pub struct InMemoryVfs {
    root: VfsPath,
    clock: Arc<dyn Clock>,
    capabilities: RootCapabilities,
    top: Arc<Node>,
    capacity: Option<u64>,
    page_size: Option<usize>,
    identities: Identities,
    creation_times: CreationTimes,
    pub(super) device: String,
    /// Whether this root is a second mount of another one.
    pub(super) is_mount: bool,
    /// Paths given to `sync`, in order (nothing to wait for in memory).
    pub synced: Recording<VfsPath>,
    disposed: Recording<RootKey>,
}

/// The settings of a new one; `new` alone gives a writable root without limits.
impl InMemoryVfs {
    /// An empty root, or the mount with the root directory `root`.
    pub fn new(root: &VfsPath, clock: Arc<dyn Clock>) -> Self {
        Self {
            root: root.root_path(),
            capabilities: RootCapabilities {
                writable: true,
                case_sensitive: true,
                supports_symlinks: false,
                supports_posix_permissions: false,
                name_rules: None,
            },
            top: Node::directory(clock.now()),
            clock,
            capacity: None,
            page_size: None,
            identities: Identities::Shared,
            creation_times: CreationTimes::Certain,
            device: root.root_key().as_str().to_owned(),
            is_mount: false,
            synced: Recording::default(),
            disposed: Recording::default(),
        }
    }

    /// Shows the folder `path` of another in-memory root as this root, like a second mount of the same
    /// disk: the same items under other paths, on the same device, but no rename leads across.
    ///
    /// # Panics
    /// When there is no such folder.
    pub fn mount_of(root: &VfsPath, other: &Self, path: &str) -> Self {
        let top = other.resolve(&other.path(path)).expect("a folder");
        Self {
            top,
            device: other.device.clone(),
            is_mount: true,
            ..Self::new(root, Arc::clone(&other.clock))
        }
    }

    #[must_use]
    pub fn with_capabilities(mut self, change: impl FnOnce(&mut RootCapabilities)) -> Self {
        change(&mut self.capabilities);
        self
    }

    /// Writes beyond so many bytes in the whole tree fail with `NO_SPACE`.
    #[must_use]
    pub fn with_capacity(mut self, bytes: u64) -> Self {
        self.capacity = Some(bytes);
        self
    }

    /// Roots sharing a device can be moved between with one rename. Without it each has its own.
    #[must_use]
    pub fn with_device(mut self, device: &str) -> Self {
        device.clone_into(&mut self.device);
        self
    }

    /// Lists in pages of at most this many entries, by name (a provider that pages a huge folder);
    /// without it every listing is one complete page, as v1 providers do. With 0, the cursor of its
    /// empty pages repeats.
    #[must_use]
    pub fn with_page_size(mut self, entries: usize) -> Self {
        self.page_size = Some(entries);
        self
    }

    #[must_use]
    pub fn with_identities(mut self, identities: Identities) -> Self {
        self.identities = identities;
        self
    }

    /// What `stat` says about creation times; without it they are certain.
    #[must_use]
    pub fn with_creation_times(mut self, times: CreationTimes) -> Self {
        self.creation_times = times;
        self
    }

    /// Records the root's key when it is disposed.
    #[must_use]
    pub fn with_disposal_in(mut self, disposed: Recording<RootKey>) -> Self {
        self.disposed = disposed;
        self
    }
}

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

    fn path(&self, text: &str) -> VfsPath {
        let path = self.root.resolve_text(text);
        path.expect("a path inside the root")
    }
}

fn refused(code: DomainErrorCode, message: &str, path: &VfsPath) -> DomainError {
    DomainError::new(code, message).with_details([("path", path.to_string().into())])
}

impl InMemoryVfs {
    fn key(&self, name: &EntryName) -> Vec<u8> {
        match name.as_str() {
            Some(text) if !self.capabilities.case_sensitive => text.to_lowercase().into_bytes(),
            _ => name.as_bytes().to_vec(),
        }
    }

    fn resolve(&self, path: &VfsPath) -> Result<Arc<Node>, DomainError> {
        if path.root_key() != self.root.root_key() {
            let message = "Path belongs to another root";
            return Err(refused(DomainErrorCode::OutsideRoot, message, path));
        }
        let mut node = Arc::clone(&self.top);
        for name in path.segments() {
            let directory = node.as_directory().ok_or_else(|| {
                let message = "A parent is not a directory";
                refused(DomainErrorCode::NotADirectory, message, path)
            })?;
            let child = lock(directory).children.get(&self.key(name)).cloned();
            node = child
                .ok_or_else(|| refused(DomainErrorCode::NotFound, "Not found", path))?
                .node;
        }
        Ok(node)
    }

    fn resolve_directory(&self, path: &VfsPath) -> Result<Arc<Node>, DomainError> {
        let node = self.resolve(path)?;
        if node.as_directory().is_none() {
            let message = "Not a directory";
            return Err(refused(DomainErrorCode::NotADirectory, message, path));
        }
        Ok(node)
    }

    /// The existing parent directory of a path to be changed, whatever the root allows.
    fn target(&self, path: &VfsPath) -> Result<Target, DomainError> {
        let (Some(parent), Some(name)) = (path.parent(), path.name()) else {
            let message = "The root itself cannot be changed";
            return Err(DomainError::new(DomainErrorCode::ValidationError, message));
        };
        Ok(Target {
            parent: self.resolve_directory(&parent)?,
            name: name.clone(),
            key: self.key(name),
        })
    }

    /// The target of a change. With `confine_to`, no item from there to `path` may be a symlink (this
    /// fake never follows links in parents anyway; an existing symlink at `path` itself is refused).
    fn writable_target(
        &self,
        path: &VfsPath,
        confine_to: Option<&VfsPath>,
    ) -> Result<Target, DomainError> {
        if let Some(folder) = confine_to {
            let denied = |message| refused(DomainErrorCode::PermissionDenied, message, path);
            if !folder.contains(path) {
                return Err(denied("Path is outside the allowed directory"));
            }
            let existing = self.resolve(path).ok();
            if existing.is_some_and(|node| matches!(node.kind, NodeKind::Symlink { .. })) {
                return Err(denied("Path is a symlink"));
            }
        }
        if !self.capabilities.writable {
            let root = self.root.root_key().as_str();
            return Err(
                DomainError::new(DomainErrorCode::RootReadOnly, "Root is read-only")
                    .with_details([("root", root.into())]),
            );
        }
        self.target(path)
    }

    /// A target that is free, or holds something else than a directory that `overwrite` allows to
    /// replace.
    fn free_target(
        &self,
        path: &VfsPath,
        overwrite: bool,
        confine_to: Option<&VfsPath>,
    ) -> Result<Target, DomainError> {
        let target = self.writable_target(path, confine_to)?;
        match target.existing() {
            Some(node) if !overwrite || node.as_directory().is_some() => Err(refused(
                DomainErrorCode::AlreadyExists,
                "Already exists",
                path,
            )),
            _ => Ok(target),
        }
    }

    fn identity_of(&self, node: &Node) -> Option<String> {
        let identity = || lock(&node.identity).clone();
        match self.identities {
            Identities::Shared => Some(identity()),
            Identities::Own => Some(format!("{}:{}", self.root.root_key(), identity())),
            Identities::None => None,
        }
    }

    /// Moves an item into another in-memory root with one rename, as a registry does for roots on the
    /// same device.
    pub(super) fn move_to(
        &self,
        from: &VfsPath,
        other: &Self,
        to: &VfsPath,
        overwrite: bool,
        confine_to: Option<&VfsPath>,
    ) -> Result<(), DomainError> {
        let _step = lock(&STEP);
        let source = self.writable_target(from, None)?;
        let node = source
            .existing()
            .ok_or_else(|| refused(DomainErrorCode::NotFound, "Not found", from))?;
        let target = other.free_target(to, overwrite, confine_to)?;
        source.remove(self.clock.now());
        node.mark_changed();
        target.put(node, Some(self.clock.now()));
        Ok(())
    }
}

impl fmt::Debug for InMemoryVfs {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_tuple("InMemoryVfs")
            .field(&self.root)
            .finish()
    }
}
