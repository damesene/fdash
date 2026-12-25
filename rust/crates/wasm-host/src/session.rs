//! Serves the calls of the core with one plugin.

use std::sync::Arc;

use fdash_application::plugins::ComponentApi;
use fdash_application::ports::{LinkEvent, LinkEvents, MessageTransport};
use fdash_contracts::CompiledPlugin;
use fdash_contracts::plugin_runtime::{ErrorCode, PLUGIN_API_PACKAGE, PluginError};
use fdash_json::{Json, WireText};
use fdash_os::compiled_plugin::{FileKey, load_component};
use futures_util::StreamExt as _;
use futures_util::stream::FuturesUnordered;
use wasmtime::{Engine, format_err};

use crate::component::{Core, Plugin};
use crate::engine::engine;
use crate::host::{Ended, HostOptions};
use crate::peer::{Answer, GuestCall, Received, failure};

/// Longest reason of a plugin that cannot start or be compiled, in UTF-16 units.
const MAX_REASON_UNITS: usize = 2_000;

const HELLO: &str = "lifecycle.hello";

/// Reads a file.
pub(crate) type Read = Box<dyn Fn(&str) -> Result<Vec<u8>, String> + Send>;

/// What arrived that is not dealt with yet.
enum Next {
    Call(GuestCall),
    Compiled(CompiledPlugin),
    End(Ended),
}

struct Session {
    options: HostOptions,
    read: Read,
    engine: Engine,
    core: Arc<Core>,
    events: LinkEvents,
    compiled: Option<CompiledPlugin>,
}

/// Serves the core until the link is gone or the plugin traps.
pub(crate) async fn serve(
    options: HostOptions,
    read: Read,
    link: Arc<dyn MessageTransport>,
    events: LinkEvents,
) -> Ended {
    let engine = match engine() {
        Ok(engine) => engine,
        Err(error) => return Ended::Failed(format!("wasmtime does not start: {error:#}")),
    };
    let mut session = Session {
        options,
        read,
        engine,
        core: Arc::new(Core::new(link)),
        events,
        compiled: None,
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
                Some(Next::Compiled(compiled)) => {
                    self.compiled = Some(compiled);
                    continue;
                }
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
            failure(ErrorCode::PluginError, reason(&message))
        })
    }

    async fn instantiate(&self) -> wasmtime::Result<Plugin> {
        let compiled = self.compiled.as_ref();
        let compiled = compiled.ok_or_else(|| format_err!("fdash has not compiled the plugin"))?;
        let key = FileKey::from_hex(&compiled.key);
        let key = key.ok_or_else(|| format_err!("the key of the compiled plugin is not one"))?;
        let file = (self.read)(&compiled.file.to_string_lossy());
        let file = file.map_err(|why| format_err!("{why}"))?;
        let component = load_component(&self.engine, &key, &file)?;
        // Loading has made a copy.
        drop(file);
        let core = Arc::clone(&self.core);
        let api = ComponentApi {
            package: PLUGIN_API_PACKAGE,
            version: &self.options.api_version,
        };
        Plugin::start(
            &self.engine,
            &component,
            core,
            api,
            self.options.memory_bytes,
        )
        .await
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
                            // It is loaded already.
                            Some(Next::Compiled(_)) | None => {}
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

/// Why something failed, short enough for a message.
pub(crate) fn reason(why: &str) -> WireText {
    let units: Vec<u16> = why.encode_utf16().take(MAX_REASON_UNITS).collect();
    WireText::from_utf16(&units)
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
        Some(LinkEvent::Message(message, _)) => match core.peer.receive(message) {
            Received::Call(call) => Some(Next::Call(call)),
            Received::Compiled(compiled) => Some(Next::Compiled(compiled)),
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
