//! Counterpart of `commandResultToDto` in `packages/core-api/src/mapping/plugin-dto.ts`.

use fdash_application::plugins::MessageLevel;
use fdash_application::use_cases::PluginCommandOutcome;
use fdash_contracts::{
    PluginCommandResultDraft, PluginCommandResultDto, PluginCommandResultForm,
    PluginCommandResultFormForm, PluginCommandResultMessage, PluginCommandResultMessageLevel,
    PluginCommandResultOpenPath, PluginCommandResultPlan, PluginCommandResultTask,
};

use super::form_dto::{form_schema_to_dto, form_values_to_dto};
use super::job_dto::view_to_job_dto;
use super::values::{map_values, timestamp};
use crate::wire::{plan_to_dto, to_path_dto};

map_values!(level_to_dto: MessageLevel => PluginCommandResultMessageLevel { Info, Warning, Error });

/// What a plugin command did, as `POST /plugins/:id/commands/:commandId` answers it.
pub(crate) fn command_result_to_dto(outcome: PluginCommandOutcome) -> PluginCommandResultDto {
    match outcome {
        PluginCommandOutcome::None => PluginCommandResultDto::None,
        PluginCommandOutcome::Message { level, text } => {
            PluginCommandResultDto::Message(PluginCommandResultMessage {
                level: level_to_dto(level),
                text,
            })
        }
        PluginCommandOutcome::Task(job) => PluginCommandResultDto::Task(PluginCommandResultTask {
            job: view_to_job_dto(&job),
        }),
        PluginCommandOutcome::Plan(stored) => {
            PluginCommandResultDto::Plan(PluginCommandResultPlan {
                plan: plan_to_dto(&stored.plan, Some(timestamp(stored.expires_at))),
            })
        }
        PluginCommandOutcome::OpenPath(path) => {
            PluginCommandResultDto::OpenPath(PluginCommandResultOpenPath {
                path: to_path_dto(&path),
            })
        }
        PluginCommandOutcome::Draft(job) => {
            PluginCommandResultDto::Draft(PluginCommandResultDraft {
                job: view_to_job_dto(&job),
            })
        }
        PluginCommandOutcome::Form(form) => PluginCommandResultDto::Form(PluginCommandResultForm {
            form: PluginCommandResultFormForm {
                id: form.id.into(),
                title: form.title,
                schema: form_schema_to_dto(&form.schema),
                values: form_values_to_dto(&form.values),
            },
        }),
    }
}
