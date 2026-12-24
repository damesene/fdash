//! Counterpart of `packages/adapters-node/src/persistence/sqlite/step-intent-codec.ts`: the `intent_json`
//! column of `job_steps` (schema 7), what a step was about to do, kept while its status is `started`,
//! and after its end when a retry may need it.

use fdash_contracts::{Literal, Schema, WorkerRecordedStepStartedIntent};
use fdash_core_api::wire::{intended_step_to_dto, recorded_intent_from_dto};
use fdash_domain::{EntryKind, IntendedStep, StepIntent};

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
    optional("weak", &YES),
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

/// The stored intent, or `None` when it cannot be read.
pub(super) fn intent_from_column(json: &str) -> Option<StepIntent> {
    let intent: WorkerRecordedStepStartedIntent = FORMAT.decode_text(json).ok()?;
    recorded_intent_from_dto(&intent).ok()
}
