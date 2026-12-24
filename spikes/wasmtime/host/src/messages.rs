//! What the core and the plugin process say to each other.

use fdash_contracts::plugin_runtime::{ErrorCode, PluginError};
use fdash_contracts::{Json, JsonObject, PLUGIN_RPC_CANCEL, Wire as _};

pub type Answer = Result<Json, PluginError>;

pub fn failure(code: ErrorCode, message: impl Into<String>) -> PluginError {
    PluginError {
        code,
        message: message.into().into(),
        details: None,
    }
}

/// A call of the core.
#[derive(Debug)]
pub struct GuestCall {
    /// None: a notification.
    pub id: Option<u32>,
    pub method: String,
    pub params: JsonObject,
}

pub(crate) fn id_of(value: Option<&Json>) -> Option<u32> {
    u32::try_from(fdash_json::to_integer(value?.as_number()?)?).ok()
}

/// What a message of the core is.
pub(crate) enum Incoming {
    Call(GuestCall),
    Cancel(u32),
    Answer(u32, Answer),
}

impl Incoming {
    pub(crate) fn read(message: &JsonObject) -> Option<Self> {
        let id = id_of(message.get("id"));
        if let Some(method) = message.get("method").and_then(Json::as_text) {
            let method = method.to_string_lossy().into_owned();
            let params = message.get("params").and_then(Json::as_object);
            let params = params.cloned().unwrap_or_default();
            return if method == PLUGIN_RPC_CANCEL {
                id_of(params.get("id")).map(Self::Cancel)
            } else {
                Some(Self::Call(GuestCall { id, method, params }))
            };
        }
        let answer = match message.get("error").and_then(Json::as_object) {
            None => Ok(message.get("result").cloned().unwrap_or_default()),
            Some(error) => Err(error
                .get("data")
                .and_then(|data| PluginError::read(data.clone()).ok())
                .unwrap_or_else(|| failure(ErrorCode::Cancelled, "Cancelled"))),
        };
        Some(Self::Answer(id?, answer))
    }
}

/// A request, or without an id a notification.
pub(crate) fn request_text(id: Option<u32>, method: &str, params: &JsonObject) -> String {
    let id = id.map_or_else(String::new, |id| format!(r#""id":{id},"#));
    let params = Json::Object(params.clone()).to_text();
    format!(r#"{{"jsonrpc":"2.0",{id}"method":"{method}","params":{params}}}"#)
}

pub(crate) fn answer_text(id: u32, answer: Answer) -> String {
    let error = match answer {
        Ok(result) => {
            return format!(
                r#"{{"jsonrpc":"2.0","id":{id},"result":{}}}"#,
                result.to_text()
            );
        }
        Err(error) => error,
    };
    let code = if error.code == ErrorCode::Cancelled {
        -32_800
    } else {
        -32_000
    };
    let message = Json::Text(error.message.clone()).to_text();
    let data = error.to_json_text();
    format!(
        r#"{{"jsonrpc":"2.0","id":{id},"error":{{"code":{code},"message":{message},"data":{data}}}}}"#
    )
}
