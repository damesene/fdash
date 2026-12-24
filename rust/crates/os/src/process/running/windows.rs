//! Counterpart of `packages/adapters-node/src/process/{process-command-lines,process-resident-bytes}.ts`,
//! which ask PowerShell and `tasklist`.

use std::ffi::{OsString, c_void};
use std::io;
use std::mem::size_of;
use std::os::windows::ffi::OsStringExt;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};

use windows_sys::Wdk::System::Threading::{
    NtQueryInformationProcess, ProcessCommandLineInformation,
};
use windows_sys::Win32::Foundation::{INVALID_HANDLE_VALUE, UNICODE_STRING};
use windows_sys::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW, TH32CS_SNAPPROCESS,
};
use windows_sys::Win32::System::ProcessStatus::{K32GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS};
use windows_sys::Win32::System::Threading::{
    OpenProcess, PROCESS_ACCESS_RIGHTS, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_TERMINATE,
    TerminateProcess,
};

use super::super::windows::succeeded;
use super::RunningProcess;
use super::split_command_line::split_command_line;

/// The text of a command line has at most 32,767 units, its header 16 bytes.
const COMMAND_LINE_BYTES: usize = 64 * 1024 + 64;
/// The exit code of a process killed here, as Node's `process.kill` sets it.
const KILLED: u32 = 1;

pub(super) fn running_processes() -> io::Result<Vec<RunningProcess>> {
    let mut buffer = command_line_buffer();
    Ok(process_ids()?
        .into_iter()
        // A process of another user has no command line for this one, and one may have ended.
        .filter_map(|pid| {
            let process = open(pid, PROCESS_QUERY_LIMITED_INFORMATION).ok()?;
            let args = arguments(&process, &mut buffer)?;
            Some(RunningProcess { pid, args })
        })
        .collect())
}

fn process_ids() -> io::Result<Vec<u32>> {
    // SAFETY: the call takes no pointers.
    let snapshot = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) };
    if snapshot == INVALID_HANDLE_VALUE {
        return Err(io::Error::last_os_error());
    }
    // SAFETY: the handle is open and nothing else owns it.
    let snapshot = unsafe { OwnedHandle::from_raw_handle(snapshot) };
    let mut entry = PROCESSENTRY32W {
        dwSize: u32::try_from(size_of::<PROCESSENTRY32W>()).map_err(io::Error::other)?,
        ..Default::default()
    };
    let mut ids = Vec::new();
    // SAFETY: the snapshot is open, and `entry` has its size set and outlives the call.
    let mut more = unsafe { Process32FirstW(snapshot.as_raw_handle(), &raw mut entry) };
    while more != 0 {
        ids.push(entry.th32ProcessID);
        // SAFETY: the same.
        more = unsafe { Process32NextW(snapshot.as_raw_handle(), &raw mut entry) };
    }
    Ok(ids)
}

/// Working space of [`arguments`], in units that are aligned for the header.
fn command_line_buffer() -> Vec<u64> {
    vec![0; COMMAND_LINE_BYTES / size_of::<u64>()]
}

fn arguments(process: &OwnedHandle, buffer: &mut [u64]) -> Option<Vec<OsString>> {
    let bytes = u32::try_from(size_of_val(buffer)).ok()?;
    // SAFETY: the handle is open, and the buffer is writable for `bytes`.
    let status = unsafe {
        NtQueryInformationProcess(
            process.as_raw_handle(),
            ProcessCommandLineInformation,
            buffer.as_mut_ptr().cast::<c_void>(),
            bytes,
            std::ptr::null_mut(),
        )
    };
    if status < 0 {
        return None;
    }
    // SAFETY: on success the buffer begins with this structure; `u64` is aligned enough for it.
    let line = unsafe { buffer.as_ptr().cast::<UNICODE_STRING>().read() };
    if line.Buffer.is_null() {
        return None;
    }
    // SAFETY: the text lies in the same buffer, which is not written while the slice lives; its
    // length is given in bytes.
    let line = unsafe { std::slice::from_raw_parts(line.Buffer, usize::from(line.Length) / 2) };
    let args = split_command_line(line);
    Some(args.iter().map(|arg| OsString::from_wide(arg)).collect())
}

pub(super) fn kill_process_group(process: &RunningProcess) -> io::Result<bool> {
    let access = PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_TERMINATE;
    let handle = match open(process.pid, access) {
        Ok(handle) => handle,
        // What the system answers for an id that nobody has.
        Err(error) if error.kind() == io::ErrorKind::InvalidInput => return Ok(false),
        Err(error) => return Err(error),
    };
    // The open handle keeps the id from being given to another process.
    if arguments(&handle, &mut command_line_buffer()).as_ref() != Some(&process.args) {
        return Ok(false);
    }
    // SAFETY: the handle is open.
    succeeded(unsafe { TerminateProcess(handle.as_raw_handle(), KILLED) })?;
    Ok(true)
}

/// Not looked up: here a child ends with its parent.
pub(super) fn is_child_of(_: u32, _: u32) -> Option<bool> {
    None
}

pub(super) fn resident_bytes(pid: u32) -> Option<u64> {
    let process = open(pid, PROCESS_QUERY_LIMITED_INFORMATION).ok()?;
    let mut counters = PROCESS_MEMORY_COUNTERS::default();
    let size = u32::try_from(size_of::<PROCESS_MEMORY_COUNTERS>()).ok()?;
    // SAFETY: the handle is open, and `counters` is writable for `size` bytes.
    let read = unsafe { K32GetProcessMemoryInfo(process.as_raw_handle(), &raw mut counters, size) };
    if read == 0 {
        return None;
    }
    u64::try_from(counters.WorkingSetSize).ok()
}

fn open(pid: u32, access: PROCESS_ACCESS_RIGHTS) -> io::Result<OwnedHandle> {
    // SAFETY: the call takes no pointers.
    let process = unsafe { OpenProcess(access, 0, pid) };
    if process.is_null() {
        return Err(io::Error::last_os_error());
    }
    // SAFETY: the handle is open and nothing else owns it.
    Ok(unsafe { OwnedHandle::from_raw_handle(process) })
}
