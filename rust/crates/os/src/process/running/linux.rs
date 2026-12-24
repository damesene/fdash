//! Counterpart of `packages/adapters-node/src/process/{process-command-lines,process-resident-bytes}.ts`.

use std::ffi::OsString;
use std::io;
use std::os::fd::{AsRawFd, OwnedFd};
use std::os::unix::ffi::OsStringExt;

use rustix::event::{PollFd, PollFlags, Timespec, poll};
use rustix::io::Errno;
use rustix::process::{Pid, PidfdFlags, Signal, kill_process_group as signal_group, pidfd_open};

use super::RunningProcess;

#[expect(
    clippy::disallowed_methods,
    reason = "/proc is the system's interface, not a disk"
)]
pub(super) fn running_processes() -> io::Result<Vec<RunningProcess>> {
    let mut found = Vec::new();
    for entry in std::fs::read_dir("/proc")? {
        let name = entry?.file_name();
        let Some(pid) = name.to_str().and_then(|name| name.parse().ok()) else {
            continue;
        };
        // A process may have ended meanwhile.
        if let Ok(args) = arguments_of(pid) {
            found.push(RunningProcess { pid, args });
        }
    }
    Ok(found)
}

#[expect(
    clippy::disallowed_methods,
    reason = "/proc is the system's interface, not a disk"
)]
fn arguments_of(pid: u32) -> io::Result<Vec<OsString>> {
    std::fs::read(format!("/proc/{pid}/cmdline")).map(|line| arguments(&line))
}

/// Each argument ends with a zero.
fn arguments(line: &[u8]) -> Vec<OsString> {
    let line = line.strip_suffix(&[0]).unwrap_or(line);
    if line.is_empty() {
        return Vec::new();
    }
    line.split(|byte| *byte == 0)
        .map(|arg| OsString::from_vec(arg.to_vec()))
        .collect()
}

pub(super) fn kill_process_group(process: &RunningProcess) -> io::Result<bool> {
    // Group 0 would be this process's own, group 1 everything.
    let pid = i32::try_from(process.pid).ok().filter(|pid| *pid > 1);
    let pid = pid
        .and_then(Pid::from_raw)
        .ok_or(io::ErrorKind::InvalidInput)?;
    let handle = match pidfd_open(pid, PidfdFlags::empty()) {
        Ok(handle) => Some(handle),
        Err(Errno::SRCH) => return Ok(false),
        // An old kernel, or a container that does not allow the call.
        Err(_) => None,
    };
    // A process that has ended or is another one now has no arguments, or not these.
    if arguments_of(process.pid).ok().as_ref() != Some(&process.args) {
        return Ok(false);
    }
    if let Some(handle) = handle {
        // Still running after its arguments were read: so they were this process's.
        if has_ended(&handle)? {
            return Ok(false);
        }
        if signal_group_of(&handle).is_ok() {
            return Ok(true);
        }
    }
    match signal_group(pid, Signal::KILL) {
        Ok(()) => Ok(true),
        Err(Errno::SRCH) => Ok(false),
        Err(error) => Err(error.into()),
    }
}

fn has_ended(process: &OwnedFd) -> io::Result<bool> {
    let mut events = [PollFd::new(process, PollFlags::IN)];
    Ok(poll(&mut events, Some(&Timespec::default()))? > 0)
}

/// Kills the group that the process leads. Fails before Linux 6.9.
fn signal_group_of(process: &OwnedFd) -> io::Result<()> {
    const PIDFD_SIGNAL_PROCESS_GROUP: libc::c_uint = 1 << 2;
    // SAFETY: the descriptor is open, and without a `siginfo_t` the call reads no memory of ours.
    let result = unsafe {
        libc::syscall(
            libc::SYS_pidfd_send_signal,
            process.as_raw_fd(),
            libc::SIGKILL,
            std::ptr::null::<libc::siginfo_t>(),
            PIDFD_SIGNAL_PROCESS_GROUP,
        )
    };
    if result == 0 {
        Ok(())
    } else {
        Err(io::Error::last_os_error())
    }
}

pub(super) fn resident_bytes(pid: u32) -> Option<u64> {
    let resident = status_of(pid, "VmRSS:")?;
    let kibibytes: u64 = resident.strip_suffix("kB")?.trim_end().parse().ok()?;
    kibibytes.checked_mul(1024)
}

pub(super) fn is_child_of(pid: u32, parent: u32) -> Option<bool> {
    // 0 is a parent this process cannot see, outside its container.
    let started_by = status_of(pid, "PPid:")?
        .parse()
        .ok()
        .filter(|id| *id != 0)?;
    // Its ids from the outermost container to its own.
    let ids = status_of(started_by, "NSpid:")?;
    let own: u32 = ids.split_whitespace().next_back()?.parse().ok()?;
    Some(own == parent)
}

/// A field of what the system tells of a process.
#[expect(
    clippy::disallowed_methods,
    reason = "/proc is the system's interface, not a disk"
)]
fn status_of(pid: u32, field: &str) -> Option<String> {
    let status = std::fs::read_to_string(format!("/proc/{pid}/status")).ok()?;
    let value = status.lines().find_map(|line| line.strip_prefix(field))?;
    Some(value.trim().to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn arguments_end_with_zeros() {
        assert_eq!(arguments(b"node\0\0a b\0"), ["node", "", "a b"]);
        assert_eq!(arguments(b"node"), ["node"]);
        assert!(arguments(b"").is_empty(), "a kernel thread has none");
    }

    #[test]
    fn no_group_but_that_of_one_process_is_killed() {
        for pid in [0, 1, u32::MAX] {
            let args = Vec::new();
            assert!(kill_process_group(&RunningProcess { pid, args }).is_err());
        }
    }
}
