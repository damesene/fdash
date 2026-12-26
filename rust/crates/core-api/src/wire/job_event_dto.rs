//! Progress, questions, steps, results and errors of jobs. The worker sends them, the pool reads them, the
//! transports send them to the browser.

use fdash_application::{
    Choice, ChoiceQuestion, ConflictQuestion, InvalidNameQuestion, JobQuestion, Question,
};
use fdash_contracts as dto;
use fdash_domain::{DomainError, JobProgress, JobResult, JobStep, StepRef};

use super::numbers::{count_from_dto, count_to_dto, size_to_dto, whole_size};
use super::path_dto::{from_path_dto, from_segment_dto, plain_text, to_path_dto, to_segment_dto};
use super::step_record_dto::{made_from_dto, made_to_dto};
use super::values::{error_code_from_dto, error_code_to_dto, same_values};

pub fn progress_to_dto(progress: &JobProgress) -> dto::JobProgressDto {
    dto::JobProgressDto {
        phase: phase_to_dto(progress.phase),
        waiting: progress.waiting,
        bytes_done: size_to_dto(progress.bytes_done),
        bytes_total: progress.bytes_total.map(size_to_dto),
        items_done: progress.items_done,
        items_total: progress.items_total,
        current_item: progress.current_item.as_ref().map(to_path_dto),
    }
}

/// Progress a worker reports. `waiting` is not taken: only the server knows of a job whose worker has
/// not started.
pub fn progress_from_dto(progress: &dto::JobProgressDto) -> Result<JobProgress, DomainError> {
    Ok(JobProgress {
        phase: phase_from_dto(progress.phase),
        waiting: false,
        bytes_done: whole_size(progress.bytes_done),
        bytes_total: progress.bytes_total.map(whole_size),
        items_done: progress.items_done,
        items_total: progress.items_total,
        current_item: progress
            .current_item
            .as_ref()
            .map(from_path_dto)
            .transpose()?,
    })
}

pub fn question_to_dto(question: &JobQuestion) -> dto::JobQuestionDto {
    let question_id = question.question_id.as_str().into();
    match &question.about {
        Question::Choice(choice) => dto::JobQuestionDto::Choice(dto::ChoiceQuestion {
            question_id,
            title: choice.title.clone(),
            message: choice.message.clone(),
            choices: choice
                .choices
                .iter()
                .map(|choice| dto::ChoiceQuestionChoicesItem {
                    id: choice.id.clone(),
                    label: choice.label.clone(),
                })
                .collect(),
            default_choice: choice.default_choice.clone(),
        }),
        Question::InvalidName(name) => dto::JobQuestionDto::InvalidName(dto::InvalidNameQuestion {
            question_id,
            source: to_path_dto(&name.source),
            target: to_path_dto(&name.target),
            problem: problem_to_dto(name.problem),
            suggested_name: to_segment_dto(&name.suggested_name),
        }),
        Question::Conflict(conflict) => dto::JobQuestionDto::Conflict(dto::ConflictQuestion {
            question_id,
            source: to_path_dto(&conflict.source),
            target: to_path_dto(&conflict.target),
            source_size: conflict.source_size.map(size_to_dto),
            target_size: conflict.target_size.map(size_to_dto),
            source_mtime_ms: conflict.source_mtime_ms,
            target_mtime_ms: conflict.target_mtime_ms,
        }),
    }
}

pub fn question_from_dto(question: &dto::JobQuestionDto) -> Result<JobQuestion, DomainError> {
    let (question_id, about) = match question {
        dto::JobQuestionDto::Choice(choice) => {
            let choices = choice.choices.iter().map(|choice| Choice {
                id: choice.id.clone(),
                label: choice.label.clone(),
            });
            let about = Question::Choice(ChoiceQuestion {
                title: choice.title.clone(),
                message: choice.message.clone(),
                choices: choices.collect(),
                default_choice: choice.default_choice.clone(),
            });
            (&choice.question_id, about)
        }
        dto::JobQuestionDto::InvalidName(name) => {
            let about = Question::InvalidName(InvalidNameQuestion {
                source: from_path_dto(&name.source)?,
                target: from_path_dto(&name.target)?,
                problem: problem_from_dto(name.problem),
                suggested_name: from_segment_dto(&name.suggested_name)?,
            });
            (&name.question_id, about)
        }
        dto::JobQuestionDto::Conflict(conflict) => {
            let about = Question::Conflict(ConflictQuestion {
                source: from_path_dto(&conflict.source)?,
                target: from_path_dto(&conflict.target)?,
                source_size: conflict.source_size.map(whole_size),
                target_size: conflict.target_size.map(whole_size),
                source_mtime_ms: conflict.source_mtime_ms,
                target_mtime_ms: conflict.target_mtime_ms,
            });
            (&conflict.question_id, about)
        }
    };
    Ok(JobQuestion {
        question_id: plain_text(question_id)?,
        about,
    })
}

pub fn step_to_dto(step: &JobStep) -> dto::WorkerStep {
    dto::WorkerStep {
        seq: step.seq,
        operation_index: count_to_dto(step.operation_index),
        r#ref: step.step_ref.as_str().into(),
        source: step.source.as_ref().map(to_path_dto),
        target: step.target.as_ref().map(to_path_dto),
        status: step_status_to_dto(step.status),
        bytes: size_to_dto(step.bytes),
        error_code: step.error_code.map(error_code_to_dto),
        ending: step.ending.map(step_ending_to_dto),
        made: step.made.as_ref().map(made_to_dto),
    }
}

pub fn step_from_dto(step: &dto::WorkerStep) -> Result<JobStep, DomainError> {
    Ok(JobStep {
        seq: step.seq,
        operation_index: count_from_dto(step.operation_index),
        step_ref: StepRef::from_recorded(plain_text(&step.r#ref)?),
        source: step.source.as_ref().map(from_path_dto).transpose()?,
        target: step.target.as_ref().map(from_path_dto).transpose()?,
        status: step_status_from_dto(step.status),
        bytes: whole_size(step.bytes),
        error_code: step.error_code.map(error_code_from_dto),
        ending: step.ending.map(step_ending_from_dto),
        made: step.made.as_ref().map(made_from_dto).transpose()?,
    })
}

pub fn error_to_dto(error: &DomainError) -> dto::ErrorBody {
    dto::ErrorBody {
        code: error_code_to_dto(error.code),
        message: error.message.as_str().into(),
        details: error.details.clone(),
    }
}

pub fn error_from_dto(error: &dto::ErrorBody) -> DomainError {
    DomainError {
        code: error_code_from_dto(error.code),
        message: error.message.to_string_lossy().into_owned(),
        details: error.details.clone(),
    }
}

pub fn result_to_dto(result: &JobResult) -> dto::JobResult {
    dto::JobResult {
        plan_id: result.plan_id.as_ref().map(ToString::to_string),
        report: result.report.as_ref().map(|report| dto::JobResultReport {
            title: report.title.clone(),
            rows: report.rows,
        }),
        items_skipped: result.items_skipped,
        warnings: result.warnings.clone(),
    }
}

/// The result a job worker reports. A plan id and a report are not taken: the server stores what a
/// plugin task returned itself, so a worker cannot point a job at a plan.
pub fn worker_result_from_dto(result: &dto::JobResult) -> JobResult {
    JobResult {
        items_skipped: result.items_skipped,
        warnings: result.warnings.clone(),
        ..JobResult::default()
    }
}

mod values {
    use super::same_values;
    use fdash_contracts as dto;
    use fdash_domain as domain;

    same_values!(pub(super) phase_to_dto, phase_from_dto: JobPhase = JobProgressPhase {
        Scanning, Working,
    });
    same_values!(pub(super) step_status_to_dto, step_status_from_dto: JobStepStatus = WorkerStepStatus {
        Done, Skipped, Failed,
    });
    same_values!(pub(super) step_ending_to_dto, step_ending_from_dto: StepEnding = WorkerStepEnding {
        Renamed, Copied, Walked
    });
    same_values!(pub(super) problem_to_dto, problem_from_dto: NameProblem = InvalidNameQuestionProblem {
        NotUtf8, ReservedCharacter, ReservedName, TrailingDotOrSpace, TooLong,
    });
}
use values::{
    phase_from_dto, phase_to_dto, problem_from_dto, problem_to_dto, step_ending_from_dto,
    step_ending_to_dto, step_status_from_dto, step_status_to_dto,
};

#[cfg(test)]
mod tests {
    use fdash_contracts::{Contract as _, ErrorBody, JobProgressDto, JobQuestionDto, Wire as _};
    use fdash_contracts::{JobResult as JobResultDto, WorkerStep};
    use fdash_domain::{DomainErrorCode, StepEnding};
    use fdash_json::Json;

    use super::{
        error_from_dto, error_to_dto, progress_from_dto, progress_to_dto, question_from_dto,
        question_to_dto, result_to_dto, step_from_dto, step_to_dto, worker_result_from_dto,
    };

    fn json(text: &str) -> Json {
        Json::parse(text).unwrap()
    }

    #[test]
    fn progress_survives_the_wire_without_waiting() {
        let text = r#"{"phase":"working","waiting":true,"bytesDone":5,"bytesTotal":9,"itemsDone":1,"itemsTotal":2,"currentItem":{"rootId":"media","segments":["a"]}}"#;
        let dto = JobProgressDto::parse(json(text)).unwrap();
        let progress = progress_from_dto(&dto).unwrap();
        assert!(!progress.waiting);
        let expected = JobProgressDto {
            waiting: false,
            ..dto
        };
        assert_eq!(progress_to_dto(&progress), expected);
    }

    #[test]
    fn every_question_survives_the_wire() {
        for text in [
            r#"{"kind":"choice","questionId":"q1","title":"t","message":"m","choices":[{"id":"a","label":"A"}],"defaultChoice":"a"}"#,
            r#"{"kind":"invalidName","questionId":"q2","source":{"rootId":"media","segments":["a:"]},"target":{"rootId":"work","segments":["a:"]},"problem":"reservedCharacter","suggestedName":"a_"}"#,
            r#"{"kind":"conflict","questionId":"q3","source":{"rootId":"media","segments":["a"]},"target":{"rootId":"work","segments":["a"]},"sourceSize":3,"targetMtimeMs":-5}"#,
        ] {
            let question = JobQuestionDto::parse(json(text)).unwrap();
            let read = question_from_dto(&question).unwrap();
            assert_eq!(question_to_dto(&read), question);
        }
    }

    #[test]
    fn a_step_survives_the_wire() {
        let text = r#"{"seq":3,"operationIndex":1,"ref":"1:a","source":{"rootId":"media","segments":["a"]},"status":"failed","bytes":7,"errorCode":"NO_SPACE"}"#;
        let step = WorkerStep::parse(json(text)).unwrap();
        let read = step_from_dto(&step).unwrap();
        assert_eq!(read.error_code, Some(DomainErrorCode::NoSpace));
        assert_eq!(step_to_dto(&read), step);
        let text = r#"{"seq":4,"operationIndex":1,"ref":"1:b","status":"done","bytes":7,"ending":"copied","made":{"kind":"file","size":7,"mtimeMs":5,"identity":"local:1:3","born":"9"}}"#;
        let step = WorkerStep::parse(json(text)).unwrap();
        let read = step_from_dto(&step).unwrap();
        assert_eq!(read.ending, Some(StepEnding::Copied));
        assert!(read.made.is_some());
        assert_eq!(step_to_dto(&read), step);
    }

    #[test]
    fn an_error_keeps_its_details_and_a_readable_message() {
        let text = r#"{"code":"CONFLICT","message":"a\udc80b","details":{"revision":4}}"#;
        let error = error_from_dto(&ErrorBody::parse(json(text)).unwrap());
        assert_eq!(error.message, "a\u{fffd}b");
        assert_eq!(
            error_to_dto(&error).to_json_text(),
            "{\"code\":\"CONFLICT\",\"message\":\"a\u{fffd}b\",\"details\":{\"revision\":4}}"
        );
    }

    #[test]
    fn a_worker_cannot_point_its_job_at_a_plan_or_a_report() {
        let text = r#"{"planId":"p1","report":{"rows":2},"itemsSkipped":1,"warnings":["w"]}"#;
        let result = worker_result_from_dto(&JobResultDto::parse(json(text)).unwrap());
        assert_eq!(
            result_to_dto(&result).to_json_text(),
            r#"{"itemsSkipped":1,"warnings":["w"]}"#
        );
    }
}
