//! Counterpart of `packages/adapters-node/src/vfs/fs-error.ts`.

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
