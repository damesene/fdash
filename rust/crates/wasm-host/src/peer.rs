//! The plugin's side of the JSON-RPC between the core and a plugin.

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use fdash_application::ports::MessageTransport;
use fdash_contracts::plugin_runtime::{ErrorCode, GUEST_METHODS, PluginError};
use fdash_contracts::{
    CompiledPlugin, Contract as _, PLUGIN_RPC_CANCEL, PLUGIN_RPC_COMPILED, PLUGIN_RPC_STREAM,
    PluginRpcCancelParams, PluginRpcFailure, PluginRpcFailureError, PluginRpcMessage,
    PluginRpcNotification, PluginRpcRequest, PluginRpcSuccess, RuntimeMethod, Wire as _, rpc_codes,
};
use fdash_json::{Json, JsonObject, WireText};
use tokio::sync::oneshot;

pub(crate) type Answer = Result<Json, PluginError>;

/// How far the core may be behind before the plugin counts as flooding it. Messages wait in this process, so
/// without a limit a loop that logs would take all memory of the machine.
const MAX_WAITING_BYTES: usize = 64 << 20;

/// A failure as plugin code and the core see it.
pub(crate) fn failure(code: ErrorCode, message: impl Into<WireText>) -> PluginError {
    PluginError {
        code,
        message: message.into(),
        details: None,
    }
}

/// A call of the core whose parameters fit the method.
#[derive(Debug)]
pub(crate) struct GuestCall {
    /// `None` for a notification.
    pub(crate) id: Option<u64>,
    pub(crate) method: &'static RuntimeMethod,
    pub(crate) params: JsonObject,
}

#[derive(Debug)]
pub(crate) enum Received {
    /// Nothing to do: an answer that reached its caller, or a call refused here.
    Settled,
    Call(GuestCall),
    /// Where the compiled plugin is.
    Compiled(CompiledPlugin),
    /// Not an envelope at all: the link is broken.
    NotProtocol,
}

/// A request to the core.
#[derive(Debug)]
struct Pending {
    method: &'static RuntimeMethod,
    /// The call of the core it is for.
    acts_for: Option<u64>,
    answer: oneshot::Sender<Answer>,
}

#[derive(Debug, Default)]
struct State {
    last_id: u32,
    pending: HashMap<u64, Pending>,
    /// Calls of the core that are not answered yet.
    running: HashSet<u64>,
    /// Those of them that nobody waits for any more and whose plugin has not been told yet.
    untold: HashSet<u64>,
}

/// The plugin's side of the runtime interface on the process link (ADR-0023): JSON-RPC 2.0 with named
/// parameters in both directions, checked against the envelope and the method's schemas.
#[derive(Debug)]
pub(crate) struct Peer {
    link: Arc<dyn MessageTransport>,
    state: Mutex<State>,
}

impl Peer {
    pub(crate) fn new(link: Arc<dyn MessageTransport>) -> Self {
        Self {
            link,
            state: Mutex::default(),
        }
    }

    fn state(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Whether the core is too far behind what the plugin says.
    pub(crate) fn is_flooded(&self) -> bool {
        self.link.waiting_bytes() > MAX_WAITING_BYTES
    }

    pub(crate) fn receive(&self, message: Json) -> Received {
        let Ok(message) = PluginRpcMessage::parse(message) else {
            return Received::NotProtocol;
        };
        match message {
            PluginRpcMessage::PluginRpcRequest(PluginRpcRequest { id, method, params }) => {
                return self.called(Some(id), &method, params);
            }
            PluginRpcMessage::PluginRpcNotification(PluginRpcNotification { method, params }) => {
                return self.called(None, &method, params);
            }
            PluginRpcMessage::PluginRpcSuccess(PluginRpcSuccess { id, result }) => {
                self.settle(id, Ok(result));
            }
            PluginRpcMessage::PluginRpcFailure(PluginRpcFailure { id, error }) => {
                if let Some(id) = id {
                    self.settle(id, Err(error_of(error)));
                }
            }
        }
        Received::Settled
    }

    fn called(&self, id: Option<u64>, method: &WireText, params: JsonObject) -> Received {
        let name = method.to_string_lossy();
        if name == PLUGIN_RPC_CANCEL {
            if let Ok(cancelled) = PluginRpcCancelParams::parse(Json::Object(params)) {
                self.cancel(cancelled.id);
            }
            return Received::Settled;
        }
        if name == PLUGIN_RPC_STREAM {
            return Received::Settled;
        }
        if name == PLUGIN_RPC_COMPILED {
            let compiled = CompiledPlugin::parse(Json::Object(params));
            return compiled.map_or(Received::NotProtocol, Received::Compiled);
        }
        let refused = |code, message| {
            if let Some(id) = id {
                self.fail(id, code, message, None);
            }
            Received::Settled
        };
        let Some(method) = GUEST_METHODS.iter().find(|method| method.name == name) else {
            let message = format!("Unknown method '{name}'");
            return refused(rpc_codes::METHOD_NOT_FOUND, message);
        };
        if method.result.is_some() != id.is_some() {
            let message = format!("'{name}' is called wrongly");
            return refused(rpc_codes::INVALID_REQUEST, message);
        }
        let params = Json::Object(params);
        let fits = method.params.accepts(&params);
        let (true, Json::Object(params)) = (fits, params) else {
            let message = format!("Invalid parameters of '{name}'");
            return refused(rpc_codes::INVALID_PARAMS, message);
        };
        if let Some(id) = id {
            self.state().running.insert(id);
        }
        Received::Call(GuestCall { id, method, params })
    }

    /// Nobody waits for the answer of call `id`. A component has no other way to learn that than a request that
    /// fails: what it asks now, or else the next thing. After that it is served as before, for what it has to clean up.
    fn cancel(&self, id: u64) {
        let ended: Vec<Pending> = {
            let mut state = self.state();
            if !state.running.contains(&id) {
                return;
            }
            let ended = state
                .pending
                .extract_if(|_, request| request.acts_for == Some(id));
            let ended: Vec<_> = ended.map(|(_, request)| request).collect();
            if ended.is_empty() {
                state.untold.insert(id);
            }
            ended
        };
        for request in ended {
            // The plugin may have given up the wait.
            let _heard = request.answer.send(cancelled());
        }
    }

    fn settle(&self, id: u64, answer: Answer) {
        let Some(request) = self.state().pending.remove(&id) else {
            return;
        };
        let schema = request.method.result;
        let answer = answer.and_then(|result| {
            if schema.is_some_and(|schema| schema.accepts(&result)) {
                return Ok(result);
            }
            let message = format!("Invalid result of '{}'", request.method.name);
            Err(failure(ErrorCode::PluginError, message))
        });
        // The plugin may have given up the wait.
        let _heard = request.answer.send(answer);
    }

    /// Answers a call; a notification has no answer.
    pub(crate) fn answer(&self, call: &GuestCall, answer: Answer) {
        let (Some(id), Some(schema)) = (call.id, call.method.result) else {
            return;
        };
        {
            let mut state = self.state();
            state.running.remove(&id);
            state.untold.remove(&id);
        }
        match answer {
            Ok(result) if schema.accepts(&result) => {
                self.link
                    .send(PluginRpcSuccess { id, result }.to_json_text());
            }
            Ok(_) => {
                let message = format!("Invalid result of '{}'", call.method.name);
                self.fail(id, rpc_codes::INTERNAL_ERROR, message, None);
            }
            Err(error) if error.code == ErrorCode::Cancelled => {
                self.fail(id, rpc_codes::CANCELLED, error.message, None);
            }
            Err(error) => {
                let data = error.to_json();
                self.fail(id, rpc_codes::PLUGIN_ERROR, error.message, Some(data));
            }
        }
    }

    fn fail(&self, id: u64, code: i64, message: impl Into<WireText>, data: Option<Json>) {
        let error = PluginRpcFailureError {
            code,
            message: message.into(),
            data,
        };
        let id = Some(id);
        self.link
            .send(PluginRpcFailure { id, error }.to_json_text());
    }

    pub(crate) fn notify(&self, method: &str, params: JsonObject) {
        let method = method.into();
        self.link
            .send(PluginRpcNotification { method, params }.to_json_text());
    }

    /// Asks the core. A cancel of the call it is for ends the wait.
    pub(crate) async fn request(
        &self,
        method: &'static RuntimeMethod,
        params: JsonObject,
    ) -> Answer {
        let call = params.get("call").and_then(Json::as_number);
        let acts_for = call.and_then(fdash_json::to_integer);
        let acts_for = acts_for.and_then(|call| u64::try_from(call).ok());
        let (answer, answered) = oneshot::channel();
        let id = {
            let mut state = self.state();
            if acts_for.is_some_and(|call| state.untold.remove(&call)) {
                return cancelled();
            }
            state.last_id = state.last_id.checked_add(1).unwrap_or(1);
            let id = u64::from(state.last_id);
            let request = Pending {
                method,
                acts_for,
                answer,
            };
            state.pending.insert(id, request);
            id
        };
        let request = PluginRpcRequest {
            id,
            method: method.name.into(),
            params,
        };
        if !self.link.send(request.to_json_text()) {
            self.state().pending.remove(&id);
            return Err(failure(ErrorCode::IoError, "The process link is closed"));
        }
        answered.await.unwrap_or_else(|_| cancelled())
    }
}

fn cancelled() -> Answer {
    Err(failure(ErrorCode::Cancelled, "Cancelled"))
}

fn error_of(error: PluginRpcFailureError) -> PluginError {
    if error.code == rpc_codes::CANCELLED {
        return failure(ErrorCode::Cancelled, error.message);
    }
    match error.data {
        // Unreadable is a code this side does not know.
        Some(data) if error.code == rpc_codes::PLUGIN_ERROR => {
            PluginError::parse(data).unwrap_or_else(|_| failure(ErrorCode::IoError, error.message))
        }
        _ => failure(ErrorCode::PluginError, error.message),
    }
}

#[cfg(test)]
mod tests {
    use fdash_application::testing::transport_pair;
    use futures_util::FutureExt as _;

    use super::*;

    #[test]
    fn a_code_it_does_not_know_is_an_io_error() {
        let data = Json::parse(r#"{"code":"melted","message":"no"}"#).unwrap();
        let error = |code, data| {
            let message = "no".into();
            error_of(PluginRpcFailureError {
                code,
                message,
                data,
            })
            .code
        };
        assert_eq!(
            error(rpc_codes::PLUGIN_ERROR, Some(data)),
            ErrorCode::IoError
        );
        assert_eq!(error(rpc_codes::PLUGIN_ERROR, None), ErrorCode::PluginError);
    }

    #[tokio::test]
    async fn a_cancelled_call_that_asks_nothing_is_told_by_its_next_request() {
        let [_core, (plugin, _)] = transport_pair();
        let peer = Peer::new(Arc::new(plugin));
        let say = |text: &str| peer.receive(Json::parse(text).unwrap());
        let call = r#"{"id":7,"caller":{"userId":"owner","displayName":"Owner"}}"#;
        let request = r#"{"taskId":"a","input":null}"#;
        let called = say(&format!(
            r#"{{"jsonrpc":"2.0","id":7,"method":"tasks.run","params":{{"call":{call},"request":{request}}}}}"#
        ));
        assert!(matches!(called, Received::Call(_)), "{called:?}");
        say(r#"{"jsonrpc":"2.0","method":"$/cancel","params":{"id":7}}"#);
        let method = &fdash_contracts::plugin_runtime::HOST_METHODS[0];
        let asks = |call: i64| {
            let call = Json::Number(fdash_json::from_integer(call));
            peer.request(method, [("call", call)].into_iter().collect())
        };
        assert!(asks(8).now_or_never().is_none(), "another call goes on");
        let told = asks(7).now_or_never().expect("it is told").unwrap_err();
        assert_eq!(told.code, ErrorCode::Cancelled);
        assert!(asks(7).now_or_never().is_none(), "it can clean up");
    }
}
