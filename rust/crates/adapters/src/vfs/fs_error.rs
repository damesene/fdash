//! The errors of the filesystem in core terms, without any OS path.

use std::io::{self, ErrorKind};

use fdash_domain::{DomainError, DomainErrorCode, VfsPath};
use fdash_os::fs::ResolveError;

use crate::system::error_code;

/// An error with the path it is about, in the text form that names no OS path.
pub(super) fn path_error(code: DomainErrorCode, message: &str, path: &VfsPath) -> DomainError {
    DomainError::new(code, message).with_details([("path", path.to_string().into())])
}

/// `IO_ERROR` for something that another program did meanwhile.
pub(super) fn changed_error(message: &str, path: &VfsPath) -> DomainError {
    io_error(message, path, "changed")
}

pub(super) fn io_error(message: &str, path: &VfsPath, reason: &str) -> DomainError {
    DomainError::new(DomainErrorCode::IoError, message)
        .with_details([("path", path.to_string().into()), ("reason", reason.into())])
}

/// Maps an error of the filesystem. Its own text is left out: it may name OS paths.
pub(super) fn fs_error(error: &io::Error, path: &VfsPath) -> DomainError {
    use DomainErrorCode as Code;
    let (code, message) = match error_code(error) {
        "ENOENT" => (Code::NotFound, "No such file or directory"),
        "ENOTDIR" => (Code::NotADirectory, "Not a directory"),
        "EISDIR" => (Code::ValidationError, "Is a directory"),
        "EEXIST" | "ENOTEMPTY" => (Code::AlreadyExists, "Already exists"),
        "EACCES" | "EPERM" => (
            Code::PermissionDenied,
            "Permission denied by the filesystem",
        ),
        "ENOSPC" | "EDQUOT" => (Code::NoSpace, "No space left on the device"),
        "EROFS" => (Code::RootReadOnly, "The filesystem is read-only"),
        "ENAMETOOLONG" | "EILSEQ" => (Code::InvalidName, "The filesystem cannot store this name"),
        "ELOOP" => return io_error("Too many levels of symbolic links", path, "loop"),
        code => return io_error("Filesystem error", path, code),
    };
    path_error(code, message, path)
}

/// [`fs_error`] for the folder of a root. One that is not there is no answer about the items in it: its disk
/// may come back, and then they are there.
pub(super) fn root_error(error: &io::Error, root: &VfsPath) -> DomainError {
    // ERROR_NOT_READY: a drive without a medium.
    let is_empty = cfg!(windows) && error.raw_os_error() == Some(21);
    if is_empty || error.kind() == ErrorKind::NotFound {
        return io_error("The folder of this root is not there", root, "rootMissing");
    }
    fs_error(error, root)
}

/// [`fs_error`] for a call that creates a name. There `EINVAL` means that the filesystem refuses the
/// name itself, as an SMB mount does for `:` or a trailing dot (G45).
pub(super) fn create_error(error: &io::Error, path: &VfsPath) -> DomainError {
    if error.kind() == ErrorKind::InvalidInput {
        let message = "The filesystem cannot store this name";
        return path_error(DomainErrorCode::InvalidName, message, path);
    }
    fs_error(error, path)
}

pub(super) fn resolve_error(error: &ResolveError, path: &VfsPath) -> DomainError {
    match error {
        ResolveError::Outside => {
            let message = "The path leads outside its root";
            path_error(DomainErrorCode::OutsideRoot, message, path)
        }
        ResolveError::Io(error) => fs_error(error, path),
    }
}

#[cfg(test)]
mod tests {
    use std::io;

    use fdash_application::testing::test_path;
    use fdash_domain::DomainErrorCode;

    use super::{create_error, fs_error};

    #[test]
    fn a_refused_argument_is_a_wrong_name_only_where_a_name_is_made() {
        let refused = io::Error::from(io::ErrorKind::InvalidInput);
        let path = test_path("/media/a");
        let created = create_error(&refused, &path);
        assert_eq!(created.code, DomainErrorCode::InvalidName);
        assert_eq!(fs_error(&refused, &path).code, DomainErrorCode::IoError);
    }

    #[test]
    fn a_name_that_exists_is_told_the_same_where_a_name_is_made() {
        let exists = io::Error::from(io::ErrorKind::AlreadyExists);
        let path = test_path("/media/a");
        assert_eq!(create_error(&exists, &path), fs_error(&exists, &path));
    }

    #[cfg(unix)]
    #[test]
    fn names_the_filesystem_cannot_store_are_wrong_names() {
        for code in [36, 84] {
            let error = io::Error::from_raw_os_error(code);
            let told = fs_error(&error, &test_path("/media/a"));
            assert_eq!(told.code, DomainErrorCode::InvalidName);
        }
    }
}
