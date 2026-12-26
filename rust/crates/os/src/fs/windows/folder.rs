//! An open folder on Windows, and the calls on its items.

use std::ffi::{OsStr, OsString};
use std::io;
use std::ops::ControlFlow;
use std::os::windows::ffi::OsStrExt as _;
use std::os::windows::io::{
    AsHandle as _, AsRawHandle, BorrowedHandle, IntoRawHandle as _, OwnedHandle,
};
use std::path::{Path, PathBuf};
use std::ptr;

use windows_sys::Wdk::Storage::FileSystem::{FILE_DIRECTORY_FILE, FILE_NON_DIRECTORY_FILE};
use windows_sys::Win32::Foundation::{
    CloseHandle, ERROR_ACCESS_DENIED, ERROR_INVALID_FUNCTION, ERROR_INVALID_PARAMETER,
    ERROR_NOT_SUPPORTED, ERROR_SHARING_VIOLATION, STATUS_INVALID_DEVICE_REQUEST,
    STATUS_INVALID_INFO_CLASS, STATUS_INVALID_PARAMETER, STATUS_NOT_SUPPORTED,
};
use windows_sys::Win32::Storage::FileSystem::{
    DELETE, FILE_ATTRIBUTE_NORMAL, FILE_BASIC_INFO, FILE_DISPOSITION_FLAG_DELETE,
    FILE_DISPOSITION_FLAG_IGNORE_READONLY_ATTRIBUTE, FILE_DISPOSITION_FLAG_POSIX_SEMANTICS,
    FILE_DISPOSITION_INFO, FILE_DISPOSITION_INFO_EX, FILE_GENERIC_READ, FILE_GENERIC_WRITE,
    FILE_INFO_BY_HANDLE_CLASS, FILE_LIST_DIRECTORY, FILE_READ_ATTRIBUTES, FILE_WRITE_ATTRIBUTES,
    FileBasicInfo, FileDispositionInfo, FileDispositionInfoEx, GetDiskFreeSpaceExW,
    SetFileInformationByHandle,
};

use super::listing;
use super::native::{Disposition, open_at, query_by_name, rename_to};
use super::root::{final_path, not_a_folder, open_folder};
use super::stats::{look_of, stats_from_folder, stats_of_open};
use crate::fs::{File, ItemKind, ItemLook, Stats};
use crate::process::succeeded;

/// An open folder. Its items are reached by their names, and links among them are never followed.
#[derive(Debug)]
pub struct Folder(OwnedHandle);

impl Folder {
    pub(super) fn new(folder: OwnedHandle) -> Self {
        Self(folder)
    }

    pub(super) fn handle(&self) -> BorrowedHandle<'_> {
        self.0.as_handle()
    }

    /// About the folder itself.
    pub fn stats(&self) -> io::Result<Stats> {
        stats_of_open(&self.0)
    }

    /// About the item `name`, also when it is a link.
    pub fn stats_of(&self, name: &OsStr) -> io::Result<Stats> {
        match self.open(name, FILE_READ_ATTRIBUTES, 0) {
            Ok(item) => stats_of_open(&item),
            // Files that only the system itself opens (`pagefile.sys`).
            Err(error) if has_code(&error, &[ERROR_ACCESS_DENIED, ERROR_SHARING_VIOLATION]) => {
                stats_from_folder(&final_path(&self.0)?, name).map_err(|_| error)
            }
            Err(error) => Err(error),
        }
    }

    /// The same without opening the item. None when only [`Folder::stats_of`] can tell; an error when
    /// this filesystem answers no such question about any item.
    pub(in crate::fs) fn look_by_name(&self, name: &OsStr) -> io::Result<Option<ItemLook>> {
        match query_by_name(&self.0, name)? {
            Ok(found) => Ok(look_of(&found)),
            Err(
                STATUS_NOT_SUPPORTED
                | STATUS_INVALID_INFO_CLASS
                | STATUS_INVALID_PARAMETER
                | STATUS_INVALID_DEVICE_REQUEST,
            ) => Err(io::Error::from(io::ErrorKind::Unsupported)),
            Err(_) => Ok(None),
        }
    }

    /// The folder `name`; a link is none.
    pub fn folder(&self, name: &OsStr) -> io::Result<Self> {
        let folder = self.open(name, FILE_READ_ATTRIBUTES, FILE_DIRECTORY_FILE)?;
        if stats_of_open(&folder)?.kind != ItemKind::Folder {
            return Err(not_a_folder());
        }
        Ok(Self(folder))
    }

    /// Tells the names of the items one by one until `each` breaks.
    pub fn for_each_name(&self, mut each: impl FnMut(&OsStr) -> ControlFlow<()>) -> io::Result<()> {
        let access = FILE_LIST_DIRECTORY | FILE_READ_ATTRIBUTES;
        let listed = self.open(OsStr::new(""), access, FILE_DIRECTORY_FILE)?;
        listing::for_each_name(&listed, |name| each(&name))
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
        let access = FILE_GENERIC_WRITE | FILE_READ_ATTRIBUTES;
        let file = open_at(
            &self.0,
            name,
            access,
            Disposition::Create,
            FILE_NON_DIRECTORY_FILE,
        )?;
        Ok(File::new(file.into()))
    }

    /// Opens the file `name` to ask for its content to be written to the disk.
    pub fn file_to_sync(&self, name: &OsStr) -> io::Result<File> {
        let access = FILE_GENERIC_READ | FILE_GENERIC_WRITE;
        let file = self.open(name, access, FILE_NON_DIRECTORY_FILE)?;
        Ok(File::new(file.into()))
    }

    pub fn make_folder(&self, name: &OsStr) -> io::Result<()> {
        let access = FILE_READ_ATTRIBUTES;
        open_at(
            &self.0,
            name,
            access,
            Disposition::Create,
            FILE_DIRECTORY_FILE,
        )
        .map(drop)
    }

    /// Makes a link with the text `target`, seen from this folder.
    pub fn make_link(&self, name: &OsStr, target: &OsStr) -> io::Result<()> {
        let folder = final_path(&self.0)?;
        // Windows tells links to folders apart, so it matters what the target is now.
        if open_folder(&folder.join(target)).is_ok() {
            std::os::windows::fs::symlink_dir(target, folder.join(name))
        } else {
            std::os::windows::fs::symlink_file(target, folder.join(name))
        }
    }

    /// Renames the item `name`. Without `replace` an existing target fails.
    pub fn rename(
        &self,
        name: &OsStr,
        to: &Self,
        new_name: &OsStr,
        replace: bool,
    ) -> io::Result<()> {
        let item = self.open(name, DELETE | FILE_READ_ATTRIBUTES, 0)?;
        rename_to(&item, to.handle(), new_name, replace)
    }

    /// Removes a file or a link, also a read-only one.
    pub fn remove_file(&self, name: &OsStr) -> io::Result<()> {
        self.remove(name, 0)
    }

    /// Removes an empty folder.
    pub fn remove_folder(&self, name: &OsStr) -> io::Result<()> {
        self.remove(name, FILE_DIRECTORY_FILE)
    }

    /// Windows cannot be asked to write the entries of a folder to the disk.
    pub fn sync(&self) -> io::Result<()> {
        Ok(())
    }

    /// Where the folder is now.
    pub fn real_path(&self) -> io::Result<PathBuf> {
        final_path(&self.0)
    }

    /// Bytes free for this user on the disk of the folder.
    pub fn free_space(&self) -> io::Result<u64> {
        let mut path: Vec<u16> = final_path(&self.0)?.as_os_str().encode_wide().collect();
        path.push(0);
        let mut free = 0;
        // SAFETY: the path ends with 0; the numbers that are not wanted may be null.
        succeeded(unsafe {
            GetDiskFreeSpaceExW(
                path.as_ptr(),
                &raw mut free,
                ptr::null_mut(),
                ptr::null_mut(),
            )
        })?;
        Ok(free)
    }

    /// The folder itself and then every folder above it, as far as they can be read.
    pub fn lineage(&self) -> io::Result<Vec<Stats>> {
        let path = final_path(&self.0)?;
        let above = path.ancestors().skip(1).filter_map(stats_at);
        Ok(std::iter::once(self.stats()?).chain(above).collect())
    }

    fn open(&self, name: &OsStr, access: u32, options: u32) -> io::Result<OwnedHandle> {
        open_at(&self.0, name, access, Disposition::Open, options)
    }

    fn remove(&self, name: &OsStr, options: u32) -> io::Result<()> {
        let item = self.open(name, DELETE, options)?;
        match remove_open(&item) {
            Err(error)
                if has_code(
                    &error,
                    &[
                        ERROR_INVALID_PARAMETER,
                        ERROR_INVALID_FUNCTION,
                        ERROR_NOT_SUPPORTED,
                    ],
                ) => {}
            removed => return removed,
        }
        drop(item);
        // The filesystem (FAT, a network share) knows only the older request, which refuses an item
        // that is read-only.
        let access = DELETE | FILE_READ_ATTRIBUTES | FILE_WRITE_ATTRIBUTES;
        let item = self.open(name, access, options)?;
        let writable = FILE_BASIC_INFO {
            FileAttributes: FILE_ATTRIBUTE_NORMAL,
            ..FILE_BASIC_INFO::default()
        };
        set_information(&item, FileBasicInfo, &writable)?;
        let removal = FILE_DISPOSITION_INFO { DeleteFile: 1 };
        set_information(&item, FileDispositionInfo, &removal)
    }
}

/// Removes the open item, a file also when it is read-only. The name is free at once, also while a program
/// has the file open. FAT and network shares do not know the request.
pub(super) fn remove_open(item: &impl AsRawHandle) -> io::Result<()> {
    let removal = FILE_DISPOSITION_INFO_EX {
        Flags: FILE_DISPOSITION_FLAG_DELETE
            | FILE_DISPOSITION_FLAG_POSIX_SEMANTICS
            | FILE_DISPOSITION_FLAG_IGNORE_READONLY_ATTRIBUTE,
    };
    set_information(item, FileDispositionInfoEx, &removal)
}

fn stats_at(path: &Path) -> Option<Stats> {
    Some(open_folder(path).ok()?.1)
}

/// Sets the information `class`, whose type is that of `value`.
pub(super) fn set_information<T>(
    item: &impl AsRawHandle,
    class: FILE_INFO_BY_HANDLE_CLASS,
    value: &T,
) -> io::Result<()> {
    let size = u32::try_from(size_of::<T>()).map_err(io::Error::other)?;
    // SAFETY: the handle is open; the pointer and the size are those of `value`.
    succeeded(unsafe {
        SetFileInformationByHandle(
            item.as_raw_handle(),
            class,
            ptr::from_ref(value).cast(),
            size,
        )
    })
}

pub(super) fn has_code(error: &io::Error, codes: &[u32]) -> bool {
    let code = error.raw_os_error().map(i32::cast_unsigned);
    code.is_some_and(|code| codes.contains(&code))
}

/// Closes and tells an error, which dropping the file would not.
pub(in crate::fs) fn close(file: std::fs::File) -> io::Result<()> {
    let handle = file.into_raw_handle();
    // SAFETY: the file owned the handle and gave it up just now, so it is closed once.
    succeeded(unsafe { CloseHandle(handle) })
}
