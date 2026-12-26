//! What NTFS keeps beside the content of a file: alternate data streams and extended attributes.

use std::ffi::{OsStr, OsString};
use std::io;
use std::os::windows::ffi::OsStringExt as _;
use std::os::windows::io::{AsRawHandle as _, BorrowedHandle};
use std::ptr;

use windows_sys::Wdk::Storage::FileSystem::{NtQueryEaFile, NtSetEaFile};
use windows_sys::Win32::Foundation::{
    ERROR_HANDLE_EOF, ERROR_INVALID_FUNCTION, ERROR_INVALID_PARAMETER, ERROR_NOT_SUPPORTED,
    STATUS_EAS_NOT_SUPPORTED, STATUS_INVALID_DEVICE_REQUEST, STATUS_NO_EAS_ON_FILE,
    STATUS_NOT_IMPLEMENTED, STATUS_NOT_SUPPORTED,
};
use windows_sys::Win32::Storage::FileSystem::{
    FILE_GENERIC_READ, FILE_GENERIC_WRITE, FILE_SHARE_DELETE, FILE_SHARE_READ, FileStreamInfo,
    GetFileInformationByHandleEx,
};
use windows_sys::Win32::System::IO::IO_STATUS_BLOCK;

use super::folder::has_code;
use super::native::{Disposition, Opening, checked, open_with};
use crate::fs::File;
use crate::process::succeeded;

const CHUNK: usize = 256 * 1024;
/// Every list of streams that is no mistake is shorter.
const LONGEST_LIST: usize = 4 * 1024 * 1024;
/// The largest set of extended attributes of a file.
const ATTRIBUTES: usize = 64 * 1024 + 8;
/// The kernel's own about the content (signatures); nobody else sets them, and they end with it.
const OF_THE_KERNEL: &[u8] = b"$KERNEL.";

/// Whether `to` has every alternate stream of `from` now.
pub(super) fn copy_streams(from: BorrowedHandle<'_>, to: BorrowedHandle<'_>) -> io::Result<bool> {
    let mut has_all = true;
    for name in streams_of(from)? {
        has_all &= copy_stream(from, to, &name)?;
    }
    Ok(has_all)
}

fn copy_stream(from: BorrowedHandle<'_>, to: BorrowedHandle<'_>, name: &OsStr) -> io::Result<bool> {
    let open = |file, access, disposition| {
        let share = FILE_SHARE_READ | FILE_SHARE_DELETE;
        let opening = Opening {
            access,
            share,
            disposition,
            options: 0,
        };
        open_with(file, name, &opening).map(|stream| File::new(stream.into()))
    };
    // A program that writes the stream now, or a filter that hides it.
    let Ok(source) = open(from, FILE_GENERIC_READ, Disposition::Open) else {
        return Ok(false);
    };
    let access = FILE_GENERIC_READ | FILE_GENERIC_WRITE;
    let mut target = open(to, access, Disposition::Create)?;
    let mut buffer = vec![0; CHUNK];
    let mut position = 0;
    loop {
        let length = source.read_at(&mut buffer, position)?;
        let (read, _) = buffer.split_at(length.min(CHUNK));
        if read.is_empty() {
            break;
        }
        target.write(read)?;
        position += u64::try_from(length).map_err(io::Error::other)?;
    }
    target.sync()?;
    Ok(target.stats()?.size >= position && is_equal(&source, &target)?)
}

fn is_equal(one: &File, other: &File) -> io::Result<bool> {
    let (mut left, mut right) = (vec![0; CHUNK], vec![0; CHUNK]);
    let mut position = 0;
    loop {
        let length = read_full(one, &mut left, position)?;
        if read_full(other, &mut right, position)? != length
            || left.get(..length) != right.get(..length)
        {
            return Ok(false);
        }
        if length < CHUNK {
            return Ok(true);
        }
        position += u64::try_from(length).map_err(io::Error::other)?;
    }
}

fn read_full(file: &File, buffer: &mut [u8], position: u64) -> io::Result<usize> {
    let mut length = 0;
    while let Some(room) = buffer.get_mut(length..).filter(|room| !room.is_empty()) {
        let at = position + u64::try_from(length).map_err(io::Error::other)?;
        let read = file.read_at(room, at)?;
        if read == 0 {
            break;
        }
        length += read;
    }
    Ok(length)
}

/// The names of the streams besides the content itself (`:Zone.Identifier:$DATA`).
fn streams_of(file: BorrowedHandle<'_>) -> io::Result<Vec<OsString>> {
    let mut buffer = vec![0_u64; 1024];
    loop {
        let size = u32::try_from(size_of_val(buffer.as_slice())).map_err(io::Error::other)?;
        // SAFETY: the handle is open; the pointer and the size are those of the buffer, which is aligned
        // for the structures the system writes into it.
        let listed = succeeded(unsafe {
            GetFileInformationByHandleEx(
                file.as_raw_handle(),
                FileStreamInfo,
                buffer.as_mut_ptr().cast(),
                size,
            )
        });
        match listed {
            Ok(()) => break,
            Err(error) if has_code(&error, &[ERROR_HANDLE_EOF]) => return Ok(Vec::new()),
            // The filesystem has no streams (FAT, some network shares).
            Err(error)
                if has_code(
                    &error,
                    &[
                        ERROR_INVALID_PARAMETER,
                        ERROR_INVALID_FUNCTION,
                        ERROR_NOT_SUPPORTED,
                    ],
                ) =>
            {
                return Ok(Vec::new());
            }
            // The list is longer than the buffer.
            Err(error)
                if error.raw_os_error() == Some(234)
                    && size_of_val(buffer.as_slice()) < LONGEST_LIST =>
            {
                buffer = vec![0; buffer.len() * 4];
            }
            Err(error) => return Err(error),
        }
    }
    let units: Vec<u16> = buffer
        .iter()
        .flat_map(|word| [*word, word >> 16, word >> 32, word >> 48])
        .map(|unit| u16::try_from(unit & 0xFFFF).unwrap_or(0))
        .collect();
    Ok(names_in(&units))
}

/// Reads `FILE_STREAM_INFO` one after the other: where the next one begins, the length of the name in
/// bytes, two sizes and the name.
fn names_in(units: &[u16]) -> Vec<OsString> {
    const NAME_AT: usize = 12;
    let number = |at: usize| -> Option<usize> {
        let (low, high) = (units.get(at)?, units.get(at + 1)?);
        Some(usize::from(*low) | usize::from(*high) << 16)
    };
    let mut names = Vec::new();
    let mut at = 0;
    while let (Some(next), Some(length)) = (number(at), number(at + 2)) {
        let start = at + NAME_AT;
        if let Some(name) = units.get(start..start + length / 2) {
            let name = OsString::from_wide(name);
            if !name.is_empty() && name != "::$DATA" {
                names.push(name);
            }
        }
        if next == 0 {
            break;
        }
        at += next / 2;
    }
    names
}

/// Whether `to` has the extended attributes of `from` now.
pub(super) fn copy_extended_attributes(
    from: BorrowedHandle<'_>,
    to: BorrowedHandle<'_>,
) -> io::Result<bool> {
    let wanted = attributes_of(from)?;
    Ok(wanted.is_empty() || (set_attributes(to, &wanted)? && attributes_of(to)? == wanted))
}

/// Whether the filesystem took them.
fn set_attributes(to: BorrowedHandle<'_>, attributes: &[Attribute]) -> io::Result<bool> {
    let mut list = in_one_list(attributes);
    let size = u32::try_from(size_of_val(list.as_slice())).map_err(io::Error::other)?;
    let mut status_block = IO_STATUS_BLOCK::default();
    // SAFETY: the handle is open; the pointer and the size are those of the list, which has the form the
    // system reads.
    let status = unsafe {
        NtSetEaFile(
            to.as_raw_handle(),
            &raw mut status_block,
            list.as_mut_ptr().cast(),
            size,
        )
    };
    Ok(status >= 0)
}

/// Flags, name and value of an extended attribute.
type Attribute = (u8, Vec<u8>, Vec<u8>);

fn attributes_of(file: BorrowedHandle<'_>) -> io::Result<Vec<Attribute>> {
    let mut buffer = vec![0_u32; ATTRIBUTES / 4];
    let size = u32::try_from(size_of_val(buffer.as_slice())).map_err(io::Error::other)?;
    let mut status_block = IO_STATUS_BLOCK::default();
    // SAFETY: the handle is open; the pointer and the size are those of the buffer; the pointers that are
    // not wanted may be null.
    let status = unsafe {
        NtQueryEaFile(
            file.as_raw_handle(),
            &raw mut status_block,
            buffer.as_mut_ptr().cast(),
            size,
            0,
            ptr::null(),
            0,
            ptr::null(),
            1,
        )
    };
    let none = [
        STATUS_NO_EAS_ON_FILE,
        STATUS_EAS_NOT_SUPPORTED,
        STATUS_NOT_SUPPORTED,
        STATUS_NOT_IMPLEMENTED,
        STATUS_INVALID_DEVICE_REQUEST,
    ];
    if none.contains(&status) {
        return Ok(Vec::new());
    }
    checked(status)?;
    let bytes: Vec<u8> = buffer.iter().flat_map(|word| word.to_le_bytes()).collect();
    let mut attributes = attributes_in(&bytes);
    attributes.retain(|(_, name, _)| !starts_as_the_kernels(name));
    Ok(attributes)
}

fn starts_as_the_kernels(name: &[u8]) -> bool {
    let start = name.get(..OF_THE_KERNEL.len());
    start.is_some_and(|start| start.eq_ignore_ascii_case(OF_THE_KERNEL))
}

/// Reads `FILE_FULL_EA_INFORMATION` one after the other: where the next one begins, flags, the lengths of
/// the name and of the value, the name with a 0, the value.
fn attributes_in(bytes: &[u8]) -> Vec<Attribute> {
    let mut attributes = Vec::new();
    let mut rest = bytes;
    while let [n0, n1, n2, n3, flags, name_length, v0, v1, data @ ..] = rest {
        let next = usize::try_from(u32::from_le_bytes([*n0, *n1, *n2, *n3])).unwrap_or(0);
        let name_length = usize::from(*name_length);
        let value_at = name_length + 1;
        let value_length = usize::from(u16::from_le_bytes([*v0, *v1]));
        let (Some(name), Some(value)) = (
            data.get(..name_length),
            data.get(value_at..value_at + value_length),
        ) else {
            break;
        };
        attributes.push((*flags, name.to_vec(), value.to_vec()));
        match rest.get(next..) {
            Some(following) if next > 0 => rest = following,
            _ => break,
        }
    }
    attributes
}

/// The form [`attributes_in`] reads, in whole `u32`, on which every entry has to begin.
fn in_one_list(attributes: &[Attribute]) -> Vec<u32> {
    let mut bytes = Vec::new();
    for (index, (flags, name, value)) in attributes.iter().enumerate() {
        let length = (8 + name.len() + 1 + value.len()).next_multiple_of(4);
        let is_last = index + 1 == attributes.len();
        let next = if is_last { 0 } else { length };
        let start = bytes.len();
        bytes.extend(u32::try_from(next).unwrap_or(0).to_le_bytes());
        bytes.extend([*flags, u8::try_from(name.len()).unwrap_or(0)]);
        bytes.extend(u16::try_from(value.len()).unwrap_or(0).to_le_bytes());
        bytes.extend(name);
        bytes.push(0);
        bytes.extend(value);
        bytes.resize(start + length, 0);
    }
    let (words, _) = bytes.as_chunks::<4>();
    words.iter().map(|word| u32::from_le_bytes(*word)).collect()
}

#[cfg(test)]
mod tests {
    use std::os::windows::io::AsHandle as _;

    use super::{
        attributes_in, attributes_of, copy_extended_attributes, in_one_list, set_attributes,
    };

    #[test]
    fn extended_attributes_go_to_the_new_version() {
        let (old, new) = (tempfile::tempfile().unwrap(), tempfile::tempfile().unwrap());
        let wanted = [
            (0, b"FDASH.ONE".to_vec(), b"first".to_vec()),
            (0, b"FDASH.TWO".to_vec(), vec![7; 1000]),
        ];
        assert!(set_attributes(old.as_handle(), &wanted).unwrap());
        assert!(copy_extended_attributes(old.as_handle(), new.as_handle()).unwrap());
        assert_eq!(attributes_of(new.as_handle()).unwrap(), wanted);
        let plain = tempfile::tempfile().unwrap();
        assert!(copy_extended_attributes(plain.as_handle(), new.as_handle()).unwrap());
    }

    #[test]
    fn a_list_of_attributes_reads_as_it_was_written() {
        let attributes = vec![
            (0, b"ONE".to_vec(), b"first".to_vec()),
            (0x80, b"TWO".to_vec(), Vec::new()),
            (0, b"THREE".to_vec(), vec![0; 300]),
        ];
        let list = in_one_list(&attributes);
        let bytes: Vec<u8> = list.iter().flat_map(|word| word.to_le_bytes()).collect();
        assert_eq!(attributes_in(&bytes), attributes);
    }
}
