//! How many files this process may have open, and the ones its parent left open in it.

use std::io;

/// Lets this process have as many files and connections open as the system allows it: on Linux a program
/// starts with a much lower limit (often 1,024) that it may raise itself. Windows has none. Call it first
/// in `main`; what the process starts inherits the limit.
#[cfg(unix)]
pub fn raise_open_file_limit() -> io::Result<()> {
    use rustix::process::{Resource, getrlimit, setrlimit};

    let mut limit = getrlimit(Resource::Nofile);
    if limit.current == limit.maximum {
        return Ok(());
    }
    limit.current = limit.maximum;
    Ok(setrlimit(Resource::Nofile, limit)?)
}

#[cfg(windows)]
pub fn raise_open_file_limit() -> io::Result<()> {
    Ok(())
}

/// Closes what the parent left open in this process beside its standard streams: Node's `spawn`
/// passes on every descriptor without `CLOEXEC`, and in Electron those are Chromium's profile files, sockets and
/// debugging port. Windows passes on only handles marked for it. Call it first in `main`, before any file is
/// opened: it closes every other descriptor, whoever holds it.
#[cfg(unix)]
pub fn close_inherited_files() -> io::Result<()> {
    // SAFETY: the call reads no memory. Nothing in this process has opened a descriptor yet, so none that it
    // closes has an owner.
    if unsafe { libc::close_range(super::unix::FIRST_OTHER_FD, libc::c_uint::MAX, 0) } < 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

#[cfg(windows)]
pub fn close_inherited_files() -> io::Result<()> {
    Ok(())
}
