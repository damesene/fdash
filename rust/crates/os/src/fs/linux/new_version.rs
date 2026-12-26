//! The new version of a file, made beside it before it takes its place, on Linux.

use std::ffi::{OsStr, OsString};
use std::io;
use std::os::fd::BorrowedFd;
use std::os::unix::ffi::OsStrExt as _;

use rustix::buffer::spare_capacity;
use rustix::fs::{
    Advice, Gid, Mode, OFlags, Uid, XattrFlags, fadvise, fchown, fgetxattr, flistxattr,
    fremovexattr, fsetxattr, openat,
};
use rustix::io::Errno;

use super::Folder;
use super::folder::set_mode;
use super::held_file::{HeldFile, owner_of};
use crate::fs::{File, FileTime, NotCarried, ReplaceError};

const ACCESS_LIST: &[u8] = b"system.posix_acl_access";
/// They speak of the content, and the kernel drops them at every write: capabilities and signatures.
const OF_THE_CONTENT: [&[u8]; 3] = [b"security.capability", b"security.ima", b"security.evm"];
/// The largest value the kernel takes.
const LARGEST_VALUE: usize = 64 * 1024;

/// A new file that only this user can open until it takes over what the old one allows.
#[derive(Debug)]
pub struct NewVersion(File);

impl Folder {
    /// Makes the file `name`, which must not exist, to become the new version of `old`.
    pub fn new_version(&self, name: &OsStr, _old: &HeldFile) -> io::Result<NewVersion> {
        let flags =
            OFlags::RDWR | OFlags::CREATE | OFlags::EXCL | OFlags::NOFOLLOW | OFlags::CLOEXEC;
        let file = openat(self.fd(), name, flags, Mode::RUSR | Mode::WUSR)?;
        Ok(NewVersion(File::new(file.into())))
    }
}

impl NewVersion {
    pub fn write(&mut self, bytes: &[u8]) -> io::Result<()> {
        self.0.write(bytes)
    }

    pub fn read_at(&self, buffer: &mut [u8], position: u64) -> io::Result<usize> {
        self.0.read_at(buffer, position)
    }

    /// Takes over everything besides the content from `old`, and gets its new time. Never allows more than
    /// the old one did.
    pub fn take_over(&mut self, old: &HeldFile, modified: FileTime) -> io::Result<Vec<NotCarried>> {
        let (from, to) = (old.fd(), self.0.fd());
        let mut lost = Vec::new();
        let (user, group, stats) = owner_of(from)?;
        let has_owner = take_owner(to, (user, group))?;
        if !has_owner {
            lost.push(NotCarried::Owner);
        }
        // A folder may give its new files an access list of its own.
        remove(to, OsStr::from_bytes(ACCESS_LIST))?;
        // The mode comes last: with an access list, its group bits are the most that any entry allows.
        let mut has_list = true;
        for name in names_of(from)? {
            let is = |other: &[u8]| name.as_bytes() == other;
            if OF_THE_CONTENT.into_iter().any(is) {
                continue;
            }
            if is(ACCESS_LIST) {
                // Its entries for the owner and the group would be about somebody else.
                has_list = has_owner && copy_attribute(from, to, &name)?;
            } else if !copy_attribute(from, to, &name)?
                && !lost.contains(&NotCarried::ExtendedAttributes)
            {
                lost.push(NotCarried::ExtendedAttributes);
            }
        }
        let mode = if has_owner && has_list {
            stats.mode
        } else {
            mode_for_others(stats.mode)
        };
        // A filesystem without modes refuses this, or shows another one.
        let _ = set_mode(&to, mode);
        if !has_list || self.0.stats()?.mode != stats.mode {
            lost.push(NotCarried::Permissions);
        }
        self.0.set_modified(modified)?;
        Ok(lost)
    }

    pub fn sync(&self) -> io::Result<()> {
        self.0.sync()
    }

    /// Asks the system to forget what it holds of the content, so that it is read from the disk again.
    pub fn forget_cached(&self) {
        // Only a wish: where it is not granted, the content comes from memory.
        let _ = fadvise(self.0.fd(), 0, None, Advice::DontNeed);
    }

    /// Renames it from `name` over the file `old_name` in the same folder.
    pub fn replace(
        &self,
        folder: &Folder,
        name: &OsStr,
        old_name: &OsStr,
    ) -> Result<(), ReplaceError> {
        Ok(folder.rename(name, folder, old_name, true)?)
    }

    /// Removes it again.
    pub fn remove(self, folder: &Folder, name: &OsStr) -> io::Result<()> {
        folder.remove_file(name)
    }
}

/// Whether the file now belongs to `user` and `group`.
fn take_owner(file: BorrowedFd<'_>, (user, group): (u32, u32)) -> io::Result<bool> {
    let is_owned = || owner_of(file).map(|(now, of, _)| (now, of) == (user, group));
    if is_owned()? {
        return Ok(true);
    }
    let group_of = Some(Gid::from_raw(group));
    if fchown(file, Some(Uid::from_raw(user)), group_of).is_err() {
        // Only the superuser gives a file away; a group the user is in goes.
        let _ = fchown(file, None, group_of);
    }
    is_owned()
}

/// The mode of a file that belongs to somebody else now: what the old group was allowed must not go to
/// another one, and it does not run as its owner.
fn mode_for_others(mode: u32) -> u32 {
    let everybody = mode & 0o007;
    let group = (mode >> 3) & everybody;
    (mode & 0o1700) | (group << 3) | everybody
}

fn names_of(file: BorrowedFd<'_>) -> io::Result<Vec<OsString>> {
    let mut names = Vec::with_capacity(LARGEST_VALUE);
    match flistxattr(file, spare_capacity(&mut names)) {
        Ok(_) => {}
        // The filesystem has none.
        Err(Errno::OPNOTSUPP | Errno::NOSYS) => return Ok(Vec::new()),
        Err(error) => return Err(error.into()),
    }
    let names = names.split(|byte| *byte == 0);
    let names = names.filter(|name| !name.is_empty());
    Ok(names.map(|name| OsStr::from_bytes(name).into()).collect())
}

/// Whether `to` has the attribute of `from` now.
fn copy_attribute(from: BorrowedFd<'_>, to: BorrowedFd<'_>, name: &OsStr) -> io::Result<bool> {
    let read = |file| value_of(file, name);
    let value = match read(from) {
        Ok(Some(value)) => value,
        // It went meanwhile, or it can be seen but not read.
        Ok(None) => return Ok(true),
        Err(Errno::ACCESS | Errno::PERM | Errno::OPNOTSUPP) => return Ok(false),
        Err(error) => return Err(error.into()),
    };
    // The new version must not come into being half made on a full or broken disk.
    if let Err(error @ (Errno::NOSPC | Errno::DQUOT | Errno::IO | Errno::ROFS)) =
        fsetxattr(to, name, &value, XattrFlags::empty())
    {
        return Err(error.into());
    }
    // Asked after another error too: what the filesystem gave the new file by itself may be the same (a
    // security label).
    Ok(read(to).is_ok_and(|now| now.as_ref() == Some(&value)))
}

fn value_of(file: BorrowedFd<'_>, name: &OsStr) -> Result<Option<Vec<u8>>, Errno> {
    let mut value = Vec::with_capacity(LARGEST_VALUE);
    match fgetxattr(file, name, spare_capacity(&mut value)) {
        Ok(_) => Ok(Some(value)),
        Err(Errno::NODATA) => Ok(None),
        Err(error) => Err(error),
    }
}

fn remove(file: BorrowedFd<'_>, name: &OsStr) -> io::Result<()> {
    match fremovexattr(file, name) {
        Ok(()) | Err(Errno::NODATA | Errno::OPNOTSUPP | Errno::NOSYS) => Ok(()),
        Err(error) => Err(error.into()),
    }
}

#[cfg(test)]
mod tests {
    use super::mode_for_others;

    #[test]
    fn another_group_gets_no_more_than_everybody() {
        assert_eq!(mode_for_others(0o640), 0o600);
        assert_eq!(mode_for_others(0o664), 0o644);
        assert_eq!(mode_for_others(0o4755), 0o755);
        assert_eq!(mode_for_others(0o666), 0o666);
        assert_eq!(mode_for_others(0o060), 0o000);
    }
}
