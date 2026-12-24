//! No counterpart: named pipes as the pipes of a link, as libuv makes them.

use std::ffi::OsString;
use std::hash::{BuildHasher, Hasher, RandomState};
use std::io;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle, RawHandle};
use std::ptr;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use windows_sys::Win32::Foundation::{
    ERROR_BROKEN_PIPE, ERROR_IO_PENDING, ERROR_NO_DATA, ERROR_OPERATION_ABORTED,
    ERROR_PIPE_NOT_CONNECTED, GENERIC_READ, GENERIC_WRITE, INVALID_HANDLE_VALUE, WAIT_OBJECT_0,
};
use windows_sys::Win32::Security::SECURITY_ATTRIBUTES;
use windows_sys::Win32::Storage::FileSystem::{
    CreateFileW, FILE_FLAG_FIRST_PIPE_INSTANCE, FILE_FLAG_OVERLAPPED, FILE_READ_ATTRIBUTES,
    FILE_WRITE_ATTRIBUTES, FlushFileBuffers, OPEN_EXISTING, PIPE_ACCESS_DUPLEX,
    PIPE_ACCESS_INBOUND, PIPE_ACCESS_OUTBOUND, ReadFile, WriteFile,
};
use windows_sys::Win32::System::IO::{CancelIoEx, GetOverlappedResult, OVERLAPPED};
use windows_sys::Win32::System::Pipes::{
    CreateNamedPipeW, PIPE_READMODE_BYTE, PIPE_REJECT_REMOTE_CLIENTS, PIPE_TYPE_BYTE, PIPE_WAIT,
};
use windows_sys::Win32::System::Threading::{
    CreateEventW, INFINITE, SetEvent, WaitForMultipleObjects,
};

use super::{succeeded, wide};

const BUFFER_BYTES: u32 = 64 * 1024;

/// Which way the bytes of a pipe go, seen from this process.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Direction {
    Both,
    ToPeer,
    FromPeer,
}

/// How the handle was opened. An overlapped one serves a read and a write at the same time, a
/// synchronous one makes the second wait for the first.
#[derive(Debug)]
enum Mode {
    Overlapped,
    Synchronous,
}

/// One end of a link's pipe.
#[derive(Debug)]
pub struct PipeEnd {
    /// `None` once closed. A read or write under way keeps the handle open until it has ended.
    handle: Mutex<Option<Arc<OwnedHandle>>>,
    mode: Mode,
    /// Set by `close`; wakes a waiting read or write.
    closing: OwnedHandle,
}

impl PipeEnd {
    fn new(handle: OwnedHandle, mode: Mode) -> io::Result<Self> {
        Ok(Self {
            handle: Mutex::new(Some(Arc::new(handle))),
            mode,
            closing: event()?,
        })
    }

    /// Takes over the channel or a byte pipe that a parent gave this process.
    pub(super) fn inherited(handle: OwnedHandle, overlapped: bool) -> io::Result<Self> {
        let mode = if overlapped {
            Mode::Overlapped
        } else {
            Mode::Synchronous
        };
        Self::new(handle, mode)
    }

    /// Waits for bytes; 0 when the peer or [`PipeEnd::close`] ended the pipe.
    pub fn read(&self, buffer: &mut [u8]) -> io::Result<usize> {
        let length = u32::try_from(buffer.len()).unwrap_or(u32::MAX);
        loop {
            let read = self.transfer(|handle, overlapped, done| {
                // SAFETY: the handle is open and `buffer` has `length` writable bytes; `transfer` returns
                // only after the operation has ended, so the system writes nothing after that.
                unsafe { ReadFile(handle, buffer.as_mut_ptr(), length, done, overlapped) }
            });
            match read {
                // A write of no bytes: not the end of the pipe.
                Ok(0) if length > 0 => {}
                Err(error) if is_end(&error) => return Ok(0),
                result => return result,
            }
        }
    }

    pub fn write_all(&self, mut bytes: &[u8]) -> io::Result<()> {
        while !bytes.is_empty() {
            let length = u32::try_from(bytes.len()).unwrap_or(u32::MAX);
            let written = self.transfer(|handle, overlapped, done| {
                // SAFETY: the handle is open and `bytes` has `length` bytes; `transfer` returns only
                // after the operation has ended, so the system reads nothing after that.
                unsafe { WriteFile(handle, bytes.as_ptr(), length, done, overlapped) }
            })?;
            bytes = bytes.get(written..).unwrap_or_default();
        }
        Ok(())
    }

    /// Waits until the peer has read everything that was written.
    pub(in crate::process) fn flush(&self) -> io::Result<()> {
        let open = self.lock().clone();
        open.map_or(Ok(()), |open| {
            // SAFETY: the handle is open as long as `open`.
            succeeded(unsafe { FlushFileBuffers(open.as_raw_handle()) })
        })
    }

    /// Ends the pipe: a waiting read or write returns. The peer still reads what was written. A read
    /// of a synchronous handle that begins at this very moment may go on until the peer ends the pipe.
    pub fn close(&self) {
        let Some(handle) = self.lock().take() else {
            return;
        };
        // SAFETY: both handles are open; without a waiting operation the second call fails, which is no
        // error.
        unsafe {
            SetEvent(self.closing.as_raw_handle());
            CancelIoEx(handle.as_raw_handle(), ptr::null());
        }
    }

    fn lock(&self) -> MutexGuard<'_, Option<Arc<OwnedHandle>>> {
        self.handle.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Runs one `ReadFile` or `WriteFile` to its end and returns how many bytes it moved.
    fn transfer(
        &self,
        start: impl FnOnce(RawHandle, *mut OVERLAPPED, *mut u32) -> i32,
    ) -> io::Result<usize> {
        let open = self.lock().clone();
        let Some(open) = open else {
            let closed = ERROR_OPERATION_ABORTED.cast_signed();
            return Err(io::Error::from_raw_os_error(closed));
        };
        let handle = open.as_raw_handle();
        let mut moved = 0;
        if matches!(self.mode, Mode::Synchronous) {
            succeeded(start(handle, ptr::null_mut(), &raw mut moved))?;
            return usize::try_from(moved).map_err(io::Error::other);
        }
        let done = event()?;
        let mut overlapped = OVERLAPPED {
            hEvent: done.as_raw_handle(),
            ..OVERLAPPED::default()
        };
        if start(handle, &raw mut overlapped, ptr::null_mut()) == 0 {
            let error = io::Error::last_os_error();
            if error.raw_os_error() != Some(ERROR_IO_PENDING.cast_signed()) {
                return Err(error);
            }
        }
        let waited = [done.as_raw_handle(), self.closing.as_raw_handle()];
        // SAFETY: both handles are open, and the count is that of the array.
        if unsafe { WaitForMultipleObjects(2, waited.as_ptr(), 0, INFINITE) } != WAIT_OBJECT_0 {
            // SAFETY: the operation was started with this value on this handle.
            unsafe { CancelIoEx(handle, &raw const overlapped) };
        }
        // SAFETY: the same. It waits until the operation has ended, cancelled or not, so `overlapped`
        // and the caller's buffer are not used by the system after this.
        succeeded(unsafe {
            GetOverlappedResult(handle, &raw const overlapped, &raw mut moved, 1)
        })?;
        usize::try_from(moved).map_err(io::Error::other)
    }
}

/// Whether the error says that the pipe has ended, by the peer or by `close`.
fn is_end(error: &io::Error) -> bool {
    let ends = [
        ERROR_BROKEN_PIPE,
        ERROR_PIPE_NOT_CONNECTED,
        ERROR_NO_DATA,
        ERROR_OPERATION_ABORTED,
    ];
    ends.iter()
        .any(|end| error.raw_os_error() == Some(end.cast_signed()))
}

fn event() -> io::Result<OwnedHandle> {
    // SAFETY: the pointers may be null: default security, no name. The event is reset by hand.
    let event = unsafe { CreateEventW(ptr::null(), 1, 0, ptr::null()) };
    if event.is_null() {
        return Err(io::Error::last_os_error());
    }
    // SAFETY: the call made the handle, and nothing else owns it.
    Ok(unsafe { OwnedHandle::from_raw_handle(event) })
}

/// Security attributes that let a child inherit the handle.
pub(super) fn inheritable() -> io::Result<SECURITY_ATTRIBUTES> {
    Ok(SECURITY_ATTRIBUTES {
        nLength: u32::try_from(size_of::<SECURITY_ATTRIBUTES>()).map_err(io::Error::other)?,
        lpSecurityDescriptor: ptr::null_mut(),
        bInheritHandle: 1,
    })
}

/// A pipe: our end, and the child's as an inheritable handle. The pipe has one instance, which our
/// own opening uses up, so no other process can connect to it.
pub(super) fn pair(direction: Direction) -> io::Result<(PipeEnd, OwnedHandle)> {
    let random = RandomState::new().build_hasher().finish();
    let name = format!(r"\\.\pipe\fdash-{}-{random:016x}", std::process::id());
    let name = wide(&OsString::from(name))?;
    // Both ends may also read or write attributes: libuv asks for the pipe's state.
    let (ours, theirs) = match direction {
        Direction::Both => (PIPE_ACCESS_DUPLEX, GENERIC_READ | GENERIC_WRITE),
        Direction::ToPeer => (PIPE_ACCESS_OUTBOUND, GENERIC_READ | FILE_WRITE_ATTRIBUTES),
        Direction::FromPeer => (PIPE_ACCESS_INBOUND, GENERIC_WRITE | FILE_READ_ATTRIBUTES),
    };
    // SAFETY: the name ends with a zero, the security attributes may be null.
    let server = unsafe {
        CreateNamedPipeW(
            name.as_ptr(),
            ours | FILE_FLAG_FIRST_PIPE_INSTANCE | FILE_FLAG_OVERLAPPED,
            PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT | PIPE_REJECT_REMOTE_CLIENTS,
            1,
            BUFFER_BYTES,
            BUFFER_BYTES,
            0,
            ptr::null(),
        )
    };
    let server = owned(server)?;
    let security = inheritable()?;
    // Node reads and writes its channel at the same time, the byte pipes with blocking calls.
    let flags = if direction == Direction::Both {
        FILE_FLAG_OVERLAPPED
    } else {
        0
    };
    // SAFETY: the name ends with a zero, `security` outlives the call, the template may be null.
    let client = unsafe {
        CreateFileW(
            name.as_ptr(),
            theirs,
            0,
            &raw const security,
            OPEN_EXISTING,
            flags,
            ptr::null_mut(),
        )
    };
    Ok((PipeEnd::new(server, Mode::Overlapped)?, owned(client)?))
}

/// The result of a call that answers `INVALID_HANDLE_VALUE` on failure.
pub(super) fn owned(handle: *mut core::ffi::c_void) -> io::Result<OwnedHandle> {
    if handle == INVALID_HANDLE_VALUE || handle.is_null() {
        return Err(io::Error::last_os_error());
    }
    // SAFETY: the caller's system call made the handle, and nothing else owns it.
    Ok(unsafe { OwnedHandle::from_raw_handle(handle) })
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::mpsc;
    use std::thread;

    use super::*;

    #[test]
    fn a_flush_waits_until_the_peer_has_read() {
        let (parent, child) = pair(Direction::Both).expect("a pipe");
        let child = PipeEnd::inherited(child, true).expect("an end");
        child.write_all(b"result").expect("written");
        let is_reading = AtomicBool::new(false);
        let (started, flushing) = mpsc::channel();
        thread::scope(|scope| {
            scope.spawn(|| {
                started.send(()).expect("the test waits");
                child.flush().expect("flushed");
                assert!(is_reading.load(Ordering::SeqCst));
            });
            flushing.recv().expect("the thread runs");
            is_reading.store(true, Ordering::SeqCst);
            let mut buffer = [0; 16];
            assert_eq!(parent.read(&mut buffer).expect("read"), 6);
        });
    }
}
