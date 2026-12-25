//! Runs a plugin and says why its process ends.

use std::io;
use std::sync::Arc;
use std::thread;

use fdash_application::ports::{LinkEvent, LinkEvents, MessageTransport};
use tokio::runtime::{Builder, Runtime};
use tokio::sync::{mpsc, oneshot};

use crate::session::serve;

#[derive(Debug, Clone)]
pub struct HostOptions {
    /// The plugin this process was started for.
    pub plugin_id: String,
    /// The version of the plugin API that this process has.
    pub api_version: String,
    /// What the memories and tables of the plugin may take together.
    pub memory_bytes: usize,
}

/// Why a plugin process ends.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Ended {
    /// The core is gone or needs the plugin no more.
    LinkClosed,
    /// What came is not the runtime interface; the text says why.
    BrokenLink(String),
    /// The plugin panicked, needed too much memory or did something else that ends its instance.
    Trapped(String),
    /// This process has not got what it needs.
    Failed(String),
}

/// Runs a plugin and answers why it ended. `read` reads the file of the compiled component, which the core
/// names before the handshake; what it says when it fails goes to the core.
///
/// The plugin has a thread of its own, and this one watches the link: a plugin in an endless loop never gives
/// its thread back, but this still returns with the end of the link. The caller must end the process then, and
/// the thread with it.
pub fn run(
    options: HostOptions,
    read: impl Fn(&str) -> Result<Vec<u8>, String> + Send + 'static,
    link: Arc<dyn MessageTransport>,
    events: LinkEvents,
) -> Ended {
    // The messages in it still count for the link (`Held`), which is not read further when they are too many.
    let (forward, forwarded) = mpsc::unbounded_channel();
    let (tell, ended) = oneshot::channel();
    let plugin = move || {
        let ended = match runtime() {
            Ok(runtime) => runtime.block_on(serve(options, Box::new(read), link, forwarded)),
            Err(error) => failed(&error),
        };
        // Nobody listens when the link has ended before.
        let _heard = tell.send(ended);
    };
    let started = thread::Builder::new()
        .name("plugin".to_owned())
        .spawn(plugin);
    match started.and_then(|_| runtime()) {
        Ok(runtime) => runtime.block_on(watch(events, &forward, ended)),
        Err(error) => failed(&error),
    }
}

pub(crate) fn runtime() -> io::Result<Runtime> {
    Builder::new_current_thread().build()
}

pub(crate) fn failed(error: &io::Error) -> Ended {
    Ended::Failed(format!("the plugin process does not start: {error}"))
}

async fn watch(
    mut events: LinkEvents,
    forward: &mpsc::UnboundedSender<LinkEvent>,
    mut ended: oneshot::Receiver<Ended>,
) -> Ended {
    loop {
        tokio::select! {
            ended = &mut ended => {
                return ended.unwrap_or_else(|_| Ended::Failed("the plugin host panicked".to_owned()));
            }
            event = events.recv() => match event {
                Some(LinkEvent::Invalid(problem)) => return Ended::BrokenLink(problem),
                Some(LinkEvent::Disconnected | LinkEvent::Exited(_)) | None => return Ended::LinkClosed,
                Some(event) => {
                    // A plugin that has ended says so above.
                    let _heard = forward.send(event);
                }
            },
        }
    }
}
