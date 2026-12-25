//! The version of the worker protocol a message announces, and the details of a failure when it does not fit.

/// The `protocolVersion` in a peer's first message, which has the type `kind` (`ready` from the
/// worker, `start` from the supervisor). Read before the message is checked, so that a peer of
/// another version is told so. `None` for any other message.
use fdash_json::{Json, JsonObject};

pub fn announced_worker_protocol_version<'a>(message: &'a Json, kind: &str) -> Option<&'a Json> {
    let message = message.as_object()?;
    let is_kind = message
        .get("type")
        .and_then(Json::as_text)
        .is_some_and(|text| *text == kind);
    message.get("protocolVersion").filter(|_| is_kind)
}

/// The details of an `incompatibleWorkerProtocol` failure, the same whichever side notices it. A
/// version is kept as the JSON text it was sent as, whatever its type.
pub fn incompatible_worker_protocol_details(
    worker: Option<&Json>,
    server: Option<&Json>,
) -> JsonObject {
    let version =
        |version: Option<&Json>| version.map_or_else(|| "undefined".to_owned(), Json::to_text);
    [
        ("reason", "incompatibleWorkerProtocol".to_owned()),
        ("workerVersion", version(worker)),
        ("serverVersion", version(server)),
    ]
    .into_iter()
    .map(|(key, text)| (key, Json::from(text.as_str())))
    .collect()
}
