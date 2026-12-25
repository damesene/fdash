//! A path as structure: a root, the mounts below it and the segments (ADR-0004). Its text form is in
//! `path_text.rs`.

use std::fmt;
use std::hash::{Hash, Hasher};
use std::sync::Arc;

use crate::entry_name::EntryName;
use crate::errors::DomainError;
use crate::ids::{ProviderId, RootId};

/// Archives inside archives are allowed, but not without limit.
pub const MAX_MOUNT_DEPTH: usize = 8;

/// A file opened as a folder by a plugin VFS provider (an archive browsed like a directory). The
/// mount is identified by its source file and its provider only, so a tab that shows a path inside
/// it recreates the same mount after a restart (ADR-0004).
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct MountSpec {
    /// The file that is opened; may itself lie in a mount (archive in an archive).
    pub source: VfsPath,
    pub provider_id: ProviderId,
}

/// Identity of the tree a path lives in: the configured root id for a configured root, a canonical
/// text for a mount (`/media/a.zip//acme-zip.zip`). Use it as a map key (providers, capabilities,
/// mount lifetimes); never parse it.
#[derive(Clone, PartialEq, Eq, Hash)]
pub struct RootKey(Arc<str>);

impl RootKey {
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl fmt::Display for RootKey {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(&self.0)
    }
}

impl fmt::Debug for RootKey {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt::Debug::fmt(&self.0, formatter)
    }
}

/// A configured root or a mount, shared by all paths in it.
struct Tree {
    root_id: RootId,
    mount: Option<MountSpec>,
    key: RootKey,
}

/// A location: the configured root that holds the data, the mount when the location is inside an
/// opened archive, and name segments relative to that (root or mount) directory. ADR-0004.
///
/// - Wire and storage use the structured form `{ rootId, mount?, segments[] }` (mapped at the
///   boundaries). `root_id` is always the configured root, also for a path inside a mount, so access
///   rules per root apply to archives too.
/// - The text form (`Display`, [`VfsPath::parse_text`]) is for display and URLs only, Unix-like with
///   the root id as the first segment: `/media` (a root), `/media/Movies/Alien (1979)`, inside a mount
///   `/media/a.zip//acme-zip.zip:/dir/file`. In names, `%`, `/`, `:`, control characters and bytes
///   that are not UTF-8 are percent-encoded, so the text is unambiguous for any name and each path has
///   exactly one text. The roots overview is not a path; clients show it as `/`.
/// - The domain never sees OS paths. A path never changes, and copying one is cheap.
#[derive(Clone)]
pub struct VfsPath {
    tree: Arc<Tree>,
    segments: Arc<[EntryName]>,
}

impl VfsPath {
    /// The root directory of a configured root.
    pub fn root(root_id: RootId) -> Self {
        let key = RootKey(root_id.0.clone());
        Self::at_root(Tree {
            root_id,
            mount: None,
            key,
        })
    }

    /// The root directory of a mount. Fails when the source is a root directory or nesting would
    /// exceed [`MAX_MOUNT_DEPTH`].
    pub fn mount_root(mount: MountSpec) -> Result<Self, DomainError> {
        if mount.source.is_root() {
            return Err(DomainError::validation(
                "A root cannot be mounted, only a file",
            ));
        }
        if mount.source.mount_depth() >= MAX_MOUNT_DEPTH {
            return Err(too_deep());
        }
        let key = format!("{}//{}", mount.source, mount.provider_id);
        Ok(Self::at_root(Tree {
            root_id: mount.source.root_id().clone(),
            key: RootKey(key.into()),
            mount: Some(mount),
        }))
    }

    fn at_root(tree: Tree) -> Self {
        Self {
            tree: Arc::new(tree),
            segments: Arc::default(),
        }
    }

    /// The path with these segments in the same root or mount.
    #[must_use]
    pub fn with_segments(&self, segments: impl Into<Arc<[EntryName]>>) -> Self {
        Self {
            tree: Arc::clone(&self.tree),
            segments: segments.into(),
        }
    }

    /// The configured root holding the data, also for a path in a mount.
    pub fn root_id(&self) -> &RootId {
        &self.tree.root_id
    }

    pub fn mount(&self) -> Option<&MountSpec> {
        self.tree.mount.as_ref()
    }

    pub fn segments(&self) -> &[EntryName] {
        &self.segments
    }

    pub fn root_key(&self) -> &RootKey {
        &self.tree.key
    }

    /// The root directory of the tree this path is in (a configured root or a mount).
    #[must_use]
    pub fn root_path(&self) -> Self {
        self.with_segments([])
    }

    /// Number of mounts this path is nested in: 0 in a configured root.
    pub fn mount_depth(&self) -> usize {
        self.mount()
            .map_or(0, |mount| mount.source.mount_depth() + 1)
    }

    pub fn is_root(&self) -> bool {
        self.segments.is_empty()
    }

    /// Last segment, or `None` for a root.
    pub fn name(&self) -> Option<&EntryName> {
        self.segments.last()
    }

    /// Parent directory, or `None` for a root (of a configured root or of a mount).
    pub fn parent(&self) -> Option<Self> {
        let (_, above) = self.segments.split_last()?;
        Some(self.with_segments(above))
    }

    #[must_use]
    pub fn child(&self, name: &EntryName) -> Self {
        self.descendant(std::slice::from_ref(name))
    }

    /// The path `names` below this one.
    #[must_use]
    pub fn descendant(&self, names: &[EntryName]) -> Self {
        self.with_segments([&*self.segments, names].concat())
    }

    /// True when `other` is this path or lies below it in the same tree (exact; see
    /// `path_contains`).
    pub fn contains(&self, other: &Self) -> bool {
        self.tree == other.tree && other.segments.starts_with(&self.segments)
    }

    /// True when `other` lies strictly below this path.
    pub fn is_ancestor_of(&self, other: &Self) -> bool {
        self.contains(other) && self.segments.len() < other.segments.len()
    }

    /// Segments of `descendant` below this path, or `None` when it is not contained.
    pub fn relative_segments<'a>(&self, descendant: &'a Self) -> Option<&'a [EntryName]> {
        let inside = self.tree == descendant.tree;
        inside
            .then(|| descendant.segments.strip_prefix(&*self.segments))
            .flatten()
    }
}

pub(crate) fn too_deep() -> DomainError {
    DomainError::validation(format!("Mounts nest at most {MAX_MOUNT_DEPTH} levels deep"))
}

/// Trees are equal when their keys are: the key is canonical.
impl PartialEq for Tree {
    fn eq(&self, other: &Self) -> bool {
        self.key == other.key
    }
}

impl Eq for Tree {}

/// Same tree and identical segments (exact comparison).
impl PartialEq for VfsPath {
    fn eq(&self, other: &Self) -> bool {
        self.tree == other.tree && self.segments == other.segments
    }
}

impl Eq for VfsPath {}

impl Hash for VfsPath {
    fn hash<H: Hasher>(&self, state: &mut H) {
        self.tree.key.hash(state);
        self.segments.hash(state);
    }
}

impl fmt::Debug for VfsPath {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt::Debug::fmt(&self.to_string(), formatter)
    }
}
