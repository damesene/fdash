//! No counterpart: Node does this itself when it starts.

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
