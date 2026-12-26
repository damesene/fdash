//! A file that is about to be replaced, held so that nobody changes it meanwhile, on Windows.

use std::ffi::{OsStr, OsString};
use std::io;
use std::os::windows::ffi::OsStringExt as _;
use std::os::windows::io::{AsRawHandle as _, BorrowedHandle};

use windows_sys::Wdk::Storage::FileSystem::FILE_NON_DIRECTORY_FILE;
use windows_sys::Win32::Foundation::{
    ERROR_ACCESS_DENIED, ERROR_INVALID_FUNCTION, ERROR_INVALID_PARAMETER, ERROR_NOT_SUPPORTED,
    ERROR_SHARING_VIOLATION,
};
use windows_sys::Win32::Storage::FileSystem::{
    FILE_ATTRIBUTE_ENCRYPTED, FILE_ATTRIBUTE_OFFLINE, FILE_ATTRIBUTE_READONLY,
    FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS, FILE_ATTRIBUTE_RECALL_ON_OPEN,
    FILE_ATTRIBUTE_REPARSE_POINT, FILE_BASIC_INFO, FILE_GENERIC_READ, FILE_NAME_NORMALIZED,
    FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE, FILE_WRITE_DATA, FileBasicInfo,
    GetFinalPathNameByHandleW, LOCKFILE_EXCLUSIVE_LOCK, LOCKFILE_FAIL_IMMEDIATELY, LockFileEx,
    VOLUME_NAME_NONE,
};
use windows_sys::Win32::System::IO::{OVERLAPPED, OVERLAPPED_0, OVERLAPPED_0_0};

use super::Folder;
use super::folder::has_code;
use super::native::{Disposition, Opening, open_with};
use super::stats::information;
use crate::fs::{File, Stats};
use crate::process::succeeded;

/// Far behind the end of any file, so the lock is in nobody's way but another job's.
const LOCKED_BYTE_HIGH: u32 = 0x7FFF_FF00;

/// Content that is kept elsewhere or by other rules than a plain file's: in the cloud, on tape, encrypted
/// for a user, compressed by the system, deduplicated.
const EXTRAORDINARY: u32 = FILE_ATTRIBUTE_REPARSE_POINT
    | FILE_ATTRIBUTE_ENCRYPTED
    | FILE_ATTRIBUTE_OFFLINE
    | FILE_ATTRIBUTE_RECALL_ON_OPEN
    | FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS;

/// An open file that no program can open to write, and that another job of fdash cannot hold too.
#[derive(Debug)]
pub struct HeldFile(File);

impl Folder {
    /// Whether this user may write to the file `name`. Replacing it needs only the folder, so it must be asked.
    /// Not of a file that is held: that one nobody can open to write.
    pub fn may_write(&self, name: &OsStr) -> io::Result<bool> {
        let opening = Opening {
            access: FILE_WRITE_DATA,
            share: FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            disposition: Disposition::Open,
            options: FILE_NON_DIRECTORY_FILE,
        };
        match open_with(self.handle(), name, &opening) {
            Ok(_) => Ok(true),
            Err(error) if has_code(&error, &[ERROR_ACCESS_DENIED]) => Ok(false),
            // Asked only after the rights: a program that lets nobody write now takes them from no one.
            Err(error) if has_code(&error, &[ERROR_SHARING_VIOLATION]) => Ok(true),
            Err(error) => Err(error),
        }
    }

    /// Opens the file `name` and holds it until the answer is dropped. A file that is open to write, or
    /// not to be shared, or held already is busy.
    pub fn hold_file(&self, name: &OsStr) -> io::Result<HeldFile> {
        let file = open_with(
            self.handle(),
            name,
            &Opening {
                access: FILE_GENERIC_READ,
                share: FILE_SHARE_READ | FILE_SHARE_DELETE,
                disposition: Disposition::Open,
                options: FILE_NON_DIRECTORY_FILE,
            },
        )?;
        let file = HeldFile(File::new(file.into()));
        file.lock()?;
        Ok(file)
    }
}

impl HeldFile {
    pub fn stats(&self) -> io::Result<Stats> {
        self.0.stats()
    }

    /// Reads from `position`; 0 bytes at the end.
    pub fn read_at(&self, buffer: &mut [u8], position: u64) -> io::Result<usize> {
        self.0.read_at(buffer, position)
    }

    /// Whether another program waits to write to it: that one is refused at once.
    pub fn is_wanted(&self) -> io::Result<bool> {
        Ok(false)
    }

    /// Whether its content can be replaced as any other's.
    pub fn is_ordinary(&self) -> io::Result<bool> {
        Ok(self.basic()?.FileAttributes & EXTRAORDINARY == 0)
    }

    /// Its name as the folder has it. It may have been opened by another case of that name or by its short
    /// form, and a rename over it would give it that one. None where the system cannot tell.
    pub fn name_in_folder(&self) -> io::Result<Option<OsString>> {
        let mut path = vec![0_u16; 512];
        loop {
            let size = u32::try_from(path.len()).map_err(io::Error::other)?;
            // SAFETY: the handle is open; the pointer and the size are those of the buffer.
            let length = unsafe {
                GetFinalPathNameByHandleW(
                    self.handle().as_raw_handle(),
                    path.as_mut_ptr(),
                    size,
                    FILE_NAME_NORMALIZED | VOLUME_NAME_NONE,
                )
            };
            let length = usize::try_from(length).map_err(io::Error::other)?;
            if length == 0 {
                return Ok(None);
            }
            if let Some(path) = path.get(..length) {
                let name = path.rsplit(|unit| *unit == u16::from(b'\\')).next();
                let name = name.filter(|name| !name.is_empty());
                return Ok(name.map(OsString::from_wide));
            }
            // The length with the 0 at the end; at least one more, so this ends also when it says something odd.
            path = vec![0; length.max(path.len() + 1)];
        }
    }

    /// Whether somebody said that it is not to be written.
    pub fn is_read_only(&self) -> io::Result<bool> {
        Ok(self.basic()?.FileAttributes & FILE_ATTRIBUTE_READONLY != 0)
    }

    pub(super) fn basic(&self) -> io::Result<FILE_BASIC_INFO> {
        information(self.handle().as_raw_handle(), FileBasicInfo)
    }

    pub(super) fn handle(&self) -> BorrowedHandle<'_> {
        self.0.handle()
    }

    fn lock(&self) -> io::Result<()> {
        let mut place = OVERLAPPED {
            Anonymous: OVERLAPPED_0 {
                Anonymous: OVERLAPPED_0_0 {
                    Offset: 0,
                    OffsetHigh: LOCKED_BYTE_HIGH,
                },
            },
            ..OVERLAPPED::default()
        };
        let flags = LOCKFILE_EXCLUSIVE_LOCK | LOCKFILE_FAIL_IMMEDIATELY;
        let handle = self.handle().as_raw_handle();
        // SAFETY: the handle is open and not made for overlapped calls, so the call has ended with the
        // structure when it returns.
        let locked = succeeded(unsafe { LockFileEx(handle, flags, 0, 1, 0, &raw mut place) });
        let unknown = [
            ERROR_INVALID_FUNCTION,
            ERROR_INVALID_PARAMETER,
            ERROR_NOT_SUPPORTED,
        ];
        match locked {
            // This filesystem has no locks. Its files still cannot be opened to write.
            Err(error) if has_code(&error, &unknown) => Ok(()),
            locked => locked,
        }
    }
}
