//! Counterpart of `packages/core-api/src/handlers/system-handlers.ts`: the controlled restart (brief 8.4,
//! 11.11; API 4.2.0). The restart starts after the answer is sent.

use fdash_application::RestartMode;
use fdash_contracts::{RestartMode as RestartModeDto, RestartRequest};

use super::Handled;
use crate::dispatch::{Context, Input, Reply};
use crate::mapping::{map_values, restart_to_dto};

map_values!(mode_from_dto: RestartModeDto => RestartMode { Now, AfterJobs });

pub(super) async fn restart_state(api: &Context, input: Input) -> Handled {
    let state = api.use_cases.get_restart_state.execute(input.caller()?);
    Ok(Reply::new(restart_to_dto(&state.await?)))
}

pub(super) async fn request_restart(api: &Context, mut input: Input) -> Handled {
    let mode = mode_from_dto(input.body::<RestartRequest>()?.mode);
    let state = api.use_cases.request_restart.execute(input.caller()?, mode);
    Ok(Reply::new(restart_to_dto(&state.await?)))
}

pub(super) async fn cancel_restart(api: &Context, input: Input) -> Handled {
    let state = api.use_cases.cancel_restart.execute(input.caller()?);
    Ok(Reply::new(restart_to_dto(&state.await?)))
}
