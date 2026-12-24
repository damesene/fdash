//! No counterpart: a job object that ends a child with everything it started (ADR-0040, 4).

use std::io;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::ptr;

use windows_sys::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    JOB_OBJECT_LIMIT_PROCESS_MEMORY, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
    JobObjectExtendedLimitInformation, SetInformationJobObject, TerminateJobObject,
};
use windows_sys::Win32::System::Threading::GetCurrentProcess;

use super::succeeded;

/// What Node gives a process that it kills.
const KILLED_EXIT_CODE: u32 = 1;

#[derive(Debug)]
pub(super) struct Job(OwnedHandle);

impl Job {
    /// Ends its processes with the last handle to it.
    pub(super) fn new() -> io::Result<Self> {
        let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        Self::with(&limits)
    }

    fn with(limits: &JOBOBJECT_EXTENDED_LIMIT_INFORMATION) -> io::Result<Self> {
        // SAFETY: both arguments may be null: default security, no name.
        let job = unsafe { CreateJobObjectW(ptr::null(), ptr::null()) };
        if job.is_null() {
            return Err(io::Error::last_os_error());
        }
        // SAFETY: the call made the handle, and nothing else owns it.
        let job = unsafe { OwnedHandle::from_raw_handle(job) };
        let size = u32::try_from(size_of_val(limits)).map_err(io::Error::other)?;
        // SAFETY: the pointer and the size are those of `limits`, whose type belongs to the class.
        succeeded(unsafe {
            SetInformationJobObject(
                job.as_raw_handle(),
                JobObjectExtendedLimitInformation,
                ptr::from_ref(limits).cast(),
                size,
            )
        })?;
        Ok(Self(job))
    }

    pub(super) fn add(&self, process: &OwnedHandle) -> io::Result<()> {
        // SAFETY: both handles are open.
        succeeded(unsafe {
            AssignProcessToJobObject(self.0.as_raw_handle(), process.as_raw_handle())
        })
    }

    pub(super) fn end_processes(&self) -> io::Result<()> {
        // SAFETY: the handle is open.
        succeeded(unsafe { TerminateJobObject(self.0.as_raw_handle(), KILLED_EXIT_CODE) })
    }
}

/// Limits what this process commits. The limit belongs to the process from now on, so the handle may close.
pub(in crate::process) fn limit_own_memory(bytes: usize) -> io::Result<()> {
    let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_PROCESS_MEMORY;
    limits.ProcessMemoryLimit = bytes;
    let job = Job::with(&limits)?;
    // SAFETY: the job is open, and the handle of the own process is always valid.
    succeeded(unsafe { AssignProcessToJobObject(job.0.as_raw_handle(), GetCurrentProcess()) })
}
