//! No counterpart: in Node the host imports of a guest call may use what the call was given. Here they
//! come on threads of the plugin's link, and what serves them lives only as long as the call.

use std::collections::HashMap;
use std::sync::mpsc::{self, Receiver, Sender, SyncSender};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::{panic, thread};

use fdash_adapters::plugins::{HostCall, HostImports, PluginProcess, runtime_error};
use fdash_contracts::Json;
use fdash_contracts::plugin_runtime::{ErrorCode, PluginError};

type Answer = Result<Json, PluginError>;

/// Brings the host imports of the plugins to whoever runs the guest call they act for.
#[derive(Debug, Default)]
pub(super) struct CallRouter(Mutex<HashMap<u64, Sender<Event>>>);

/// What happens during a guest call.
#[derive(Debug)]
pub(super) enum Event {
    Request {
        plugin: PluginProcess,
        call: HostCall,
        reply: Reply,
    },
    Notification(HostCall),
    /// The plugin read this many bytes of a file.
    Read(u64),
    Ended,
}

/// Where the answer to a request goes. Without one the request fails.
#[derive(Debug)]
pub(super) struct Reply(SyncSender<Answer>);

impl Reply {
    pub(super) fn send(self, answer: Answer) {
        // Its place is free, and the waiting thread ends only with an answer.
        let _sent = self.0.try_send(answer);
    }
}

/// Serves the host imports of one guest call. Requests come at once, each on a thread of its own, and
/// the call is over only when all of them have returned.
pub(super) trait CallImports: Sync {
    /// Answers a request. It may go on after its reply.
    fn serve(&self, plugin: &PluginProcess, call: HostCall, reply: Reply);
    /// In the order the plugin sent them; must not wait.
    fn hear(&self, call: HostCall);
    fn read(&self, bytes: u64);
}

impl CallRouter {
    fn routes(&self) -> MutexGuard<'_, HashMap<u64, Sender<Event>>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn route_of(&self, call: &HostCall) -> Option<Sender<Event>> {
        self.routes().get(&call.acts_for()?).cloned()
    }

    /// Makes a guest call with `run`, which names it with [`Route::is_for`] before it is sent, and
    /// serves its imports meanwhile. `events` also takes the bytes read.
    pub(super) fn run<T: Send>(
        &self,
        imports: &dyn CallImports,
        (sender, events): (Sender<Event>, &Receiver<Event>),
        run: impl FnOnce(&mut Route<'_>) -> T + Send,
    ) -> T {
        let ended = thread::scope(|scope| {
            let call = scope.spawn(|| {
                run(&mut Route {
                    router: self,
                    events: sender,
                    call: None,
                })
            });
            for event in events {
                match event {
                    Event::Request {
                        plugin,
                        call,
                        reply,
                    } => {
                        scope.spawn(move || imports.serve(&plugin, call, reply));
                    }
                    Event::Notification(call) => imports.hear(call),
                    Event::Read(bytes) => imports.read(bytes),
                    Event::Ended => break,
                }
            }
            call.join()
        });
        ended.unwrap_or_else(|panic| panic::resume_unwind(panic))
    }
}

/// The way of one guest call's imports, until it is dropped.
#[derive(Debug)]
pub(super) struct Route<'a> {
    router: &'a CallRouter,
    events: Sender<Event>,
    call: Option<u64>,
}

impl Route<'_> {
    pub(super) fn is_for(&mut self, call: u64) {
        self.call = Some(call);
        self.router.routes().insert(call, self.events.clone());
    }
}

impl Drop for Route<'_> {
    fn drop(&mut self) {
        if let Some(call) = self.call {
            self.router.routes().remove(&call);
        }
        // The receiver waits for it.
        let _heard = self.events.send(Event::Ended);
    }
}

fn not_running() -> PluginError {
    let message = "The call this request acts for is not running";
    runtime_error(ErrorCode::InvalidInput, message)
}

impl HostImports for CallRouter {
    fn serve(&self, plugin: &PluginProcess, call: HostCall) -> Answer {
        let route = self.route_of(&call).ok_or_else(not_running)?;
        let (sender, answer) = mpsc::sync_channel(1);
        let request = Event::Request {
            plugin: plugin.clone(),
            call,
            reply: Reply(sender),
        };
        route.send(request).map_err(|_| not_running())?;
        drop(route);
        answer.recv().map_err(|_| not_running())?
    }

    fn hear(&self, call: HostCall) {
        if let Some(route) = self.route_of(&call) {
            // The call may have ended just now.
            let _heard = route.send(Event::Notification(call));
        }
    }
}
