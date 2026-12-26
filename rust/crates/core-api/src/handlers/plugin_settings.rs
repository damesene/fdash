//! Plugin forms and settings (brief 8.6, 8.8, API 5.1.0), and the values of a plugin's column for listed
//! entries.

use fdash_application::SettingsChange;
use fdash_application::use_cases::{PluginColumnValue, PluginSettingsView};
use fdash_contracts::{
    ListPluginSettingsResponseDto, ListPluginSettingsResponseItemsItem, PluginColumnParams,
    PluginColumnRequest, PluginColumnResponseDto, PluginColumnResponseValuesItem,
    PluginFormAnswerDto, PluginFormParams, PluginIdParams, PluginSettingsPatchDto,
    PluginSettingsResponseDto, PluginSettingsResponseSets, SettingsSetQuery, Wire as _,
};

use super::{Handled, name};

use crate::dispatch::{Context, Input, Reply};
use crate::mapping::{command_result_to_dto, form_schema_to_dto, form_values_to_dto, settings_set};
use crate::wire::paths_from_dto;

fn reply(settings: PluginSettingsView) -> Reply {
    let revision = settings.revision;
    Reply::revised(to_dto(settings), revision)
}

fn to_dto(settings: PluginSettingsView) -> PluginSettingsResponseDto {
    PluginSettingsResponseDto {
        revision: settings.revision,
        schema: form_schema_to_dto(&settings.schema),
        values: form_values_to_dto(&settings.values),
        sets: PluginSettingsResponseSets {
            phone: form_values_to_dto(&settings.phone),
        },
        secrets: settings.secrets,
    }
}

pub(super) async fn list(api: &Context, input: Input) -> Handled {
    let settings = &api.use_cases.list_plugin_settings;
    let settings = settings.execute(input.caller()?).await?.into_iter();
    let items = settings.map(|settings| ListPluginSettingsResponseItemsItem {
        plugin_id: settings.plugin_id.as_str().into(),
        settings: to_dto(settings),
    });
    let items = items.collect();
    Ok(Reply::new(ListPluginSettingsResponseDto { items }))
}

pub(super) async fn get(api: &Context, mut input: Input) -> Handled {
    let id = input.params::<PluginIdParams>()?.id;
    let settings = &api.use_cases.get_plugin_settings;
    Ok(reply(settings.execute(input.caller()?, &id).await?))
}

/// `null` in a change puts the field back.
pub(super) async fn update(api: &Context, mut input: Input) -> Handled {
    let set = settings_set(&input.query::<SettingsSetQuery>()?);
    let fields = input.body::<PluginSettingsPatchDto>()?.values.into_iter();
    let fields = fields.map(|(key, value)| (key, value.map(|value| value.to_json())));
    let fields = fields.collect();
    let change = SettingsChange { set, fields };
    let id = input.params::<PluginIdParams>()?.id;
    let settings = &api.use_cases.update_plugin_settings;
    let updated = settings.execute(input.caller()?, &id, change, input.revision()?);
    Ok(reply(updated.await?))
}

pub(super) async fn submit_form(api: &Context, mut input: Input) -> Handled {
    let values = input.body::<PluginFormAnswerDto>()?.values.to_json();
    let PluginFormParams { id, form_id } = input.params()?;
    let caller = input.plugin_caller()?;
    let forms = &api.use_cases.submit_plugin_form;
    let form_id = name(&form_id);
    let outcome = forms.execute(&caller, &id, &form_id, &values);
    Ok(Reply::new(command_result_to_dto(outcome.await?)))
}

pub(super) async fn cancel_form(api: &Context, mut input: Input) -> Handled {
    let PluginFormParams { id, form_id } = input.params()?;
    let forms = &api.use_cases.cancel_plugin_form;
    forms.execute(input.caller()?, &id, &name(&form_id)).await?;
    Ok(Reply::empty())
}

pub(super) async fn compute_column(api: &Context, mut input: Input) -> Handled {
    let paths = paths_from_dto(&input.body::<PluginColumnRequest>()?.paths)?;
    let PluginColumnParams { id, column_id } = input.params()?;
    let caller = input.plugin_caller()?;
    let columns = &api.use_cases.compute_plugin_column;
    let column_id = name(&column_id);
    let values = columns.execute(&caller, &id, &column_id, &paths);
    let values = values.await?.into_iter().map(|value| match value {
        PluginColumnValue::Text(text) => Some(PluginColumnResponseValuesItem::Text(text)),
        PluginColumnValue::Number(number) => Some(PluginColumnResponseValuesItem::Number(number)),
        PluginColumnValue::None => None,
    });
    let values = values.collect();
    Ok(Reply::new(PluginColumnResponseDto { values }))
}
