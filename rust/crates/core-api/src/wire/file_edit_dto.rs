//! The edit of a file between domain and wire form (ADR-0049).
//!
//! In a plan it is a `writeFile` with a summary for people. How it is made reaches only the worker, in a
//! message of its own, and the new bytes on the binary stream of the operation.

use fdash_contracts as dto;
use fdash_domain::{
    DomainError, DomainErrorCode, EditChange, EditPiece, ExpectedFile, FileContent, FileEdit,
    FilePart, Plan, Sha256Sum, VfsPath, hex_bytes,
};
use sha2::{Digest as _, Sha256};

use super::count_to_dto;
use super::path_dto::{from_path_dto, to_path_dto};
use super::plan_dto::write_file_digest;

pub(super) fn edit_to_dto(edit: &FileEdit) -> dto::OperationWriteFile {
    dto::OperationWriteFile {
        path: to_path_dto(&edit.path),
        size: edit.new_size(),
        sha256: write_file_digest(&edit.content).to_owned(),
        edit: Some(dto::FileEditSummaryDto {
            old_size: edit.expected.size,
            new_bytes: count_to_dto(edit.content.len()),
            bytes_to_write: edit.new_size(),
            hard_links: edit.links,
            takes_from: other_files(edit),
            changes: edit.changes.iter().map(change_to_dto).collect(),
            keeps_time: edit.keep_time,
        }),
    }
}

/// The files besides the edited one whose bytes go in, each once.
fn other_files(edit: &FileEdit) -> Vec<dto::VfsPathDto> {
    let mut paths: Vec<&VfsPath> = Vec::new();
    for piece in &edit.pieces {
        if let EditPiece::File { path, .. } = piece
            && !paths.contains(&path)
        {
            paths.push(path);
        }
    }
    paths.into_iter().map(to_path_dto).collect()
}

fn change_to_dto(change: &EditChange) -> dto::EditChange {
    dto::EditChange {
        label: change.label.as_str().into(),
        before: change.before.as_deref().map(Into::into),
        after: change.after.as_deref().map(Into::into),
    }
}

/// How the worker makes the edits of a plan.
pub fn file_edits_to_dto(plan: &Plan) -> Vec<dto::WorkerFileEdit> {
    let edits = plan.edits();
    edits
        .map(|(index, edit)| dto::WorkerFileEdit {
            operation_index: count_to_dto(index),
            expected: dto::WorkerFileEditExpected {
                size: edit.expected.size,
                mtime_ms: edit.expected.mtime_ms,
                parts: edit.expected.parts.iter().map(part_to_dto).collect(),
            },
            pieces: edit.pieces.iter().map(piece_to_dto).collect(),
            separate_links: edit.may_separate_links,
        })
        .collect()
}

fn part_to_dto(part: &FilePart) -> dto::WorkerFileEditExpectedPartsItem {
    dto::WorkerFileEditExpectedPartsItem {
        offset: part.offset,
        length: part.length,
        sha256: sha256_text(&part.sha256),
    }
}

fn piece_to_dto(piece: &EditPiece) -> dto::WorkerFileEditPiecesItem {
    use dto::WorkerFileEditPiecesItem as Dto;
    match piece {
        EditPiece::Old { offset, length } => Dto::Old(dto::WorkerFileEditPiecesItemOld {
            offset: *offset,
            length: *length,
        }),
        EditPiece::New { length } => Dto::New(dto::WorkerFileEditPiecesItemNew { length: *length }),
        EditPiece::Zeros { length } => {
            Dto::Zeros(dto::WorkerFileEditPiecesItemZeros { length: *length })
        }
        EditPiece::File { path, part } => Dto::File(dto::WorkerFileEditPiecesItemFile {
            path: to_path_dto(path),
            part: dto::WorkerFileEditPiecesItemFilePart {
                offset: part.offset,
                length: part.length,
                sha256: sha256_text(&part.sha256),
            },
        }),
    }
}

/// The edit as the worker makes it: `write` and its `summary` from the plan, `edit` from the message
/// beside it, `content` from the stream, which has to be what the plan names.
pub(super) fn edit_from_dto(
    write: &dto::OperationWriteFile,
    summary: &dto::FileEditSummaryDto,
    edit: &dto::WorkerFileEdit,
    content: &FileContent,
) -> Result<FileEdit, DomainError> {
    if write_file_digest(content) != write.sha256 {
        return Err(refused(
            "The new bytes of an edit do not match their digest",
        ));
    }
    let pieces = edit.pieces.iter().map(piece_from_dto);
    let changes = summary.changes.iter().map(change_from_dto);
    let mut made = FileEdit::new(
        from_path_dto(&write.path)?,
        ExpectedFile {
            size: edit.expected.size,
            mtime_ms: edit.expected.mtime_ms,
            parts: edit
                .expected
                .parts
                .iter()
                .map(|part| file_part(part.offset, part.length, &part.sha256))
                .collect::<Result<_, _>>()?,
        },
        pieces.collect::<Result<_, _>>()?,
        content.clone(),
        changes.collect(),
        summary.keeps_time,
    );
    made.links = summary.hard_links;
    made.may_separate_links = edit.separate_links;
    if made.new_size() != write.size || made.new_bytes() != count_to_dto(content.len()) {
        return Err(refused("The pieces of an edit do not fit the plan"));
    }
    Ok(made)
}

fn change_from_dto(change: &dto::EditChange) -> EditChange {
    EditChange {
        label: change.label.to_string_lossy().into(),
        before: change
            .before
            .as_ref()
            .map(|text| text.to_string_lossy().into()),
        after: change
            .after
            .as_ref()
            .map(|text| text.to_string_lossy().into()),
    }
}

fn piece_from_dto(piece: &dto::WorkerFileEditPiecesItem) -> Result<EditPiece, DomainError> {
    use dto::WorkerFileEditPiecesItem as Dto;
    Ok(match piece {
        Dto::Old(old) => EditPiece::Old {
            offset: old.offset,
            length: old.length,
        },
        Dto::New(new) => EditPiece::New { length: new.length },
        Dto::Zeros(zeros) => EditPiece::Zeros {
            length: zeros.length,
        },
        Dto::File(file) => EditPiece::File {
            path: from_path_dto(&file.path)?,
            part: file_part(file.part.offset, file.part.length, &file.part.sha256)?,
        },
    })
}

/// Bytes of a file with their digest as text.
pub fn file_part(offset: u64, length: u64, sha256: &str) -> Result<FilePart, DomainError> {
    let sha256 = sha256_from_text(sha256)?;
    Ok(FilePart {
        offset,
        length,
        sha256,
    })
}

/// The only form of a digest on the wire and in storage: 64 lower-case hex digits.
pub fn sha256_text(sum: &Sha256Sum) -> String {
    let digits = sum.iter().flat_map(|byte| [byte >> 4, byte & 15]);
    let digits = digits.filter_map(|digit| char::from_digit(digit.into(), 16));
    digits.collect()
}

pub fn sha256_from_text(text: &str) -> Result<Sha256Sum, DomainError> {
    let sum = hex_bytes(text).and_then(|bytes| Sha256Sum::try_from(bytes).ok());
    sum.ok_or_else(|| {
        let message = "A SHA-256 digest is not 64 hex digits";
        DomainError::new(DomainErrorCode::ValidationError, message)
    })
}

pub(super) fn sha256_of(bytes: &[u8]) -> String {
    sha256_text(&Sha256::digest(bytes).into())
}

fn refused(message: &str) -> DomainError {
    DomainError::new(DomainErrorCode::ProtocolError, message)
}
