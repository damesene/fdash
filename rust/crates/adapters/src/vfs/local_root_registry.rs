//! Counterpart of `packages/adapters-node/src/vfs/local-root-registry.ts`.

use std::collections::HashMap;
use std::path::{Component, Path, PathBuf, Prefix};
use std::sync::{Arc, PoisonError, RwLock};

use async_trait::async_trait;
use fdash_application::ports::{
    BlockingRoots, Clock, DrivePlace, Drives, RenameOptions, RootRegistry, VfsProvider, Volume,
};
use fdash_contracts::{RootConfig, WorkerRoot, WorkerRootProvider, WorkerRootProviderLocal};
use fdash_core_api::wire::capabilities_to_dto;
use fdash_domain::{
    DomainError, DomainErrorCode, NameCharset, Root, RootCapabilities, RootId, VfsPath,
};

use super::FileCallWatch;
use super::file_threads::FileThreads;
use super::local_roots::{LocalRoot, LocalRoots};
use super::pooled_vfs::PooledVfs;
use super::probes::{default_capabilities, probe_capabilities};

/// The roots of `fdash.yaml` on the local filesystem, for the server, and in the desktop app the drives of
/// the machine (ADR-0044). A drive that is not there stays known, so a path on it stays valid; only the
/// list tells which are there.
#[derive(Debug)]
pub struct LocalRootRegistry {
    clock: Arc<dyn Clock>,
    drives: Option<Arc<dyn Drives>>,
    /// The places of the drives that no configured root stands for.
    places: Vec<DrivePlace>,
    /// Whether this process can make links at all: on Windows not every user may.
    makes_links: bool,
    /// Replaced as a whole when a drive changed; calls that run keep theirs.
    current: RwLock<Arc<Reach>>,
}

/// A root and where it is.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Known {
    root: Root,
    os_path: PathBuf,
    is_listed: bool,
}

/// All known roots, ready for calls.
#[derive(Debug)]
struct Reach {
    configured: Vec<Known>,
    /// The drives, in the order of the places.
    drives: Vec<Known>,
    providers: HashMap<RootId, PooledVfs>,
    roots: Arc<LocalRoots>,
}

impl LocalRootRegistry {
    /// Finds out what the disk of each root can do. Blocks: it is part of the start.
    pub fn open(roots: &[RootConfig], clock: &Arc<dyn Clock>) -> Result<Self, DomainError> {
        Self::open_with(roots, None, clock)
    }

    /// [`LocalRootRegistry::open`] with `drives` as further roots. A configured root with the id or the path of a
    /// drive stands for it. Asks no drive: one that does not answer must not hold up the start, and nothing
    /// is written to a drive to find out what it can do.
    pub fn open_with(
        roots: &[RootConfig],
        drives: Option<Arc<dyn Drives>>,
        clock: &Arc<dyn Clock>,
    ) -> Result<Self, DomainError> {
        let configured = roots.iter().map(configured_root);
        let configured = configured.collect::<Result<Vec<_>, _>>()?;
        let mut places = drives
            .as_ref()
            .map_or_else(Vec::new, |drives| drives.places());
        places.retain(|place| {
            !configured.iter().any(|known| {
                known.root.path.root_id() == &place.id
                    || is_same_place(&known.os_path, &place.os_path)
            })
        });
        let mut roots = configured.iter().map(|known| &known.root.capabilities);
        let makes_links = cfg!(unix) || roots.any(|root| root.supports_symlinks);
        let of_place = |place| drive_root(place, None, makes_links);
        let of_places = places.iter().map(of_place).collect();
        let current = Reach::new(configured, of_places, clock, &HashMap::new())?;
        Ok(Self {
            clock: Arc::clone(clock),
            drives,
            places,
            makes_links,
            current: RwLock::new(Arc::new(current)),
        })
    }

    /// How a job worker reaches a root: its OS path and what it can do.
    pub fn describe_for_worker(&self, id: &RootId) -> Option<WorkerRoot> {
        let current = self.current();
        let known = current.known(id).ok()?;
        Some(WorkerRoot {
            id: id.as_str().into(),
            capabilities: capabilities_to_dto(&known.root.capabilities),
            provider: WorkerRootProvider::Local(WorkerRootProviderLocal {
                os_path: known.os_path.to_string_lossy().as_ref().into(),
            }),
        })
    }

    fn current(&self) -> Arc<Reach> {
        let current = self.current.read();
        Arc::clone(&current.unwrap_or_else(PoisonError::into_inner))
    }

    /// Asks which drives there are and what is on them.
    async fn look_at_drives(&self) -> Result<(), DomainError> {
        let Some(drives) = &self.drives else {
            return Ok(());
        };
        let present = drives.present().await;
        let mut current = self.current.write();
        let current = current
            .as_mut()
            .unwrap_or_else(|poisoned| poisoned.get_mut());
        let places = self.places.iter().zip(&current.drives);
        let now = places.map(|(place, before)| {
            let drive = present.iter().find(|drive| drive.id == place.id);
            match drive {
                Some(drive) => drive_root(place, Some(&drive.volume), self.makes_links),
                // What it could do stays: a job may still wait for it.
                None => Known {
                    is_listed: false,
                    ..before.clone()
                },
            }
        });
        let now: Vec<_> = now.collect();
        if now != current.drives {
            let configured = current.configured.clone();
            let next = Reach::new(configured, now, &self.clock, &current.providers)?;
            **current = Arc::new(next);
        }
        Ok(())
    }
}

/// Whether both paths are one, also when each writes the drive another way: `D:/`, `d:\`, `\\?\D:\`.
fn is_same_place(one: &Path, other: &Path) -> bool {
    let whole_drive = |path: &Path| {
        let mut parts = path.components();
        let (Component::Prefix(drive), Some(Component::RootDir), None) =
            (parts.next()?, parts.next(), parts.next())
        else {
            return None;
        };
        match drive.kind() {
            Prefix::Disk(letter) | Prefix::VerbatimDisk(letter) => Some(letter),
            _ => None,
        }
    };
    let drive = whole_drive(one);
    one == other || drive.is_some() && drive == whole_drive(other)
}

fn configured_root(root: &RootConfig) -> Result<Known, DomainError> {
    let id = RootId::parse(&root.id)?;
    let os_path = PathBuf::from(&*root.path.to_string_lossy());
    let mut capabilities = probe_capabilities(&os_path, root.writable);
    // A declaration sets only the characters; UTF-8 and the length stay as probed.
    if root.windows_names == Some(true)
        && let Some(rules) = &mut capabilities.name_rules
    {
        rules.charset = NameCharset::Windows;
    }
    let label = root.label.clone().unwrap_or_else(|| id.as_str().into());
    Ok(Known {
        root: Root {
            path: VfsPath::root(id),
            label,
            capabilities,
        },
        os_path,
        is_listed: true,
    })
}

/// The root of a drive that is there with `volume`, or that was never seen.
fn drive_root(place: &DrivePlace, volume: Option<&Volume>, makes_links: bool) -> Known {
    let unknown = Volume::default();
    let is_listed = volume.is_some();
    let volume = volume.unwrap_or(&unknown);
    let label = match &volume.name {
        Some(name) => format!("{} {name}", place.label),
        None => place.label.clone(),
    };
    Known {
        root: Root {
            path: VfsPath::root(place.id.clone()),
            label: label.into(),
            capabilities: RootCapabilities {
                supports_symlinks: makes_links && volume.stores_links,
                ..default_capabilities(volume.writable)
            },
        },
        os_path: place.os_path.clone(),
        is_listed,
    }
}

impl Reach {
    /// A root keeps its threads of `before`: those that a dead disk holds still count.
    fn new(
        configured: Vec<Known>,
        drives: Vec<Known>,
        clock: &Arc<dyn Clock>,
        before: &HashMap<RootId, PooledVfs>,
    ) -> Result<Self, DomainError> {
        let known = || configured.iter().chain(&drives);
        let local = known().map(|known| LocalRoot {
            id: known.root.path.root_id().clone(),
            os_path: known.os_path.clone(),
            capabilities: known.root.capabilities.clone(),
        });
        let roots = LocalRoots::new(local, clock, &Arc::new(FileCallWatch::default()));
        let providers = known().map(|known| {
            let id = known.root.path.root_id();
            let threads = before.get(id).map(PooledVfs::shared_threads);
            let threads = threads.unwrap_or_else(|| Arc::new(FileThreads::new()));
            Ok((
                id.clone(),
                PooledVfs::with_threads(roots.provider(id)?, threads),
            ))
        });
        Ok(Self {
            providers: providers.collect::<Result<_, DomainError>>()?,
            configured,
            drives,
            roots: Arc::new(roots),
        })
    }

    fn all(&self) -> impl Iterator<Item = &Known> {
        self.configured.iter().chain(&self.drives)
    }

    fn known(&self, id: &RootId) -> Result<&Known, DomainError> {
        let known = self.all().find(|known| known.root.path.root_id() == id);
        known.ok_or_else(|| unknown_root(id))
    }

    fn pooled(&self, id: &RootId) -> Result<&PooledVfs, DomainError> {
        self.providers.get(id).ok_or_else(|| unknown_root(id))
    }
}

fn unknown_root(id: &RootId) -> DomainError {
    DomainError::new(DomainErrorCode::NotFound, format!("Unknown root '{id}'"))
        .with_details([("rootId", id.as_str().into())])
}

#[async_trait]
impl RootRegistry for LocalRootRegistry {
    async fn list(&self) -> Vec<Root> {
        // The roots were made once already, so making them again does not fail.
        let _changed = self.look_at_drives().await;
        let current = self.current();
        let listed = current.all().filter(|known| known.is_listed);
        listed.map(|known| known.root.clone()).collect()
    }

    fn root(&self, id: &RootId) -> Result<Root, DomainError> {
        Ok(self.current().known(id)?.root.clone())
    }

    fn provider(&self, id: &RootId) -> Result<Arc<dyn VfsProvider>, DomainError> {
        Ok(Arc::new(self.current().pooled(id)?.clone()))
    }

    async fn same_device(&self, a: &VfsPath, b: &VfsPath) -> bool {
        let current = self.current();
        let Ok(pooled) = current.pooled(a.root_id()) else {
            return false;
        };
        let (roots, a, b) = (Arc::clone(&current.roots), a.clone(), b.clone());
        let same = pooled.threads().run(move || Ok(roots.same_device(&a, &b)));
        same.await.unwrap_or(false)
    }

    async fn same_entry(&self, a: &VfsPath, b: &VfsPath) -> Result<bool, DomainError> {
        let current = self.current();
        let Ok(pooled) = current.pooled(a.root_id()) else {
            return Ok(false);
        };
        let (roots, a, b) = (Arc::clone(&current.roots), a.clone(), b.clone());
        pooled.threads().run(move || roots.same_entry(&a, &b)).await
    }

    async fn rename_across_roots(
        &self,
        from: &VfsPath,
        to: &VfsPath,
        options: RenameOptions,
    ) -> Result<(), DomainError> {
        let current = self.current();
        let pooled = current.pooled(from.root_id())?;
        let (roots, from, to) = (Arc::clone(&current.roots), from.clone(), to.clone());
        let rename = move || roots.rename_across_roots(&from, &to, &options);
        pooled.threads().run(rename).await
    }

    async fn dispose(&self) {
        // Every call opens what it needs and closes it.
    }
}
