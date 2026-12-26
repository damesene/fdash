//! Calls that name an item by its open folder, which only the native interface of Windows has.

use std::ffi::OsStr;
use std::io;
use std::os::windows::ffi::OsStrExt as _;
use std::os::windows::io::{
    AsHandle as _, AsRawHandle, BorrowedHandle, FromRawHandle as _, OwnedHandle,
};
use std::ptr;

use windows_sys::Wdk::Foundation::OBJECT_ATTRIBUTES;
use windows_sys::Wdk::Storage::FileSystem::{
    FILE_CREATE, FILE_OPEN, FILE_OPEN_FOR_BACKUP_INTENT, FILE_OPEN_REPARSE_POINT,
    FILE_RENAME_INFORMATION, FILE_RENAME_POSIX_SEMANTICS, FILE_RENAME_REPLACE_IF_EXISTS,
    FILE_STAT_INFORMATION, FILE_SYNCHRONOUS_IO_NONALERT, FileRenameInformation,
    FileRenameInformationEx, FileStatInformation, NtCreateFile, NtQueryInformationByName,
    NtSetInformationFile,
};
use windows_sys::Win32::Foundation::{
    NTSTATUS, OBJ_CASE_INSENSITIVE, RtlNtStatusToDosError, STATUS_INVALID_INFO_CLASS,
    STATUS_INVALID_PARAMETER, STATUS_NOT_SUPPORTED, UNICODE_STRING,
};
use windows_sys::Win32::Storage::FileSystem::{
    FILE_ATTRIBUTE_NORMAL, FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE, SYNCHRONIZE,
};
use windows_sys::Win32::System::IO::IO_STATUS_BLOCK;

/// What an item is opened for: `FILE_READ_ATTRIBUTES`, ...
pub(super) type Access = u32;

#[derive(Debug, Clone, Copy)]
pub(super) enum Disposition {
    Open,
    /// It must not exist.
    Create,
}

/// How an item is opened.
#[derive(Debug, Clone, Copy)]
pub(super) struct Opening {
    pub(super) access: Access,
    /// What others may open it for meanwhile: `FILE_SHARE_READ`, ...
    pub(super) share: u32,
    pub(super) disposition: Disposition,
    /// Further `FILE_*` options of `NtCreateFile`.
    pub(super) options: u32,
}

/// Opens the item `name` in `folder`, or the folder itself for an empty name, and lets everybody else open
/// it too. A link is opened itself.
pub(super) fn open_at(
    folder: &OwnedHandle,
    name: &OsStr,
    access: Access,
    disposition: Disposition,
    options: u32,
) -> io::Result<OwnedHandle> {
    let opening = Opening {
        access,
        share: FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
        disposition,
        options,
    };
    open_with(folder.as_handle(), name, &opening)
}

/// Opens the item `name` in `folder`; also the stream `:name` of an open file.
pub(super) fn open_with(
    folder: BorrowedHandle<'_>,
    name: &OsStr,
    opening: &Opening,
) -> io::Result<OwnedHandle> {
    let mut handle = ptr::null_mut();
    let mut status_block = IO_STATUS_BLOCK::default();
    checked(by_name(folder, name, |attributes| {
        // SAFETY: every pointer is to a value that lives until the call returns; the folder is open.
        unsafe {
            NtCreateFile(
                &raw mut handle,
                opening.access | SYNCHRONIZE,
                attributes,
                &raw mut status_block,
                ptr::null(),
                FILE_ATTRIBUTE_NORMAL,
                opening.share,
                match opening.disposition {
                    Disposition::Open => FILE_OPEN,
                    Disposition::Create => FILE_CREATE,
                },
                opening.options
                    | FILE_OPEN_REPARSE_POINT
                    | FILE_OPEN_FOR_BACKUP_INTENT
                    | FILE_SYNCHRONOUS_IO_NONALERT,
                ptr::null(),
                0,
            )
        }
    })?)?;
    // SAFETY: the call succeeded, so it made the handle, and nothing else owns it.
    Ok(unsafe { OwnedHandle::from_raw_handle(handle) })
}

/// What the filesystem tells about the item `name` in `folder` without opening it: as exact as of an
/// open item, unlike the record in the folder, which NTFS updates late.
pub(super) fn query_by_name(
    folder: &OwnedHandle,
    name: &OsStr,
) -> io::Result<Result<FILE_STAT_INFORMATION, NTSTATUS>> {
    let mut found = FILE_STAT_INFORMATION::default();
    let size = u32::try_from(size_of_val(&found)).map_err(io::Error::other)?;
    let mut status_block = IO_STATUS_BLOCK::default();
    let status = by_name(folder.as_handle(), name, |attributes| {
        // SAFETY: every pointer is to a value that lives until the call returns, the size is that of
        // `found`, whose type belongs to the class; the folder is open.
        unsafe {
            NtQueryInformationByName(
                attributes,
                &raw mut status_block,
                (&raw mut found).cast(),
                size,
                FileStatInformation,
            )
        }
    })?;
    Ok(if status >= 0 { Ok(found) } else { Err(status) })
}

/// Makes a call that takes the item `name` in `folder`, or the folder itself for an empty name.
fn by_name(
    folder: BorrowedHandle<'_>,
    name: &OsStr,
    call: impl FnOnce(*const OBJECT_ATTRIBUTES) -> NTSTATUS,
) -> io::Result<NTSTATUS> {
    let mut name: Vec<u16> = name.encode_wide().collect();
    let bytes = u16::try_from(name.len() * size_of::<u16>())
        .map_err(|_| io::Error::from(io::ErrorKind::InvalidFilename))?;
    let object_name = UNICODE_STRING {
        Length: bytes,
        MaximumLength: bytes,
        Buffer: name.as_mut_ptr(),
    };
    let attributes = OBJECT_ATTRIBUTES {
        Length: u32::try_from(size_of::<OBJECT_ATTRIBUTES>()).map_err(io::Error::other)?,
        RootDirectory: folder.as_raw_handle(),
        ObjectName: &raw const object_name,
        Attributes: OBJ_CASE_INSENSITIVE,
        SecurityDescriptor: ptr::null(),
        SecurityQualityOfService: ptr::null(),
    };
    Ok(call(&raw const attributes))
}

/// Which of the two requests to rename a filesystem answered.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum RenameRequest {
    /// A replaced file goes at once, also when it is open.
    Posix,
    /// The older one, which replaces no open file: FAT and some network shares know only that.
    Plain,
}

/// Renames the open `item` to `name` in `folder`.
pub(super) fn rename_to(
    item: &impl AsRawHandle,
    folder: BorrowedHandle<'_>,
    name: &OsStr,
    replace: bool,
) -> io::Result<()> {
    rename_by(item, folder, name, replace)?.1
}

/// [`rename_to`], which also tells how the filesystem took it.
pub(super) fn rename_by(
    item: &impl AsRawHandle,
    folder: BorrowedHandle<'_>,
    name: &OsStr,
    replace: bool,
) -> io::Result<(RenameRequest, io::Result<()>)> {
    let flags = if replace {
        FILE_RENAME_REPLACE_IF_EXISTS
    } else {
        0
    };
    let posix = flags | FILE_RENAME_POSIX_SEMANTICS;
    Ok(
        match set_name(item, folder, name, posix, FileRenameInformationEx)? {
            STATUS_INVALID_PARAMETER | STATUS_NOT_SUPPORTED | STATUS_INVALID_INFO_CLASS => {
                let status = set_name(item, folder, name, flags, FileRenameInformation)?;
                (RenameRequest::Plain, checked(status))
            }
            status => (RenameRequest::Posix, checked(status)),
        },
    )
}

fn set_name(
    item: &impl AsRawHandle,
    folder: BorrowedHandle<'_>,
    name: &OsStr,
    flags: u32,
    class: i32,
) -> io::Result<NTSTATUS> {
    let name: Vec<u16> = name.encode_wide().collect();
    let name_bytes = size_of_val(name.as_slice());
    let at_name = std::mem::offset_of!(FILE_RENAME_INFORMATION, FileName);
    let size = (at_name + name_bytes).max(size_of::<FILE_RENAME_INFORMATION>());
    // In whole u64, which the structure's alignment needs.
    let mut buffer = vec![0_u64; size.div_ceil(size_of::<u64>())];
    let request = buffer.as_mut_ptr().cast::<FILE_RENAME_INFORMATION>();
    let name_length = u32::try_from(name_bytes).map_err(io::Error::other)?;
    // SAFETY: the buffer is aligned for the structure and holds it with the whole name behind it.
    unsafe {
        (&raw mut (*request).Anonymous.Flags).write(flags);
        (&raw mut (*request).RootDirectory).write(folder.as_raw_handle());
        (&raw mut (*request).FileNameLength).write(name_length);
        let target = (&raw mut (*request).FileName).cast::<u16>();
        ptr::copy_nonoverlapping(name.as_ptr(), target, name.len());
    }
    let mut status_block = IO_STATUS_BLOCK::default();
    let size = u32::try_from(size).map_err(io::Error::other)?;
    // SAFETY: both handles are open, and the pointer and the size are those of the buffer above.
    Ok(unsafe {
        NtSetInformationFile(
            item.as_raw_handle(),
            &raw mut status_block,
            request.cast(),
            size,
            class,
        )
    })
}

pub(super) fn checked(status: NTSTATUS) -> io::Result<()> {
    if status >= 0 {
        return Ok(());
    }
    // SAFETY: a table lookup; any number is allowed.
    let code = unsafe { RtlNtStatusToDosError(status) };
    Err(io::Error::from_raw_os_error(code.cast_signed()))
}
