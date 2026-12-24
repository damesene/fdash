//! Counterpart of `packages/adapters-node/src/process/{process-command-lines,process-resident-bytes}.ts`.

use std::ffi::OsString;
use std::io;
use std::os::unix::ffi::OsStringExt;

use rustix::process::{Pid, Signal, kill_process_group as signal_group};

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
        if let Ok(line) = std::fs::read(format!("/proc/{pid}/cmdline")) {
            let args = arguments(&line);
            found.push(RunningProcess { pid, args });
        }
    }
    Ok(found)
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

pub(super) fn kill_process_group(pid: u32) -> io::Result<()> {
    // Group 0 would be this process's own, group 1 everything.
    let group = i32::try_from(pid).ok().filter(|pid| *pid > 1);
    let group = group.and_then(Pid::from_raw);
    let group = group.ok_or(io::ErrorKind::InvalidInput)?;
    Ok(signal_group(group, Signal::KILL)?)
}

#[expect(
    clippy::disallowed_methods,
    reason = "/proc is the system's interface, not a disk"
)]
pub(super) fn resident_bytes(pid: u32) -> Option<u64> {
    let status = std::fs::read_to_string(format!("/proc/{pid}/status")).ok()?;
    let line = status
        .lines()
        .find_map(|line| line.strip_prefix("VmRSS:"))?;
    let kibibytes: u64 = line.trim().strip_suffix("kB")?.trim_end().parse().ok()?;
    kibibytes.checked_mul(1024)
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
            assert!(kill_process_group(pid).is_err());
        }
    }
}
