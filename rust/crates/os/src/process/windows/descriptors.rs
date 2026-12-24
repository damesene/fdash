//! No counterpart: the table by which a C runtime passes descriptors to a child (`lpReserved2`).
//!
//! `u32` count, a byte of flags for each descriptor, then a handle for each, without padding. Node's
//! `libuv` writes and reads the same.

use std::io;
use std::os::windows::io::{FromRawHandle, OwnedHandle, RawHandle};

use windows_sys::Win32::Foundation::{HANDLE_FLAG_INHERIT, SetHandleInformation};
use windows_sys::Win32::System::Threading::{GetStartupInfoW, STARTUPINFOW};

use super::pipe::PipeEnd;
use super::succeeded;
use crate::process::LinkEnds;
use crate::process::channel::Channel;

const OPEN: u8 = 0x01;
const PIPE: u8 = 0x08;
const DEVICE: u8 = 0x40;
const COUNT_BYTES: usize = 4;
const HANDLE_BYTES: usize = size_of::<usize>();

/// What kind of file a descriptor is.
#[derive(Debug, Clone, Copy)]
pub(super) enum Kind {
    File,
    Device,
    Pipe,
}

/// The table for a child, its descriptors in order from 0.
pub(super) fn encode(descriptors: &[(Kind, RawHandle)]) -> io::Result<Vec<u8>> {
    let count = u32::try_from(descriptors.len()).map_err(io::Error::other)?;
    let mut table = count.to_le_bytes().to_vec();
    table.extend(descriptors.iter().map(|(kind, _)| match kind {
        Kind::File => OPEN,
        Kind::Device => OPEN | DEVICE,
        Kind::Pipe => OPEN | PIPE,
    }));
    for (_, handle) in descriptors {
        table.extend(handle.addr().to_le_bytes());
    }
    Ok(table)
}

/// The handle of one descriptor, when it is an open pipe.
fn pipe_handle(table: &[u8], descriptor: usize) -> Option<usize> {
    let (count, rest) = table.split_first_chunk::<COUNT_BYTES>()?;
    let count = usize::try_from(u32::from_le_bytes(*count)).ok()?;
    let (flags, handles) = rest.split_at_checked(count)?;
    if flags.get(descriptor)? & (OPEN | PIPE) != OPEN | PIPE {
        return None;
    }
    let bytes = handles.get(descriptor * HANDLE_BYTES..)?.first_chunk()?;
    Some(usize::from_le_bytes(*bytes))
}

pub(super) fn parent_link() -> io::Result<LinkEnds> {
    let mut startup = STARTUPINFOW::default();
    // SAFETY: the call fills the structure it is given.
    unsafe { GetStartupInfoW(&raw mut startup) };
    if startup.lpReserved2.is_null() {
        return Err(io::Error::other("the parent passed no descriptors"));
    }
    // SAFETY: the system keeps the block of `cbReserved2` bytes that the parent passed for the whole
    // life of the process, and nothing writes to it.
    let table =
        unsafe { std::slice::from_raw_parts(startup.lpReserved2, startup.cbReserved2.into()) };
    // Node opens the channel for overlapped use and the byte pipes for blocking calls.
    let messages = take(table, 3, true)?;
    let bytes_in = take(table, 4, false)?;
    let bytes_out = take(table, 5, false)?;
    Ok(LinkEnds {
        messages: Channel::new(messages),
        bytes_out,
        bytes_in,
    })
}

fn take(table: &[u8], descriptor: usize, overlapped: bool) -> io::Result<PipeEnd> {
    let handle = pipe_handle(table, descriptor)
        .ok_or_else(|| io::Error::other(format!("descriptor {descriptor} is not a pipe")))?;
    let handle = std::ptr::with_exposed_provenance_mut(handle);
    // A child of this process must not hold the link open. The call also shows that the handle is real.
    // SAFETY: a number that is no handle makes the call fail and does nothing else.
    succeeded(unsafe { SetHandleInformation(handle, HANDLE_FLAG_INHERIT, 0) })?;
    // SAFETY: the parent made the handle for this process, nothing else in it uses the number, and
    // `parent_link` runs once.
    PipeEnd::inherited(unsafe { OwnedHandle::from_raw_handle(handle) }, overlapped)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_table_gives_back_its_pipes() {
        let handle = |number| std::ptr::without_provenance_mut(number);
        let table = encode(&[
            (Kind::Device, handle(0x10)),
            (Kind::File, handle(0x20)),
            (Kind::Pipe, handle(0x30)),
        ])
        .expect("a short table");
        assert_eq!(pipe_handle(&table, 0), None);
        assert_eq!(pipe_handle(&table, 1), None);
        assert_eq!(pipe_handle(&table, 2), Some(0x30));
        assert_eq!(pipe_handle(&table, 3), None);
        assert_eq!(pipe_handle(&table[..table.len() - 1], 2), None);
        assert_eq!(pipe_handle(&[], 0), None);
    }
}
