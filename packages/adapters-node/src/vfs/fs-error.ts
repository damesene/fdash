import { type DomainError, domainError } from "@fdash-app/domain";

/** The Node error code (`ENOENT`, ...), or empty for anything else. */
export function errorCode(error: unknown): string {
  return typeof error === "object" && error !== null && "code" in error ? String(error.code) : "";
}

/**
 * Maps a Node filesystem error to a `DomainError`. Never includes file contents; the OS path is
 * left out too (it reveals the host layout), only the `VfsPath` text the caller passes.
 */
export function fsError(error: unknown, path: string): DomainError {
  const code = errorCode(error);
  switch (code) {
    case "ENOENT":
      return domainError("NOT_FOUND", "No such file or directory", { path });
    case "ENOTDIR":
      return domainError("NOT_A_DIRECTORY", "Not a directory", { path });
    case "EISDIR":
      return domainError("VALIDATION_ERROR", "Is a directory", { path });
    case "EEXIST":
    case "ENOTEMPTY":
      return domainError("ALREADY_EXISTS", "Already exists", { path });
    case "EACCES":
    case "EPERM":
      return domainError("PERMISSION_DENIED", "Permission denied by the filesystem", { path });
    case "ENOSPC":
    case "EDQUOT":
      return domainError("NO_SPACE", "No space left on the device", { path });
    case "EROFS":
      return domainError("ROOT_READ_ONLY", "The filesystem is read-only", { path });
    case "ENAMETOOLONG":
    case "EILSEQ":
      return domainError("INVALID_NAME", "The filesystem cannot store this name", { path });
    case "ELOOP":
      return domainError("IO_ERROR", "Too many levels of symbolic links", { path, reason: "loop" });
    default:
      return domainError("IO_ERROR", "Filesystem error", { path, reason: code || "unknown" });
  }
}

/**
 * `fsError` for a call that creates a name (mkdir, exclusive open, symlink, rename onto a new name).
 * There, `EINVAL` means the filesystem refuses the name itself, as an SMB or CIFS mount does for
 * `:` or a trailing dot (G45), so it becomes `INVALID_NAME` instead of a generic `IO_ERROR`.
 */
export function createError(error: unknown, path: string): DomainError {
  return errorCode(error) === "EINVAL"
    ? domainError("INVALID_NAME", "The filesystem cannot store this name", { path })
    : fsError(error, path);
}
