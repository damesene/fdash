//! The edit of a file in a plan: what of it is refused before anybody looks at the file.

use fdash_domain::{
    EditChange, EditPiece, ExpectedFile, FileContent, FileEdit, FilePart, MAX_EDIT_CHANGES,
    MAX_EDIT_PIECES, MAX_EDIT_TEXT, Operation,
};

use crate::plan_validator::issues;
use crate::support::{copy, mkdir, move_to, path, rename};

const SIZE: u64 = 100;

fn old(offset: u64, length: u64) -> EditPiece {
    EditPiece::Old { offset, length }
}

fn new(text: &str) -> EditPiece {
    let length = text.len() as u64;
    EditPiece::New { length }
}

fn part(offset: u64, length: u64) -> FilePart {
    let sha256 = [0; 32];
    FilePart {
        offset,
        length,
        sha256,
    }
}

fn edit_of(at: &str, parts: Vec<FilePart>, pieces: Vec<EditPiece>) -> FileEdit {
    let expected = ExpectedFile {
        size: SIZE,
        mtime_ms: 1,
        parts,
    };
    let new = pieces.iter().map(|piece| match piece {
        EditPiece::New { length } => *length,
        _ => 0,
    });
    let content = FileContent::new(vec![
        b'x';
        usize::try_from(new.sum::<u64>()).unwrap_or(usize::MAX)
    ]);
    FileEdit::new(path(at), expected, pieces, content, Vec::new(), false)
}

fn operation(edit: FileEdit) -> Operation {
    Operation::EditFile(Box::new(edit))
}

/// An edit that replaces the first ten bytes.
fn good(at: &str) -> FileEdit {
    edit_of(at, vec![part(0, 10)], vec![new("tit"), old(10, 90)])
}

const NONE: [String; 0] = [];

fn messages(operations: Vec<Operation>) -> Vec<String> {
    let issues = issues(operations).into_iter();
    issues.map(|issue| issue.message).collect()
}

fn refusal(parts: Vec<FilePart>, pieces: Vec<EditPiece>) -> String {
    messages(vec![operation(edit_of("/media/a", parts, pieces))]).join("; ")
}

#[test]
fn an_edit_says_what_the_whole_file_is() {
    let edit = good("/media/a");
    assert_eq!(edit.new_size(), 93);
    assert_eq!(edit.new_bytes(), 3);
    assert_eq!(messages(vec![operation(edit)]), NONE);
    // Longer at the end, shorter, another order of nothing: all without a dropped byte unseen.
    assert_eq!(refusal(vec![], vec![old(0, SIZE), new("more")]), "");
    assert_eq!(refusal(vec![part(60, 40)], vec![old(0, 60)]), "");
    let two_parts = vec![part(5, 10), part(0, 6)];
    assert_eq!(refusal(two_parts, vec![old(15, 85)]), "");
}

#[test]
fn a_dropped_byte_must_have_been_read() {
    let dropped = "An edit drops bytes of the file that are not in one of its checked parts";
    assert_eq!(refusal(vec![], vec![old(1, 99)]), dropped);
    assert_eq!(
        refusal(vec![part(0, 9)], vec![new("x"), old(10, 90)]),
        dropped
    );
    assert_eq!(
        refusal(vec![part(1, 9)], vec![new("x"), old(10, 90)]),
        dropped
    );
    assert_eq!(
        refusal(vec![part(0, 5), part(6, 4)], vec![old(10, 90)]),
        dropped
    );
    assert_eq!(refusal(vec![part(0, 10)], vec![old(10, 80)]), dropped);
    assert_eq!(refusal(vec![part(0, 10)], vec![]), dropped);
}

#[test]
fn kept_pieces_lie_in_the_file_in_its_order() {
    let order = "The kept pieces of a file must lie in it, in its order and without overlap";
    for pieces in [
        vec![old(50, 50), old(0, 50)],
        vec![old(0, 60), old(50, 50)],
        vec![old(0, 101)],
        vec![old(u64::MAX, 2)],
    ] {
        let all = vec![part(0, SIZE)];
        assert!(refusal(all, pieces.clone()).contains(order), "{pieces:?}");
    }
    let outside = "A checked part lies outside of the file";
    assert!(refusal(vec![part(95, 6)], vec![old(0, 95)]).contains(outside));
    assert!(refusal(vec![part(u64::MAX, 6)], vec![old(0, 95)]).contains(outside));
}

#[test]
fn an_edit_has_no_empty_piece_and_changes_something() {
    let empty = "A piece of an edit is empty";
    assert_eq!(
        refusal(vec![], vec![old(0, SIZE), new("")]),
        empty.to_owned() + "; An edit changes nothing"
    );
    assert_eq!(
        refusal(vec![], vec![old(0, 40), old(40, 60)]),
        "An edit changes nothing"
    );
}

#[test]
fn the_pieces_fit_the_new_bytes() {
    let mut edit = good("/media/a");
    edit.content = FileContent::new(*b"ti");
    let refused = ["The pieces of an edit do not fit its new bytes"];
    assert_eq!(messages(vec![operation(edit)]), refused);
}

#[test]
fn an_edit_has_limits() {
    let many = (0..=MAX_EDIT_PIECES)
        .map(|_| EditPiece::Zeros { length: 1 })
        .collect();
    assert!(refusal(vec![part(0, SIZE)], many).contains("more than 1000 pieces"));
    // The context of these tests allows 4 new bytes.
    let large = new(&"x".repeat(5));
    assert!(refusal(vec![], vec![old(0, SIZE), large]).contains("5 new bytes"));
    let zeros = EditPiece::Zeros { length: 1 << 53 };
    assert!(refusal(vec![], vec![old(0, SIZE), zeros]).contains("too large"));

    let change = |label: String| EditChange {
        label,
        before: None,
        after: None,
    };
    let mut edit = good("/media/a");
    edit.changes = vec![change("é".repeat(MAX_EDIT_TEXT)); MAX_EDIT_CHANGES];
    assert_eq!(messages(vec![operation(edit.clone())]), NONE);
    edit.changes.push(change("é".repeat(MAX_EDIT_TEXT + 1)));
    assert_eq!(messages(vec![operation(edit)]).len(), 2);
}

#[test]
fn the_edits_of_a_plan_have_a_limit_together() {
    let edit = |index: usize| {
        let mut edit = good(&format!("/media/{index}"));
        let text = "x".repeat(MAX_EDIT_TEXT);
        let change = EditChange {
            label: text.clone(),
            before: Some(text.clone()),
            after: Some(text),
        };
        edit.changes = vec![change; MAX_EDIT_CHANGES];
        operation(edit)
    };
    // 600,003 bytes each.
    assert_eq!(messages((0..55).map(edit).collect()), NONE);
    let refused = messages((0..58).map(edit).collect());
    assert_eq!(
        refused,
        ["The edits of a plan carry more than 33554432 bytes"]
    );
}

#[test]
fn a_file_is_edited_once_and_before_nothing_wrote_it() {
    let edit = || operation(good("/media/a"));
    assert_eq!(messages(vec![edit(), rename("/media/a", "b")]), NONE);
    assert_eq!(
        messages(vec![edit(), move_to("/media/a", "/media/x/a")]),
        NONE
    );
    assert_eq!(messages(vec![mkdir("/media"), edit()]).len(), 1);
    assert_eq!(messages(vec![edit(), edit()]).len(), 2);
    let written = messages(vec![copy("/media/b", "/media/a"), edit()]);
    assert!(written.contains(&"'/media/a' is written by an earlier operation".to_owned()));
    let moved = messages(vec![move_to("/media/a", "/media/b"), edit()]);
    assert!(moved.contains(&"'/media/a' is removed by an earlier operation".to_owned()));
    // Names that differ in case are one file here.
    let other_case = vec![operation(good("/mac/a")), operation(good("/mac/A"))];
    assert_ne!(messages(other_case), NONE);
}

#[test]
fn only_a_file_of_a_writable_root_is_edited() {
    let codes = |at: &str| -> Vec<_> {
        let issues = issues(vec![operation(good(at))]).into_iter();
        issues.map(|issue| issue.code).collect()
    };
    assert_eq!(codes("/backup/a"), ["ROOT_READ_ONLY"]);
    assert_eq!(codes("/media"), ["VALIDATION_ERROR"]);
    assert_eq!(
        codes("/media/a.zip//acme-zip.zip:/b"),
        ["ROOT_READ_ONLY", "VALIDATION_ERROR"]
    );
}

#[test]
fn a_piece_of_another_file_is_a_source() {
    let picture = |at: &str| EditPiece::File {
        path: path(at),
        part: part(0, 7),
    };
    let edit = edit_of("/media/a", vec![], vec![old(0, SIZE), picture("/media/p")]);
    assert_eq!(edit.new_size(), 107);
    assert_eq!(edit.sources(), [path("/media/a"), path("/media/p")]);
    assert_eq!(messages(vec![operation(edit)]), NONE);
    let itself = edit_of("/media/a", vec![], vec![old(0, SIZE), picture("/media/a")]);
    let refused = messages(vec![operation(itself)]);
    assert_eq!(refused, ["A piece of '/media/a' names the file itself"]);
}

#[test]
fn a_file_with_several_names_is_left_out_unless_agreed() {
    let mut edit = good("/media/a");
    assert!(!edit.is_left_out(None) && !edit.is_left_out(Some(1)));
    assert!(edit.is_left_out(Some(2)));
    edit.may_separate_links = true;
    assert!(!edit.is_left_out(Some(2)));
}
