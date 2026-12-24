//! Counterpart of `packages/core-api/src/wire/step-record-dto.ts`: what a job records about its steps for
//! a resume (brief 7.4). The worker announces steps before it begins them, and gets back what earlier
//! attempts recorded.

use fdash_contracts as dto;
use fdash_domain::{
    DomainError, IntendedStep, ItemMark, Proof, RecordedOutcome, RecordedStep, StepIntent, StepRef,
};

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

/// The codec of one of the three equal intent types that the generator made.
macro_rules! intent_codec {
    ($module:ident: $intent:ident, $source:ident, $kind:ident) => {
        mod $module {
            use fdash_domain as domain;

            use super::super::values::same_values;
            use super::{
                DomainError, ItemMark, Proof, StepIntent, dto, plain_text, size_to_dto, whole, whole_size,
            };

            same_values!(kind_to_dto, kind_from_dto: EntryKind = $kind { File, Directory, Symlink, Other });

            pub(super) fn to_dto(intent: &StepIntent) -> dto::$intent {
                let source = &intent.source;
                dto::$intent {
                    source: dto::$source {
                        kind: kind_to_dto(source.kind),
                        size: source.size.map(size_to_dto),
                        mtime_ms: fdash_json::from_integer(source.mtime_ms),
                        identity: source.identity.as_deref().map(Into::into),
                        born: source.born.as_deref().map(Into::into),
                        born_uncertain: source.born_uncertain,
                    },
                    lookalike: intent.lookalike,
                    emptied: intent.emptied,
                    copied: intent.copied,
                    weak: intent.proof.is_weak(),
                }
            }

            pub(super) fn from_dto(intent: &dto::$intent) -> Result<StepIntent, DomainError> {
                let source = &intent.source;
                Ok(StepIntent {
                    source: ItemMark {
                        kind: kind_from_dto(source.kind),
                        size: source.size.map(whole_size),
                        mtime_ms: whole(source.mtime_ms),
                        identity: source.identity.as_ref().map(plain_text).transpose()?,
                        born: source.born.as_ref().map(plain_text).transpose()?,
                        born_uncertain: source.born_uncertain,
                    },
                    lookalike: intent.lookalike,
                    emptied: intent.emptied,
                    copied: intent.copied,
                    proof: Proof::weak_if(intent.weak),
                })
            }
        }
    };
}

intent_codec!(intended: WorkerIntendedStepIntent, WorkerIntendedStepIntentSource, WorkerIntendedStepIntentSourceKind);
intent_codec!(done: WorkerRecordedStepDoneIntent, WorkerRecordedStepDoneIntentSource, WorkerRecordedStepDoneIntentSourceKind);
intent_codec!(recorded: WorkerRecordedStepStartedIntent, WorkerRecordedStepStartedIntentSource, WorkerRecordedStepStartedIntentSourceKind);

#[cfg(test)]
mod tests {
    use fdash_contracts::{Contract as _, WorkerIntendedStep, WorkerRecordedStep};
    use fdash_json::Json;

    use super::{
        intended_step_from_dto, intended_step_to_dto, recorded_step_from_dto, recorded_step_to_dto,
    };

    const INTENT: &str = r#"{"source":{"kind":"file","size":3,"mtimeMs":-1,"identity":"local:1:2","born":"9","bornUncertain":true},"copied":true,"weak":true}"#;
    const PATH: &str = r#"{"rootId":"media","segments":["a"]}"#;

    #[test]
    fn an_intended_step_survives_the_wire() {
        let text = format!(
            r#"{{"operationIndex":2,"ref":"2:a","source":{PATH},"target":{PATH},"intent":{INTENT}}}"#
        );
        let step = WorkerIntendedStep::parse(Json::parse(&text).unwrap()).unwrap();
        let read = intended_step_from_dto(&step).unwrap();
        assert!(read.intent.copied && !read.intent.lookalike);
        assert_eq!(intended_step_to_dto(&read), step);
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
