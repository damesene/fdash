//! Counterpart of `packages/domain/src/conflict.ts`.

use crate::entry_name::EntryName;

text_enum! {
    /// How a plan handles a target that already exists.
    ConflictPolicy {
        Ask = "ask",
        Overwrite = "overwrite",
        Skip = "skip",
        Rename = "rename",
        OverwriteIfNewer = "overwriteIfNewer",
    }
}

text_enum! {
    /// The user's answer to a conflict question when the policy is `ask`.
    ConflictResolution {
        Overwrite = "overwrite",
        Skip = "skip",
        Rename = "rename",
    }
}

/// Candidate name number `number` (from 2) for the `rename` policy: `name (2).ext`, `name (3).ext`,
/// ... The caller checks existence; this function is pure.
pub fn numbered_name(name: &EntryName, number: u64) -> EntryName {
    let (stem, extension) = name.split_extension();
    // Appending " (n)" to a valid name keeps it valid: no NUL or dot-only name is made.
    EntryName::from_valid([stem, format!(" ({number})").as_bytes(), extension].concat())
}
