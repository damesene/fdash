//! Plugin management (brief 8.4, 9), plugin commands, and capability tokens for the files plugin pages show
//! (brief 8.7). The upload of a package is a stream route.

use fdash_application::plugins::PluginCommandContext;
use fdash_application::use_cases::FileUrlGrant;
use fdash_contracts::{
    ConfirmPluginInstallQuery, ConfirmPluginInstallQueryKeepData, InvokePluginCommandRequestDto,
    ListPluginsResponse, PluginCommandParams, PluginFileUrlQuery, PluginFileUrlResponse,
    PluginIdParams, PluginTaskParams, RemovePluginQuery, RemovePluginQueryDeleteData,
    StagedPluginParams, StartPluginTaskRequest,
};

use super::{Handled, name};
use crate::dispatch::{Context, Input, Reply};
use crate::mapping::{
    change_to_dto, command_result_to_dto, path_from_query, plugin_to_dto, view_to_job_dto,
};
use crate::wire::{from_path_dto, paths_from_dto};

pub(super) async fn list(api: &Context, input: Input) -> Handled {
    let listed = api.use_cases.list_plugins.execute(input.caller()?).await?;
    let plugins = listed.plugins.iter();
    let plugins = plugins.map(|plugin| plugin_to_dto(plugin, &api.errors.os_paths));
    Ok(Reply::new(ListPluginsResponse {
        plugins: plugins.collect(),
        restart_required: listed.restart_required,
    }))
}

pub(super) async fn enable(api: &Context, mut input: Input) -> Handled {
    let id = input.params::<PluginIdParams>()?.id;
    let enabled = api.use_cases.enable_plugin.execute(input.caller()?, &id);
    let plugin = plugin_to_dto(&*enabled.await?, &api.errors.os_paths);
    Ok(Reply::new(plugin))
}

pub(super) async fn disable(api: &Context, mut input: Input) -> Handled {
    let id = input.params::<PluginIdParams>()?.id;
    let disabled = api.use_cases.disable_plugin.execute(input.caller()?, &id);
    let plugin = plugin_to_dto(&*disabled.await?, &api.errors.os_paths);
    Ok(Reply::new(plugin))
}

pub(super) async fn invoke_command(api: &Context, mut input: Input) -> Handled {
    let body: InvokePluginCommandRequestDto = input.body()?;
    let context = PluginCommandContext {
        selection: paths_from_dto(&body.selection)?,
        cwd: body.cwd.as_ref().map(from_path_dto).transpose()?,
        layout: name(&body.layout).into_owned(),
        pointer: name(&body.pointer).into_owned(),
        ..PluginCommandContext::default()
    };
    let PluginCommandParams { id, command_id } = input.params()?;
    let caller = input.plugin_caller()?;
    let commands = &api.use_cases.invoke_plugin_command;
    let command_id = name(&command_id);
    let outcome = commands.execute(&caller, &id, &command_id, context);
    Ok(Reply::new(command_result_to_dto(outcome.await?)))
}

pub(super) async fn start_task(api: &Context, mut input: Input) -> Handled {
    let StartPluginTaskRequest {
        input: given,
        title,
    } = input.body()?;
    let PluginTaskParams { id, task_id } = input.params()?;
    let caller = input.plugin_caller()?;
    let tasks = &api.use_cases.start_plugin_task;
    let task_id = name(&task_id).into_owned();
    let started = tasks.execute(&caller, &id, task_id, given, title);
    Ok(Reply::new(view_to_job_dto(&started.await?)))
}

pub(super) async fn confirm_install(api: &Context, mut input: Input) -> Handled {
    let query: ConfirmPluginInstallQuery = input.query()?;
    let keep_data = query.keep_data == Some(ConfirmPluginInstallQueryKeepData::True);
    let token = input.params::<StagedPluginParams>()?.token;
    let packages = &api.use_cases.confirm_plugin_install;
    let change = packages.execute(input.caller()?, &token, keep_data).await?;
    Ok(Reply::new(change_to_dto(&change, &api.errors.os_paths)))
}

pub(super) async fn remove(api: &Context, mut input: Input) -> Handled {
    let query: RemovePluginQuery = input.query()?;
    let delete_data = query.delete_data == Some(RemovePluginQueryDeleteData::True);
    let id = input.params::<PluginIdParams>()?.id;
    let packages = &api.use_cases.remove_plugin;
    let change = packages.execute(input.caller()?, &id, delete_data).await?;
    Ok(Reply::new(change_to_dto(&change, &api.errors.os_paths)))
}

pub(super) async fn cancel_change(api: &Context, mut input: Input) -> Handled {
    let id = input.params::<PluginIdParams>()?.id;
    let packages = &api.use_cases.cancel_plugin_change;
    packages.execute(input.caller()?, &id).await?;
    Ok(Reply::empty())
}

pub(super) async fn file_url(api: &Context, mut input: Input) -> Handled {
    let path = path_from_query(&input.query::<PluginFileUrlQuery>()?.path)?;
    let id = input.params::<PluginIdParams>()?.id;
    let urls = &api.use_cases.create_file_url;
    let grant = urls.execute(input.caller()?, &id, &path).await?;
    Ok(Reply::new(grant_to_dto(grant)))
}

pub(super) async fn text_url(api: &Context, mut input: Input) -> Handled {
    let path = path_from_query(&input.query::<PluginFileUrlQuery>()?.path)?;
    let id = input.params::<PluginIdParams>()?.id;
    let urls = &api.use_cases.create_text_url;
    let grant = urls.execute(input.caller()?, &id, &path).await?;
    Ok(Reply::new(grant_to_dto(grant)))
}

fn grant_to_dto(grant: FileUrlGrant) -> PluginFileUrlResponse {
    PluginFileUrlResponse {
        token: grant.token,
        expires_in_seconds: grant.expires_in_seconds.into(),
    }
}
