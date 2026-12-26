//! Short ways to write a plan.

use fdash_application::testing::test_path;
use fdash_domain::{
    EditPiece, EntryName, ExpectedFile, FileContent, FileEdit, FilePart, Operation,
};
use sha2::{Digest as _, Sha256};

pub(crate) fn name(text: &str) -> EntryName {
    EntryName::parse(text).expect("a name")
}

pub(crate) fn copy(from: &str, to: &str) -> Operation {
    let (from, to) = (test_path(from), test_path(to));
    Operation::Copy { from, to }
}

pub(crate) fn mv(from: &str, to: &str) -> Operation {
    let (from, to) = (test_path(from), test_path(to));
    Operation::Move { from, to }
}

/// The two kinds of transfer, for tests that hold for both.
pub(crate) const TRANSFERS: [fn(&str, &str) -> Operation; 2] = [copy, mv];

pub(crate) fn rename(path: &str, new_name: &str) -> Operation {
    Operation::Rename {
        path: test_path(path),
        new_name: name(new_name),
    }
}

pub(crate) fn delete(path: &str) -> Operation {
    let path = test_path(path);
    Operation::Delete { path }
}

pub(crate) fn mkdir(path: &str) -> Operation {
    let path = test_path(path);
    Operation::Mkdir { path }
}

pub(crate) fn write(path: &str, content: &str) -> Operation {
    Operation::WriteFile {
        path: test_path(path),
        content: FileContent::new(content.as_bytes()),
    }
}

/// The first `replaced` bytes of a file that holds `old` replaced by `new`.
pub(crate) fn edit_of(
    path: &str,
    old: &str,
    mtime_ms: i64,
    replaced: usize,
    new: &str,
) -> FileEdit {
    let (gone, kept) = old.split_at(replaced);
    let expected = ExpectedFile {
        size: old.len() as u64,
        mtime_ms,
        parts: vec![part_of(0, gone)],
    };
    let pieces = [
        EditPiece::New {
            length: new.len() as u64,
        },
        EditPiece::Old {
            offset: replaced as u64,
            length: kept.len() as u64,
        },
    ];
    let pieces = pieces.into_iter().filter(|piece| piece.length() > 0);
    let content = FileContent::new(new.as_bytes());
    let changes = Vec::new();
    FileEdit::new(
        test_path(path),
        expected,
        pieces.collect(),
        content,
        changes,
        false,
    )
}

pub(crate) const TAGGED: &str = "TAG:a\0\0\0\0\0\0\0\0\0\0music";
pub(crate) const MOVED: &str = "AB\0\0CD";

/// Two edits that keep the time: of [`TAGGED`], whose tag grows into its padding, and of [`MOVED`], which only
/// moves bytes and zeros. The size stays, and each new file still has the checked part of the old one.
pub(crate) fn padded_edits(tagged: &str, moved: &str, mtime_ms: i64) -> [FileEdit; 2] {
    let old = |offset, length| EditPiece::Old { offset, length };
    let edit = |path, text: &str, (offset, dropped): (u64, &str), pieces, new: &str| {
        let expected = ExpectedFile {
            size: text.len() as u64,
            mtime_ms,
            parts: vec![part_of(offset, dropped)],
        };
        let content = FileContent::new(new.as_bytes());
        FileEdit::new(test_path(path), expected, pieces, content, Vec::new(), true)
    };
    let longer = vec![
        old(0, 4),
        EditPiece::New { length: 3 },
        old(4, 8),
        old(15, 5),
    ];
    let zero_first = vec![EditPiece::Zeros { length: 1 }, old(0, 3), old(4, 2)];
    [
        edit(tagged, TAGGED, (12, "\0\0\0"), longer, "new"),
        edit(moved, MOVED, (3, "\0"), zero_first, ""),
    ]
}

pub(crate) fn part_of(offset: u64, bytes: &str) -> FilePart {
    FilePart {
        offset,
        length: bytes.len() as u64,
        sha256: Sha256::digest(bytes).into(),
    }
}

/// [`edit_of`] as an operation.
pub(crate) fn edit(path: &str, old: &str, mtime_ms: i64, replaced: usize, new: &str) -> Operation {
    edit_of(path, old, mtime_ms, replaced, new).into_operation()
}

pub(crate) trait IntoOperation {
    fn into_operation(self) -> Operation;
}

impl IntoOperation for FileEdit {
    fn into_operation(self) -> Operation {
        Operation::EditFile(Box::new(self))
    }
}
