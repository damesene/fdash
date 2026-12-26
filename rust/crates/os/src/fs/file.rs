//! An open file.

use std::fs::FileTimes;
use std::io::{self, Write as _};

use super::{FileTime, Stats};

/// An open file.
#[derive(Debug)]
pub struct File(std::fs::File);

impl File {
    pub(super) fn new(file: std::fs::File) -> Self {
        Self(file)
    }

    #[cfg(target_os = "linux")]
    pub(super) fn fd(&self) -> std::os::fd::BorrowedFd<'_> {
        std::os::fd::AsFd::as_fd(&self.0)
    }

    #[cfg(windows)]
    pub(super) fn handle(&self) -> std::os::windows::io::BorrowedHandle<'_> {
        std::os::windows::io::AsHandle::as_handle(&self.0)
    }

    pub fn stats(&self) -> io::Result<Stats> {
        #[cfg(target_os = "linux")]
        return super::linux::stats_of_open(&self.0);
        #[cfg(windows)]
        return super::windows::stats_of_open(&self.0);
    }

    /// Reads from `position`; 0 bytes at the end.
    pub fn read_at(&self, buffer: &mut [u8], position: u64) -> io::Result<usize> {
        loop {
            #[cfg(target_os = "linux")]
            let read = std::os::unix::fs::FileExt::read_at(&self.0, buffer, position);
            #[cfg(windows)]
            let read = std::os::windows::fs::FileExt::seek_read(&self.0, buffer, position);
            match read {
                Err(error) if error.kind() == io::ErrorKind::Interrupted => {}
                read => return read,
            }
        }
    }

    /// Writes all of `bytes` after what was written before.
    pub fn write(&mut self, bytes: &[u8]) -> io::Result<()> {
        self.0.write_all(bytes)
    }

    /// Sets the modification time, and the time of the last access to now.
    pub fn set_modified(&self, modified: FileTime) -> io::Result<()> {
        #[expect(
            clippy::disallowed_methods,
            reason = "what the system keeps as the last access is its own time"
        )]
        let now = std::time::SystemTime::now();
        let times = FileTimes::new()
            .set_accessed(now)
            .set_modified(modified.to_system()?);
        self.0.set_times(times)
    }

    /// Sets the permission bits. There are none on Windows.
    pub fn set_mode(&self, mode: u32) -> io::Result<()> {
        #[cfg(target_os = "linux")]
        return super::linux::set_mode(&self.0, mode);
        #[cfg(windows)]
        {
            let _ = mode;
            Ok(())
        }
    }

    /// Waits until the content is on disk. On Windows only a file opened for writing can be asked.
    pub fn sync(&self) -> io::Result<()> {
        self.0.sync_all()
    }

    /// Closes the file. A network filesystem may report only here that the data did not arrive.
    pub fn close(self) -> io::Result<()> {
        #[cfg(target_os = "linux")]
        return super::linux::close(self.0);
        #[cfg(windows)]
        return super::windows::close(self.0);
    }
}
