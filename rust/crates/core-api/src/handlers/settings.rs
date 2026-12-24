//! Counterpart of `packages/core-api/src/handlers/settings-handlers.ts`: personal settings (brief 13).

use fdash_application::{Revisioned, UserSettings};

use super::Handled;
use crate::dispatch::{Context, Input, Reply};
use crate::mapping::{to_settings_patch, to_settings_response};

fn reply(settings: Revisioned<UserSettings>) -> Reply {
    let revision = settings.revision;
    Reply::revised(to_settings_response(settings), revision)
}

pub(super) async fn get(api: &Context, input: Input) -> Handled {
    let settings = &api.use_cases.get_settings;
    Ok(reply(settings.execute(input.caller()?).await?))
}

pub(super) async fn update(api: &Context, mut input: Input) -> Handled {
    let patch = to_settings_patch(input.body()?)?;
    let settings = &api.use_cases.update_settings;
    let updated = settings.execute(input.caller()?, &patch, input.revision()?);
    Ok(reply(updated.await?))
}
