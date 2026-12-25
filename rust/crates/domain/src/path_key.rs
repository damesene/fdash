//! Keys that compare paths and names as a root does, with or without case.

use unicode_normalization::UnicodeNormalization as _;

use crate::entry_name::EntryName;
use crate::vfs_path::VfsPath;

/// Comparison key for a path on a root with the given case sensitivity. On case-insensitive roots
/// (NTFS, most SMB shares) `A.txt` and `a.txt` are the same file, so conflict, cycle and
/// removed-path checks must compare them as equal.
///
/// Case folding is lower case, an approximation of what filesystems do (they differ in the details,
/// for example for some non-Latin scripts). It errs towards reporting a conflict.
pub fn path_key(path: &VfsPath, case_sensitive: bool) -> String {
    let text = path.to_string();
    if case_sensitive {
        text
    } else {
        text.to_lowercase()
    }
}

/// [`VfsPath::contains`] with the root's case sensitivity.
pub fn path_contains(ancestor: &VfsPath, other: &VfsPath, case_sensitive: bool) -> bool {
    if case_sensitive {
        return ancestor.contains(other);
    }
    let same = |(left, right): (&EntryName, &EntryName)| {
        left == right || left.to_lowercase() == right.to_lowercase()
    };
    ancestor.root_key() == other.root_key()
        && ancestor.segments().len() <= other.segments().len()
        && ancestor.segments().iter().zip(other.segments()).all(same)
}

/// Equal for any two names that some filesystem may take for one: case and Unicode composition do not
/// count. (`toLowerCase` and `normalize("NFC")` in the TypeScript code that needs it.)
pub fn loose_name_key(name: &EntryName) -> String {
    name.to_string().to_lowercase().nfc().collect()
}

/// [`loose_name_key`] of a whole path: equal for any two paths that some filesystem may take for one.
pub fn loose_path_key(path: &VfsPath) -> String {
    path.to_string().to_lowercase().nfc().collect()
}
