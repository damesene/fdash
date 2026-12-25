//! Counterpart of `packages/adapters-node/src/vfs/local-path-resolver.ts` on Linux.

use std::ffi::{OsStr, OsString};
use std::io;
use std::os::fd::OwnedFd;
use std::path::{Path, PathBuf};

use rustix::fs::{CWD, Mode, OFlags, ResolveFlags, openat, openat2};
use rustix::io::Errno;

use super::Folder;
use super::folder::{FOLDER_FLAGS, READ_FLAGS};
use crate::fs::link_walk::{joined, real_names};
use crate::fs::{File, ResolveError};

/// The folder of a root, opened for one call: a kept handle would block unmounting its disk, and go on
/// using the old one after another was mounted there.
#[derive(Debug)]
pub struct Root {
    path: PathBuf,
    folder: Folder,
}

impl Root {
    pub fn open(path: &Path) -> io::Result<Self> {
        let folder = openat(CWD, path, FOLDER_FLAGS, Mode::empty())?;
        Ok(Self {
            path: path.to_path_buf(),
            folder: Folder::new(folder),
        })
    }

    /// The number of the disk that the folder is on.
    pub fn device(&self) -> io::Result<u64> {
        Ok(self.folder.stats()?.device)
    }

    /// The folder that `names` lead to, through links that stay in the root.
    pub fn folder(&self, names: &[OsString]) -> Result<Folder, ResolveError> {
        self.open_below(names, FOLDER_FLAGS).map(Folder::new)
    }

    /// Opens a file to read, like [`Self::folder`]. It never waits for a pipe, which opens too, as does
    /// a folder: the caller looks at what it is.
    pub fn file(&self, names: &[OsString]) -> Result<File, ResolveError> {
        let file = self.open_below(names, READ_FLAGS)?;
        Ok(File::new(file.into()))
    }

    /// The names that lead to the same item without links.
    pub fn real_names(&self, names: &[OsString]) -> Result<Vec<OsString>, ResolveError> {
        real_names(&self.path, names)
    }

    fn open_below(&self, names: &[OsString], flags: OFlags) -> Result<OwnedFd, ResolveError> {
        let path = if names.is_empty() {
            PathBuf::from(".")
        } else {
            joined(Path::new(""), names)
        };
        let beneath = ResolveFlags::BENEATH | ResolveFlags::NO_MAGICLINKS;
        match openat2(self.folder.fd(), &path, flags, Mode::empty(), beneath) {
            Ok(opened) => Ok(opened),
            // It leaves the root, or has an absolute link that may lead back into it (XDEV), or a loop
            // (LOOP); a folder on the way was moved meanwhile (AGAIN); there is no such call (NOSYS), or
            // a container forbids it (PERM).
            Err(Errno::XDEV | Errno::LOOP | Errno::AGAIN | Errno::NOSYS | Errno::PERM) => {
                self.open_real(&self.real_names(names)?, flags)
            }
            Err(error) => Err(io::Error::from(error).into()),
        }
    }

    /// Opens a real path name by name, so a link swapped in since then is not followed.
    fn open_real(&self, names: &[OsString], flags: OFlags) -> Result<OwnedFd, ResolveError> {
        let nofollow = |folder: &Folder, name: &OsStr, flags| {
            openat(folder.fd(), name, flags | OFlags::NOFOLLOW, Mode::empty())
                .map_err(io::Error::from)
        };
        let Some((last, on_the_way)) = names.split_last() else {
            return Ok(nofollow(&self.folder, OsStr::new("."), flags)?);
        };
        let mut folder: Option<Folder> = None;
        for name in on_the_way {
            let next = nofollow(folder.as_ref().unwrap_or(&self.folder), name, FOLDER_FLAGS)?;
            folder = Some(Folder::new(next));
        }
        Ok(nofollow(
            folder.as_ref().unwrap_or(&self.folder),
            last,
            flags,
        )?)
    }
}
