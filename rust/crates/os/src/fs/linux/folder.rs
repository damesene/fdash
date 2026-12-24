//! Counterpart of `packages/adapters-node/src/vfs/fs-calls.ts` on Linux.

use std::ffi::{OsStr, OsString};
use std::io;
use std::ops::ControlFlow;
use std::os::fd::{AsFd, AsRawFd as _, BorrowedFd, IntoRawFd as _, OwnedFd};
use std::os::unix::ffi::{OsStrExt as _, OsStringExt as _};
use std::path::PathBuf;

use rustix::fs::{
    AtFlags, Dir, FileType, Mode, OFlags, RenameFlags, StatxFlags, fchmod, fstatvfs, fsync,
    makedev, mkdirat, openat, readlink, renameat, renameat_with, statx, symlinkat, unlinkat,
};
use rustix::io::Errno;

use crate::fs::{File, FileTime, ItemKind, Stats};

/// A folder needs no permission to be read before it is listed.
pub(super) const FOLDER_FLAGS: OFlags =
    OFlags::PATH.union(OFlags::DIRECTORY).union(OFlags::CLOEXEC);
/// `NONBLOCK`, so a pipe swapped in never blocks the thread.
pub(super) const READ_FLAGS: OFlags = OFlags::RDONLY
    .union(OFlags::NONBLOCK)
    .union(OFlags::NOCTTY)
    .union(OFlags::CLOEXEC);
const LIST_FLAGS: OFlags = OFlags::RDONLY
    .union(OFlags::DIRECTORY)
    .union(OFlags::CLOEXEC);
const CREATE_FLAGS: OFlags = OFlags::WRONLY
    .union(OFlags::CREATE)
    .union(OFlags::EXCL)
    .union(OFlags::NOFOLLOW)
    .union(OFlags::CLOEXEC);
const NEW_FILE_MODE: Mode = Mode::from_raw_mode(0o666);
const NEW_FOLDER_MODE: Mode = Mode::from_raw_mode(0o777);

/// An open folder. Its items are reached by their names, and links among them are never followed.
#[derive(Debug)]
pub struct Folder(OwnedFd);

impl Folder {
    pub(super) fn new(folder: OwnedFd) -> Self {
        Self(folder)
    }

    pub(super) fn fd(&self) -> BorrowedFd<'_> {
        self.0.as_fd()
    }

    /// About the folder itself.
    pub fn stats(&self) -> io::Result<Stats> {
        stats_of_open(&self.0)
    }

    /// About the item `name`, also when it is a link.
    pub fn stats_of(&self, name: &OsStr) -> io::Result<Stats> {
        stats_at(self.fd(), name, AtFlags::SYMLINK_NOFOLLOW)
    }

    /// The folder `name`; a link is none.
    pub fn folder(&self, name: &OsStr) -> io::Result<Self> {
        let flags = FOLDER_FLAGS | OFlags::NOFOLLOW;
        Ok(Self(openat(self.fd(), name, flags, Mode::empty())?))
    }

    /// Tells the names of the items one by one until `each` breaks.
    pub fn for_each_name(&self, mut each: impl FnMut(&OsStr) -> ControlFlow<()>) -> io::Result<()> {
        let listed = openat(self.fd(), ".", LIST_FLAGS, Mode::empty())?;
        for entry in Dir::new(listed)? {
            let entry = entry?;
            let name = OsStr::from_bytes(entry.file_name().to_bytes());
            if name != "." && name != ".." && each(name).is_break() {
                break;
            }
        }
        Ok(())
    }

    pub fn names(&self) -> io::Result<Vec<OsString>> {
        let mut names = Vec::new();
        self.for_each_name(|name| {
            names.push(name.to_os_string());
            ControlFlow::Continue(())
        })?;
        Ok(names)
    }

    /// Makes the file `name`, which must not exist, and opens it to write.
    pub fn create_file(&self, name: &OsStr) -> io::Result<File> {
        let file = openat(self.fd(), name, CREATE_FLAGS, NEW_FILE_MODE)?;
        Ok(File::new(file.into()))
    }

    /// Opens the file `name` to ask for its content to be written to the disk.
    pub fn file_to_sync(&self, name: &OsStr) -> io::Result<File> {
        let flags = READ_FLAGS | OFlags::NOFOLLOW;
        let file = openat(self.fd(), name, flags, Mode::empty())?;
        Ok(File::new(file.into()))
    }

    pub fn make_folder(&self, name: &OsStr) -> io::Result<()> {
        Ok(mkdirat(self.fd(), name, NEW_FOLDER_MODE)?)
    }

    /// Makes a link with the text `target`, seen from this folder.
    pub fn make_link(&self, name: &OsStr, target: &OsStr) -> io::Result<()> {
        Ok(symlinkat(target, self.fd(), name)?)
    }

    /// Renames the item `name`. Without `replace` an existing target fails, where the filesystem can
    /// check that in one step; elsewhere the caller has to look first.
    pub fn rename(
        &self,
        name: &OsStr,
        to: &Self,
        new_name: &OsStr,
        replace: bool,
    ) -> io::Result<()> {
        if !replace {
            let flags = RenameFlags::NOREPLACE;
            match renameat_with(self.fd(), name, to.fd(), new_name, flags) {
                Err(Errno::INVAL | Errno::NOSYS | Errno::PERM) => {}
                renamed => return Ok(renamed?),
            }
        }
        Ok(renameat(self.fd(), name, to.fd(), new_name)?)
    }

    /// Removes a file or a link.
    pub fn remove_file(&self, name: &OsStr) -> io::Result<()> {
        Ok(unlinkat(self.fd(), name, AtFlags::empty())?)
    }

    /// Removes an empty folder.
    pub fn remove_folder(&self, name: &OsStr) -> io::Result<()> {
        Ok(unlinkat(self.fd(), name, AtFlags::REMOVEDIR)?)
    }

    /// Waits until the entries of the folder are on disk.
    pub fn sync(&self) -> io::Result<()> {
        let folder = openat(self.fd(), ".", LIST_FLAGS, Mode::empty())?;
        Ok(fsync(folder)?)
    }

    /// Where the folder is now.
    pub fn real_path(&self) -> io::Result<PathBuf> {
        let link = format!("/proc/self/fd/{}", self.0.as_raw_fd());
        let path = readlink(link, Vec::new())?;
        Ok(OsString::from_vec(path.into_bytes()).into())
    }

    /// Bytes free for this user on the disk of the folder.
    pub fn free_space(&self) -> io::Result<u64> {
        let space = fstatvfs(self.fd())?;
        Ok(space.f_bavail.saturating_mul(space.f_frsize))
    }

    /// The folder itself and then every folder above it, as far as they can be read.
    pub fn lineage(&self) -> io::Result<Vec<Stats>> {
        let mut lineage = vec![self.stats()?];
        let mut current = self.0.try_clone()?;
        while let Ok(above) = openat(&current, "..", FOLDER_FLAGS, Mode::empty()) {
            let Ok(stats) = stats_of_open(&above) else {
                break;
            };
            if lineage
                .last()
                .is_some_and(|below| below.is_same_item(&stats))
            {
                break;
            }
            lineage.push(stats);
            current = above;
        }
        Ok(lineage)
    }
}

pub(in crate::fs) fn stats_of_open(item: &impl AsFd) -> io::Result<Stats> {
    stats_at(item.as_fd(), OsStr::new(""), AtFlags::EMPTY_PATH)
}

fn stats_at(folder: BorrowedFd<'_>, name: &OsStr, flags: AtFlags) -> io::Result<Stats> {
    let mask = StatxFlags::BASIC_STATS | StatxFlags::BTIME;
    let found = statx(folder, name, flags, mask)?;
    let time = |at: rustix::fs::StatxTimestamp| FileTime::from_parts(at.tv_sec, at.tv_nsec);
    let has_created = StatxFlags::from_bits_retain(found.stx_mask).contains(StatxFlags::BTIME);
    Ok(Stats {
        kind: match FileType::from_raw_mode(found.stx_mode.into()) {
            FileType::RegularFile => ItemKind::File,
            FileType::Directory => ItemKind::Folder,
            FileType::Symlink => ItemKind::Link,
            _ => ItemKind::Other,
        },
        size: found.stx_size,
        modified: time(found.stx_mtime),
        changed: time(found.stx_ctime),
        created: has_created.then(|| time(found.stx_btime)),
        mode: u32::from(found.stx_mode) & 0o7777,
        links: found.stx_nlink.into(),
        device: makedev(found.stx_dev_major, found.stx_dev_minor),
        inode: found.stx_ino,
    })
}

pub(in crate::fs) fn set_mode(file: &impl AsFd, mode: u32) -> io::Result<()> {
    Ok(fchmod(file, Mode::from_raw_mode(mode))?)
}

/// Closes and tells an error, which dropping the file would not.
pub(in crate::fs) fn close(file: std::fs::File) -> io::Result<()> {
    let descriptor = file.into_raw_fd();
    // SAFETY: the file owned the descriptor and gave it up just now, so it is closed once.
    if unsafe { libc::close(descriptor) } == 0 {
        return Ok(());
    }
    match io::Error::last_os_error() {
        // The descriptor is closed all the same.
        error if error.kind() == io::ErrorKind::Interrupted => Ok(()),
        error => Err(error),
    }
}
