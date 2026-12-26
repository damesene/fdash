//! A file that is about to be replaced, held so that nobody changes it meanwhile, on Linux.

use std::ffi::{OsStr, OsString};
use std::io;
use std::os::fd::{AsFd, AsRawFd as _, BorrowedFd, OwnedFd};

use rustix::fs::{Access, AtFlags, FlockOperation, Mode, OFlags, accessat, flock, openat};
use rustix::io::Errno;

use super::Folder;
use super::folder::{READ_FLAGS, stats_of_open};
use crate::fs::{File, Stats};

/// `F_SETSIG` of `fcntl(2)`, which the crate `libc` does not name for every target.
const F_SETSIG: libc::c_int = 10;

/// An open file that another job of fdash cannot hold too, and of which it shows when a program opens it
/// to write. Both are requests that a filesystem may not know (a network one): then nothing is held, and
/// [`HeldFile::is_wanted`] never says so.
#[derive(Debug)]
pub struct HeldFile {
    file: File,
    has_lease: bool,
}

impl Folder {
    /// Whether this user may write to the file `name`. Replacing it needs only the folder, so it must be asked.
    pub fn may_write(&self, name: &OsStr) -> io::Result<bool> {
        match accessat(self.fd(), name, Access::WRITE_OK, AtFlags::EACCESS) {
            Ok(()) => Ok(true),
            Err(Errno::ACCESS | Errno::PERM) => Ok(false),
            Err(error) => Err(error.into()),
        }
    }

    /// Opens the file `name` and holds it until the answer is dropped. A link is refused, a file that is
    /// open to write or held already is busy.
    pub fn hold_file(&self, name: &OsStr) -> io::Result<HeldFile> {
        let flags = READ_FLAGS | OFlags::NOFOLLOW;
        let file = openat(self.fd(), name, flags, Mode::empty())?;
        // Another error: no such request here, or only for a file opened to write (NFS).
        if let Err(Errno::WOULDBLOCK) = flock(&file, FlockOperation::NonBlockingLockExclusive) {
            return Err(busy());
        }
        let has_lease = take_lease(&file)?;
        Ok(HeldFile {
            file: File::new(file.into()),
            has_lease,
        })
    }
}

impl HeldFile {
    pub fn stats(&self) -> io::Result<Stats> {
        self.file.stats()
    }

    /// Reads from `position`; 0 bytes at the end.
    pub fn read_at(&self, buffer: &mut [u8], position: u64) -> io::Result<usize> {
        self.file.read_at(buffer, position)
    }

    /// Whether another program waits to write to it.
    pub fn is_wanted(&self) -> io::Result<bool> {
        if !self.has_lease {
            return Ok(false);
        }
        // SAFETY: the descriptor is open; the request has no argument.
        let kind = unsafe { libc::fcntl(self.fd().as_raw_fd(), libc::F_GETLEASE) };
        if kind < 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(kind != libc::F_RDLCK)
    }

    /// Whether its content can be replaced as any other's.
    pub fn is_ordinary(&self) -> io::Result<bool> {
        Ok(true)
    }

    /// Its name as the folder has it, where a rename over it would take the case of another name. The kernel
    /// keeps the entry of the folder, so nothing has to be asked.
    pub fn name_in_folder(&self) -> io::Result<Option<OsString>> {
        Ok(None)
    }

    /// Whether somebody said that it is not to be written: no write bit at all.
    pub fn is_read_only(&self) -> io::Result<bool> {
        Ok(self.stats()?.mode & 0o222 == 0)
    }

    pub(super) fn fd(&self) -> BorrowedFd<'_> {
        self.file.fd()
    }
}

/// Asks to be told when a program opens the file to write. The kernel lets that program wait a while. False
/// where it is not possible: the file belongs to another user, or the filesystem knows no leases.
fn take_lease(file: &OwnedFd) -> io::Result<bool> {
    let descriptor = file.as_fd().as_raw_fd();
    // The kernel announces it with a signal, by default one that ends the process. This one is ignored
    // unless a program asks for it, and nothing here does.
    // SAFETY: the descriptor is open; the argument is a signal number.
    if unsafe { libc::fcntl(descriptor, F_SETSIG, libc::SIGURG) } != 0 {
        return Ok(false);
    }
    // SAFETY: as above; the argument is a kind of lease.
    if unsafe { libc::fcntl(descriptor, libc::F_SETLEASE, libc::F_RDLCK) } == 0 {
        return Ok(true);
    }
    match io::Error::last_os_error() {
        // A program has it open to write.
        error if error.kind() == io::ErrorKind::WouldBlock => Err(busy()),
        _ => Ok(false),
    }
}

fn busy() -> io::Error {
    io::Error::from_raw_os_error(libc::EBUSY)
}

/// About the open file, with whom it belongs to.
pub(super) fn owner_of(file: BorrowedFd<'_>) -> io::Result<(u32, u32, Stats)> {
    let found = rustix::fs::fstat(file)?;
    Ok((found.st_uid, found.st_gid, stats_of_open(&file)?))
}
