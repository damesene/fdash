//! The names of system errors as Node gives them (`ENOENT`).

use std::io::{self, ErrorKind};

/// The name Node gives the error (`ENOENT`), for `details.reason`: a text of the system may name OS
/// paths, which never leave the server.
pub fn error_code(error: &io::Error) -> &'static str {
    let named = error.raw_os_error().and_then(system_code);
    named.unwrap_or_else(|| kind_code(error.kind()))
}

/// Codes that [`ErrorKind`] does not tell apart; their numbers are the same on every Linux.
#[cfg(unix)]
fn system_code(number: i32) -> Option<&'static str> {
    Some(match number {
        1 => "EPERM",
        5 => "EIO",
        13 => "EACCES",
        23 => "ENFILE",
        24 => "EMFILE",
        40 => "ELOOP",
        // A disk that stores names as Unicode refuses one that is none.
        84 => "EILSEQ",
        _ => return None,
    })
}

/// The codes of libuv, where they differ from what [`ErrorKind`] says.
#[cfg(windows)]
fn system_code(number: i32) -> Option<&'static str> {
    Some(match number {
        // ERROR_TOO_MANY_OPEN_FILES
        4 => "EMFILE",
        // ERROR_ACCESS_DENIED
        5 => "EPERM",
        // ERROR_WRITE_PROTECT
        19 => "EROFS",
        // ERROR_SHARING_VIOLATION, ERROR_LOCK_VIOLATION
        32 | 33 => "EBUSY",
        // ERROR_INVALID_NAME
        123 => "ENOENT",
        _ => return None,
    })
}

fn kind_code(kind: ErrorKind) -> &'static str {
    match kind {
        ErrorKind::NotFound => "ENOENT",
        ErrorKind::PermissionDenied => "EACCES",
        ErrorKind::AlreadyExists => "EEXIST",
        ErrorKind::NotADirectory => "ENOTDIR",
        ErrorKind::IsADirectory => "EISDIR",
        ErrorKind::DirectoryNotEmpty => "ENOTEMPTY",
        ErrorKind::ReadOnlyFilesystem => "EROFS",
        ErrorKind::StorageFull => "ENOSPC",
        ErrorKind::QuotaExceeded => "EDQUOT",
        ErrorKind::FileTooLarge => "EFBIG",
        ErrorKind::ResourceBusy => "EBUSY",
        ErrorKind::ExecutableFileBusy => "ETXTBSY",
        ErrorKind::CrossesDevices => "EXDEV",
        ErrorKind::TooManyLinks => "EMLINK",
        ErrorKind::InvalidFilename => "ENAMETOOLONG",
        ErrorKind::StaleNetworkFileHandle => "ESTALE",
        ErrorKind::TimedOut => "ETIMEDOUT",
        ErrorKind::InvalidInput => "EINVAL",
        _ => "unknown",
    }
}

#[cfg(test)]
mod tests {
    use std::io;

    use super::error_code;

    /// Numbers of the system, as they come from its calls.
    #[test]
    fn a_held_file_and_a_full_disk_have_their_names() {
        #[cfg(unix)]
        let named = [
            (16, "EBUSY"),
            (26, "ETXTBSY"),
            (28, "ENOSPC"),
            (30, "EROFS"),
        ];
        // ERROR_SHARING_VIOLATION, ERROR_LOCK_VIOLATION, ERROR_HANDLE_DISK_FULL, ERROR_DISK_FULL, ERROR_WRITE_PROTECT
        #[cfg(windows)]
        let named = [
            (32, "EBUSY"),
            (33, "EBUSY"),
            (39, "ENOSPC"),
            (112, "ENOSPC"),
            (19, "EROFS"),
        ];
        for (number, name) in named {
            let error = io::Error::from_raw_os_error(number);
            assert_eq!(error_code(&error), name, "{number}");
        }
    }
}
