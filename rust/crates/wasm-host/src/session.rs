//! Counterpart of `apps/plugin-host/src/plugin-process.ts`: serves the calls of the core with one plugin.

use std::sync::Arc;

use fdash_application::ports::{LinkEvent, LinkEvents, MessageTransport};
use fdash_contracts::plugin_runtime::{ErrorCode, PluginError};
use fdash_json::{Json, WireText};
use futures_util::StreamExt as _;
use futures_util::stream::FuturesUnordered;
use wasmtime::component::Component;
use wasmtime::{Engine, format_err};

use crate::component::{Core, Plugin};
use crate::engine::engine;
use crate::host::{Ended, HostOptions};
use crate::peer::{Answer, GuestCall, Received, failure};

/// Longest reason of a plugin that cannot start, in UTF-16 units.
const MAX_REASON_UNITS: usize = 2_000;

const HELLO: &str = "lifecycle.hello";

/// Reads the component.
pub(crate) type Load = Box<dyn Fn() -> Result<Vec<u8>, String> + Send>;

/// What arrived that is not dealt with yet.
enum Next {
    Call(GuestCall),
    End(Ended),
}

struct Session {
    options: HostOptions,
    load: Load,
    engine: Engine,
    core: Arc<Core>,
    events: LinkEvents,
}

/// Serves the core until the link is gone or the plugin traps.
pub(crate) async fn serve(
    options: HostOptions,
    load: Load,
    link: Arc<dyn MessageTransport>,
    events: LinkEvents,
) -> Ended {
    let engine = match engine() {
        Ok(engine) => engine,
        Err(error) => return Ended::Failed(format!("wasmtime does not start: {error:#}")),
    };
    let mut session = Session {
        options,
        load,
        engine,
        core: Arc::new(Core::new(link)),
        events,
    };
    match session.loaded().await {
        Ok((plugin, hello)) => session.run(plugin, hello).await,
        Err(ended) => ended,
    }
}

impl Session {
    /// Waits for a handshake with which the plugin starts; the plugin answers it itself.
    async fn loaded(&mut self) -> Result<(Plugin, GuestCall), Ended> {
        loop {
            let event = self.events.recv().await;
            let call = match take(&self.core, event) {
                Some(Next::Call(call)) => call,
                Some(Next::End(ended)) => return Err(ended),
                None => continue,
            };
            let refused = if call.method.name == HELLO {
                match self.start(&call).await {
                    Ok(plugin) => return Ok((plugin, call)),
                    Err(refused) => refused,
                }
            } else {
                failure(ErrorCode::PluginError, "The plugin is not loaded yet")
            };
            self.core.peer.answer(&call, Err(refused));
        }
    }

    async fn start(&self, hello: &GuestCall) -> Result<Plugin, PluginError> {
        is_for(&self.options.plugin_id, hello)?;
        self.instantiate().await.map_err(|error| {
            let message = format!("The server entry failed to load: {error:#}");
            let units: Vec<u16> = message.encode_utf16().take(MAX_REASON_UNITS).collect();
            failure(ErrorCode::PluginError, WireText::from_utf16(&units))
        })
    }

    async fn instantiate(&self) -> wasmtime::Result<Plugin> {
        let wasm = (self.load)().map_err(|why| format_err!("{why}"))?;
        let component = Component::from_binary(&self.engine, &wasm).map_err(|error| {
            format_err!("The file is not a valid WebAssembly component: {error:#}")
        })?;
        let core = Arc::clone(&self.core);
        Plugin::start(&self.engine, &component, core, self.options.memory_bytes).await
    }

    /// Answers calls side by side. All of them enter wasmtime's event loop from here, also those the plugin
    /// itself caused: from inside a host function they would trap.
    async fn run(self, plugin: Plugin, hello: GuestCall) -> Ended {
        let Self {
            options,
            core,
            mut events,
            ..
        } = self;
        let Plugin { mut store, exports } = plugin;
        let ended = store
            .run_concurrent(async |store| {
                let run = async |call: GuestCall| {
                    let answer: Answer = match is_for(&options.plugin_id, &call) {
                        Ok(()) => exports.call(store, &call).await?,
                        Err(refused) => Err(refused),
                    };
                    core.peer.answer(&call, answer);
                    Ok::<(), wasmtime::Error>(())
                };
                let mut running = FuturesUnordered::new();
                running.push(run(hello));
                loop {
                    tokio::select! {
                        event = events.recv() => match take(&core, event) {
                            Some(Next::Call(call)) => running.push(run(call)),
                            Some(Next::End(ended)) => return Ok::<Ended, wasmtime::Error>(ended),
                            None => {}
                        },
                        Some(done) = running.next() => done?,
                    }
                }
            })
            .await;
        match ended {
            Ok(Ok(ended)) => ended,
            Ok(Err(trap)) | Err(trap) => Ended::Trapped(trap.root_cause().to_string()),
        }
    }
}

/// Refuses a handshake that names another plugin.
fn is_for(own: &str, call: &GuestCall) -> Result<(), PluginError> {
    if call.method.name != HELLO {
        return Ok(());
    }
    let hello = call.params.get("hello").and_then(Json::as_object);
    let named = hello.and_then(|hello| hello.get("pluginId")?.as_text());
    let named = named.map_or_default(WireText::to_string_lossy);
    if named == own {
        return Ok(());
    }
    let message = format!("This process runs '{own}', not '{named}'");
    Err(failure(ErrorCode::InvalidInput, message))
}

fn take(core: &Core, event: Option<LinkEvent>) -> Option<Next> {
    match event {
        Some(LinkEvent::Message(message)) => match core.peer.receive(message) {
            Received::Call(call) => Some(Next::Call(call)),
            Received::Settled => None,
            Received::NotProtocol => {
                let reason = "A message is not a JSON-RPC envelope";
                Some(Next::End(Ended::BrokenLink(reason.to_owned())))
            }
        },
        Some(LinkEvent::Stream(stream)) => {
            core.streams.arrived(stream);
            None
        }
        Some(LinkEvent::Invalid(problem)) => Some(Next::End(Ended::BrokenLink(problem))),
        Some(LinkEvent::Disconnected | LinkEvent::Exited(_)) | None => {
            Some(Next::End(Ended::LinkClosed))
        }
    }
}
