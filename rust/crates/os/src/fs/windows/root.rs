//! Counterpart of `packages/adapters-node/src/vfs/local-path-resolver.ts` on Windows.

use std::ffi::OsString;
use std::fs::OpenOptions;
use std::io;
use std::os::windows::ffi::OsStringExt as _;
use std::os::windows::fs::OpenOptionsExt as _;
use std::os::windows::io::{AsRawHandle, OwnedHandle};
use std::path::{Path, PathBuf};

use windows_sys::Win32::Foundation::ERROR_DIRECTORY;
use windows_sys::Win32::Storage::FileSystem::{
    FILE_FLAG_BACKUP_SEMANTICS, FILE_GENERIC_READ, FILE_READ_ATTRIBUTES, GetFinalPathNameByHandleW,
};

use super::Folder;
use super::stats::stats_of_open;
use crate::fs::link_walk::{joined, names_below, real_names};
use crate::fs::{File, ItemKind, ResolveError, Stats};

/// The folder of a root, opened for one call: a kept handle would block removing its disk, and go on
/// using the old one after another was mounted there.
#[derive(Debug)]
pub struct Root {
    path: PathBuf,
    /// Where the folder really is.
    real: PathBuf,
    device: u64,
}

impl Root {
    pub fn open(path: &Path) -> io::Result<Self> {
        let (folder, stats) = open_folder(path)?;
        Ok(Self {
            path: path.to_path_buf(),
            real: final_path(&folder)?,
            device: stats.device,
        })
    }

    /// The number of the disk that the folder is on.
    pub fn device(&self) -> io::Result<u64> {
        Ok(self.device)
    }

    /// The folder that `names` lead to, through links that stay in the root.
    pub fn folder(&self, names: &[OsString]) -> Result<Folder, ResolveError> {
        let folder = self.open_below(names, FILE_READ_ATTRIBUTES)?;
        if stats_of_open(&folder)?.kind != ItemKind::Folder {
            return Err(not_a_folder().into());
        }
        Ok(Folder::new(folder.into()))
    }

    /// Opens a file to read, like [`Self::folder`]. A folder opens too: the caller looks at what it is.
    pub fn file(&self, names: &[OsString]) -> Result<File, ResolveError> {
        Ok(File::new(self.open_below(names, FILE_GENERIC_READ)?))
    }

    /// The names that lead to the same item without links.
    pub fn real_names(&self, names: &[OsString]) -> Result<Vec<OsString>, ResolveError> {
        real_names(&self.path, names)
    }

    /// Opens an item and then looks where it is: what counts is the opened one, not its path.
    fn open_below(&self, names: &[OsString], access: u32) -> Result<std::fs::File, ResolveError> {
        match open(&joined(&self.real, names), access) {
            Ok(opened) if names_below(&final_path(&opened)?, &self.real).is_some() => Ok(opened),
            Ok(_) => Err(ResolveError::Outside),
            // A path that leads out of the root must not tell what exists there.
            Err(error) => match self.real_names(names) {
                Err(ResolveError::Outside) => Err(ResolveError::Outside),
                Ok(_) | Err(ResolveError::Io(_)) => Err(error.into()),
            },
        }
    }
}

pub(super) fn open_folder(path: &Path) -> io::Result<(std::fs::File, Stats)> {
    let folder = open(path, FILE_READ_ATTRIBUTES)?;
    let stats = stats_of_open(&folder)?;
    if stats.kind != ItemKind::Folder {
        return Err(not_a_folder());
    }
    Ok((folder, stats))
}

#[expect(
    clippy::disallowed_methods,
    reason = "this crate makes the system calls"
)]
fn open(path: &Path, access: u32) -> io::Result<std::fs::File> {
    OpenOptions::new()
        .access_mode(access)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS)
        .open(path)
}

pub(super) fn not_a_folder() -> io::Error {
    io::Error::from_raw_os_error(ERROR_DIRECTORY.cast_signed())
}

/// The path of an open item without links, with the prefix `\\?\`.
pub(super) fn final_path(item: &impl AsRawHandle) -> io::Result<PathBuf> {
    let mut path = vec![0_u16; 512];
    loop {
        let size = u32::try_from(path.len()).map_err(io::Error::other)?;
        // SAFETY: the handle is open; the pointer and the size are those of the buffer.
        let length =
            unsafe { GetFinalPathNameByHandleW(item.as_raw_handle(), path.as_mut_ptr(), size, 0) };
        let length = usize::try_from(length).map_err(io::Error::other)?;
        if length == 0 {
            return Err(io::Error::last_os_error());
        }
        if let Some(path) = path.get(..length) {
            return Ok(OsString::from_wide(path).into());
        }
        // Too small: the length says how much it needs.
        path.resize(length + 1, 0);
    }
}

impl From<std::fs::File> for Folder {
    fn from(folder: std::fs::File) -> Self {
        Self::new(OwnedHandle::from(folder))
    }
}
