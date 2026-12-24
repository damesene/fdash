//! Counterpart of `packages/job-runtime/src/test-support/killed-plan-cases.ts`.

use fdash_domain::{ConflictPolicy, ConflictResolution, Operation};

use super::operations::{copy, delete, mkdir, mv, rename, write};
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
    /// A retry leaves out the delete of an item that an earlier step had yet to bring.
    pub(crate) retry_keeps: Option<&'static str>,
}

impl KillCase {
    fn new(name: &'static str, operations: Vec<Operation>) -> Self {
        Self {
            name,
            operations,
            policy: ConflictPolicy::Ask,
            answer: None,
            case_sensitive: true,
            retry_keeps: None,
        }
    }

    fn with(self, policy: ConflictPolicy) -> Self {
        Self { policy, ..self }
    }
}

pub(crate) fn kill_cases() -> Vec<KillCase> {
    let mut cases = overwriting_cases();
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

fn other_cases() -> [KillCase; 8] {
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
        KillCase {
            retry_keeps: Some("/media/other/x"),
            ..KillCase::new(
                "a moved file deleted at its new place",
                vec![
                    mv("/media/one", "/media/other/x"),
                    delete("/media/other/x"),
                    delete("/media/Docs"),
                ],
            )
        },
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

/// What stands in the two roots before each plan. On disk the times lie just below their
/// millisecond; one is before 1970.
pub(crate) fn seed_kill_files(place: &dyn Place) {
    const TIME: i64 = 1_700_000_000_000;
    place.put("media", "/one", "FIRST", TIME + 4);
    place.put("media", "/two", "SECOND", -1_500);
    place.put("media", "/Docs/a.txt", "aaaa", TIME + 8);
    place.put("media", "/Docs/b.txt", "bb", TIME + 1);
    place.put("media", "/Docs/sub/c.txt", "c", TIME + 7);
    place.put_folder("media", "/Docs/empty");
    place.put_folder("media", "/other");
    // The same size and time as what replaces it.
    place.put("backup", "/a.txt", "AAAA", TIME + 8);
    place.put("backup", "/full/a.txt", "AAAA", TIME + 8);
    place.put("backup", "/full/sub/c.txt", "older", 1_000);
}
