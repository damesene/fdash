//! The tree of files behind `InMemoryVfs`.

use std::collections::BTreeMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use bytes::Bytes;
use fdash_domain::{Entry, EntryKind, EntryName, Symlink, VfsPath};

use super::recording::lock;

/// Children by name, or by the name in lower case where case does not count.
pub(super) type Children = BTreeMap<Vec<u8>, Child>;

/// An item of the tree. It stays the same item when it is renamed or moved, also to another root.
#[derive(Debug)]
pub(super) struct Node {
    /// What `Entry::identity` says; a filesystem may give a new item the number of a deleted one.
    pub(super) identity: Mutex<String>,
    /// Its own, whatever identity it has.
    pub(super) born: AtomicU64,
    /// When it was changed after it was made, on the scale of `born`; 0: never.
    changed: AtomicU64,
    /// Names of a file. The tree has no hard links; a test says that there are some.
    pub(super) links: AtomicU64,
    pub(super) kind: NodeKind,
}

/// Counts what happens to items: their creation and change times.
static LAST_EVENT: AtomicU64 = AtomicU64::new(0);

fn next_event() -> u64 {
    LAST_EVENT.fetch_add(1, Ordering::Relaxed) + 1
}

/// How a filesystem tells creation times.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CreationTimes {
    Certain,
    /// Equal to the change time and so uncertain for an item written at once (ext4, NTFS).
    UntilChanged,
    /// The change time in their place.
    None,
}

#[derive(Debug)]
pub(super) enum NodeKind {
    File {
        content: Bytes,
        mtime_ms: i64,
        mode: Option<u32>,
    },
    Directory(Mutex<Directory>),
    Symlink {
        target: VfsPath,
        mtime_ms: i64,
    },
}

#[derive(Debug, Default)]
pub(super) struct Directory {
    pub(super) mtime_ms: i64,
    pub(super) children: Children,
}

#[derive(Debug, Clone)]
pub(super) struct Child {
    pub(super) name: EntryName,
    pub(super) node: Arc<Node>,
}

impl Node {
    pub(super) fn new(kind: NodeKind) -> Arc<Self> {
        let born = next_event();
        Arc::new(Self {
            identity: Mutex::new(format!("memory:{born}")),
            born: AtomicU64::new(born),
            changed: AtomicU64::new(0),
            links: AtomicU64::new(1),
            kind,
        })
    }

    /// The same item with another content.
    pub(super) fn edited(&self, kind: NodeKind) -> Arc<Self> {
        Arc::new(Self {
            identity: Mutex::new(lock(&self.identity).clone()),
            born: AtomicU64::new(self.born.load(Ordering::Relaxed)),
            changed: AtomicU64::new(next_event()),
            links: AtomicU64::new(self.links.load(Ordering::Relaxed)),
            kind,
        })
    }

    /// It was renamed or got another time, as a filesystem's change time tells.
    pub(super) fn mark_changed(&self) {
        self.changed.store(next_event(), Ordering::Relaxed);
    }

    /// `Entry::born` and `Entry::born_uncertain`.
    pub(super) fn born(&self, times: CreationTimes) -> (String, bool) {
        let changed = self.changed.load(Ordering::Relaxed);
        let born = self.born.load(Ordering::Relaxed);
        match times {
            CreationTimes::None => (changed.max(born).to_string(), true),
            CreationTimes::UntilChanged => (born.to_string(), changed == 0),
            CreationTimes::Certain => (born.to_string(), false),
        }
    }

    pub(super) fn directory(mtime_ms: i64) -> Arc<Self> {
        let children = Children::new();
        let directory = Directory { mtime_ms, children };
        Self::new(NodeKind::Directory(Mutex::new(directory)))
    }

    pub(super) fn as_directory(&self) -> Option<&Mutex<Directory>> {
        match &self.kind {
            NodeKind::Directory(directory) => Some(directory),
            _ => None,
        }
    }

    /// The entry of this item at `path`, without its identity.
    pub(super) fn entry(&self, path: VfsPath) -> Entry {
        let mut entry = Entry {
            is_hidden: path.name().is_some_and(EntryName::is_hidden),
            path,
            kind: EntryKind::Directory,
            size: None,
            mtime_ms: 0,
            mode: None,
            symlink: None,
            child_count: None,
            identity: None,
            born: None,
            born_uncertain: false,
            links: None,
        };
        match &self.kind {
            NodeKind::File {
                content,
                mtime_ms,
                mode,
            } => {
                entry.kind = EntryKind::File;
                entry.size = Some(length(content));
                entry.mtime_ms = *mtime_ms;
                entry.mode = *mode;
            }
            NodeKind::Directory(directory) => {
                let directory = lock(directory);
                entry.mtime_ms = directory.mtime_ms;
                entry.child_count = u64::try_from(directory.children.len()).ok();
            }
            NodeKind::Symlink { target, mtime_ms } => {
                entry.kind = EntryKind::Symlink;
                entry.mtime_ms = *mtime_ms;
                let target = Some(target.clone());
                entry.symlink = Some(Symlink { target });
            }
        }
        entry
    }

    /// Bytes of file content in the tree below this item.
    pub(super) fn used_bytes(&self) -> u64 {
        match &self.kind {
            NodeKind::File { content, .. } => length(content),
            NodeKind::Directory(directory) => {
                let directory = lock(directory);
                let children = directory.children.values();
                children.map(|child| child.node.used_bytes()).sum()
            }
            NodeKind::Symlink { .. } => 0,
        }
    }
}

pub(super) fn length(content: &Bytes) -> u64 {
    u64::try_from(content.len()).unwrap_or(u64::MAX)
}
