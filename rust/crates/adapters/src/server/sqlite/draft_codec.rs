//! Counterpart of `packages/adapters-node/src/persistence/sqlite/draft-codec.ts`: the `draft_json` column
//! of the `jobs` table (ADR-0018), what a job waiting for Start holds. A clipboard draft (`transfer`) or
//! a plugin's plan template (`planTemplate`, ADR-0027).

use fdash_contracts::{
    Contract, JsonSink, Literal, PATH_SEGMENT_SCHEMA, PathSegmentDto, ReadError, Schema,
    TaggedOption, VfsPathDto, Wire,
};
use fdash_core_api::wire::{paths_from_dto, segments_from_dto, to_path_dto, to_segment_dto};
use fdash_domain::{
    ClipboardMode, ConflictPolicy, DomainError, JobDraft, PlanTemplateDraft, TemplateOperation,
    TransferDraft,
};
use fdash_json::{Json, WireText};

use super::plan_codec::{PATHS, tagged};
use crate::server::storage::stored::{Named, StoredName, TEXT, list, object, required, with_field};
use crate::server::storage::versioned_format::{Migration, VersionedFormat};

stored_names!(ClipboardMode);

stored_object! {
    struct StoredTransfer ["kind" = "transfer"] {
        required mode "mode": Named<ClipboardMode> = ClipboardMode::SCHEMA,
        required sources "sources": Vec<VfsPathDto> = &PATHS,
    }
}

stored_object! {
    struct StoredTemplateOperation {
        required operation_id "operationId": String = &TEXT,
        required input "input": Json = &Schema::Json,
        required inputs "inputs": Vec<VfsPathDto> = &PATHS,
        required declared_outputs "declaredOutputs": Vec<Vec<PathSegmentDto>> =
            &list(&list(&PATH_SEGMENT_SCHEMA)),
    }
}

stored_object! {
    struct StoredTemplate ["kind" = "planTemplate"] {
        required title "title": WireText = &TEXT,
        required plugin_id "pluginId": String = &TEXT,
        required plugin_version "pluginVersion": String = &TEXT,
        required operations "operations": Vec<StoredTemplateOperation> =
            &list(StoredTemplateOperation::SCHEMA),
        required conflict_policy "conflictPolicy": Named<ConflictPolicy> = ConflictPolicy::SCHEMA,
    }
}

static DRAFT: Schema = tagged!("kind":
    "transfer" => [required("mode", ClipboardMode::SCHEMA), required("sources", &PATHS)],
    "planTemplate" => [
        required("title", &TEXT),
        required("pluginId", &TEXT),
        required("pluginVersion", &TEXT),
        required("operations", &list(StoredTemplateOperation::SCHEMA)),
        required("conflictPolicy", ConflictPolicy::SCHEMA)
    ],
);

#[derive(Debug, Clone, PartialEq)]
enum StoredDraft {
    Transfer(StoredTransfer),
    Template(StoredTemplate),
}

impl Wire for StoredDraft {
    fn read(json: Json) -> Result<Self, ReadError> {
        let kind = json.as_object().and_then(|draft| draft.get("kind"));
        if kind == Some(&"transfer".into()) {
            return StoredTransfer::read(json).map(Self::Transfer);
        }
        StoredTemplate::read(json).map(Self::Template)
    }

    fn write<S: JsonSink>(&self, sink: &mut S) {
        match self {
            Self::Transfer(draft) => draft.write(sink),
            Self::Template(draft) => draft.write(sink),
        }
    }
}

static FORMAT: VersionedFormat = VersionedFormat {
    name: "job-draft",
    schema: &DRAFT,
    current_version: 2,
    migrations: &[Migration {
        // Drafts gained a kind (ADR-0027); every draft before was a clipboard draft.
        from: 1,
        migrate: |document| match document.get("kind") {
            Some(_) => document,
            None => with_field(document, "kind", "transfer".into()),
        },
    }],
};

pub(super) fn draft_to_column(draft: &JobDraft) -> String {
    FORMAT.encode_text(&match draft {
        JobDraft::Transfer(draft) => StoredDraft::Transfer(StoredTransfer {
            mode: Named(draft.mode),
            sources: draft.sources.iter().map(to_path_dto).collect(),
        }),
        JobDraft::PlanTemplate(draft) => StoredDraft::Template(StoredTemplate {
            title: draft.title.clone(),
            plugin_id: draft.plugin_id.clone(),
            plugin_version: draft.plugin_version.clone(),
            operations: draft.operations.iter().map(operation_to_stored).collect(),
            conflict_policy: Named(draft.conflict_policy),
        }),
    })
}

/// The stored draft, or why it cannot be read.
pub(super) fn draft_from_column(text: &str) -> Result<JobDraft, String> {
    let stored = FORMAT.decode_text(text)?;
    from_stored(stored).map_err(|error| format!("job-draft: {}", error.message))
}

fn operation_to_stored(operation: &TemplateOperation) -> StoredTemplateOperation {
    let outputs = operation.declared_outputs.iter();
    StoredTemplateOperation {
        operation_id: operation.operation_id.clone(),
        input: operation.input.clone(),
        inputs: operation.inputs.iter().map(to_path_dto).collect(),
        declared_outputs: outputs
            .map(|names| names.iter().map(to_segment_dto).collect())
            .collect(),
    }
}

fn from_stored(stored: StoredDraft) -> Result<JobDraft, DomainError> {
    match stored {
        StoredDraft::Transfer(draft) => Ok(JobDraft::Transfer(TransferDraft {
            mode: draft.mode.0,
            sources: paths_from_dto(&draft.sources)?,
        })),
        StoredDraft::Template(draft) => {
            let operations = draft.operations.into_iter().map(operation_from_stored);
            Ok(JobDraft::PlanTemplate(PlanTemplateDraft {
                operations: operations.collect::<Result<_, _>>()?,
                title: draft.title,
                plugin_id: draft.plugin_id,
                plugin_version: draft.plugin_version,
                conflict_policy: draft.conflict_policy.0,
            }))
        }
    }
}

fn operation_from_stored(
    stored: StoredTemplateOperation,
) -> Result<TemplateOperation, DomainError> {
    let outputs = stored.declared_outputs.iter();
    Ok(TemplateOperation {
        inputs: paths_from_dto(&stored.inputs)?,
        declared_outputs: outputs
            .map(|names| segments_from_dto(names))
            .collect::<Result<_, _>>()?,
        operation_id: stored.operation_id,
        input: stored.input,
    })
}
