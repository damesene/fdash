/** Whether file systems store every name POSIX allows (`?`, `:`, `\\`, bytes that are not UTF-8). */
export const POSIX_NAMES = process.platform !== "win32";

/**
 * Whether tests make symlinks. Off on Windows for now (owner decision 2026-12-23): creating one needs
 * Developer Mode or an administrator there.
 */
export const SYMLINKS = process.platform !== "win32";
