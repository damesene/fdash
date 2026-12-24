//! The archive as a folder tree.

use std::collections::BTreeMap;

use crate::entry::{Data, Record};
use crate::segment::Segment;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct NodeId(usize);

#[derive(Debug)]
pub enum NodeKind {
    /// A file or a symbolic link.
    File { data: Data, mtime_ms: i64 },
    Directory {
        /// None: only implied by the paths of the entries below it.
        mtime_ms: Option<i64>,
        /// In archive order.
        children: Vec<NodeId>,
        by_name: BTreeMap<Segment, NodeId>,
    },
}

impl NodeKind {
    fn directory() -> Self {
        Self::Directory {
            mtime_ms: None,
            children: Vec::new(),
            by_name: BTreeMap::new(),
        }
    }
}

#[derive(Debug)]
pub struct Node {
    pub name: Segment,
    pub kind: NodeKind,
}

impl Node {
    /// None: not a directory.
    pub fn children(&self) -> Option<&[NodeId]> {
        match &self.kind {
            NodeKind::File { .. } => None,
            NodeKind::Directory { children, .. } => Some(children),
        }
    }
}

/// Children keep archive order; a later entry with the same name replaces an earlier one in its place, except that a
/// directory is never replaced by a file. The nodes lie in one list, so neither reading nor dropping a deep tree
/// recurses.
#[derive(Debug)]
pub struct Tree {
    nodes: Vec<Node>,
    skipped: u64,
    has_encrypted_files: bool,
}

impl Default for Tree {
    fn default() -> Self {
        Self {
            nodes: vec![Node {
                name: Segment::text(""),
                kind: NodeKind::directory(),
            }],
            skipped: 0,
            has_encrypted_files: false,
        }
    }
}

impl Tree {
    pub const ROOT: NodeId = NodeId(0);

    /// Entries left out: unsafe names, and files shadowed by a directory of the same name.
    pub fn skipped(&self) -> u64 {
        self.skipped
    }

    /// Also when the encrypted file was left out.
    pub fn has_encrypted_files(&self) -> bool {
        self.has_encrypted_files
    }

    pub fn node(&self, id: NodeId) -> Option<&Node> {
        self.nodes.get(id.0)
    }

    /// The node at `path`; the empty path is the root.
    pub fn find(&self, path: &[Segment]) -> Option<NodeId> {
        path.iter()
            .try_fold(Self::ROOT, |at, name| self.child(at, name))
    }

    fn child(&self, parent: NodeId, name: &Segment) -> Option<NodeId> {
        match &self.node(parent)?.kind {
            NodeKind::File { .. } => None,
            NodeKind::Directory { by_name, .. } => by_name.get(name).copied(),
        }
    }

    pub fn add(&mut self, record: Record) {
        self.has_encrypted_files |= record.data.encrypted && !record.is_directory;
        let mut names = record.segments;
        let Some(last) = names.pop().filter(|_| !record.is_unsafe) else {
            self.skipped += 1;
            return;
        };
        let parent = names
            .into_iter()
            .fold(Self::ROOT, |at, name| self.ensure_directory(at, name));
        if record.is_directory {
            let id = self.ensure_directory(parent, last);
            if let Some(Node {
                kind: NodeKind::Directory { mtime_ms, .. },
                ..
            }) = self.nodes.get_mut(id.0)
            {
                *mtime_ms = Some(record.mtime_ms);
            }
            return;
        }
        let file = NodeKind::File {
            data: record.data,
            mtime_ms: record.mtime_ms,
        };
        match self.child(parent, &last) {
            None => {
                self.insert(parent, last, file);
            }
            Some(id) => match self.nodes.get_mut(id.0) {
                Some(node) if node.children().is_none() => node.kind = file,
                _ => self.skipped += 1,
            },
        }
    }

    fn ensure_directory(&mut self, parent: NodeId, name: Segment) -> NodeId {
        let Some(id) = self.child(parent, &name) else {
            return self.insert(parent, name, NodeKind::directory());
        };
        if let Some(node) = self.nodes.get_mut(id.0)
            && node.children().is_none()
        {
            node.kind = NodeKind::directory();
            self.skipped += 1;
        }
        id
    }

    fn insert(&mut self, parent: NodeId, name: Segment, kind: NodeKind) -> NodeId {
        let id = NodeId(self.nodes.len());
        if let Some(Node {
            kind: NodeKind::Directory {
                children, by_name, ..
            },
            ..
        }) = self.nodes.get_mut(parent.0)
        {
            children.push(id);
            by_name.insert(name.clone(), id);
        }
        self.nodes.push(Node { name, kind });
        id
    }
}
