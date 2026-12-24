//! No counterpart: the standard handles of this process, and of a child.

use std::ffi::OsStr;
use std::io;
use std::os::windows::io::{FromRawHandle, IntoRawHandle, OwnedHandle, RawHandle};
use std::ptr;

use windows_sys::Win32::Foundation::{
    DUPLICATE_SAME_ACCESS, DuplicateHandle, GENERIC_READ, GENERIC_WRITE, HANDLE_FLAG_INHERIT,
    INVALID_HANDLE_VALUE, SetHandleInformation,
};
use windows_sys::Win32::Storage::FileSystem::{
    CreateFileW, FILE_READ_ATTRIBUTES, FILE_SHARE_READ, FILE_SHARE_WRITE, FILE_TYPE_PIPE,
    GetFileType, OPEN_EXISTING,
};
use windows_sys::Win32::System::Console::{
    GetStdHandle, STD_ERROR_HANDLE, STD_HANDLE, STD_INPUT_HANDLE, STD_OUTPUT_HANDLE, SetStdHandle,
};
use windows_sys::Win32::System::Threading::GetCurrentProcess;

use super::pipe::{PipeEnd, inheritable, owned};
use super::{succeeded, wide};
use crate::process::LinkEnds;

pub(super) fn parent_link() -> io::Result<LinkEnds> {
    let [input, output] = pipes([STD_INPUT_HANDLE, STD_OUTPUT_HANDLE].map(standard))?;
    // Replaced before they are owned here, so that nobody else can use them after.
    replace(
        STD_INPUT_HANDLE,
        null_device(GENERIC_READ)?.into_raw_handle(),
    )?;
    replace(STD_OUTPUT_HANDLE, standard(STD_ERROR_HANDLE))?;
    // SAFETY: the parent made both handles for this process and `pipes` saw that they are different ones; since
    // the lines above nothing else in it finds them, and `parent_link` runs once.
    let [from_peer, to_peer] =
        [input, output].map(|handle| unsafe { OwnedHandle::from_raw_handle(handle) });
    Ok(LinkEnds {
        to_peer: PipeEnd::inherited(to_peer)?,
        from_peer: PipeEnd::inherited(from_peer)?,
    })
}

/// A standard handle, null or invalid when there is none.
fn standard(which: STD_HANDLE) -> RawHandle {
    // SAFETY: the call only answers a handle.
    unsafe { GetStdHandle(which) }
}

fn is_missing(handle: RawHandle) -> bool {
    handle.is_null() || handle == INVALID_HANDLE_VALUE
}

fn replace(which: STD_HANDLE, handle: RawHandle) -> io::Result<()> {
    // SAFETY: the call only stores the handle, which stays open as long as the process.
    succeeded(unsafe { SetStdHandle(which, handle) })
}

/// The two ends of a link. One handle for both cannot be owned twice.
fn pipes([input, output]: [RawHandle; 2]) -> io::Result<[RawHandle; 2]> {
    if input == output {
        return Err(io::Error::other("the standard streams are one handle"));
    }
    Ok([pipe(input)?, pipe(output)?])
}

/// A standard handle that is one end of a pipe. No child of this process inherits it any more, or it would hold
/// the link open.
fn pipe(handle: RawHandle) -> io::Result<RawHandle> {
    // SAFETY: a value that is no handle makes the call fail and does nothing else.
    if is_missing(handle) || unsafe { GetFileType(handle) } != FILE_TYPE_PIPE {
        return Err(io::Error::other("a standard stream is no link"));
    }
    // SAFETY: the same.
    succeeded(unsafe { SetHandleInformation(handle, HANDLE_FLAG_INHERIT, 0) })?;
    Ok(handle)
}

/// An inheritable copy of our stderr, or the null device when there is none.
pub(super) fn errors_for_child() -> io::Result<OwnedHandle> {
    let handle = standard(STD_ERROR_HANDLE);
    let mut copy = ptr::null_mut();
    // SAFETY: a standard handle that is not open makes the call fail; `copy` outlives it.
    let copied = !is_missing(handle)
        && unsafe {
            let this = GetCurrentProcess();
            DuplicateHandle(
                this,
                handle,
                this,
                &raw mut copy,
                0,
                1,
                DUPLICATE_SAME_ACCESS,
            )
        } != 0;
    if copied {
        owned(copy)
    } else {
        null_device(GENERIC_WRITE | FILE_READ_ATTRIBUTES)
    }
}

/// An inheritable handle of the null device.
fn null_device(access: u32) -> io::Result<OwnedHandle> {
    let name = wide(OsStr::new("NUL"))?;
    let security = inheritable()?;
    // SAFETY: the name ends with a zero, `security` outlives the call, the template may be null.
    owned(unsafe {
        CreateFileW(
            name.as_ptr(),
            access,
            FILE_SHARE_READ | FILE_SHARE_WRITE,
            &raw const security,
            OPEN_EXISTING,
            0,
            ptr::null_mut(),
        )
    })
}

#[cfg(test)]
mod tests {
    use std::os::windows::io::AsRawHandle;

    use super::super::pipe::{Direction, pair};
    use super::*;

    #[test]
    fn a_link_has_two_pipes() {
        let [(_first, first), (_second, second)] =
            [Direction::ToPeer, Direction::FromPeer].map(|way| pair(way).expect("a pipe"));
        let [first, second] = [first.as_raw_handle(), second.as_raw_handle()];
        assert_eq!(pipes([first, second]).expect("a link"), [first, second]);
        assert!(pipes([first, first]).is_err());
        let file = null_device(GENERIC_READ).expect("the null device");
        assert!(pipes([first, file.as_raw_handle()]).is_err());
        assert!(pipes([ptr::null_mut(), second]).is_err());
    }
}
