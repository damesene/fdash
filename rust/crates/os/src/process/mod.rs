//! No counterpart: what `child_process.fork` does for `fork-process-launcher.ts`, and what a forked child finds.
//!
//! A child gets Node's IPC channel on fd 3 and the byte pipes of ADR-0014 on 4 (in) and 5 (out), so a
//! Node child of a Rust parent and a Rust child of a Node parent see what `fork` would give them.
//! Every call here blocks: a link is served by threads of its own.

mod channel;
mod free_memory;
mod open_files;
mod running;
#[cfg(unix)]
mod unix;
#[cfg(windows)]
mod windows;

use std::ffi::OsString;
use std::io;
use std::sync::atomic::{AtomicBool, Ordering};

pub use channel::{Channel, ChannelReader, MessageError};
pub use free_memory::{keep_little_free_memory, return_free_memory};
pub use open_files::{close_inherited_files, raise_open_file_limit};
pub use running::{
    RunningProcess, is_child_of, kill_process_group, resident_bytes, running_processes,
};

#[cfg(unix)]
use unix as system;
#[cfg(windows)]
use windows as system;

pub use system::{Child, PipeEnd};
#[cfg(windows)]
pub(crate) use windows::succeeded;

/// The variables by which Node knows that it has a channel, and on which descriptor.
pub const CHANNEL_FD_VARIABLE: &str = "NODE_CHANNEL_FD";
const CHANNEL_FD: &str = "3";
const CHANNEL_VARIABLES: [(&str, &str); 2] = [
    (CHANNEL_FD_VARIABLE, CHANNEL_FD),
    ("NODE_CHANNEL_SERIALIZATION_MODE", "json"),
];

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

/// This process's side of a link.
#[derive(Debug)]
pub struct LinkEnds {
    pub messages: Channel,
    /// Bytes to the peer.
    pub bytes_out: PipeEnd,
    /// Bytes from the peer.
    pub bytes_in: PipeEnd,
}

/// Starts a program with a link to it. Its input is empty, its output and errors go where this
/// process's go, and it inherits no other handle.
pub fn spawn(spec: &ChildSpec) -> io::Result<(Child, LinkEnds)> {
    system::spawn(spec)
}

/// The link to the parent that started this process with one, given the value of
/// [`CHANNEL_FD_VARIABLE`]. Call it first in `main`, before any file is opened. The descriptors are taken
/// once; a second call fails.
pub fn parent_link(channel_fd: &str) -> io::Result<LinkEnds> {
    static TAKEN: AtomicBool = AtomicBool::new(false);
    if channel_fd != CHANNEL_FD {
        return Err(io::Error::other("the channel is not on descriptor 3"));
    }
    if TAKEN.swap(true, Ordering::SeqCst) {
        return Err(io::Error::other("the link to the parent is already taken"));
    }
    system::parent_link()
}
