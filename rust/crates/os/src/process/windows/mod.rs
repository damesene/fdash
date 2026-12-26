//! Starting a child with `CreateProcessW`.

mod command_line;
mod console;
mod error_dialogs;
mod job;
mod pipe;
mod standard;
mod start;

use std::io;
use std::sync::atomic::{AtomicI32, Ordering};

use windows_sys::Win32::Foundation::WAIT_FAILED;
use windows_sys::Win32::System::Threading::{GetExitCodeProcess, INFINITE, WaitForSingleObject};

use super::{ChildSpec, ExitStatus, LinkEnds, Signal};
use job::Job;
use std::os::windows::io::{AsRawHandle, OwnedHandle};

pub use error_dialogs::no_error_dialogs;
pub(super) use job::limit_own_memory;
pub use pipe::PipeEnd;

const SIGKILL: i32 = 9;
const SIGTERM: i32 = 15;

/// A started process. It is in a job object with everything it starts, from its first moment, and the job ends
/// when this value is dropped, so also when this process dies.
#[derive(Debug)]
pub struct Child {
    process: OwnedHandle,
    pid: u32,
    job: Job,
    /// The signal of the last kill, 0 without one.
    killed: AtomicI32,
}

impl Child {
    pub fn pid(&self) -> u32 {
        self.pid
    }

    /// Waits until the process ends, and then ends what it started. Call it once, from one thread.
    pub fn wait(&self) -> io::Result<ExitStatus> {
        let process = self.process.as_raw_handle();
        // SAFETY: the handle is open as long as `self`.
        if unsafe { WaitForSingleObject(process, INFINITE) } == WAIT_FAILED {
            return Err(io::Error::last_os_error());
        }
        // What is left of the job; the handle names no other one.
        let _nobody_left = self.job.end_processes();
        let mut code = 0;
        // SAFETY: the handle is open, and `code` outlives the call.
        if unsafe { GetExitCodeProcess(process, &raw mut code) } == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(match self.killed.load(Ordering::SeqCst) {
            0 => ExitStatus::Code(code.into()),
            signal => ExitStatus::Signal(signal),
        })
    }

    /// Ends the process and everything it started.
    pub fn kill(&self, signal: Signal) -> io::Result<()> {
        if self.ended() {
            return Ok(());
        }
        let number = match signal {
            Signal::Term => SIGTERM,
            Signal::Kill => SIGKILL,
        };
        self.killed.store(number, Ordering::SeqCst);
        self.job.end_processes()
    }

    fn ended(&self) -> bool {
        // SAFETY: the handle is open as long as `self`.
        unsafe { WaitForSingleObject(self.process.as_raw_handle(), 0) == 0 }
    }
}

pub(super) fn spawn(spec: &ChildSpec) -> io::Result<(Child, LinkEnds)> {
    start::spawn(spec)
}

pub(super) fn parent_link() -> io::Result<LinkEnds> {
    standard::parent_link()
}

/// The result of a system call that answers 0 on failure.
pub(crate) fn succeeded(result: i32) -> io::Result<()> {
    if result == 0 {
        Err(io::Error::last_os_error())
    } else {
        Ok(())
    }
}

/// A text for the system: UTF-16, ended by a zero.
fn wide(text: &std::ffi::OsStr) -> io::Result<Vec<u16>> {
    use std::os::windows::ffi::OsStrExt;
    let mut units: Vec<u16> = text.encode_wide().collect();
    if units.contains(&0) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "a text for the system holds a zero",
        ));
    }
    units.push(0);
    Ok(units)
}
