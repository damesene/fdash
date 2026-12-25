//! Renames a file and tries again while another program on Windows holds it.

use std::io;
use std::path::Path;
use std::time::Duration;

use super::error_code;

/// Codes with which Windows refuses a rename while another process has either file open.
const WINDOWS_BUSY: [&str; 3] = ["EPERM", "EACCES", "EBUSY"];
const ATTEMPTS: u32 = 8;
const FIRST_DELAY: Duration = Duration::from_millis(20);
/// The code of a sharing violation: a program has the file open and lets nobody replace it.
const HELD: [&str; 1] = ["EBUSY"];
/// Tries of a rename in a root, about 1.3 s in all: a file that is held on fails a job's step.
const HELD_ATTEMPTS: u32 = 7;

/// A rename that replaces `to`; it blocks. On Windows, a rename over a file another process holds
/// open (a reader of the old state file, an antivirus or indexer scanning the new one) fails for a
/// moment, where Linux would simply replace it; this tries again with a growing delay (about 2.5 s
/// in all) before giving up with the last error. Elsewhere it is one rename.
#[expect(
    clippy::disallowed_methods,
    reason = "runs on a thread that may block; the delays are between tries"
)]
pub fn rename_with_retry(from: &Path, to: &Path) -> io::Result<()> {
    let retries = if cfg!(windows) { ATTEMPTS - 1 } else { 0 };
    let rename = || std::fs::rename(from, to);
    retry_busy(retries, &WINDOWS_BUSY, rename, std::thread::sleep)
}

/// Makes a `rename` that replaces a file in a root; it blocks. On Windows it is tried again for a moment
/// while another program has a file open that it does not share. A refusal without such a program
/// (`EPERM`: a read-only file, no permission) lasts, so it is told at once.
#[expect(
    clippy::disallowed_methods,
    reason = "runs on a thread that may block; the delays are between tries"
)]
pub(crate) fn retry_while_held(rename: impl FnMut() -> io::Result<()>) -> io::Result<()> {
    let retries = if cfg!(windows) { HELD_ATTEMPTS - 1 } else { 0 };
    retry_busy(retries, &HELD, rename, std::thread::sleep)
}

fn retry_busy(
    retries: u32,
    busy: &[&str],
    mut rename: impl FnMut() -> io::Result<()>,
    mut wait: impl FnMut(Duration),
) -> io::Result<()> {
    let mut attempt = 0;
    loop {
        match rename() {
            Err(error) if attempt < retries && busy.contains(&error_code(&error)) => {
                wait(FIRST_DELAY * 2_u32.pow(attempt));
                attempt += 1;
            }
            ended => return ended,
        }
    }
}

#[cfg(test)]
mod tests {
    use std::io::{self, ErrorKind};
    use std::time::Duration;

    use super::{HELD, WINDOWS_BUSY, retry_busy};

    /// How often a rename that fails with `kinds` ran, its delays and its end.
    fn failing(retries: u32, kinds: &[ErrorKind]) -> (usize, Vec<u128>, io::Result<()>) {
        failing_with(&WINDOWS_BUSY, retries, kinds)
    }

    fn failing_with(
        busy: &[&str],
        retries: u32,
        kinds: &[ErrorKind],
    ) -> (usize, Vec<u128>, io::Result<()>) {
        let (mut calls, mut delays) = (0, Vec::new());
        let rename = || {
            calls += 1;
            kinds
                .get(calls - 1)
                .map_or(Ok(()), |kind| Err((*kind).into()))
        };
        let end = retry_busy(retries, busy, rename, |delay: Duration| {
            delays.push(delay.as_millis());
        });
        (calls, delays, end)
    }

    #[test]
    fn retries_a_rename_windows_refuses_while_a_file_is_open() {
        let busy = [
            ErrorKind::PermissionDenied,
            ErrorKind::ResourceBusy,
            ErrorKind::PermissionDenied,
        ];
        let (calls, delays, end) = failing(7, &busy);
        assert!(end.is_ok());
        assert_eq!((calls, delays), (4, vec![20, 40, 80]));
    }

    #[test]
    fn gives_up_with_the_last_error() {
        let (calls, _, end) = failing(7, &[ErrorKind::PermissionDenied; 10]);
        assert_eq!(end.unwrap_err().kind(), ErrorKind::PermissionDenied);
        assert_eq!(calls, 8);
    }

    #[test]
    fn in_a_root_only_a_held_file_is_tried_again() {
        let (calls, _, end) = failing_with(&HELD, 6, &[ErrorKind::ResourceBusy; 2]);
        assert!(end.is_ok());
        assert_eq!(calls, 3);
        let (calls, _, end) = failing_with(&HELD, 6, &[ErrorKind::PermissionDenied]);
        assert_eq!(end.unwrap_err().kind(), ErrorKind::PermissionDenied);
        assert_eq!(calls, 1);
    }

    #[test]
    fn never_retries_other_errors_or_on_linux() {
        let (calls, _, end) = failing(7, &[ErrorKind::NotFound]);
        assert_eq!(end.unwrap_err().kind(), ErrorKind::NotFound);
        assert_eq!(calls, 1);
        let (calls, _, end) = failing(0, &[ErrorKind::PermissionDenied]);
        assert_eq!(end.unwrap_err().kind(), ErrorKind::PermissionDenied);
        assert_eq!(calls, 1);
    }
}
