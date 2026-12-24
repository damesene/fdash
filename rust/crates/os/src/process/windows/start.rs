//! No counterpart: `CreateProcessW` with a list of inherited handles.

use std::io;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle, RawHandle};
use std::ptr;
use std::sync::atomic::AtomicI32;

use windows_sys::Win32::System::Threading::{
    CREATE_SUSPENDED, CREATE_UNICODE_ENVIRONMENT, CreateProcessW, DeleteProcThreadAttributeList,
    EXTENDED_STARTUPINFO_PRESENT, InitializeProcThreadAttributeList,
    PROC_THREAD_ATTRIBUTE_HANDLE_LIST, PROCESS_INFORMATION, ResumeThread, STARTF_USESTDHANDLES,
    STARTUPINFOEXW, TerminateProcess, UpdateProcThreadAttribute,
};

use super::command_line::{command_line, environment_block};
use super::console::creation_flags;
use super::job::Job;
use super::pipe::{Direction, pair};
use super::standard::errors_for_child;
use super::{Child, succeeded, wide};
use crate::process::{ChildSpec, LinkEnds};

pub(super) fn spawn(spec: &ChildSpec) -> io::Result<(Child, LinkEnds)> {
    let (to_peer, child_in) = pair(Direction::ToPeer)?;
    let (from_peer, child_out) = pair(Direction::FromPeer)?;
    let errors = errors_for_child()?;
    let child = start(spec, &[child_in, child_out, errors])?;
    Ok((child, LinkEnds { to_peer, from_peer }))
}

/// `standard` are the child's standard streams in their order.
fn start(spec: &ChildSpec, standard: &[OwnedHandle; 3]) -> io::Result<Child> {
    // A path names the program itself; a bare name is looked up from the command line.
    let is_path = spec.program.to_string_lossy().contains(['/', '\\']);
    let application = is_path.then(|| wide(&spec.program)).transpose()?;
    let mut line = command_line(&spec.program, &spec.args)?;
    let environment = environment_block(&spec.env)?;
    let inherited = standard.each_ref().map(AsRawHandle::as_raw_handle);
    let attributes = HandleList::new(&inherited)?;

    let mut startup = STARTUPINFOEXW::default();
    let [input, output, errors] = inherited;
    startup.StartupInfo.cb =
        u32::try_from(size_of::<STARTUPINFOEXW>()).map_err(io::Error::other)?;
    startup.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
    startup.StartupInfo.hStdInput = input;
    startup.StartupInfo.hStdOutput = output;
    startup.StartupInfo.hStdError = errors;
    startup.lpAttributeList = attributes.list();

    let job = Job::new()?;
    let mut started = PROCESS_INFORMATION::default();
    // Suspended until it is in its job, so that nothing it starts can be outside.
    let flags = creation_flags()
        | CREATE_SUSPENDED
        | CREATE_UNICODE_ENVIRONMENT
        | EXTENDED_STARTUPINFO_PRESENT;
    // SAFETY: the texts end with a zero and the line is writable; `startup` is the extended form, as the
    // flag says, and what it points to (the handle list, the handles) outlives the call.
    succeeded(unsafe {
        CreateProcessW(
            application.as_ref().map_or(ptr::null(), Vec::as_ptr),
            line.as_mut_ptr(),
            ptr::null(),
            ptr::null(),
            1,
            flags,
            environment.as_ptr().cast(),
            ptr::null(),
            (&raw const startup).cast(),
            &raw mut started,
        )
    })?;
    // SAFETY: the call succeeded, so both handles are open and ours.
    let (process, thread) = unsafe {
        (
            OwnedHandle::from_raw_handle(started.hProcess),
            OwnedHandle::from_raw_handle(started.hThread),
        )
    };
    let child = Child {
        process,
        pid: started.dwProcessId,
        job,
        killed: AtomicI32::new(0),
    };
    if let Err(error) = child.job.add(&child.process).and_then(|()| resume(&thread)) {
        // SAFETY: the handle is open. The process never ran, so nothing of it is lost.
        unsafe { TerminateProcess(child.process.as_raw_handle(), 1) };
        return Err(error);
    }
    Ok(child)
}

fn resume(thread: &OwnedHandle) -> io::Result<()> {
    // SAFETY: the handle is open.
    if unsafe { ResumeThread(thread.as_raw_handle()) } == u32::MAX {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

/// The attribute that limits what the child inherits to the given handles.
struct HandleList<'a> {
    /// Words, because the list needs the alignment of a pointer.
    memory: Vec<usize>,
    _handles: &'a [RawHandle],
}

impl<'a> HandleList<'a> {
    fn new(handles: &'a [RawHandle]) -> io::Result<Self> {
        let mut size = 0;
        // SAFETY: without a list the call only answers the size it needs, and reports a failure.
        unsafe { InitializeProcThreadAttributeList(ptr::null_mut(), 1, 0, &raw mut size) };
        let mut memory = vec![0_usize; size.div_ceil(size_of::<usize>())];
        // SAFETY: the memory has the size the system asked for.
        succeeded(unsafe {
            InitializeProcThreadAttributeList(memory.as_mut_ptr().cast(), 1, 0, &raw mut size)
        })?;
        let mut list = Self {
            memory,
            _handles: handles,
        };
        let attribute =
            usize::try_from(PROC_THREAD_ATTRIBUTE_HANDLE_LIST).map_err(io::Error::other)?;
        // SAFETY: the list is initialised; the handles are borrowed for as long as the list lives.
        succeeded(unsafe {
            UpdateProcThreadAttribute(
                list.memory.as_mut_ptr().cast(),
                0,
                attribute,
                handles.as_ptr().cast(),
                size_of_val(handles),
                ptr::null_mut(),
                ptr::null(),
            )
        })?;
        Ok(list)
    }

    fn list(&self) -> *mut core::ffi::c_void {
        self.memory.as_ptr().cast_mut().cast()
    }
}

impl Drop for HandleList<'_> {
    fn drop(&mut self) {
        // SAFETY: the list was initialised in `new` and is not used after this.
        unsafe { DeleteProcThreadAttributeList(self.memory.as_mut_ptr().cast()) };
    }
}
