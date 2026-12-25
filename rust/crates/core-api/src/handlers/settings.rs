//! Personal settings (brief 13).

use fdash_application::{Revisioned, UserSettings};

use fdash_contracts::SettingsSetQuery;

use super::Handled;
use crate::dispatch::{Context, Input, Reply};
use crate::mapping::{not_stored, to_settings_patch, to_settings_response};

fn reply(settings: Revisioned<UserSettings>) -> Handled {
    let revision = settings.revision;
    Ok(Reply::revised(to_settings_response(settings)?, revision))
}

pub(super) async fn get(api: &Context, input: Input) -> Handled {
    let settings = &api.use_cases.get_settings;
    reply(settings.execute(input.caller()?).await?)
}

pub(super) async fn update(api: &Context, mut input: Input) -> Handled {
    if input.query::<SettingsSetQuery>()?.set {
        return Err(not_stored());
    }
    let patch = to_settings_patch(input.body()?)?;
    let settings = &api.use_cases.update_settings;
    let updated = settings.execute(input.caller()?, &patch, input.revision()?);
    reply(updated.await?)
}
