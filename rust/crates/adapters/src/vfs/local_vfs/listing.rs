//! Lists a folder and looks up its items.

use std::ffi::{OsStr, OsString};
use std::panic::resume_unwind;
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};

use fdash_application::ports::{CancelSignal, ListOptions, ListingReader};
use fdash_domain::{
    DirectoryListing, DomainError, DomainErrorCode, Entry, EntryKind, EntryName, Symlink, VfsPath,
};
use fdash_os::fs::{ItemKind, ItemLook, ItemLooks, Root, Stats};

use super::super::awake_disk::DiskUse;
use super::super::fs_error::{fs_error, path_error};
use super::super::item_identity::{born_of, identity_of};
use super::super::platform_names::{os_name, os_names};
use super::LocalVfs;
use super::child_counts::ChildCounts;
use super::place::Place;

/// After so many items it is known how fast the disk answers.
const PROBED_ITEMS: usize = 64;
/// Slower than this for each item, as on a network disk, the rest is looked up by several threads.
const SLOW_LOOKUP_MS: i64 = 1;
/// As many as Node's thread pool has.
const LOOKUP_THREADS: usize = 4;
/// Of so many items several threads look up the rest also on a fast disk; fewer are not worth starting
/// them.
const MANY_ITEMS: usize = 2_000;
/// The items of a part. Looked up by several threads as one watched call: on a disk that is not slow it takes about a
/// second at the most, far less than the supervisor waits.
const PART_ITEMS: usize = 4_096;
/// What a thread takes at a time.
const TAKEN_ITEMS: usize = 16;

/// An item whose name was read: as the core and as the system knows it.
type ItemName = (EntryName, OsString);

/// A folder whose names are read, and how far their look-up is.
#[derive(Debug)]
struct Listing {
    root: Root,
    dir: VfsPath,
    place: Place,
    /// In the order of the listing.
    names: Vec<ItemName>,
    looked_up: usize,
    /// How fast the disk is, known after the first part.
    is_slow: bool,
    /// Absent when nobody wants to know.
    child_counts: Option<ChildCounts>,
    signal: Option<CancelSignal>,
}

/// A [`Listing`] that is read when its caller wants more.
#[derive(Debug)]
struct LocalListing {
    vfs: Arc<LocalVfs>,
    listing: Listing,
}

impl ListingReader for LocalListing {
    fn next_part(&mut self) -> Result<Option<Vec<Entry>>, DomainError> {
        self.listing.next_part(&self.vfs)
    }
}

/// The look-up of some items of a folder.
struct Listed<'a> {
    vfs: &'a LocalVfs,
    root: &'a Root,
    dir: &'a VfsPath,
    place: &'a Place,
    items: ItemLooks<'a>,
    signal: Option<&'a CancelSignal>,
}

impl LocalVfs {
    pub(super) fn list_folder(
        &self,
        dir: &VfsPath,
        options: &ListOptions,
    ) -> Result<DirectoryListing, DomainError> {
        let mut listing = self.start_listing(dir, options)?;
        let mut entries = Vec::with_capacity(listing.names.len());
        while let Some(part) = listing.next_part(self)? {
            entries.extend(part);
        }
        let cursor = None;
        Ok(DirectoryListing { entries, cursor })
    }

    pub(super) fn listing_in_parts(
        self: Arc<Self>,
        dir: &VfsPath,
        options: &ListOptions,
    ) -> Result<Box<dyn ListingReader>, DomainError> {
        let listing = self.start_listing(dir, options)?;
        Ok(Box::new(LocalListing { vfs: self, listing }))
    }

    /// Reads the names.
    fn start_listing(&self, dir: &VfsPath, options: &ListOptions) -> Result<Listing, DomainError> {
        if options.cursor.is_some() {
            let message = "Unknown listing cursor";
            return Err(path_error(DomainErrorCode::ValidationError, message, dir));
        }
        let root = self.open_root(dir)?;
        let place = self.folder_of(&root, dir)?;
        let read = || place.folder.names();
        let names = self.disk.call(DiskUse::Listing, &place.key, read);
        let names = names.map_err(|error| fs_error(&error, dir))?;
        let names = names.into_iter().map(|name| Ok((entry_name(&name)?, name)));
        let mut names = names.collect::<Result<Vec<_>, DomainError>>()?;
        names.sort_unstable();
        Ok(Listing {
            root,
            dir: dir.clone(),
            place,
            names,
            looked_up: 0,
            is_slow: false,
            child_counts: options.child_counts.then(ChildCounts::new),
            signal: options.signal.clone(),
        })
    }

    pub(super) fn look_up(&self, path: &VfsPath) -> Result<Entry, DomainError> {
        let Some(name) = path.name() else {
            let stats = self.stats_of_folder(path)?;
            return Ok(with_identity(
                self.entry(path.clone(), &stats.look(), None),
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
            target: self.disk.call_each(DiskUse::Metadata, &place.key, || {
                self.link_target(&root, path)
            }),
        });
        let entry = self.entry(path.clone(), &stats.look(), link);
        Ok(with_identity(entry, &stats))
    }

    /// Where the link at `path` leads, when that is inside the root.
    fn link_target(&self, root: &Root, path: &VfsPath) -> Option<VfsPath> {
        let real = root.real_names(&os_names(path).ok()?).ok()?;
        let names = real.iter().map(|name| entry_name(name).ok());
        Some(self.root.with_segments(names.collect::<Option<Vec<_>>>()?))
    }

    fn entry(&self, path: VfsPath, look: &ItemLook, symlink: Option<Symlink>) -> Entry {
        let kind = match look.kind {
            ItemKind::File => EntryKind::File,
            ItemKind::Folder => EntryKind::Directory,
            ItemKind::Link => EntryKind::Symlink,
            ItemKind::Other => EntryKind::Other,
        };
        Entry {
            kind,
            size: (kind == EntryKind::File).then_some(look.size),
            mtime_ms: look.modified.floor_ms(),
            mode: self
                .capabilities
                .supports_posix_permissions
                .then_some(look.mode),
            is_hidden: path.name().is_some_and(EntryName::is_hidden),
            symlink,
            child_count: None,
            identity: None,
            born: None,
            born_uncertain: false,
            links: None,
            path,
        }
    }
}

impl Listing {
    fn next_part(&mut self, vfs: &LocalVfs) -> Result<Option<Vec<Entry>>, DomainError> {
        let listed = Listed {
            vfs,
            root: &self.root,
            dir: &self.dir,
            place: &self.place,
            items: ItemLooks::new(&self.place.folder),
            signal: self.signal.as_ref(),
        };
        listed.check_signal()?;
        let rest = self.names.get(self.looked_up..).unwrap_or_default();
        let (part, _) = rest.split_at(rest.len().min(PART_ITEMS));
        if part.is_empty() {
            return Ok(None);
        }
        let mut entries = Vec::with_capacity(part.len());
        let mut part_rest = part;
        if self.looked_up == 0 {
            let (probed, rest) = part.split_at(part.len().min(PROBED_ITEMS));
            let started = vfs.clock.elapsed();
            entries.extend(listed.look_up_each(probed)?);
            let took = vfs.clock.elapsed() - started;
            self.is_slow = took > SLOW_LOOKUP_MS * i64::try_from(probed.len()).unwrap_or(i64::MAX);
            part_rest = rest;
        }
        if self.is_slow {
            // Not watched: nobody knows how long it takes.
            entries.extend(listed.look_up_side_by_side(part_rest)?);
        } else if self.names.len() < MANY_ITEMS {
            entries.extend(listed.look_up_each(part_rest)?);
        } else {
            let look = || listed.look_up_side_by_side(part_rest);
            let (disk, key) = (&vfs.disk, &self.place.key);
            entries.extend(disk.call_each(DiskUse::Metadata, key, look)?);
        }
        if let Some(counts) = &mut self.child_counts {
            counts.count(&mut entries, &self.place.folder, &*vfs.clock, listed.signal);
        }
        listed.check_signal()?;
        // Several threads looked them up.
        entries.sort_unstable_by(|a, b| a.path.name().cmp(&b.path.name()));
        self.looked_up += part.len();
        Ok(Some(entries))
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

    fn look_up_each(&self, names: &[ItemName]) -> Result<Vec<Entry>, DomainError> {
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

    /// The single calls are not watched: only one thread of a job may be, and it waits for these.
    fn look_up_side_by_side(&self, names: &[ItemName]) -> Result<Vec<Entry>, DomainError> {
        let taken = AtomicUsize::new(0);
        let work = || {
            let mut entries = Vec::with_capacity(names.len() / LOOKUP_THREADS);
            loop {
                let from = taken.fetch_add(TAKEN_ITEMS, Ordering::Relaxed);
                let Some(rest) = names.get(from..).filter(|rest| !rest.is_empty()) else {
                    return Ok(entries);
                };
                for name in rest.iter().take(TAKEN_ITEMS) {
                    let entry = self.look_up(name, &|look| look());
                    // The other threads need not go on.
                    let entry = entry.inspect_err(|_| {
                        taken.fetch_max(names.len(), Ordering::Relaxed);
                    });
                    entries.extend(entry?);
                }
            }
        };
        std::thread::scope(|scope| {
            let threads = names.len().div_ceil(TAKEN_ITEMS).min(LOOKUP_THREADS);
            let threads: Vec<_> = (0..threads).map(|_| scope.spawn(work)).collect();
            let mut entries = Vec::with_capacity(names.len());
            for thread in threads {
                let found = thread.join().unwrap_or_else(|panic| resume_unwind(panic));
                entries.extend(found?);
            }
            Ok(entries)
        })
    }

    /// The entry of one item; none when it was removed since its name was read.
    fn look_up(
        &self,
        (name, os_name): &ItemName,
        call: &dyn Fn(&dyn Fn() -> Found) -> Found,
    ) -> Result<Option<Entry>, DomainError> {
        self.check_signal()?;
        let path = self.dir.child(name);
        let found = call(&|| {
            let look = self.items.look(os_name)?;
            let link = (look.kind == ItemKind::Link).then(|| Symlink {
                target: self.vfs.link_target(self.root, &path),
            });
            Ok((look, link))
        });
        match found {
            Ok((look, link)) => Ok(Some(self.vfs.entry(path, &look, link))),
            Err(error) => match fs_error(&error, &path) {
                error if error.code == DomainErrorCode::NotFound => Ok(None),
                error => Err(error),
            },
        }
    }
}

type Found = std::io::Result<(ItemLook, Option<Symlink>)>;

fn with_identity(entry: Entry, stats: &Stats) -> Entry {
    let (born, born_uncertain) = born_of(stats);
    Entry {
        identity: identity_of(stats),
        born,
        born_uncertain,
        links: Some(stats.links),
        ..entry
    }
}

/// The name of an item as the system gave it. On Windows one that is not valid UTF-16 keeps its odd
/// units as bytes that are not valid UTF-8.
fn entry_name(name: &OsStr) -> Result<EntryName, DomainError> {
    EntryName::from_bytes(name.as_encoded_bytes())
}
