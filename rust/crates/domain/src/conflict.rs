//! The names tried for the conflict policy `rename`: `name (2).ext`, `name (3).ext` and so on.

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

/// The candidate names for the `rename` policy: `name (2).ext`, `name (3).ext`, ... The caller checks
/// existence; this function is pure. All of them instead of the one with a number (`numberedName`), so
/// that nobody can ask for a number below 2.
pub fn numbered_names(name: &EntryName) -> impl Iterator<Item = EntryName> {
    let (stem, extension) = name.split_extension();
    // Appending " (n)" to a valid name keeps it valid: no NUL or dot-only name is made.
    (2_u64..).map(move |number| {
        EntryName::from_valid([stem, format!(" ({number})").as_bytes(), extension].concat())
    })
}
