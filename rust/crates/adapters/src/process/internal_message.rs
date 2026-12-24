//! No counterpart: in Node the channel itself keeps these messages back.

use fdash_json::Json;

/// Whether Node's channel sent the message for itself, which its own receiver hides too.
pub(super) fn is_internal(message: &Json) -> bool {
    let command = message.as_object().and_then(|object| object.get("cmd"));
    let Some(Json::Text(command)) = command else {
        return false;
    };
    command
        .as_str()
        .is_some_and(|command| command.starts_with("NODE_"))
}
