//! What a job records about its steps for a resume (brief 7.4). The worker announces steps before it begins
//! them, and gets back what earlier attempts recorded.

use fdash_contracts as dto;
use fdash_domain::{
    DomainError, EditMarks, FolderChange, IntendedStep, ItemMark, JobFolder, Proof,
    RecordedOutcome, RecordedStep, StepIntent, StepRef,
};

use super::file_edit_dto::{sha256_from_text, sha256_text};
use super::numbers::{count_from_dto, count_to_dto, size_to_dto, whole, whole_size};
use super::path_dto::{from_path_dto, plain_text, to_path_dto};

pub fn intended_step_to_dto(step: &IntendedStep) -> dto::WorkerIntendedStep {
    dto::WorkerIntendedStep {
        operation_index: count_to_dto(step.operation_index),
        r#ref: step.step_ref.as_str().into(),
        source: to_path_dto(&step.source),
        target: to_path_dto(&step.target),
        intent: intended::to_dto(&step.intent),
    }
}

pub fn intended_step_from_dto(step: &dto::WorkerIntendedStep) -> Result<IntendedStep, DomainError> {
    Ok(IntendedStep {
        operation_index: count_from_dto(step.operation_index),
        step_ref: StepRef::from_recorded(plain_text(&step.r#ref)?),
        source: from_path_dto(&step.source)?,
        target: from_path_dto(&step.target)?,
        intent: intended::from_dto(&step.intent)?,
    })
}

pub fn recorded_step_to_dto(step: &RecordedStep) -> dto::WorkerRecordedStep {
    let r#ref = step.step_ref.as_str().into();
    match &step.outcome {
        RecordedOutcome::Done { target, intent } => {
            dto::WorkerRecordedStep::Done(dto::WorkerRecordedStepDone {
                r#ref,
                target: target.as_ref().map(to_path_dto),
                intent: intent.as_ref().map(done::to_dto),
            })
        }
        RecordedOutcome::Skipped => {
            dto::WorkerRecordedStep::Skipped(dto::WorkerRecordedStepSkipped { r#ref })
        }
        RecordedOutcome::Started { target, intent } => {
            dto::WorkerRecordedStep::Started(dto::WorkerRecordedStepStarted {
                r#ref,
                target: to_path_dto(target),
                intent: recorded::to_dto(intent),
            })
        }
    }
}

pub fn recorded_step_from_dto(step: &dto::WorkerRecordedStep) -> Result<RecordedStep, DomainError> {
    let (step_ref, outcome) = match step {
        dto::WorkerRecordedStep::Done(step) => {
            let outcome = RecordedOutcome::Done {
                target: step.target.as_ref().map(from_path_dto).transpose()?,
                intent: step.intent.as_ref().map(done::from_dto).transpose()?,
            };
            (&step.r#ref, outcome)
        }
        dto::WorkerRecordedStep::Skipped(step) => (&step.r#ref, RecordedOutcome::Skipped),
        dto::WorkerRecordedStep::Started(step) => {
            let outcome = RecordedOutcome::Started {
                target: from_path_dto(&step.target)?,
                intent: recorded::from_dto(&step.intent)?,
            };
            (&step.r#ref, outcome)
        }
    };
    Ok(RecordedStep {
        step_ref: StepRef::from_recorded(plain_text(step_ref)?),
        outcome,
    })
}

/// The intent of a begun step alone, as the job store keeps it.
pub fn recorded_intent_from_dto(
    intent: &dto::WorkerRecordedStepStartedIntent,
) -> Result<StepIntent, DomainError> {
    recorded::from_dto(intent)
}

/// What a step made, as its report and the job store hold it.
pub fn made_to_dto(mark: &ItemMark) -> dto::WorkerStepMade {
    made::to_dto(mark)
}

pub fn made_from_dto(mark: &dto::WorkerStepMade) -> Result<ItemMark, DomainError> {
    made::from_dto(mark)
}

pub fn job_folder_to_dto(folder: &JobFolder) -> dto::WorkerJobFolder {
    dto::WorkerJobFolder {
        operation_index: count_to_dto(folder.operation_index),
        path: to_path_dto(&folder.path),
        made: match &folder.change {
            FolderChange::Made(mark) => Some(made_folder::to_dto(mark)),
            FolderChange::Removed => None,
        },
    }
}

pub fn job_folder_from_dto(folder: &dto::WorkerJobFolder) -> Result<JobFolder, DomainError> {
    let made = folder
        .made
        .as_ref()
        .map(made_folder::from_dto)
        .transpose()?;
    Ok(JobFolder {
        operation_index: count_from_dto(folder.operation_index),
        path: from_path_dto(&folder.path)?,
        change: made.map_or(FolderChange::Removed, FolderChange::Made),
    })
}

/// The codec of one of the equal mark types that the generator made.
macro_rules! mark_codec {
    ($module:ident: $mark:ident, $kind:ident) => {
        mod $module {
            use fdash_domain as domain;

            use crate::wire::step_record_dto::{
                DomainError, ItemMark, dto, plain_text, size_to_dto, whole, whole_size,
            };
            use crate::wire::values::same_values;

            same_values!(kind_to_dto, kind_from_dto: EntryKind = $kind { File, Directory, Symlink, Other });

            pub(super) fn to_dto(mark: &ItemMark) -> dto::$mark {
                dto::$mark {
                    kind: kind_to_dto(mark.kind),
                    size: mark.size.map(size_to_dto),
                    mtime_ms: fdash_json::from_integer(mark.mtime_ms),
                    identity: mark.identity.as_deref().map(Into::into),
                    born: mark.born.as_deref().map(Into::into),
                    born_uncertain: mark.born_uncertain,
                }
            }

            pub(super) fn from_dto(mark: &dto::$mark) -> Result<ItemMark, DomainError> {
                Ok(ItemMark {
                    kind: kind_from_dto(mark.kind),
                    size: mark.size.map(whole_size),
                    mtime_ms: whole(mark.mtime_ms),
                    identity: mark.identity.as_ref().map(plain_text).transpose()?,
                    born: mark.born.as_ref().map(plain_text).transpose()?,
                    born_uncertain: mark.born_uncertain,
                })
            }
        }
    };
}

mark_codec!(made: WorkerStepMade, WorkerStepMadeKind);
mark_codec!(made_folder: WorkerJobFolderMade, WorkerJobFolderMadeKind);

/// The codec of one of the three equal intent types that the generator made.
macro_rules! intent_codec {
    ($module:ident: $intent:ident, $edit:ident, $source:ident, $source_kind:ident, $old:ident, $old_kind:ident) => {
        mod $module {
            use super::{
                DomainError, EditMarks, Proof, StepIntent, dto, sha256_from_text, sha256_text,
            };

            mark_codec!(source: $source, $source_kind);
            mark_codec!(old: $old, $old_kind);

            pub(super) fn to_dto(intent: &StepIntent) -> dto::$intent {
                dto::$intent {
                    source: source::to_dto(&intent.source),
                    replaced: intent.replaced,
                    lookalike: intent.lookalike,
                    emptied: intent.emptied,
                    copied: intent.copied,
                    weak: intent.proof.is_weak(),
                    edit: intent.edit.as_ref().map(|edit| dto::$edit {
                        result: sha256_text(&edit.result).into(),
                        old: old::to_dto(&edit.old),
                    }),
                }
            }

            fn edit_from_dto(edit: &dto::$edit) -> Result<EditMarks, DomainError> {
                Ok(EditMarks {
                    result: sha256_from_text(&edit.result)?,
                    old: old::from_dto(&edit.old)?,
                })
            }

            pub(super) fn from_dto(intent: &dto::$intent) -> Result<StepIntent, DomainError> {
                Ok(StepIntent {
                    source: source::from_dto(&intent.source)?,
                    replaced: intent.replaced,
                    lookalike: intent.lookalike,
                    emptied: intent.emptied,
                    copied: intent.copied,
                    proof: Proof::weak_if(intent.weak),
                    edit: intent.edit.as_ref().map(edit_from_dto).transpose()?,
                })
            }
        }
    };
}

intent_codec!(intended: WorkerIntendedStepIntent, WorkerIntendedStepIntentEdit, WorkerIntendedStepIntentSource, WorkerIntendedStepIntentSourceKind, WorkerIntendedStepIntentEditOld, WorkerIntendedStepIntentEditOldKind);
intent_codec!(done: WorkerRecordedStepDoneIntent, WorkerRecordedStepDoneIntentEdit, WorkerRecordedStepDoneIntentSource, WorkerRecordedStepDoneIntentSourceKind, WorkerRecordedStepDoneIntentEditOld, WorkerRecordedStepDoneIntentEditOldKind);
intent_codec!(recorded: WorkerRecordedStepStartedIntent, WorkerRecordedStepStartedIntentEdit, WorkerRecordedStepStartedIntentSource, WorkerRecordedStepStartedIntentSourceKind, WorkerRecordedStepStartedIntentEditOld, WorkerRecordedStepStartedIntentEditOldKind);

#[cfg(test)]
mod tests {
    use fdash_contracts::{Contract as _, WorkerIntendedStep, WorkerJobFolder, WorkerRecordedStep};
    use fdash_json::Json;

    use super::{
        intended_step_from_dto, intended_step_to_dto, job_folder_from_dto, job_folder_to_dto,
        recorded_step_from_dto, recorded_step_to_dto,
    };

    const INTENT: &str = r#"{"source":{"kind":"file","size":3,"mtimeMs":-1,"identity":"local:1:2","born":"9","bornUncertain":true},"replaced":true,"copied":true,"weak":true,"edit":{"result":"b4e3d013870b53f85b4dc97f8c597729040e8b4ed7cc0f1ad35d62960570839a","old":{"kind":"file","size":4,"mtimeMs":5,"identity":"local:1:3"}}}"#;
    const PATH: &str = r#"{"rootId":"media","segments":["a"]}"#;

    #[test]
    fn an_intended_step_survives_the_wire() {
        let text = format!(
            r#"{{"operationIndex":2,"ref":"2:a","source":{PATH},"target":{PATH},"intent":{INTENT}}}"#
        );
        let step = WorkerIntendedStep::parse(Json::parse(&text).unwrap()).unwrap();
        let read = intended_step_from_dto(&step).unwrap();
        assert!(read.intent.copied && read.intent.replaced && !read.intent.lookalike);
        assert_eq!(intended_step_to_dto(&read), step);
    }

    #[test]
    fn a_folder_that_was_made_or_removed_survives_the_wire() {
        for made in ["", r#","made":{"kind":"directory","mtimeMs":5,"born":"9"}"#] {
            let text = format!(r#"{{"operationIndex":2,"path":{PATH}{made}}}"#);
            let folder = WorkerJobFolder::parse(Json::parse(&text).unwrap()).unwrap();
            let read = job_folder_from_dto(&folder).unwrap();
            assert_eq!(job_folder_to_dto(&read), folder);
        }
    }

    #[test]
    fn every_recorded_step_survives_the_wire() {
        for text in [
            r#"{"status":"done","ref":"0:"}"#.to_owned(),
            format!(r#"{{"status":"done","ref":"0:c","target":{PATH},"intent":{INTENT}}}"#),
            r#"{"status":"skipped","ref":"0:a"}"#.to_owned(),
            format!(r#"{{"status":"started","ref":"0:b","target":{PATH},"intent":{INTENT}}}"#),
        ] {
            let step = WorkerRecordedStep::parse(Json::parse(&text).unwrap()).unwrap();
            let read = recorded_step_from_dto(&step).unwrap();
            assert_eq!(recorded_step_to_dto(&read), step);
        }
    }
}
