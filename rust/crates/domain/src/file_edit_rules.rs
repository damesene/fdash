//! What makes the edit of a file valid, as far as that shows without the file.

use crate::file_edit::{EditPiece, FileEdit, FilePart};

/// Most pieces, and most checked parts, of one edit.
pub const MAX_EDIT_PIECES: usize = 1_000;
/// Most changes in words of one edit.
pub const MAX_EDIT_CHANGES: usize = 200;
/// Most characters of one text for people.
pub const MAX_EDIT_TEXT: usize = 1_000;
/// Most bytes that the edits of one plan carry, new content and texts together: a message to a worker
/// holds 64 MiB, and a stored plan is base64.
pub const MAX_PLAN_EDIT_BYTES: usize = 32 * 1024 * 1024;
/// The largest number JavaScript counts exactly.
const MAX_SIZE: u64 = (1 << 53) - 1;

/// What is wrong with an edit whatever the file holds; `max_new_bytes`: `jobs.maxWriteFileBytes`.
pub(crate) fn problems_of(edit: &FileEdit, max_new_bytes: u64) -> Vec<String> {
    let mut problems = Vec::new();
    limits(edit, max_new_bytes, &mut problems);
    if problems.is_empty() {
        pieces(edit, &mut problems);
    }
    problems
}

fn limits(edit: &FileEdit, max_new_bytes: u64, problems: &mut Vec<String>) {
    let new_bytes = edit.new_bytes();
    if u64::try_from(edit.content.len()).ok() != Some(new_bytes) {
        problems.push("The pieces of an edit do not fit its new bytes".to_owned());
    }
    if new_bytes > max_new_bytes {
        problems.push(format!(
            "An edit brings {new_bytes} new bytes, more than the limit of {max_new_bytes}"
        ));
    }
    if edit.pieces.len() > MAX_EDIT_PIECES || edit.expected.parts.len() > MAX_EDIT_PIECES {
        problems.push(format!(
            "An edit has more than {MAX_EDIT_PIECES} pieces or checked parts"
        ));
    }
    if edit.changes.len() > MAX_EDIT_CHANGES {
        problems.push(format!(
            "An edit names more than {MAX_EDIT_CHANGES} changes"
        ));
    }
    let is_long = |text: &str| text.chars().nth(MAX_EDIT_TEXT).is_some();
    let texts = edit.changes.iter().flat_map(|change| {
        let texts = [
            Some(&change.label),
            change.before.as_ref(),
            change.after.as_ref(),
        ];
        texts.into_iter().flatten()
    });
    if texts.into_iter().any(|text| is_long(text)) {
        problems.push(format!(
            "A text of an edit is longer than {MAX_EDIT_TEXT} characters"
        ));
    }
    if edit.new_size() > MAX_SIZE || edit.expected.size > MAX_SIZE {
        problems.push("An edit makes a file that is too large".to_owned());
    }
}

fn pieces(edit: &FileEdit, problems: &mut Vec<String>) {
    let size = edit.expected.size;
    let parts = &edit.expected.parts;
    if parts
        .iter()
        .any(|part| end_of(part.offset, part.length).is_none_or(|end| end > size))
    {
        problems.push("A checked part lies outside of the file".to_owned());
    }
    if edit.pieces.iter().any(|piece| match piece {
        EditPiece::File { part, .. } => end_of(part.offset, part.length).is_none(),
        _ => false,
    }) {
        problems.push("A piece of another file is too large".to_owned());
    }
    if edit.pieces.iter().any(|piece| piece.length() == 0) {
        problems.push("A piece of an edit is empty".to_owned());
    }
    let mut dropped = Vec::new();
    let mut kept_to = 0;
    for piece in &edit.pieces {
        let EditPiece::Old { offset, length } = piece else {
            continue;
        };
        let end = end_of(*offset, *length).filter(|end| *end <= size && *offset >= kept_to);
        let Some(end) = end else {
            problems.push(
                "The kept pieces of a file must lie in it, in its order and without overlap"
                    .to_owned(),
            );
            return;
        };
        dropped.push((kept_to, *offset));
        kept_to = end;
    }
    dropped.push((kept_to, size));
    dropped.retain(|(start, end)| start < end);
    if dropped.is_empty() && edit.new_size() == size {
        problems.push("An edit changes nothing".to_owned());
    }
    if !dropped.iter().all(|gap| is_covered(*gap, parts)) {
        problems.push(
            "An edit drops bytes of the file that are not in one of its checked parts".to_owned(),
        );
    }
}

fn end_of(offset: u64, length: u64) -> Option<u64> {
    offset.checked_add(length)
}

/// Whether the parts together hold every byte of the gap.
fn is_covered((start, end): (u64, u64), parts: &[FilePart]) -> bool {
    let mut ranges: Vec<_> = parts
        .iter()
        .map(|part| (part.offset, part.offset.saturating_add(part.length)))
        .collect();
    ranges.sort_unstable();
    let mut covered = start;
    for (from, to) in ranges {
        if from > covered {
            break;
        }
        covered = covered.max(to);
    }
    covered >= end
}
