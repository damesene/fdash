//! Counterpart of the message handling in `packages/adapters-node/src/plugins/plugin-host-process.ts`.

use std::sync::Arc;

use fdash_application::ports::{KillSignal, LinkEvent, LinkEvents, LogLevel, PluginHostExitReason};
use fdash_contracts::plugin_runtime::{self as runtime, ErrorCode, LogWriteParams};
use fdash_json::{Json, WireText};
use futures_util::StreamExt as _;
use futures_util::stream::FuturesUnordered;

use super::host_imports::serve;
use super::{Imports, PluginProcessEvent, Shared};
use crate::plugins::host_calls::HostCall;
use crate::plugins::runtime_peer::{Received, runtime_error};

/// Longest log line of a plugin, in UTF-16 units.
const MAX_LOG_UNITS: usize = 4_000;

/// Takes what arrives until the process has ended. The imports it serves run in this task too, so they
/// begin in the order the plugin called them.
pub(super) async fn run(shared: Arc<Shared>, mut events: LinkEvents) {
    let mut serving = FuturesUnordered::new();
    loop {
        tokio::select! {
            event = events.recv() => match event {
                Some(LinkEvent::Message(message)) => {
                    if let Some((id, call)) = receive(&shared, message) {
                        let served = serve(Arc::clone(&shared), call);
                        serving.push(async move { (id, served.await) });
                    }
                }
                Some(LinkEvent::Stream(stream)) => shared.streams.arrive(stream),
                Some(LinkEvent::Disconnected) => {}
                Some(LinkEvent::Exited(_)) | None => break,
            },
            Some((id, answer)) = serving.next() => shared.peer.reply(id, answer),
        }
    }
    end(&shared);
    // A change of stored data that has begun is finished; nobody hears the answers.
    while serving.next().await.is_some() {}
}

/// A request to serve, or nothing when the message is dealt with.
fn receive(shared: &Shared, message: Json) -> Option<(u64, HostCall)> {
    match shared.peer.receive(message) {
        Received::Settled => {}
        Received::Stream { call, stream } => shared.streams.announced(call, stream),
        Received::Call { id: Some(id), call } => return Some((id, call)),
        Received::Call { id: None, call } => hear(shared, call),
        Received::NotProtocol => {
            shared.state().broke_protocol = true;
            shared.process.kill(KillSignal::Kill);
        }
    }
    None
}

fn hear(shared: &Shared, call: HostCall) {
    match (call, &shared.imports) {
        (HostCall::LogWrite(line), _) => (shared.listener)(log_event(line)),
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
    PluginProcessEvent::Log { level, message }
}

fn end(shared: &Shared) {
    let reason = {
        let mut state = shared.state();
        state.mounts.clear();
        if state.broke_protocol {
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
