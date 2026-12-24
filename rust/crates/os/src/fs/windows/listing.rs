//! No counterpart: the names in an open folder.

use std::ffi::OsString;
use std::io;
use std::mem::offset_of;
use std::ops::ControlFlow;
use std::os::windows::ffi::OsStringExt as _;
use std::os::windows::io::{AsRawHandle as _, OwnedHandle};

use windows_sys::Win32::Foundation::{ERROR_FILE_NOT_FOUND, ERROR_NO_MORE_FILES};
use windows_sys::Win32::Storage::FileSystem::{
    FILE_FULL_DIR_INFO, FileFullDirectoryInfo, GetFileInformationByHandleEx,
};

use crate::process::succeeded;

const BUFFER_BYTES: usize = 64 * 1024;

/// Tells the names one by one until `each` breaks. `folder` is opened to be listed.
pub(super) fn for_each_name(
    folder: &OwnedHandle,
    mut each: impl FnMut(OsString) -> ControlFlow<()>,
) -> io::Result<()> {
    // Of u64, which the alignment of the records needs.
    let mut buffer = vec![0_u64; BUFFER_BYTES / size_of::<u64>()];
    let size = u32::try_from(BUFFER_BYTES).map_err(io::Error::other)?;
    loop {
        // SAFETY: the folder is open; the pointer and the size are those of the buffer.
        let filled = succeeded(unsafe {
            GetFileInformationByHandleEx(
                folder.as_raw_handle(),
                FileFullDirectoryInfo,
                buffer.as_mut_ptr().cast(),
                size,
            )
        });
        if let Err(error) = filled {
            let code = error.raw_os_error().map(i32::cast_unsigned);
            return match code {
                Some(ERROR_NO_MORE_FILES | ERROR_FILE_NOT_FOUND) => Ok(()),
                _ => Err(error),
            };
        }
        // The records hold numbers and UTF-16, so the buffer is read as bytes at the offsets of their
        // fields, each checked against its end.
        let bytes: Vec<u8> = buffer.iter().flat_map(|word| word.to_ne_bytes()).collect();
        let mut at = 0;
        while let Some(record) = bytes.get(at..) {
            let Some(name) = name_of(record) else {
                return Err(io::Error::from(io::ErrorKind::InvalidData));
            };
            if name != "." && name != ".." && each(name).is_break() {
                return Ok(());
            }
            match number_at(record, offset_of!(FILE_FULL_DIR_INFO, NextEntryOffset)) {
                None | Some(0) => break,
                Some(next) => at += next,
            }
        }
    }
}

fn name_of(record: &[u8]) -> Option<OsString> {
    let length = number_at(record, offset_of!(FILE_FULL_DIR_INFO, FileNameLength))?;
    let start = offset_of!(FILE_FULL_DIR_INFO, FileName);
    let (units, _) = record.get(start..start + length)?.as_chunks::<2>();
    let units: Vec<u16> = units.iter().map(|unit| u16::from_ne_bytes(*unit)).collect();
    Some(OsString::from_wide(&units))
}

fn number_at(record: &[u8], offset: usize) -> Option<usize> {
    let bytes = record.get(offset..)?.first_chunk::<4>()?;
    usize::try_from(u32::from_ne_bytes(*bytes)).ok()
}
