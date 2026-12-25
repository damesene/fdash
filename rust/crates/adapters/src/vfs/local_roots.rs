//! Counterpart of `packages/adapters-node/src/vfs/local-root-registry.ts` for blocking code.

use std::path::PathBuf;
use std::sync::Arc;

use fdash_application::ports::{BlockingRoots, BlockingVfs, Clock, RenameOptions};
use fdash_domain::{DomainError, DomainErrorCode, RootCapabilities, RootId, VfsPath};

#[cfg(feature = "disk-faults")]
use super::DiskFaults;
use super::FileCallWatch;
use super::fs_error::{fs_error, path_error};
use super::local_vfs::{
    EntryRelation, LocalVfs, LocalVfsOptions, equal_but_for_case, into_itself, relate_entries,
    rename_located,
};

/// Where a root is and what it can do.
#[derive(Debug, Clone)]
pub struct LocalRoot {
    pub id: RootId,
    pub os_path: PathBuf,
    pub capabilities: RootCapabilities,
    /// The number of the disk that must be there, when it matters.
    pub disk: Option<u64>,
}

/// Configured roots on the local filesystem.
#[derive(Debug)]
pub struct LocalRoots {
    roots: Vec<Arc<LocalVfs>>,
    /// The root that is on a device of its own, whatever its folder says.
    #[cfg(feature = "disk-faults")]
    apart: Option<RootId>,
}

impl LocalRoots {
    /// `calls` watches the calls of a job; nobody looks at that of the server.
    pub fn new(
        roots: impl IntoIterator<Item = LocalRoot>,
        clock: &Arc<dyn Clock>,
        calls: &Arc<FileCallWatch>,
    ) -> Self {
        let roots = roots.into_iter().map(|root| {
            Arc::new(LocalVfs::new(LocalVfsOptions {
                root: VfsPath::root(root.id),
                os_path: root.os_path,
                capabilities: root.capabilities,
                expected_disk: root.disk,
                clock: Arc::clone(clock),
                calls: Arc::clone(calls),
            }))
        });
        Self {
            roots: roots.collect(),
            #[cfg(feature = "disk-faults")]
            apart: None,
        }
    }

    /// The same roots on a disk with faults.
    #[cfg(feature = "disk-faults")]
    #[must_use]
    pub fn with_faults(mut self, faults: &Arc<DiskFaults>) -> Self {
        for vfs in &self.roots {
            vfs.disk()
                .set_faults(Arc::clone(faults), vfs.os_path().to_owned());
        }
        let apart = self.roots.iter().find(|vfs| faults.is_apart(vfs.os_path()));
        self.apart = apart.map(|vfs| vfs.root().root_id().clone());
        self
    }

    /// The root of `path`; none for a path in a mounted file.
    fn of(&self, path: &VfsPath) -> Option<&Arc<LocalVfs>> {
        let root = self
            .roots
            .iter()
            .find(|vfs| vfs.root().root_id() == path.root_id());
        root.filter(|_| path.mount().is_none())
    }

    /// The device of the nearest folder above `path` that is there: a plan may make the others first.
    fn device_above(&self, path: &VfsPath) -> Option<u64> {
        let vfs = self.of(path)?;
        let mut folder = path.parent().unwrap_or_else(|| path.root_path());
        loop {
            match vfs.stats_of_folder(&folder) {
                Ok(stats) => return Some(stats.device),
                Err(error) if error.code == DomainErrorCode::NotFound => {
                    folder = folder.parent()?;
                }
                Err(_) => return None,
            }
        }
    }
}

impl BlockingRoots for LocalRoots {
    fn provider(&self, id: &RootId) -> Result<Arc<dyn BlockingVfs>, DomainError> {
        let vfs = self.roots.iter().find(|vfs| vfs.root().root_id() == id);
        let vfs = vfs.ok_or_else(|| {
            DomainError::new(DomainErrorCode::NotFound, format!("Unknown root '{id}'"))
                .with_details([("rootId", id.as_str().into())])
        })?;
        Ok(Arc::clone(vfs) as _)
    }

    fn same_device(&self, a: &VfsPath, b: &VfsPath) -> bool {
        #[cfg(feature = "disk-faults")]
        if a.root_id() != b.root_id()
            && [a, b]
                .iter()
                .any(|path| self.apart.as_ref() == Some(path.root_id()))
        {
            return false;
        }
        if a.root_key() == b.root_key() {
            return self.of(a).is_some();
        }
        // One root may hold the disk of the other: `/` and a home folder on a disk of its own.
        let device = self.device_above(a);
        device.is_some() && device == self.device_above(b)
    }

    fn same_entry(&self, a: &VfsPath, b: &VfsPath) -> Result<bool, DomainError> {
        let (Some(first), Some(second)) = (self.of(a), self.of(b)) else {
            return Ok(false);
        };
        let find = |vfs: &LocalVfs, path: &VfsPath| {
            let at = vfs.locate(path)?;
            let stats = at
                .stats(vfs.disk())
                .map_err(|_| path_error(DomainErrorCode::NotFound, "Not found", path))?;
            Ok::<_, DomainError>((at, stats))
        };
        let (first_at, first_stats) = find(first, a)?;
        let (second_at, second_stats) = find(second, b)?;
        let relation = relate_entries(
            second.disk(),
            (&first_at, &first_stats),
            (&second_at, &second_stats),
        );
        Ok(match relation.map_err(|error| fs_error(&error, b))? {
            EntryRelation::SameEntry | EntryRelation::OwnUnderOtherCase => true,
            EntryRelation::Other | EntryRelation::HardLink => false,
            // Two links of one file in one folder, and no entry named exactly like the second: names
            // that differ only in case are then one entry on a volume that ignores case.
            EntryRelation::Unclear => equal_but_for_case(&first_at.name, &second_at.name),
        })
    }

    fn rename_across_roots(
        &self,
        from: &VfsPath,
        to: &VfsPath,
        options: &RenameOptions,
    ) -> Result<(), DomainError> {
        let roots = (self.of(from), self.of(to));
        let (Some(source), Some(target)) = roots else {
            return Err(not_by_rename(from, to));
        };
        if !self.same_device(from, to) {
            return Err(not_by_rename(from, to));
        }
        for (vfs, path) in [(source, from), (target, to)] {
            if !vfs.capabilities().writable {
                let message = "This root is read-only";
                return Err(path_error(DomainErrorCode::RootReadOnly, message, path));
            }
        }
        if from.is_ancestor_of(to) {
            return Err(into_itself(from, to));
        }
        let (located, place) = (source.locate(from)?, target.locate(to)?);
        let paths = (from, to);
        rename_located(source.disk(), paths, &located, &place, options.overwrite)
    }
}

fn not_by_rename(from: &VfsPath, to: &VfsPath) -> DomainError {
    let message = "These roots cannot be moved between with a rename";
    DomainError::new(DomainErrorCode::Unsupported, message).with_details([
        ("from", from.to_string().into()),
        ("to", to.to_string().into()),
    ])
}
