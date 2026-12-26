//! The new version of a file, made beside it before it takes its place, on Windows.

use std::ffi::OsStr;
use std::io;
use std::os::windows::io::{AsRawHandle as _, BorrowedHandle};

use windows_sys::Wdk::Storage::FileSystem::FILE_NON_DIRECTORY_FILE;
use windows_sys::Win32::Storage::FileSystem::{
    DELETE, FILE_ATTRIBUTE_ARCHIVE, FILE_ATTRIBUTE_HIDDEN,
    FILE_ATTRIBUTE_NOT_CONTENT_INDEXED, FILE_ATTRIBUTE_SYSTEM, FILE_BASIC_INFO, FILE_GENERIC_READ,
    FILE_GENERIC_WRITE, FILE_SHARE_DELETE, FILE_SHARE_READ, FileBasicInfo, READ_CONTROL, WRITE_DAC,
    WRITE_OWNER,
};

use super::Folder;
use super::extras::{copy_extended_attributes, copy_streams};
use super::folder::{remove_open, set_information};
use super::held_file::HeldFile;
use super::native::{Disposition, Opening, open_with, rename_to};
use super::security::{take_access_list, take_owner};
use super::stats::information;
use crate::fs::{File, FileTime, NotCarried};

/// What of the attributes is about the file and not about how the disk keeps it.
const CARRIED: u32 =
    FILE_ATTRIBUTE_HIDDEN | FILE_ATTRIBUTE_SYSTEM | FILE_ATTRIBUTE_NOT_CONTENT_INDEXED;

/// A new file that allows what the old one does before it has any content.
#[derive(Debug)]
pub struct NewVersion {
    file: File,
    lost: Vec<NotCarried>,
}

impl Folder {
    /// Makes the file `name`, which must not exist, to become the new version of `old`.
    pub fn new_version(&self, name: &OsStr, old: &HeldFile) -> io::Result<NewVersion> {
        let content = FILE_GENERIC_READ | FILE_GENERIC_WRITE;
        let opening = Opening {
            access: content | DELETE | READ_CONTROL | WRITE_DAC | WRITE_OWNER,
            share: FILE_SHARE_READ | FILE_SHARE_DELETE,
            disposition: Disposition::Create,
            options: FILE_NON_DIRECTORY_FILE,
        };
        let file = open_with(self.handle(), name, &opening)?;
        let mut new = NewVersion {
            file: File::new(file.into()),
            lost: Vec::new(),
        };
        match new.take_security(old) {
            Ok(()) => Ok(new),
            Err(error) => {
                // The first error tells more; an empty file with the name of a job is removed later.
                let _ = new.remove(self, name);
                Err(error)
            }
        }
    }
}

impl NewVersion {
    fn take_security(&mut self, old: &HeldFile) -> io::Result<()> {
        if !take_owner(old.handle(), self.handle())? {
            self.lost.push(NotCarried::Owner);
        }
        if !take_access_list(old.handle(), self.handle())? {
            self.lost.push(NotCarried::Permissions);
        }
        Ok(())
    }

    fn handle(&self) -> BorrowedHandle<'_> {
        self.file.handle()
    }

    pub fn write(&mut self, bytes: &[u8]) -> io::Result<()> {
        self.file.write(bytes)
    }

    pub fn read_at(&self, buffer: &mut [u8], position: u64) -> io::Result<usize> {
        self.file.read_at(buffer, position)
    }

    /// Takes over everything besides the content from `old`, and gets its new time. Whom it belongs to and
    /// who may open it was taken over when it was made.
    pub fn take_over(&mut self, old: &HeldFile, modified: FileTime) -> io::Result<Vec<NotCarried>> {
        if !copy_streams(old.handle(), self.handle())? {
            self.lost.push(NotCarried::Streams);
        }
        if !copy_extended_attributes(old.handle(), self.handle())? {
            self.lost.push(NotCarried::ExtendedAttributes);
        }
        self.file.set_modified(modified)?;
        // Last: a system file cannot be written to in every way, and a stream changes the times.
        if !self.take_attributes(old)? {
            self.lost.push(NotCarried::Attributes);
        }
        Ok(self.lost.clone())
    }

    /// Hidden, system and the like, and the creation time.
    fn take_attributes(&self, old: &HeldFile) -> io::Result<bool> {
        let old = old.basic()?;
        // The content changed, which a backup sees by the archive attribute.
        let attributes = old.FileAttributes & CARRIED | FILE_ATTRIBUTE_ARCHIVE;
        let wanted = FILE_BASIC_INFO {
            CreationTime: old.CreationTime,
            FileAttributes: attributes,
            ..FILE_BASIC_INFO::default()
        };
        set_information(&self.handle(), FileBasicInfo, &wanted)?;
        let now: FILE_BASIC_INFO = information(self.handle().as_raw_handle(), FileBasicInfo)?;
        // FAT keeps the creation time in steps of 10 ms.
        let is_near = now.CreationTime.abs_diff(old.CreationTime) < 100_000;
        Ok(is_near && now.FileAttributes & CARRIED == old.FileAttributes & CARRIED)
    }

    pub fn sync(&self) -> io::Result<()> {
        self.file.sync()
    }

    /// Asks the system to forget what it holds of the content. Windows has no such request.
    #[expect(clippy::unused_self, reason = "as on Linux")]
    pub fn forget_cached(&self) {}

    /// Renames it over the file `old_name` in the same folder.
    pub fn replace(&self, folder: &Folder, _name: &OsStr, old_name: &OsStr) -> io::Result<()> {
        rename_to(&self.handle(), folder.handle(), old_name, true)
    }

    /// Removes it again.
    pub fn remove(self, folder: &Folder, name: &OsStr) -> io::Result<()> {
        // By its handle, because the access list of the old file may not let this user delete it.
        match remove_open(&self.handle()) {
            Ok(()) => Ok(()),
            Err(_) => {
                drop(self);
                folder.remove_file(name)
            }
        }
    }
}
