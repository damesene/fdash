//! Personal settings (brief 13).

use fdash_application::{Revisioned, SettingsDocument};
use fdash_contracts::SettingsSetQuery;

use super::Handled;
use crate::dispatch::{Context, Input, Reply};
use crate::mapping::{settings_set, to_settings_change, to_settings_response};

fn reply(settings: Revisioned<SettingsDocument>) -> Handled {
    let revision = settings.revision;
    Ok(Reply::revised(to_settings_response(settings)?, revision))
}

pub(super) async fn get(api: &Context, input: Input) -> Handled {
    let settings = &api.use_cases.get_settings;
    reply(settings.execute(input.caller()?).await?)
}

pub(super) async fn update(api: &Context, mut input: Input) -> Handled {
    let set = settings_set(&input.query::<SettingsSetQuery>()?);
    let change = to_settings_change(set, &input.body()?)?;
    let settings = &api.use_cases.update_settings;
    let updated = settings.execute(input.caller()?, change, input.revision()?);
    reply(updated.await?)
}
