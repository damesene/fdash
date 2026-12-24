//! Counterpart of `packages/adapters-node/src/plugins/runtime-peer.ts`, of the core's side only.

use std::collections::HashMap;
use std::marker::PhantomData;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use fdash_application::ports::MessageTransport;
use fdash_contracts::plugin_runtime::{ErrorCode, PluginError};
use fdash_contracts::{
    Contract as _, PLUGIN_RPC_CANCEL, PLUGIN_RPC_STREAM, PluginRpcFailure, PluginRpcFailureError,
    PluginRpcMessage, PluginRpcStreamParams, PluginRpcSuccess, Wire as _,
};
use fdash_json::{Json, WireText};
use tokio::sync::oneshot;

use super::host_calls::{BadCall, GuestMethod, HostCall, read_answer};

/// The errors of JSON-RPC, as `PLUGIN_RPC_ERRORS` of the contracts lists them.
mod code {
    pub(super) const INVALID_REQUEST: i64 = -32_600;
    pub(super) const METHOD_NOT_FOUND: i64 = -32_601;
    pub(super) const INVALID_PARAMS: i64 = -32_602;
    pub(super) const PLUGIN_ERROR: i64 = -32_000;
    pub(super) const CANCELLED: i64 = -32_800;
}

/// A failure as plugin code sees it.
pub fn runtime_error(code: ErrorCode, message: impl Into<WireText>) -> PluginError {
    PluginError {
        code,
        message: message.into(),
        details: None,
    }
}

type Answer = Result<Json, PluginError>;

/// The core's side of the plugin runtime interface on a process link (ADR-0023): JSON-RPC 2.0 with
/// named parameters in both directions, every message checked first against the envelope and then
/// against the method's schemas, `$/cancel` and `$/stream`. It only keeps account: whoever owns the
/// link gives it what arrives.
///
/// A call of the plugin with invalid parameters is answered with an error and the link stays. An invalid
/// answer of the plugin fails that call.
#[derive(Debug)]
pub(super) struct RuntimePeer {
    link: Arc<dyn MessageTransport>,
    state: Mutex<State>,
}

#[derive(Debug, Default)]
struct State {
    last_id: u32,
    pending: HashMap<u64, oneshot::Sender<Answer>>,
    /// Why nothing is answered any more.
    closed: Option<PluginError>,
}

/// What a message of the plugin means to the owner of the link.
#[derive(Debug, PartialEq)]
pub(super) enum Received {
    /// Nothing to do: an answer that reached its caller, or a call refused here.
    Settled,
    /// A host import; a request has the id its answer goes to.
    Call { id: Option<u64>, call: HostCall },
    /// The plugin opened a binary stream for one of its running calls.
    Stream { call: u64, stream: u64 },
    /// Not an envelope at all: the link is broken or hostile.
    NotProtocol,
}

impl RuntimePeer {
    pub(super) fn new(link: Arc<dyn MessageTransport>) -> Self {
        Self {
            link,
            state: Mutex::default(),
        }
    }

    fn state(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Calls a guest export. `params` gets the id of the request, which the plugin names when it calls
    /// host imports for it.
    pub(super) fn start<M: GuestMethod>(&self, params: impl FnOnce(u64) -> M) -> GuestCall<'_, M> {
        let (sender, answer) = oneshot::channel();
        let mut state = self.state();
        state.last_id = state.last_id.checked_add(1).unwrap_or(1);
        let id = u64::from(state.last_id);
        if let Some(error) = state.closed.clone() {
            // The receiver is right here.
            let _heard = sender.send(Err(error));
        } else {
            state.pending.insert(id, sender);
        }
        drop(state);
        let (method, params) = (M::METHOD, params(id).to_json_text());
        let request =
            format!(r#"{{"jsonrpc":"2.0","id":{id},"method":"{method}","params":{params}}}"#);
        if !self.link.send(request) {
            let error = runtime_error(ErrorCode::IoError, "The process link is closed");
            self.settle(id, Err(error));
        }
        GuestCall {
            peer: self,
            id,
            answer,
            method: PhantomData,
        }
    }

    /// Answers a request of the plugin.
    pub(super) fn reply(&self, id: u64, answer: Answer) {
        let message = match answer {
            Ok(result) => PluginRpcSuccess { id, result }.to_json_text(),
            Err(error) if error.code == ErrorCode::Cancelled => {
                failure(id, code::CANCELLED, error.message, None)
            }
            Err(error) => {
                let data = error.to_json();
                failure(id, code::PLUGIN_ERROR, error.message, Some(data))
            }
        };
        self.link.send(message);
    }

    /// Asks the plugin to stop a call; its answer still comes when somebody waits for it.
    pub(super) fn cancel(&self, id: u64) {
        self.link.send(format!(
            r#"{{"jsonrpc":"2.0","method":"{PLUGIN_RPC_CANCEL}","params":{{"id":{id}}}}}"#
        ));
    }

    /// Fails every call that waits, and every later one; the link is gone.
    pub(super) fn close(&self, error: &PluginError) {
        let mut state = self.state();
        state.closed.get_or_insert_with(|| error.clone());
        let pending = std::mem::take(&mut state.pending);
        drop(state);
        for caller in pending.into_values() {
            // The caller may have given up.
            let _heard = caller.send(Err(error.clone()));
        }
    }

    pub(super) fn receive(&self, message: Json) -> Received {
        let Ok(message) = PluginRpcMessage::parse(message) else {
            return Received::NotProtocol;
        };
        match message {
            PluginRpcMessage::PluginRpcRequest(request) => {
                let params = Json::Object(request.params);
                self.called(Some(request.id), &request.method, params)
            }
            PluginRpcMessage::PluginRpcNotification(notification) => {
                let params = Json::Object(notification.params);
                self.called(None, &notification.method, params)
            }
            PluginRpcMessage::PluginRpcSuccess(success) => {
                self.settle(success.id, Ok(success.result));
                Received::Settled
            }
            PluginRpcMessage::PluginRpcFailure(failure) => {
                if let Some(id) = failure.id {
                    self.settle(id, Err(error_of(failure.error)));
                }
                Received::Settled
            }
        }
    }

    fn called(&self, id: Option<u64>, method: &WireText, params: Json) -> Received {
        // The plugin no longer wants an answer. The core's imports end soon by themselves, so nothing
        // is stopped, as in the Node core.
        if method == PLUGIN_RPC_CANCEL {
            return Received::Settled;
        }
        if method == PLUGIN_RPC_STREAM {
            return PluginRpcStreamParams::parse(params).map_or(Received::Settled, |params| {
                let (call, stream) = (params.call, params.stream);
                Received::Stream { call, stream }
            });
        }
        let method = method.to_string_lossy();
        match HostCall::parse(&method, params, id.is_some()) {
            Ok(call) => Received::Call { id, call },
            Err(bad) => {
                if let Some(id) = id {
                    self.link.send(refusal(id, bad, &method));
                }
                Received::Settled
            }
        }
    }

    fn settle(&self, id: u64, answer: Answer) {
        let caller = self.state().pending.remove(&id);
        if let Some(caller) = caller {
            // The caller may have given up.
            let _heard = caller.send(answer);
        }
    }
}

/// A running guest call. Dropping it before the answer came tells the plugin that nobody waits any more.
#[derive(Debug)]
pub(super) struct GuestCall<'a, M> {
    peer: &'a RuntimePeer,
    pub(super) id: u64,
    answer: oneshot::Receiver<Answer>,
    method: PhantomData<fn() -> M>,
}

impl<M: GuestMethod> GuestCall<'_, M> {
    /// The checked answer.
    pub(super) async fn answer(&mut self) -> Result<M::Answer, PluginError> {
        let gone = || Err(runtime_error(ErrorCode::IoError, "The call was given up"));
        let answer = (&mut self.answer).await.unwrap_or_else(|_| gone())?;
        read_answer::<M>(answer).ok_or_else(|| {
            let message = format!("Invalid result of '{}'", M::METHOD);
            runtime_error(ErrorCode::PluginError, message)
        })
    }
}

impl<M> Drop for GuestCall<'_, M> {
    fn drop(&mut self) {
        if self.peer.state().pending.remove(&self.id).is_some() {
            self.peer.cancel(self.id);
        }
    }
}

fn refusal(id: u64, bad: BadCall, method: &str) -> String {
    let (code, message) = match bad {
        BadCall::UnknownMethod => (code::METHOD_NOT_FOUND, format!("Unknown method '{method}'")),
        BadCall::WrongKind => (
            code::INVALID_REQUEST,
            format!("'{method}' is called wrongly"),
        ),
        BadCall::InvalidParams => (
            code::INVALID_PARAMS,
            format!("Invalid parameters of '{method}'"),
        ),
    };
    failure(id, code, message.into(), None)
}

fn failure(id: u64, code: i64, message: WireText, data: Option<Json>) -> String {
    let error = PluginRpcFailureError {
        code,
        message,
        data,
    };
    let id = Some(id);
    PluginRpcFailure { id, error }.to_json_text()
}

fn error_of(error: PluginRpcFailureError) -> PluginError {
    if error.code == code::CANCELLED {
        return runtime_error(ErrorCode::Cancelled, error.message);
    }
    let data = error.data.filter(|_| error.code == code::PLUGIN_ERROR);
    data.and_then(|data| PluginError::parse(data).ok())
        .unwrap_or_else(|| runtime_error(ErrorCode::PluginError, error.message))
}

#[cfg(test)]
mod tests {
    use fdash_application::ports::{LinkEvent, LinkEvents};
    use fdash_application::testing::{InMemoryTransport, run, transport_pair};
    use fdash_contracts::PLUGIN_RPC_ERRORS;
    use fdash_contracts::plugin_runtime::{LifecycleActivateParams, LifecycleDeactivateParams};

    use super::*;

    /// The core's peer, and the plugin's end of the link, which the test plays.
    struct Pair {
        core: RuntimePeer,
        plugin: InMemoryTransport,
        sent: LinkEvents,
    }

    fn pair() -> Pair {
        let [(core, _), (plugin, sent)] = transport_pair();
        Pair {
            core: RuntimePeer::new(Arc::new(core)),
            plugin,
            sent,
        }
    }

    impl Pair {
        fn sent(&mut self) -> Vec<String> {
            let events = std::iter::from_fn(|| self.sent.try_recv().ok());
            let messages = events.map(|event| match event {
                LinkEvent::Message(message, _) => message.to_text(),
                other => panic!("no message: {other:?}"),
            });
            messages.collect()
        }

        fn receive(&self, message: &str) -> Received {
            self.core.receive(Json::parse(message).unwrap())
        }

        /// What a call gets for this answer of the plugin.
        fn answered(&self, answer: &str) -> Result<(), PluginError> {
            let mut call = self.core.start(|_| LifecycleDeactivateParams {});
            let id = call.id;
            let answer = format!(r#"{{"jsonrpc":"2.0","id":{id},{answer}}}"#);
            assert_eq!(self.receive(&answer), Received::Settled);
            run(call.answer())
        }
    }

    #[test]
    fn the_codes_are_those_of_the_contracts() {
        let own = [
            ("invalidRequest", code::INVALID_REQUEST),
            ("methodNotFound", code::METHOD_NOT_FOUND),
            ("invalidParams", code::INVALID_PARAMS),
            ("pluginError", code::PLUGIN_ERROR),
            ("cancelled", code::CANCELLED),
        ];
        assert!(own.iter().all(|own| PLUGIN_RPC_ERRORS.contains(own)));
    }

    #[test]
    fn a_call_carries_its_parameters_and_its_checked_answer() {
        let mut pair = pair();
        assert_eq!(pair.answered(r#""result":null"#), Ok(()));
        let expected = r#"{"jsonrpc":"2.0","id":1,"method":"lifecycle.deactivate","params":{}}"#;
        assert_eq!(pair.sent(), [expected]);
        let wrong = runtime_error(
            ErrorCode::PluginError,
            "Invalid result of 'lifecycle.deactivate'",
        );
        assert_eq!(pair.answered(r#""result":5"#), Err(wrong));
    }

    #[test]
    fn a_failure_keeps_its_code_and_details() {
        let pair = pair();
        let data = r#"{"code":"notFound","message":"No such thing","details":{"a":1}}"#;
        let answer =
            format!(r#""error":{{"code":-32000,"message":"No such thing","data":{data}}}"#);
        let expected = PluginError::parse(Json::parse(data).unwrap()).unwrap();
        assert_eq!(pair.answered(&answer), Err(expected));

        let cancelled = pair.answered(r#""error":{"code":-32800,"message":"Stopped"}"#);
        let expected = runtime_error(ErrorCode::Cancelled, "Stopped");
        assert_eq!(cancelled, Err(expected));
        let unknown = pair.answered(r#""error":{"code":-32601,"message":"What?"}"#);
        let expected = runtime_error(ErrorCode::PluginError, "What?");
        assert_eq!(unknown, Err(expected));
    }

    #[test]
    fn a_call_nobody_waits_for_is_cancelled_and_an_answered_one_is_not() {
        let mut pair = pair();
        drop(pair.core.start(|_| LifecycleDeactivateParams {}));
        let sent = pair.sent();
        let expected = r#"{"jsonrpc":"2.0","method":"$/cancel","params":{"id":1}}"#;
        assert_eq!(sent.last().unwrap(), expected);
        // Its late answer means nothing.
        let late = r#"{"jsonrpc":"2.0","id":1,"result":null}"#;
        assert_eq!(pair.receive(late), Received::Settled);
        assert_eq!(pair.answered(r#""result":null"#), Ok(()));
        assert_eq!(pair.sent().len(), 1);
    }

    #[test]
    fn a_closed_link_fails_the_calls_that_wait_and_the_later_ones() {
        let pair = pair();
        let gone = runtime_error(ErrorCode::IoError, "gone");
        let mut waiting = pair.core.start(|_| LifecycleDeactivateParams {});
        pair.core.close(&gone);
        let answer = run(waiting.answer());
        assert_eq!(answer, Err(gone.clone()));
        let mut later = pair.core.start(|_| LifecycleDeactivateParams {});
        assert_eq!(run(later.answer()), Err(gone));
    }

    #[test]
    fn a_call_on_a_link_that_ended_fails() {
        let pair = pair();
        pair.plugin.close();
        let mut call = pair.core.start(|_| LifecycleActivateParams {
            activation: fdash_contracts::plugin_runtime::Activation {
                event: "onStartup".into(),
            },
        });
        let error = run(call.answer()).unwrap_err();
        assert_eq!(error.code, ErrorCode::IoError);
    }

    #[test]
    fn wrong_calls_are_answered_with_errors_and_the_link_stays() {
        let mut pair = pair();
        let cases = [
            (r#""method":"nothing.here","params":{}"#, -32_601),
            (r#""method":"kv.get","params":{"nope":1}"#, -32_602),
            (
                r#""method":"log.write","params":{"level":"info","message":"hi"}"#,
                -32_600,
            ),
        ];
        for (call, code) in cases {
            let request = format!(r#"{{"jsonrpc":"2.0","id":7,{call}}}"#);
            assert_eq!(pair.receive(&request), Received::Settled);
            let [answer] = pair.sent().try_into().unwrap();
            let expected = format!(r#""id":7,"error":{{"code":{code},"#);
            assert!(answer.contains(&expected), "{answer}");
        }
        // A request sent as a notification has nobody to tell.
        let silent = r#"{"jsonrpc":"2.0","method":"settings.get","params":{"call":1}}"#;
        assert_eq!(pair.receive(silent), Received::Settled);
        assert_eq!(pair.sent(), [""; 0]);
    }

    #[test]
    fn calls_and_streams_of_the_plugin_are_handed_on() {
        let pair = pair();
        let log =
            r#"{"jsonrpc":"2.0","method":"log.write","params":{"level":"info","message":"hi"}}"#;
        let Received::Call {
            id: None,
            call: HostCall::LogWrite(log),
        } = pair.receive(log)
        else {
            panic!("no log line");
        };
        assert_eq!(log.message, "hi");
        let stream = r#"{"jsonrpc":"2.0","method":"$/stream","params":{"call":3,"stream":9}}"#;
        let expected = Received::Stream { call: 3, stream: 9 };
        assert_eq!(pair.receive(stream), expected);
        let cancel = r#"{"jsonrpc":"2.0","method":"$/cancel","params":{"id":3}}"#;
        assert_eq!(pair.receive(cancel), Received::Settled);
        assert_eq!(pair.receive(r#"{"hello":"world"}"#), Received::NotProtocol);
    }

    #[test]
    fn answers_to_the_plugin_have_the_codes_of_the_interface() {
        let mut pair = pair();
        pair.core.reply(1, Ok(Json::Null));
        pair.core
            .reply(2, Err(runtime_error(ErrorCode::Cancelled, "stop")));
        pair.core
            .reply(3, Err(runtime_error(ErrorCode::NotFound, "gone")));
        let expected = [
            r#"{"jsonrpc":"2.0","id":1,"result":null}"#,
            r#"{"jsonrpc":"2.0","id":2,"error":{"code":-32800,"message":"stop"}}"#,
            r#"{"jsonrpc":"2.0","id":3,"error":{"code":-32000,"message":"gone","data":{"code":"notFound","message":"gone"}}}"#,
        ];
        assert_eq!(pair.sent(), expected);
    }
}
