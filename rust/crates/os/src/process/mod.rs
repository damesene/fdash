//! No counterpart: what `child_process.spawn` does for `fork-process-launcher.ts`, and the child's side of it.
//!
//! The link to a child is its stdin and its stdout, which every system documents (ADR-0014). Its stderr is no
//! part of it. Every call here blocks: a link is served by threads of its own.

mod free_memory;
mod memory_limit;
mod open_files;
mod priority;
mod running;
#[cfg(unix)]
mod unix;
#[cfg(windows)]
mod windows;

use std::ffi::OsString;
use std::io;
use std::sync::atomic::{AtomicBool, Ordering};

pub use free_memory::{keep_little_free_memory, return_free_memory};
pub use memory_limit::limit_memory;
pub use open_files::{close_inherited_files, raise_open_file_limit};
pub use priority::lower_priority;
pub use running::{
    RunningProcess, is_child_of, kill_process_group, resident_bytes, running_processes,
};

#[cfg(unix)]
use unix as system;
#[cfg(windows)]
use windows as system;

pub use system::{Child, PipeEnd};
#[cfg(windows)]
pub use windows::no_error_dialogs;
#[cfg(windows)]
pub(crate) use windows::succeeded;

/// A program to start.
#[derive(Debug, Clone, Default)]
pub struct ChildSpec {
    /// A path, or a name that the system looks up.
    pub program: OsString,
    pub args: Vec<OsString>,
    /// The whole environment: nothing is inherited.
    pub env: Vec<(OsString, OsString)>,
    /// Keeps the child in the caller's process group. Without it the child leads its own, and a kill
    /// reaches everything it started. Windows has no groups: there a kill always reaches everything.
    pub same_group: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Signal {
    /// Asks the program to end. Windows cannot ask: there it is a kill.
    Term,
    Kill,
}

/// How a process ended. As with Node, a process that was killed has a signal and no code, also on
/// Windows, where the signal is the one asked for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ExitStatus {
    /// Windows has codes above the range of `i32`.
    Code(i64),
    /// The number of the signal, as on Linux.
    Signal(i32),
}

/// This process's side of a link. Dropping an end closes it.
#[derive(Debug)]
pub struct LinkEnds {
    pub to_peer: PipeEnd,
    pub from_peer: PipeEnd,
}

/// Starts a program with a link to it. Its errors go where this process's go, and it inherits no other
/// handle.
pub fn spawn(spec: &ChildSpec) -> io::Result<(Child, LinkEnds)> {
    system::spawn(spec)
}

/// The link to the parent that started this process with one. Fails when stdin and stdout are something else.
/// Call it first in `main`: from then on this process's input is empty, and what it prints goes to its
/// stderr, so nothing but the link can reach the parent. The link is taken once; a second call fails.
pub fn parent_link() -> io::Result<LinkEnds> {
    static TAKEN: AtomicBool = AtomicBool::new(false);
    if TAKEN.swap(true, Ordering::SeqCst) {
        return Err(io::Error::other("the link to the parent is already taken"));
    }
    system::parent_link()
}
