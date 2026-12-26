//! The plans whose workers are killed at every change, and the files they work on.

use fdash_domain::{ConflictPolicy, ConflictResolution, Operation};

use super::operations::{
    IntoOperation, MOVED, TAGGED, copy, delete, edit, mkdir, mv, padded_edits, rename, write,
};
use super::place::Place;

/// A plan of the kill matrix, on the files of [`seed_kill_files`].
#[derive(Debug)]
pub(crate) struct KillCase {
    pub(crate) name: &'static str,
    pub(crate) operations: Vec<Operation>,
    pub(crate) policy: ConflictPolicy,
    pub(crate) answer: Option<ConflictResolution>,
    /// Of both roots; real folders are what they are.
    pub(crate) case_sensitive: bool,
}

impl KillCase {
    pub(crate) fn new(name: &'static str, operations: Vec<Operation>) -> Self {
        Self {
            name,
            operations,
            policy: ConflictPolicy::Ask,
            answer: None,
            case_sensitive: true,
        }
    }

    pub(crate) fn with(self, policy: ConflictPolicy) -> Self {
        Self { policy, ..self }
    }
}

pub(crate) fn kill_cases() -> Vec<KillCase> {
    let mut cases = overwriting_cases();
    cases.extend(edit_cases());
    cases.extend(padding_cases());
    cases.extend(other_cases());
    cases
}

fn overwriting_cases() -> Vec<KillCase> {
    let cases = [
        KillCase::new(
            "a name taken over by the next file",
            vec![rename("/media/one", "three"), rename("/media/two", "one")],
        ),
        KillCase::new(
            "two names swapped on one device",
            vec![
                mv("/media/one", "/media/other/t"),
                mv("/media/two", "/media/one"),
                mv("/media/other/t", "/media/two"),
            ],
        ),
        KillCase::new(
            "a name taken over across devices",
            vec![
                mv("/media/one", "/backup/one"),
                mv("/media/two", "/media/one"),
                mv("/backup/a.txt", "/media/two"),
            ],
        ),
        KillCase::new(
            "a moved file over one of the same size and time",
            vec![mv("/media/Docs/a.txt", "/backup/a.txt")],
        ),
        KillCase::new(
            "a folder merged into another across devices",
            vec![mv("/media/Docs", "/backup/full")],
        ),
    ];
    let overwriting = |case: KillCase| case.with(ConflictPolicy::Overwrite);
    cases.map(overwriting).into()
}

fn edit_cases() -> [KillCase; 2] {
    [
        KillCase::new(
            "an edited file that goes to another device",
            vec![
                edit("/media/one", "FIRST", TIME + 4, 2, "first of all: "),
                mv("/media/one", "/backup/one"),
                rename("/backup/one", "two"),
            ],
        ),
        KillCase::new(
            "files edited one after another",
            vec![
                edit("/media/one", "FIRST", TIME + 4, 5, ""),
                edit("/media/two", "SECOND", -1_500, 0, "The "),
                copy("/media/two", "/media/three"),
                delete("/media/two"),
            ],
        ),
    ]
}

/// Edits that keep the size and the time of the file, and after which its checked parts still hold what they
/// held: only what was recorded tells the new file from the old one.
fn padding_cases() -> [KillCase; 2] {
    let edits = padded_edits("/media/tagged", "/media/moved", TIME + 5);
    let [longer, moved] = edits.map(IntoOperation::into_operation);
    [
        KillCase::new("a tag that grows into its padding", vec![longer]),
        KillCase::new(
            "an edit that only moves what was there",
            vec![moved, mv("/media/moved", "/backup/moved")],
        ),
    ]
}

fn other_cases() -> [KillCase; 11] {
    [
        KillCase::new(
            "a folder name taken over by another folder",
            vec![
                rename("/media/Docs", "Old"),
                mkdir("/media/Docs"),
                write("/media/Docs/new.txt", "new"),
                mv("/media/other", "/media/Docs/other"),
            ],
        ),
        KillCase::new(
            "a deleted name used again",
            vec![
                delete("/media/one"),
                mv("/media/two", "/media/one"),
                delete("/backup/full"),
            ],
        ),
        KillCase::new(
            "a moved file deleted at its new place",
            vec![
                mv("/media/one", "/media/other/x"),
                delete("/media/other/x"),
                delete("/media/Docs"),
            ],
        ),
        KillCase::new(
            "a folder moved across devices",
            vec![
                mv("/media/Docs", "/backup/Docs"),
                mv("/media/one", "/backup/Docs/one"),
            ],
        ),
        KillCase::new(
            "a folder merged with skipped files",
            vec![mv("/media/Docs", "/backup/full")],
        )
        .with(ConflictPolicy::Skip),
        KillCase::new(
            "a folder merged with numbered names",
            vec![
                copy("/media/Docs", "/backup/full"),
                mv("/media/one", "/backup/a.txt"),
            ],
        )
        .with(ConflictPolicy::Rename),
        KillCase {
            answer: Some(ConflictResolution::Rename),
            ..KillCase::new(
                "answered questions",
                vec![
                    mv("/media/Docs", "/backup/full"),
                    copy("/media/two", "/backup/a.txt"),
                ],
            )
        },
        KillCase::new(
            "a folder renamed after a file moved into it across devices",
            vec![
                mv("/media/one", "/backup/full/one"),
                rename("/backup/full", "done"),
            ],
        ),
        KillCase::new(
            "a folder renamed after a file moved out of it across devices",
            vec![
                mv("/media/Docs/a.txt", "/backup/new.txt"),
                rename("/media/Docs", "Papers"),
            ],
        ),
        KillCase::new(
            "a folder renamed after a copy into it and a rename in it",
            vec![
                copy("/backup/a.txt", "/media/other/x"),
                mv("/media/one", "/media/other/one"),
                rename("/media/other", "all"),
                copy("/media/two", "/media/all/two"),
            ],
        ),
        KillCase {
            case_sensitive: false,
            ..KillCase::new(
                "a folder renamed to another case of its name",
                vec![
                    mv("/media/Docs", "/media/docs"),
                    rename("/media/one", "ONE"),
                ],
            )
        },
    ]
}

const TIME: i64 = 1_700_000_000_000;

/// What stands in the two roots before each plan. On disk the times lie just below their
/// millisecond; one is before 1970.
pub(crate) fn seed_kill_files(place: &dyn Place) {
    place.put("media", "/one", "FIRST", TIME + 4);
    place.put("media", "/two", "SECOND", -1_500);
    place.put("media", "/Docs/a.txt", "aaaa", TIME + 8);
    place.put("media", "/Docs/b.txt", "bb", TIME + 1);
    place.put("media", "/Docs/sub/c.txt", "c", TIME + 7);
    place.put_folder("media", "/Docs/empty");
    place.put_folder("media", "/other");
    place.put("media", "/tagged", TAGGED, TIME + 5);
    place.put("media", "/moved", MOVED, TIME + 5);
    // The same size and time as what replaces it.
    place.put("backup", "/a.txt", "AAAA", TIME + 8);
    place.put("backup", "/full/a.txt", "AAAA", TIME + 8);
    place.put("backup", "/full/sub/c.txt", "older", 1_000);
}
