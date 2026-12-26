//! Described screens of plugins (ADR-0050): opened, told what happened, closed.

use fdash_application::screens::NewScreen;
use fdash_contracts::{
    ClosePluginScreenQuery, OpenPluginScreenRequest, PluginScreenParams, SendScreenMessagesRequest,
    Wire as _,
};
use fdash_json::{Json, to_integer};

use super::{Handled, name};
use crate::dispatch::{Context, Input, Reply};

pub(super) async fn open(api: &Context, mut input: Input) -> Handled {
    let OpenPluginScreenRequest { session, opening } = input.body()?;
    let PluginScreenParams { id, screen_id } = input.params()?;
    let screen = NewScreen {
        session,
        plugin_id: id,
        screen_id: name(&screen_id).into_owned(),
        opening: opening.to_json(),
    };
    let screens = &api.use_cases.open_plugin_screen;
    screens.execute(&input.plugin_caller()?, screen).await?;
    Ok(Reply::empty())
}

pub(super) async fn send(api: &Context, mut input: Input) -> Handled {
    let SendScreenMessagesRequest { session, messages } = input.body()?;
    let PluginScreenParams { id, screen_id } = input.params()?;
    let messages = messages
        .into_iter()
        .map(|message| numbered(message.to_json()));
    let messages = messages.collect();
    let screens = &api.use_cases.send_screen_messages;
    let screen_id = name(&screen_id);
    let sent = screens.execute(input.caller()?, (&id, &screen_id), &session, messages);
    sent.await?;
    Ok(Reply::empty())
}

pub(super) async fn close(api: &Context, mut input: Input) -> Handled {
    let session = input.query::<ClosePluginScreenQuery>()?.session;
    let PluginScreenParams { id, screen_id } = input.params()?;
    let screens = &api.use_cases.close_plugin_screen;
    let screen_id = name(&screen_id);
    let closed = screens.execute(input.caller()?, (&id, &screen_id), &session);
    closed.await?;
    Ok(Reply::empty())
}

/// A message with its `n`, which every one has.
fn numbered(message: Json) -> (u64, Json) {
    let number = message.as_object().and_then(|fields| fields.get("n"));
    let number = number.and_then(Json::as_number).and_then(to_integer);
    let number = number.and_then(|number| u64::try_from(number).ok());
    (number.unwrap_or_default(), message)
}
