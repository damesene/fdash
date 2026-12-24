//! Counterpart of `restartToDto` in `packages/core-api/src/mapping/dto-mappers.ts`.

use fdash_application::{RestartMode, RestartState, RestartView};
use fdash_contracts::{
    RestartMode as RestartModeDto, RestartStateDto, RestartStateIdle, RestartStateRestarting,
    RestartStateScheduled,
};

use super::values::{map_values, timestamp};
use crate::wire::count_to_dto;

map_values!(mode_to_dto: RestartMode => RestartModeDto { Now, AfterJobs });

/// The restart state as clients see it (brief 11.11).
pub(crate) fn restart_to_dto(view: &RestartView) -> RestartStateDto {
    let pending_changes = view.pending_changes;
    let running_jobs = count_to_dto(view.running_jobs);
    let start_id = view.start_id.as_str().into();
    match view.state {
        RestartState::Idle => RestartStateDto::Idle(RestartStateIdle {
            pending_changes,
            running_jobs,
            start_id,
        }),
        RestartState::Scheduled { requested_at } => {
            RestartStateDto::Scheduled(RestartStateScheduled {
                requested_at: timestamp(requested_at),
                pending_changes,
                running_jobs,
                start_id,
            })
        }
        RestartState::Restarting { mode, requested_at } => {
            RestartStateDto::Restarting(RestartStateRestarting {
                mode: mode_to_dto(mode),
                requested_at: timestamp(requested_at),
                pending_changes,
                running_jobs,
                start_id,
            })
        }
    }
}
