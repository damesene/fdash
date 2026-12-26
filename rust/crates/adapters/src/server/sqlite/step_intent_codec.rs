//! The `intent_json` column of `job_steps` (schema 7), what a step was about to do, kept also after its end for a
//! retry and for an undo, and the `made_json` columns (schema 12), what the job made.

use fdash_contracts::{Literal, Schema, WorkerRecordedStepStartedIntent, WorkerStepMade};
use fdash_core_api::wire::{
    intended_step_to_dto, made_from_dto, made_to_dto, recorded_intent_from_dto,
};
use fdash_domain::{EntryKind, IntendedStep, ItemMark, StepIntent};

use super::job_codec::SIZE;
use crate::server::storage::stored::{StoredName, TEXT, object, optional, required};
use crate::server::storage::versioned_format::VersionedFormat;

stored_names!(EntryKind);

static TIME: Schema = Schema::Number {
    whole: false,
    checks: &[],
};

static YES: Schema = Schema::Values(&[Literal::Bool(true)]);

static MARK: Schema = object(&[
    required("kind", EntryKind::SCHEMA),
    optional("size", &SIZE),
    required("mtimeMs", &TIME),
    optional("identity", &TEXT),
    optional("born", &TEXT),
    optional("bornUncertain", &YES),
]);

static INTENT: Schema = object(&[
    required("source", &MARK),
    optional("replaced", &YES),
    optional("lookalike", &YES),
    optional("emptied", &YES),
    optional("copied", &YES),
    optional("weak", &YES),
    optional(
        "edit",
        &object(&[required("result", &TEXT), required("old", &MARK)]),
    ),
]);

static FORMAT: VersionedFormat = VersionedFormat {
    name: "job-step-intent",
    schema: &INTENT,
    current_version: 1,
    migrations: &[],
};

static MADE_FORMAT: VersionedFormat = VersionedFormat {
    name: "job-item-made",
    schema: &MARK,
    current_version: 1,
    migrations: &[],
};

pub(super) fn made_to_column(made: &ItemMark) -> String {
    MADE_FORMAT.encode_text(&made_to_dto(made))
}

/// The stored mark, or `None` when it cannot be read.
pub(super) fn made_from_column(json: &str) -> Option<ItemMark> {
    let made: WorkerStepMade = MADE_FORMAT.decode_text(json).ok()?;
    made_from_dto(&made).ok()
}

pub(super) fn intent_to_column(step: &IntendedStep) -> String {
    FORMAT.encode_text(&intended_step_to_dto(step).intent)
}

/// The stored intent, or `None` when it cannot be read.
pub(super) fn intent_from_column(json: &str) -> Option<StepIntent> {
    let intent: WorkerRecordedStepStartedIntent = FORMAT.decode_text(json).ok()?;
    recorded_intent_from_dto(&intent).ok()
}
