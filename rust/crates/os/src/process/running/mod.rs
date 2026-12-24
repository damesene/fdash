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

/// Kills the process group that `pid` leads. Windows has no groups: there only the process ends.
/// Fails when it is already gone.
pub fn kill_process_group(pid: u32) -> io::Result<()> {
    system::kill_process_group(pid)
}

/// The memory of a process that is resident now, in bytes; `None` when there is no reading.
pub fn resident_bytes(pid: u32) -> Option<u64> {
    system::resident_bytes(pid)
}
