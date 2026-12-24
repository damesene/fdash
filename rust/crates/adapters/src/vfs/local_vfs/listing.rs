//! Counterpart of `list` and `stat` in `packages/adapters-node/src/vfs/local-vfs-provider.ts`, and of
//! `entry-from-stats.ts`.

use std::ffi::{OsStr, OsString};
use std::sync::Mutex;
use std::sync::PoisonError;
use std::sync::atomic::{AtomicUsize, Ordering};

use fdash_application::ports::{CancelSignal, ListOptions};
use fdash_domain::{
    DirectoryListing, DomainError, DomainErrorCode, Entry, EntryKind, EntryName, Symlink, VfsPath,
};
use fdash_os::fs::{Folder, ItemKind, Root, Stats};

use super::super::awake_disk::DiskUse;
use super::super::fs_error::{fs_error, path_error};
use super::super::item_identity::{born_of, identity_of};
use super::super::platform_names::{os_name, os_names};
use super::LocalVfs;
use super::child_counts::count_children;
use super::place::Place;

/// After so many items it is known how fast the disk answers.
const PROBED_ITEMS: usize = 64;
/// Slower than this for each item, as on a network disk, the rest is looked up by several threads.
const SLOW_LOOKUP_MS: i64 = 1;
/// As many as Node's thread pool has.
const SLOW_DISK_THREADS: usize = 4;

/// A folder that is listed.
struct Listed<'a> {
    vfs: &'a LocalVfs,
    root: &'a Root,
    dir: &'a VfsPath,
    place: &'a Place,
    signal: Option<&'a CancelSignal>,
}

impl LocalVfs {
    pub(super) fn list_folder(
        &self,
        dir: &VfsPath,
        options: &ListOptions,
    ) -> Result<DirectoryListing, DomainError> {
        if options.cursor.is_some() {
            let message = "Unknown listing cursor";
            return Err(path_error(DomainErrorCode::ValidationError, message, dir));
        }
        let root = self.open_root(dir)?;
        let place = self.folder_of(&root, dir)?;
        let read = || place.folder.names();
        let names = self.disk.call(DiskUse::Listing, &place.key, read);
        let names = names.map_err(|error| fs_error(&error, dir))?;
        let listed = Listed {
            vfs: self,
            root: &root,
            dir,
            place: &place,
            signal: options.signal.as_ref(),
        };
        let mut entries = listed.entries(&names)?;
        if options.child_counts {
            count_children(&mut entries, &place.folder, &*self.clock, listed.signal);
        }
        listed.check_signal()?;
        entries.sort_by(|a, b| name_bytes(a).cmp(name_bytes(b)));
        let cursor = None;
        Ok(DirectoryListing { entries, cursor })
    }

    pub(super) fn look_up(&self, path: &VfsPath) -> Result<Entry, DomainError> {
        let Some(name) = path.name() else {
            let stats = self.stats_of_root()?;
            return Ok(with_identity(
                self.entry(path.clone(), &stats, None),
                &stats,
            ));
        };
        let name = os_name(name, path)?;
        let root = self.open_root(path)?;
        let place = self.folder_of(&root, &path.parent().unwrap_or_else(|| self.root.clone()))?;
        let look = || place.folder.stats_of(&name);
        let stats = self.disk.call(DiskUse::Metadata, &place.key, look);
        let stats = stats.map_err(|error| fs_error(&error, path))?;
        let link = (stats.kind == ItemKind::Link).then(|| Symlink {
            target: self.disk.call(DiskUse::Metadata, &place.key, || {
                self.link_target(&root, path)
            }),
        });
        let entry = self.entry(path.clone(), &stats, link);
        Ok(with_identity(entry, &stats))
    }

    /// Where the link at `path` leads, when that is inside the root.
    fn link_target(&self, root: &Root, path: &VfsPath) -> Option<VfsPath> {
        let real = root.real_names(&os_names(path).ok()?).ok()?;
        let names = real.iter().map(|name| entry_name(name).ok());
        Some(self.root.with_segments(names.collect::<Option<Vec<_>>>()?))
    }

    fn entry(&self, path: VfsPath, stats: &Stats, symlink: Option<Symlink>) -> Entry {
        let kind = match stats.kind {
            ItemKind::File => EntryKind::File,
            ItemKind::Folder => EntryKind::Directory,
            ItemKind::Link => EntryKind::Symlink,
            ItemKind::Other => EntryKind::Other,
        };
        Entry {
            kind,
            size: (kind == EntryKind::File).then_some(stats.size),
            mtime_ms: stats.modified.floor_ms(),
            mode: self
                .capabilities
                .supports_posix_permissions
                .then_some(stats.mode),
            is_hidden: path.name().is_some_and(EntryName::is_hidden),
            symlink,
            child_count: None,
            identity: None,
            born: None,
            path,
        }
    }
}

impl Listed<'_> {
    fn check_signal(&self) -> Result<(), DomainError> {
        if self.signal.is_some_and(CancelSignal::is_cancelled) {
            let message = "Listing cancelled";
            return Err(path_error(DomainErrorCode::Cancelled, message, self.dir));
        }
        Ok(())
    }

    fn entries(&self, names: &[OsString]) -> Result<Vec<Entry>, DomainError> {
        self.check_signal()?;
        let (probed, rest) = names.split_at(names.len().min(PROBED_ITEMS));
        let started = self.vfs.clock.now();
        let mut entries = self.look_up_each(probed)?;
        let took = self.vfs.clock.now() - started;
        let is_slow = took > SLOW_LOOKUP_MS * i64::try_from(probed.len()).unwrap_or(i64::MAX);
        if is_slow && !rest.is_empty() {
            entries.extend(self.look_up_side_by_side(rest)?);
        } else {
            entries.extend(self.look_up_each(rest)?);
        }
        Ok(entries)
    }

    fn look_up_each(&self, names: &[OsString]) -> Result<Vec<Entry>, DomainError> {
        let mut entries = Vec::with_capacity(names.len());
        for name in names {
            let watched = |look: &dyn Fn() -> Found| {
                let (disk, key) = (&self.vfs.disk, &self.place.key);
                disk.call(DiskUse::Metadata, key, look)
            };
            entries.extend(self.look_up(name, &watched)?);
        }
        Ok(entries)
    }

    /// Nothing here is watched: only one thread of a job may be, and it waits for these.
    fn look_up_side_by_side(&self, names: &[OsString]) -> Result<Vec<Entry>, DomainError> {
        let next = AtomicUsize::new(0);
        let found = Mutex::new(Ok(Vec::with_capacity(names.len())));
        let work = || {
            while let Some(name) = names.get(next.fetch_add(1, Ordering::Relaxed)) {
                let entry = self.look_up(name, &|look| look());
                let mut found = found.lock().unwrap_or_else(PoisonError::into_inner);
                match (&mut *found, entry) {
                    (Ok(entries), Ok(entry)) => entries.extend(entry),
                    (Ok(_), Err(error)) => *found = Err(error),
                    (Err(_), _) => return,
                }
            }
        };
        std::thread::scope(|scope| {
            for _ in 0..SLOW_DISK_THREADS {
                scope.spawn(work);
            }
        });
        found.into_inner().unwrap_or_else(PoisonError::into_inner)
    }

    /// The entry of one item; none when it was removed since its name was read.
    fn look_up(
        &self,
        name: &OsStr,
        call: &dyn Fn(&dyn Fn() -> Found) -> Found,
    ) -> Result<Option<Entry>, DomainError> {
        self.check_signal()?;
        let path = self.dir.child(&entry_name(name)?);
        let folder: &Folder = &self.place.folder;
        let found = call(&|| {
            let stats = folder.stats_of(name)?;
            let link = (stats.kind == ItemKind::Link).then(|| Symlink {
                target: self.vfs.link_target(self.root, &path),
            });
            Ok((stats, link))
        });
        match found {
            Ok((stats, link)) => Ok(Some(self.vfs.entry(path, &stats, link))),
            Err(error) => match fs_error(&error, &path) {
                error if error.code == DomainErrorCode::NotFound => Ok(None),
                error => Err(error),
            },
        }
    }
}

type Found = std::io::Result<(Stats, Option<Symlink>)>;

fn with_identity(entry: Entry, stats: &Stats) -> Entry {
    Entry {
        identity: identity_of(stats),
        born: born_of(stats),
        ..entry
    }
}

/// The name of an item as the system gave it. On Windows one that is not valid UTF-16 keeps its odd
/// units as bytes that are not valid UTF-8.
fn entry_name(name: &OsStr) -> Result<EntryName, DomainError> {
    EntryName::from_bytes(name.as_encoded_bytes())
}

fn name_bytes(entry: &Entry) -> &[u8] {
    entry.path.name().map_or(&[], EntryName::as_bytes)
}
