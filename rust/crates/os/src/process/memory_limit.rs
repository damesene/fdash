//! No counterpart: the Node core has no process whose need of memory depends on a file of a user alone.

use std::io;

/// Lets this process have no more memory of its own than this. What needs more fails, which ends a Rust program.
#[cfg(target_os = "linux")]
pub fn limit_memory(bytes: u64) -> io::Result<()> {
    use rustix::process::{Resource, getrlimit, setrlimit};
    // The data of a process, since Linux 4.7 also what it maps for itself. Not its address space: allocators and
    // thread stacks reserve much more of that than they use.
    let mut limit = getrlimit(Resource::Data);
    let bytes = limit.maximum.map_or(bytes, |most| most.min(bytes));
    limit.current = Some(bytes);
    limit.maximum = Some(bytes);
    Ok(setrlimit(Resource::Data, limit)?)
}

#[cfg(windows)]
pub fn limit_memory(bytes: u64) -> io::Result<()> {
    super::system::limit_own_memory(usize::try_from(bytes).unwrap_or(usize::MAX))
}
