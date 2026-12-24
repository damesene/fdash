//! No counterpart: what Windows tells about an item, as libuv reads it for Node.

use std::ffi::OsStr;
use std::io;
use std::os::windows::ffi::OsStrExt as _;
use std::os::windows::io::{AsRawHandle, RawHandle};
use std::path::Path;

use windows_sys::Wdk::Storage::FileSystem::FILE_STAT_INFORMATION;
use windows_sys::Win32::Foundation::{ERROR_INVALID_PARAMETER, FILETIME};
use windows_sys::Win32::Storage::FileSystem::{
    BY_HANDLE_FILE_INFORMATION, FILE_ATTRIBUTE_DIRECTORY, FILE_ATTRIBUTE_REPARSE_POINT,
    FILE_ATTRIBUTE_TAG_INFO, FILE_BASIC_INFO, FILE_TYPE_DISK, FileAttributeTagInfo, FileBasicInfo,
    FindClose, FindFirstFileW, GetFileInformationByHandle, GetFileInformationByHandleEx,
    GetFileType, WIN32_FIND_DATAW,
};

use crate::fs::{FileTime, ItemKind, ItemLook, Stats};
use crate::process::succeeded;

const IO_REPARSE_TAG_MOUNT_POINT: u32 = 0xA000_0003;
const IO_REPARSE_TAG_SYMLINK: u32 = 0xA000_000C;
const IO_REPARSE_TAG_APPEXECLINK: u32 = 0x8000_001B;

/// Steps of 100 ns between 1601, where the times of Windows begin, and 1970.
const TICKS_TO_1970: i128 = 116_444_736_000_000_000;
const NANOS_PER_TICK: i128 = 100;

pub(in crate::fs) fn stats_of_open(item: &impl AsRawHandle) -> io::Result<Stats> {
    let handle = item.as_raw_handle();
    // SAFETY: the handle is open.
    if unsafe { GetFileType(handle) } != FILE_TYPE_DISK {
        return Ok(not_on_a_disk());
    }
    let mut found = BY_HANDLE_FILE_INFORMATION::default();
    // SAFETY: the handle is open, and the pointer is to a value of the right type.
    succeeded(unsafe { GetFileInformationByHandle(handle, &raw mut found) })?;
    let basic: FILE_BASIC_INFO = information(handle, FileBasicInfo)?;
    let tag = if found.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT == 0 {
        0
    } else {
        reparse_tag(handle)?
    };
    let kind = kind_of(found.dwFileAttributes, tag);
    Ok(Stats {
        kind,
        size: joined(found.nFileSizeHigh, found.nFileSizeLow),
        modified: time_of(basic.LastWriteTime),
        changed: time_of(basic.ChangeTime),
        created: created_at(basic.CreationTime),
        mode: 0,
        links: found.nNumberOfLinks.into(),
        device: found.dwVolumeSerialNumber.into(),
        inode: joined(found.nFileIndexHigh, found.nFileIndexLow),
    })
}

/// What a query by name answered; none for a reparse point, which only an opened handle tells for sure.
pub(super) fn look_of(found: &FILE_STAT_INFORMATION) -> Option<ItemLook> {
    let is_reparse_point = found.FileAttributes & FILE_ATTRIBUTE_REPARSE_POINT != 0;
    (!is_reparse_point).then(|| ItemLook {
        kind: kind_of(found.FileAttributes, 0),
        size: found.EndOfFile.cast_unsigned(),
        modified: time_of(found.LastWriteTime),
        mode: 0,
    })
}

/// What the folder says about an item that nobody may open (`pagefile.sys`). It has no inode here, so
/// it is never taken for another one.
pub(super) fn stats_from_folder(folder: &Path, name: &OsStr) -> io::Result<Stats> {
    let mut path: Vec<u16> = folder.join(name).as_os_str().encode_wide().collect();
    path.push(0);
    let mut found = WIN32_FIND_DATAW::default();
    // SAFETY: the path ends with 0, and the pointer is to a value of the right type.
    let search = unsafe { FindFirstFileW(path.as_ptr(), &raw mut found) };
    if search.addr() == usize::MAX {
        return Err(io::Error::last_os_error());
    }
    // SAFETY: the search was opened just now and is closed once.
    unsafe { FindClose(search) };
    let modified = time_of_parts(found.ftLastWriteTime);
    Ok(Stats {
        kind: kind_of(found.dwFileAttributes, found.dwReserved0),
        size: joined(found.nFileSizeHigh, found.nFileSizeLow),
        modified,
        changed: modified,
        created: None,
        mode: 0,
        links: 1,
        device: 0,
        inode: 0,
    })
}

/// Whether a reparse point with this tag is a link for Node. Others (a file kept in the cloud,
/// deduplicated data) are the files and folders they look like.
fn is_link(tag: u32) -> bool {
    matches!(
        tag,
        IO_REPARSE_TAG_MOUNT_POINT | IO_REPARSE_TAG_SYMLINK | IO_REPARSE_TAG_APPEXECLINK
    )
}

fn kind_of(attributes: u32, tag: u32) -> ItemKind {
    if attributes & FILE_ATTRIBUTE_REPARSE_POINT != 0 && is_link(tag) {
        ItemKind::Link
    } else if attributes & FILE_ATTRIBUTE_DIRECTORY != 0 {
        ItemKind::Folder
    } else {
        ItemKind::File
    }
}

fn reparse_tag(handle: RawHandle) -> io::Result<u32> {
    let found: io::Result<FILE_ATTRIBUTE_TAG_INFO> = information(handle, FileAttributeTagInfo);
    match found {
        Ok(found) => Ok(found.ReparseTag),
        // The filesystem has no tags, so nothing on it is a link.
        Err(error)
            if error.raw_os_error().map(i32::cast_unsigned) == Some(ERROR_INVALID_PARAMETER) =>
        {
            Ok(0)
        }
        Err(error) => Err(error),
    }
}

/// Asks for the information `class`, whose type is `T`: a structure of plain numbers.
fn information<T: Default>(handle: RawHandle, class: i32) -> io::Result<T> {
    let mut found = T::default();
    let size = u32::try_from(size_of::<T>()).map_err(io::Error::other)?;
    // SAFETY: the handle is open; the pointer and the size are those of `found`, whose type both
    // callers in this file take from the class, and any bits are valid in it.
    succeeded(unsafe {
        GetFileInformationByHandleEx(handle, class, (&raw mut found).cast(), size)
    })?;
    Ok(found)
}

fn not_on_a_disk() -> Stats {
    Stats {
        kind: ItemKind::Other,
        size: 0,
        modified: FileTime::from_ms(0),
        changed: FileTime::from_ms(0),
        created: None,
        mode: 0,
        links: 1,
        device: 0,
        inode: 0,
    }
}

fn joined(high: u32, low: u32) -> u64 {
    u64::from(high) << 32 | u64::from(low)
}

fn time_of(ticks: i64) -> FileTime {
    FileTime::from_nanos((i128::from(ticks) - TICKS_TO_1970) * NANOS_PER_TICK)
}

fn time_of_parts(time: FILETIME) -> FileTime {
    time_of(joined(time.dwHighDateTime, time.dwLowDateTime).cast_signed())
}

/// A filesystem that keeps no creation time says 0.
fn created_at(ticks: i64) -> Option<FileTime> {
    (ticks != 0).then(|| time_of(ticks))
}
