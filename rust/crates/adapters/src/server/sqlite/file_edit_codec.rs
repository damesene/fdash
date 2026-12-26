//! The edit of a file in the stored plan of a job (ADR-0049).

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use fdash_contracts::{
    Contract, JsonSink, Literal, ReadError, Schema, TaggedOption, VFS_PATH_SCHEMA, VfsPathDto, Wire,
};
use fdash_core_api::wire::{file_part, from_path_dto, sha256_text, to_path_dto};
use fdash_domain::{
    DomainError, DomainErrorCode, EditChange, EditPiece, ExpectedFile, FileContent, FileEdit,
    FilePart,
};
use fdash_json::Json;

use super::plan_codec::tagged;
use crate::server::storage::stored::{TEXT, WHOLE, list, object, required};

/// `z.int()`.
static TIME: Schema = Schema::Number {
    whole: true,
    checks: &[],
};

stored_object! {
    pub(super) struct StoredPart {
        required offset "offset": u64 = &WHOLE,
        required length "length": u64 = &WHOLE,
        required sha256 "sha256": String = &TEXT,
    }
}

stored_object! {
    pub(super) struct StoredExpected {
        required size "size": u64 = &WHOLE,
        required mtime_ms "mtimeMs": i64 = &TIME,
        required parts "parts": Vec<StoredPart> = &list(StoredPart::SCHEMA),
    }
}

stored_object! {
    pub(super) struct StoredChange {
        required label "label": String = &TEXT,
        optional before "before": String = &TEXT,
        optional after "after": String = &TEXT,
    }
}

static PIECE: Schema = tagged!("kind":
    "old" => [required("offset", &WHOLE), required("length", &WHOLE)],
    "new" => [required("length", &WHOLE)],
    "zeros" => [required("length", &WHOLE)],
    "file" => [required("path", &VFS_PATH_SCHEMA), required("part", StoredPart::SCHEMA)],
);

stored_object! {
    pub(super) struct StoredOld ["kind" = "old"] {
        required offset "offset": u64 = &WHOLE,
        required length "length": u64 = &WHOLE,
    }
}

stored_object! {
    pub(super) struct StoredNew ["kind" = "new"] {
        required length "length": u64 = &WHOLE,
    }
}

stored_object! {
    pub(super) struct StoredZeros ["kind" = "zeros"] {
        required length "length": u64 = &WHOLE,
    }
}

stored_object! {
    pub(super) struct StoredOtherFile ["kind" = "file"] {
        required path "path": VfsPathDto = &VFS_PATH_SCHEMA,
        required part "part": StoredPart = StoredPart::SCHEMA,
    }
}

#[derive(Debug, Clone, PartialEq)]
pub(super) enum StoredPiece {
    Old(StoredOld),
    New(StoredNew),
    Zeros(StoredZeros),
    File(StoredOtherFile),
}

impl Wire for StoredPiece {
    fn read(json: Json) -> Result<Self, ReadError> {
        let is = |kind: &str| {
            let found = json.as_object().and_then(|piece| piece.get("kind"));
            found == Some(&kind.into())
        };
        // The schema lets only these kinds through.
        if is("old") {
            StoredOld::read(json).map(Self::Old)
        } else if is("new") {
            StoredNew::read(json).map(Self::New)
        } else if is("zeros") {
            StoredZeros::read(json).map(Self::Zeros)
        } else {
            StoredOtherFile::read(json).map(Self::File)
        }
    }

    fn write<S: JsonSink>(&self, sink: &mut S) {
        match self {
            Self::Old(piece) => piece.write(sink),
            Self::New(piece) => piece.write(sink),
            Self::Zeros(piece) => piece.write(sink),
            Self::File(piece) => piece.write(sink),
        }
    }
}

stored_object! {
    /// The way to the new file; a plan read again makes exactly what the user agreed to.
    pub(super) struct StoredEdit {
        required path "path": VfsPathDto = &VFS_PATH_SCHEMA,
        required expected "expected": StoredExpected = StoredExpected::SCHEMA,
        required pieces "pieces": Vec<StoredPiece> = &list(&PIECE),
        required content "contentBase64": String = &TEXT,
        required changes "changes": Vec<StoredChange> = &list(StoredChange::SCHEMA),
        required keep_time "keepTime": bool = &Schema::Bool,
        optional links "links": u64 = &WHOLE,
        required separate_links "separateLinks": bool = &Schema::Bool,
    }
}

pub(super) fn edit_to_stored(edit: &FileEdit) -> StoredEdit {
    let changes = edit.changes.iter().map(|change| StoredChange {
        label: change.label.clone(),
        before: change.before.clone(),
        after: change.after.clone(),
    });
    StoredEdit {
        path: to_path_dto(&edit.path),
        expected: StoredExpected {
            size: edit.expected.size,
            mtime_ms: edit.expected.mtime_ms,
            parts: edit.expected.parts.iter().map(part_to_stored).collect(),
        },
        pieces: edit.pieces.iter().map(piece_to_stored).collect(),
        content: STANDARD.encode(edit.content.as_bytes()),
        changes: changes.collect(),
        keep_time: edit.keep_time,
        links: edit.links,
        separate_links: edit.may_separate_links,
    }
}

fn part_to_stored(part: &FilePart) -> StoredPart {
    StoredPart {
        offset: part.offset,
        length: part.length,
        sha256: sha256_text(&part.sha256),
    }
}

fn piece_to_stored(piece: &EditPiece) -> StoredPiece {
    match piece {
        EditPiece::Old { offset, length } => StoredPiece::Old(StoredOld {
            offset: *offset,
            length: *length,
        }),
        EditPiece::New { length } => StoredPiece::New(StoredNew { length: *length }),
        EditPiece::Zeros { length } => StoredPiece::Zeros(StoredZeros { length: *length }),
        EditPiece::File { path, part } => StoredPiece::File(StoredOtherFile {
            path: to_path_dto(path),
            part: part_to_stored(part),
        }),
    }
}

pub(super) fn edit_from_stored(stored: &StoredEdit) -> Result<FileEdit, DomainError> {
    let content = STANDARD.decode(&stored.content).map_err(|_| {
        let message = "The new bytes of an edit are not base64";
        DomainError::new(DomainErrorCode::ValidationError, message)
    })?;
    let parts = stored.expected.parts.iter().map(part_from_stored);
    let changes = stored.changes.iter().map(|change| EditChange {
        label: change.label.clone(),
        before: change.before.clone(),
        after: change.after.clone(),
    });
    let expected = ExpectedFile {
        size: stored.expected.size,
        mtime_ms: stored.expected.mtime_ms,
        parts: parts.collect::<Result<_, _>>()?,
    };
    let pieces = stored.pieces.iter().map(piece_from_stored);
    let mut edit = FileEdit::new(
        from_path_dto(&stored.path)?,
        expected,
        pieces.collect::<Result<_, _>>()?,
        FileContent::new(content),
        changes.collect(),
        stored.keep_time,
    );
    edit.links = stored.links;
    edit.may_separate_links = stored.separate_links;
    Ok(edit)
}

fn part_from_stored(part: &StoredPart) -> Result<FilePart, DomainError> {
    file_part(part.offset, part.length, &part.sha256)
}

fn piece_from_stored(piece: &StoredPiece) -> Result<EditPiece, DomainError> {
    Ok(match piece {
        StoredPiece::Old(old) => EditPiece::Old {
            offset: old.offset,
            length: old.length,
        },
        StoredPiece::New(new) => EditPiece::New { length: new.length },
        StoredPiece::Zeros(zeros) => EditPiece::Zeros {
            length: zeros.length,
        },
        StoredPiece::File(file) => EditPiece::File {
            path: from_path_dto(&file.path)?,
            part: part_from_stored(&file.part)?,
        },
    })
}
