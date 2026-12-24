//! Counterpart of the plan in `packages/adapters-node/src/persistence/sqlite/job-codec.ts`: the
//! `plan_json` column of the `jobs` table.

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use fdash_contracts::{
    Contract, JsonSink, Literal, OperationDto, PATH_SEGMENT_SCHEMA, PlanOrigin as PlanOriginDto,
    ReadError, Schema, TaggedOption, VFS_PATH_SCHEMA, VfsPathDto, Wire,
};
use fdash_core_api::wire::{
    from_path_dto, operation_from_dto, operation_to_dto, plain_text, to_path_dto,
};
use fdash_domain::{
    ConflictPolicy, DomainError, DomainErrorCode, FileContent, Operation, Plan, PlanId, PlanOrigin,
};
use fdash_json::{Json, WireText};

use crate::server::storage::stored::{NOT_EMPTY, Named, StoredName, TEXT, list, object, required};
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

/// An operation as stored: the wire form, but `writeFile` keeps its content, which the wire form
/// leaves out (P-13).
#[derive(Debug, Clone, PartialEq)]
enum StoredOperation {
    WriteFile(StoredWriteFile),
    Other(OperationDto),
}

impl Wire for StoredOperation {
    fn read(json: Json) -> Result<Self, ReadError> {
        let kind = json.as_object().and_then(|operation| operation.get("type"));
        if kind == Some(&"writeFile".into()) {
            return StoredWriteFile::read(json).map(Self::WriteFile);
        }
        OperationDto::read(json).map(Self::Other)
    }

    fn write<S: JsonSink>(&self, sink: &mut S) {
        match self {
            Self::WriteFile(operation) => operation.write(sink),
            Self::Other(operation) => operation.write(sink),
        }
    }
}

stored_object! {
    struct StoredPlan {
        required id "id": String = &NOT_EMPTY,
        required title "title": WireText = &TEXT,
        required origin "origin": PlanOriginDto = &ORIGIN,
        required operations "operations": Vec<StoredOperation> = &list(&OPERATION),
        required conflict_policy "conflictPolicy": Named<ConflictPolicy> = ConflictPolicy::SCHEMA,
    }
}

static FORMAT: VersionedFormat = VersionedFormat {
    name: "job-plan",
    schema: StoredPlan::SCHEMA,
    current_version: 1,
    migrations: &[],
};

pub(super) fn plan_to_column(plan: &Plan) -> String {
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
    })
}

/// The stored plan, or why it cannot be read.
pub(super) fn plan_from_column(text: &str) -> Result<Plan, String> {
    let stored = FORMAT.decode_text(text)?;
    from_stored(stored).map_err(|error| format!("job-plan: {}", error.message))
}

fn operation_to_stored(operation: &Operation) -> StoredOperation {
    match operation {
        Operation::WriteFile { path, content } => StoredOperation::WriteFile(StoredWriteFile {
            path: to_path_dto(path),
            content: STANDARD.encode(content.as_bytes()),
        }),
        other => StoredOperation::Other(operation_to_dto(other)),
    }
}

fn from_stored(stored: StoredPlan) -> Result<Plan, DomainError> {
    let operations = stored.operations.iter().map(operation_from_stored);
    Ok(Plan {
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
    })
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
        StoredOperation::Other(operation) => operation_from_dto(operation, None),
    }
}
