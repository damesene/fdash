//! Counterpart of `packages/adapters-node/src/persistence/sqlite/step-intent-codec.ts`: the `intent_json`
//! column of `job_steps` (schema 7), what a step was about to do, kept while its status is `started`.

use fdash_contracts::{
    Literal, Schema, WorkerRecordedStep, WorkerRecordedStepStarted, WorkerRecordedStepStartedIntent,
};
use fdash_core_api::wire::{intended_step_to_dto, recorded_step_from_dto, to_path_dto};
use fdash_domain::{EntryKind, IntendedStep, RecordedStep, StepRef, VfsPath};

use super::job_codec::SIZE;
use crate::server::storage::stored::{StoredName, TEXT, object, optional, required};
use crate::server::storage::versioned_format::VersionedFormat;

stored_names!(EntryKind);

static TIME: Schema = Schema::Number {
    whole: false,
    checks: &[],
};

static YES: Schema = Schema::Values(&[Literal::Bool(true)]);

static INTENT: Schema = object(&[
    required(
        "source",
        &object(&[
            required("kind", EntryKind::SCHEMA),
            optional("size", &SIZE),
            required("mtimeMs", &TIME),
            optional("identity", &TEXT),
            optional("born", &TEXT),
            optional("bornUncertain", &YES),
        ]),
    ),
    optional("lookalike", &YES),
    optional("emptied", &YES),
    optional("copied", &YES),
]);

static FORMAT: VersionedFormat = VersionedFormat {
    name: "job-step-intent",
    schema: &INTENT,
    current_version: 1,
    migrations: &[],
};

pub(super) fn intent_to_column(step: &IntendedStep) -> String {
    FORMAT.encode_text(&intended_step_to_dto(step).intent)
}

/// The begun step with its stored intent, or `None` when the intent cannot be read.
pub(super) fn begun_step(step_ref: &StepRef, target: &VfsPath, json: &str) -> Option<RecordedStep> {
    let intent: WorkerRecordedStepStartedIntent = FORMAT.decode_text(json).ok()?;
    let step = WorkerRecordedStep::Started(WorkerRecordedStepStarted {
        r#ref: step_ref.as_str().into(),
        target: to_path_dto(target),
        intent,
    });
    recorded_step_from_dto(&step).ok()
}
