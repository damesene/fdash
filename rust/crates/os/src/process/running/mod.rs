//! Counterpart of `packages/adapters-node/src/process/{process-command-lines,process-resident-bytes}.ts`.
//!
//! Processes that this one did not start, by their id. Every call here blocks.

#[cfg(target_os = "linux")]
mod linux;
#[cfg(windows)]
mod split_command_line;
#[cfg(windows)]
mod windows;

use std::ffi::OsString;
use std::io;

#[cfg(target_os = "linux")]
use linux as system;
#[cfg(windows)]
use windows as system;

/// A running process and its arguments, the program first.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RunningProcess {
    pub pid: u32,
    pub args: Vec<OsString>,
}

/// The running processes whose arguments this user may read, without this process.
pub fn running_processes() -> io::Result<Vec<RunningProcess>> {
    let mut found = system::running_processes()?;
    found.retain(|process| process.pid != std::process::id());
    Ok(found)
}

/// Kills the process group that `process` leads; on Windows, which has no groups, only the process.
/// False when it is gone, or when its id belongs to a process with other arguments by now.
///
/// The arguments are read again, and the process checked and killed is one and the same: Windows does
/// both through one handle, Linux through a pidfd. What stays open: a kernel before 6.9 cannot signal a
/// group through a pidfd. There the group is signalled by its number right after the check, so the
/// process would have to end, be collected and have its number reused by a new group in between.
pub fn kill_process_group(process: &RunningProcess) -> io::Result<bool> {
    system::kill_process_group(process)
}

/// Whether `parent` started the process and still runs; `None` when that cannot be told. `parent` is the id
/// that process knows itself by, which in a container differs from the one seen from outside. Once the
/// parent has ended, another process takes its place, so the answer never changes back.
pub fn is_child_of(pid: u32, parent: u32) -> Option<bool> {
    system::is_child_of(pid, parent)
}

/// The memory of a process that is resident now, in bytes; `None` when there is no reading.
pub fn resident_bytes(pid: u32) -> Option<u64> {
    system::resident_bytes(pid)
}
