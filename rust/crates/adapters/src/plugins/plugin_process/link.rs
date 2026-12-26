//! Takes the messages of a plugin process until it has ended.

use std::sync::Arc;
use std::time::Duration;

use fdash_application::plugins::MAX_PLUGIN_VALUE_BYTES;
use fdash_application::ports::{
    Held, KillSignal, LinkEvent, LinkEvents, LogLevel, PluginHostExitReason,
};
use fdash_contracts::plugin_runtime::{self as runtime, ErrorCode, LogWriteParams};
use fdash_json::{Json, JsonObject, WireText, from_integer};
use futures_util::StreamExt as _;
use futures_util::stream::FuturesUnordered;
use tokio::time::{Instant, sleep_until};

use super::host_imports::serve;
use super::{Imports, PluginProcessEvent, Shared};
use crate::plugins::host_calls::HostCall;
use crate::plugins::runtime_peer::{Received, runtime_error};

/// Longest log line of a plugin, in UTF-16 units.
const MAX_LOG_UNITS: usize = 4_000;
/// How long a process may go on after its link has ended without anybody asking for it. It is of no use any more,
/// and a well-behaved one ends itself at once.
const UNLINKED_GRACE: Duration = Duration::from_secs(2);
/// Most bytes of messages that a plugin has not read, answers to its own requests above all.
const MOST_UNREAD_BYTES: usize = 256 << 20;
const NOT_PROTOCOL: &str = "A message is not a JSON-RPC envelope";

/// Takes what arrives until the process has ended. The imports it serves run in this task too, so they
/// begin in the order the plugin called them.
pub(super) async fn run(shared: Arc<Shared>, mut events: LinkEvents) {
    let mut serving = FuturesUnordered::new();
    let mut unlinked = None;
    loop {
        tokio::select! {
            event = events.recv() => match event {
                Some(LinkEvent::Message(message, held)) => {
                    if let Some((id, call, held)) = receive(&shared, message, held) {
                        let served = serve(Arc::clone(&shared), call);
                        serving.push(async move { (id, served.await, held) });
                    }
                }
                Some(LinkEvent::Stream(stream)) => shared.streams.arrive(stream),
                Some(LinkEvent::Invalid(problem)) => {
                    broke_link(&shared, &problem);
                }
                Some(LinkEvent::Disconnected) => unlinked = Some(Instant::now() + UNLINKED_GRACE),
                Some(LinkEvent::Exited(_)) | None => break,
            },
            Some((id, answer, _held)) = serving.next() => shared.peer.reply(id, answer),
            () = async { sleep_until(unlinked.unwrap_or_else(Instant::now)).await }, if unlinked.is_some() => {
                unlinked = None;
                end_unlinked(&shared);
            }
        }
        // Whatever happened may have told the process something; it need not send anything itself for that.
        if shared.process.waiting_bytes() > MOST_UNREAD_BYTES {
            broke_link(&shared, "It does not read what it is told");
        }
    }
    end(&shared);
    // A change of stored data that has begun is finished; nobody hears the answers.
    while serving.next().await.is_some() {}
}

/// A request to serve, or nothing when the message is dealt with. What the message holds stays with what is left of it.
fn receive(shared: &Shared, message: Json, held: Held) -> Option<(u64, HostCall, Held)> {
    match shared.peer.receive(message) {
        Received::Settled => {}
        Received::Stream { call, stream } => shared.streams.announced(call, stream, held),
        Received::Call { id: Some(id), call } => return Some((id, call, held)),
        Received::Call { id: None, call } => hear(shared, call),
        Received::NotProtocol => broke_protocol(shared, NOT_PROTOCOL),
    }
    None
}

/// The process has ended its link and goes on. Whoever asked it to stop ends it by their own rules.
fn end_unlinked(shared: &Shared) {
    if shared.state().stop_requested {
        return;
    }
    let message = "The plugin process closed its link but went on running, so it was ended";
    log_error(shared, message.to_owned());
    shared.process.kill(KillSignal::Kill);
}

fn log_error(shared: &Shared, message: String) {
    (shared.listener)(PluginProcessEvent::Log {
        level: LogLevel::Error,
        message: message.into(),
        fields: JsonObject::default(),
    });
}

/// Says it once: more may be waiting that breaks the link too.
fn broke_link(shared: &Shared, problem: &str) {
    if shared.state().broken.is_none() {
        let message = format!("The plugin process broke its link, so it was ended: {problem}");
        log_error(shared, message);
    }
    broke_protocol(shared, problem);
}

/// The first problem is the reason.
fn broke_protocol(shared: &Shared, problem: &str) {
    let mut state = shared.state();
    state.broken.get_or_insert_with(|| problem.to_owned());
    drop(state);
    shared.process.kill(KillSignal::Kill);
}

fn hear(shared: &Shared, call: HostCall) {
    match (call, &shared.imports) {
        (HostCall::LogWrite(line), _) => (shared.listener)(log_event(line)),
        (HostCall::ScreenUpdate(told), _) => {
            let link = shared.state().screens.get(&told.call).cloned();
            if let Some(link) = link {
                link.update(told.update);
            }
        }
        (call, Imports::Job(imports)) => imports.hear(call),
        // Nobody can be told that a notification is not served here.
        (_, Imports::Store(_)) => {}
    }
}

fn log_event(line: LogWriteParams) -> PluginProcessEvent {
    let level = match line.level {
        runtime::LogLevel::Debug => LogLevel::Debug,
        runtime::LogLevel::Info => LogLevel::Info,
        runtime::LogLevel::Warn => LogLevel::Warn,
        runtime::LogLevel::Error => LogLevel::Error,
    };
    let units: Vec<u16> = line.message.units().take(MAX_LOG_UNITS + 1).collect();
    let message = match units.get(..MAX_LOG_UNITS) {
        Some(start) if units.len() > MAX_LOG_UNITS => WireText::from_utf16(start),
        _ => line.message,
    };
    PluginProcessEvent::Log {
        level,
        message,
        fields: line.fields.map_or_default(own_fields),
    }
}

/// The fields of a plugin's line below one name, so they never stand where fdash writes its own (`pluginId`, `jobId`,
/// `time`). Of too many only the size is told: cut JSON would say something else.
fn own_fields(fields: Json) -> JsonObject {
    let size = fields.to_text().len();
    let field: (WireText, Json) = if size <= MAX_PLUGIN_VALUE_BYTES {
        ("fields".into(), fields)
    } else {
        let size = i64::try_from(size).unwrap_or(i64::MAX);
        ("fieldsTooLarge".into(), Json::Number(from_integer(size)))
    };
    JsonObject::from_iter([field])
}

fn end(shared: &Shared) {
    let reason = {
        let mut state = shared.state();
        state.mounts.clear();
        state.screens.clear();
        if state.broken.is_some() {
            PluginHostExitReason::ProtocolError
        } else if state.stop_requested {
            PluginHostExitReason::Stopped
        } else {
            PluginHostExitReason::Crashed
        }
    };
    // First, so that the calls failing now say why.
    shared.ended.send_replace(Some(reason));
    shared.streams.close();
    let message = format!("The plugin host ended ({})", reason.as_str());
    shared
        .peer
        .close(&runtime_error(ErrorCode::IoError, message));
    (shared.listener)(PluginProcessEvent::Exited(reason));
}
