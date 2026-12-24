//! Counterpart of `packages/adapters-node/src/system/rename-with-retry.ts`.

use std::io;
use std::path::Path;
use std::time::Duration;

use super::error_code;

/// Codes with which Windows refuses a rename while another process has either file open.
const WINDOWS_BUSY: [&str; 3] = ["EPERM", "EACCES", "EBUSY"];
const ATTEMPTS: u32 = 8;
const FIRST_DELAY: Duration = Duration::from_millis(20);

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
    retry_busy(retries, || std::fs::rename(from, to), std::thread::sleep)
}

fn retry_busy(
    retries: u32,
    mut rename: impl FnMut() -> io::Result<()>,
    mut wait: impl FnMut(Duration),
) -> io::Result<()> {
    let mut attempt = 0;
    loop {
        match rename() {
            Err(error) if attempt < retries && WINDOWS_BUSY.contains(&error_code(&error)) => {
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

    use super::retry_busy;

    /// How often a rename that fails with `kinds` ran, its delays and its end.
    fn failing(retries: u32, kinds: &[ErrorKind]) -> (usize, Vec<u128>, io::Result<()>) {
        let (mut calls, mut delays) = (0, Vec::new());
        let rename = || {
            calls += 1;
            kinds
                .get(calls - 1)
                .map_or(Ok(()), |kind| Err((*kind).into()))
        };
        let end = retry_busy(retries, rename, |delay: Duration| {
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
    fn never_retries_other_errors_or_on_linux() {
        let (calls, _, end) = failing(7, &[ErrorKind::NotFound]);
        assert_eq!(end.unwrap_err().kind(), ErrorKind::NotFound);
        assert_eq!(calls, 1);
        let (calls, _, end) = failing(0, &[ErrorKind::PermissionDenied]);
        assert_eq!(end.unwrap_err().kind(), ErrorKind::PermissionDenied);
        assert_eq!(calls, 1);
    }
}
