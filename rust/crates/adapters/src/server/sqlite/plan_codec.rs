//! The `plan_json` column of the `jobs` table.

use std::collections::BTreeSet;

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use fdash_contracts::{
    Contract, JsonSink, Literal, OperationDto, PATH_SEGMENT_SCHEMA, PlanOrigin as PlanOriginDto,
    ReadError, Schema, TaggedOption, VFS_PATH_SCHEMA, VfsPathDto, Wire,
};
use fdash_core_api::wire::{
    count_from_dto, count_to_dto, from_path_dto, operation_from_dto, operation_to_dto, plain_text,
    to_path_dto,
};
use fdash_domain::{
    ConflictPolicy, DomainError, DomainErrorCode, FileContent, Operation, Plan, PlanChoices,
    PlanId, PlanOrigin, RootId,
};
use fdash_json::{Json, WireText};

use super::file_edit_codec::{StoredEdit, edit_from_stored, edit_to_stored};
use crate::server::storage::stored::{
    NOT_EMPTY, Named, StoredName, TEXT, WHOLE, list, object, required,
};
use crate::server::storage::versioned_format::VersionedFormat;

/// Paths as stored: structured, names as segments, so names that are not UTF-8 never become lone
/// surrogates in JSON or SQLite (G15).
pub(super) static PATHS: Schema = list(&VFS_PATH_SCHEMA);

/// The values of a tag and the fields beside it.
macro_rules! tagged {
    ($tag:literal: $($text:literal => [$($field:expr),*]),+ $(,)?) => {
        Schema::Tagged {
            tag: $tag,
            options: &[$(TaggedOption {
                values: &[Literal::Text($text)],
                schema: &object(&[
                    required($tag, &Schema::Values(&[Literal::Text($text)])),
                    $($field),*
                ]),
            }),+],
        }
    };
}
pub(super) use tagged;

static OPERATION: Schema = tagged!("type":
    "mkdir" => [required("path", &VFS_PATH_SCHEMA)],
    "copy" => [required("from", &VFS_PATH_SCHEMA), required("to", &VFS_PATH_SCHEMA)],
    "move" => [required("from", &VFS_PATH_SCHEMA), required("to", &VFS_PATH_SCHEMA)],
    "rename" => [required("path", &VFS_PATH_SCHEMA), required("newName", &PATH_SEGMENT_SCHEMA)],
    "delete" => [required("path", &VFS_PATH_SCHEMA)],
    "writeFile" => [required("path", &VFS_PATH_SCHEMA), required("contentBase64", &TEXT)],
    "editFile" => [required("edit", StoredEdit::SCHEMA)],
    "pluginOperation" => [
        required("pluginId", &TEXT),
        required("operationId", &TEXT),
        required("input", &Schema::Json),
        required("inputs", &PATHS),
        required("declaredOutputs", &PATHS)
    ],
);

static ORIGIN: Schema = tagged!("kind":
    "core" => [],
    "plugin" => [required("pluginId", &TEXT)],
);

stored_object! {
    struct StoredWriteFile ["type" = "writeFile"] {
        required path "path": VfsPathDto = &VFS_PATH_SCHEMA,
        required content "contentBase64": String = &TEXT,
    }
}

stored_object! {
    struct StoredEditFile ["type" = "editFile"] {
        required edit "edit": StoredEdit = StoredEdit::SCHEMA,
    }
}

/// An operation as stored: the wire form, but `writeFile` keeps its content and an edit all of itself,
/// which the wire form leaves out (P-13).
#[derive(Debug, Clone, PartialEq)]
enum StoredOperation {
    WriteFile(StoredWriteFile),
    EditFile(StoredEditFile),
    Other(OperationDto),
}

impl Wire for StoredOperation {
    fn read(json: Json) -> Result<Self, ReadError> {
        let kind = json.as_object().and_then(|operation| operation.get("type"));
        if kind == Some(&"writeFile".into()) {
            return StoredWriteFile::read(json).map(Self::WriteFile);
        }
        if kind == Some(&"editFile".into()) {
            return StoredEditFile::read(json).map(Self::EditFile);
        }
        OperationDto::read(json).map(Self::Other)
    }

    fn write<S: JsonSink>(&self, sink: &mut S) {
        match self {
            Self::WriteFile(operation) => operation.write(sink),
            Self::EditFile(operation) => operation.write(sink),
            Self::Other(operation) => operation.write(sink),
        }
    }
}

/// Places of operations in the plan as it was proposed.
static INDEXES: Schema = list(&WHOLE);

stored_object! {
    struct StoredPlan {
        required id "id": String = &NOT_EMPTY,
        required title "title": WireText = &TEXT,
        required origin "origin": PlanOriginDto = &ORIGIN,
        required operations "operations": Vec<StoredOperation> = &list(&OPERATION),
        required conflict_policy "conflictPolicy": Named<ConflictPolicy> = ConflictPolicy::SCHEMA,
        optional disks "disks": Vec<String> = &list(&TEXT),
        optional excluded "excluded": Vec<u64> = &INDEXES,
        optional separated "separated": Vec<u64> = &INDEXES,
    }
}

static FORMAT: VersionedFormat = VersionedFormat {
    name: "job-plan",
    schema: StoredPlan::SCHEMA,
    current_version: 1,
    migrations: &[],
};

/// What the column holds.
#[derive(Default)]
pub(super) struct PlanOfJob {
    /// The disks it is for (`e:305419896`, ADR-0044).
    pub(super) disks: Vec<(RootId, u64)>,
    pub(super) choices: PlanChoices,
}

pub(super) fn plan_to_column(
    plan: &Plan,
    disks: &[(RootId, u64)],
    choices: &PlanChoices,
) -> String {
    let indexes = |chosen: &BTreeSet<usize>| {
        let chosen = chosen.iter().map(|index| count_to_dto(*index));
        (chosen.len() > 0).then(|| chosen.collect())
    };
    let stored_disk = |(root, number): &(RootId, u64)| format!("{root}:{number}");
    let origin = match &plan.origin {
        PlanOrigin::Core => PlanOriginDto::Core,
        PlanOrigin::Plugin { plugin_id } => {
            PlanOriginDto::Plugin(fdash_contracts::PlanOriginPlugin {
                plugin_id: plugin_id.as_str().into(),
            })
        }
    };
    FORMAT.encode_text(&StoredPlan {
        id: plan.id.to_string(),
        title: plan.title.clone(),
        origin,
        operations: plan.operations.iter().map(operation_to_stored).collect(),
        conflict_policy: Named(plan.conflict_policy),
        disks: (!disks.is_empty()).then(|| disks.iter().map(stored_disk).collect()),
        excluded: indexes(&choices.excluded),
        separated: indexes(&choices.separate_links),
    })
}

/// The stored plan with what belongs to it, or why it cannot be read.
pub(super) fn plan_from_column(text: &str) -> Result<(Plan, PlanOfJob), String> {
    let stored = FORMAT.decode_text(text)?;
    from_stored(stored).map_err(|error| format!("job-plan: {}", error.message))
}

fn operation_to_stored(operation: &Operation) -> StoredOperation {
    match operation {
        Operation::WriteFile { path, content } => StoredOperation::WriteFile(StoredWriteFile {
            path: to_path_dto(path),
            content: STANDARD.encode(content.as_bytes()),
        }),
        Operation::EditFile(edit) => StoredOperation::EditFile(StoredEditFile {
            edit: edit_to_stored(edit),
        }),
        other => StoredOperation::Other(operation_to_dto(other)),
    }
}

fn from_stored(stored: StoredPlan) -> Result<(Plan, PlanOfJob), DomainError> {
    let indexes = |chosen: &Option<Vec<u64>>| -> BTreeSet<usize> {
        let chosen = chosen.iter().flatten();
        chosen.map(|index| count_from_dto(*index)).collect()
    };
    let choices = PlanChoices {
        excluded: indexes(&stored.excluded),
        separate_links: indexes(&stored.separated),
    };
    let operations = stored.operations.iter().map(operation_from_stored);
    let disk = |text: &String| {
        let (root, number) = text.split_once(':')?;
        Some((RootId::parse(root).ok()?, number.parse().ok()?))
    };
    let disks = stored.disks.iter().flatten().map(disk);
    let unreadable = || {
        let message = "A disk of the job is not readable";
        DomainError::new(DomainErrorCode::ValidationError, message)
    };
    let disks = disks.collect::<Option<_>>().ok_or_else(unreadable)?;
    let plan = Plan {
        operations: operations.collect::<Result<_, _>>()?,
        id: PlanId::parse(&stored.id)?,
        title: stored.title,
        origin: match &stored.origin {
            PlanOriginDto::Core => PlanOrigin::Core,
            PlanOriginDto::Plugin(plugin) => PlanOrigin::Plugin {
                plugin_id: plain_text(&plugin.plugin_id)?,
            },
        },
        conflict_policy: stored.conflict_policy.0,
    };
    Ok((plan, PlanOfJob { disks, choices }))
}

fn operation_from_stored(stored: &StoredOperation) -> Result<Operation, DomainError> {
    match stored {
        StoredOperation::WriteFile(write) => {
            let content = STANDARD.decode(&write.content).map_err(|_| {
                let message = "The content of a writeFile operation is not base64";
                DomainError::new(DomainErrorCode::ValidationError, message)
            })?;
            Ok(Operation::WriteFile {
                path: from_path_dto(&write.path)?,
                content: FileContent::new(content),
            })
        }
        StoredOperation::EditFile(stored) => {
            let edit = edit_from_stored(&stored.edit)?;
            Ok(Operation::EditFile(Box::new(edit)))
        }
        StoredOperation::Other(operation) => operation_from_dto(operation, None, None),
    }
}
