//! The messages of a worker as events of the pool, and the messages the pool sends.

use fdash_application::ports::{LogLevel, WorkerEvent, WorkerResult};
use fdash_application::{Answer, JobAnswer};
use fdash_contracts::{
    SupervisorToWorker, SupervisorToWorkerAnswer, SupervisorToWorkerChoice,
    WorkerToSupervisorFoldersChanged, WorkerToSupervisorLogLevel, WorkerToSupervisorResult,
    WorkerToSupervisorResultStatus, WorkerToSupervisorStepStarted, WorkerToSupervisorStepsIntended,
};
use fdash_core_api::wire::{
    conflict_resolution_to_dto, error_from_dto, from_path_dto, intended_step_from_dto,
    job_folder_from_dto, plain_text, worker_result_from_dto,
};
use fdash_domain::{DomainError, Job, StepRef};

use super::plugin_jobs::plugin_output_of;

pub(super) fn step_started(
    message: &WorkerToSupervisorStepStarted,
) -> Result<(StepRef, WorkerEvent), DomainError> {
    let step_ref = StepRef::from_recorded(plain_text(&message.r#ref)?);
    let current = message.current.as_ref().map(from_path_dto).transpose()?;
    let event = WorkerEvent::StepStarted {
        step_ref: step_ref.clone(),
        current,
    };
    Ok((step_ref, event))
}

pub(super) fn steps_intended(
    message: &WorkerToSupervisorStepsIntended,
) -> Result<WorkerEvent, DomainError> {
    let steps = message.steps.iter().map(intended_step_from_dto);
    Ok(WorkerEvent::StepsIntended {
        batch: message.batch,
        steps: steps.collect::<Result<_, _>>()?,
    })
}

pub(super) fn folders_changed(
    message: &WorkerToSupervisorFoldersChanged,
) -> Result<WorkerEvent, DomainError> {
    let folders = message.folders.iter().map(job_folder_from_dto);
    let folders = folders.collect::<Result<_, _>>()?;
    Ok(WorkerEvent::FoldersChanged(folders))
}

/// The job's result; a plugin task's invalid output fails the job as the plugin's error.
pub(super) fn worker_result(job: &Job, message: WorkerToSupervisorResult) -> WorkerResult {
    let output = message
        .plugin_output
        .map(|output| plugin_output_of(job, output))
        .transpose();
    let plugin_output = match output {
        Ok(output) => output,
        Err(error) => {
            return WorkerResult::Failed {
                result: None,
                error: Some(error),
            };
        }
    };
    let result = message.result.as_ref().map(worker_result_from_dto);
    match message.status {
        WorkerToSupervisorResultStatus::Succeeded => WorkerResult::Succeeded {
            result,
            plugin_output,
        },
        WorkerToSupervisorResultStatus::Failed => WorkerResult::Failed {
            result,
            error: message.error.as_ref().map(error_from_dto),
        },
        WorkerToSupervisorResultStatus::Cancelled => WorkerResult::Cancelled { result },
    }
}

pub(super) fn log_level(level: WorkerToSupervisorLogLevel) -> LogLevel {
    match level {
        WorkerToSupervisorLogLevel::Debug => LogLevel::Debug,
        WorkerToSupervisorLogLevel::Info => LogLevel::Info,
        WorkerToSupervisorLogLevel::Warn => LogLevel::Warn,
        WorkerToSupervisorLogLevel::Error => LogLevel::Error,
    }
}

pub(super) fn answer_message(answer: JobAnswer) -> SupervisorToWorker {
    let question_id = answer.question_id.into();
    match answer.answer {
        Answer::Choice(choice) => SupervisorToWorker::Choice(SupervisorToWorkerChoice {
            question_id,
            choice,
        }),
        Answer::Conflict {
            resolution,
            apply_to_all,
        } => SupervisorToWorker::Answer(SupervisorToWorkerAnswer {
            question_id,
            resolution: conflict_resolution_to_dto(resolution),
            apply_to_all,
        }),
    }
}
