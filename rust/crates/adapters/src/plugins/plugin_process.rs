//! One process that runs a plugin, a host of the server or a sandbox of a job, and its link.

mod compiled;
mod host_imports;
mod job_calls;
mod link;

use std::collections::HashMap;
use std::fmt;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use fdash_application::mounts::MountSource;
use fdash_application::plugins::PluginStoreAccess;
use fdash_application::ports::{
    IncomingStream, KillSignal, LogLevel, ManagedProcess, PluginHelloAnswer, PluginHostExitReason,
    StartedProcess,
};
use fdash_contracts::plugin_runtime::{
    CallInfo, ErrorCode, HostHello, LifecycleHelloParams, PluginError, RunContext,
};
use fdash_domain::{DomainError, DomainErrorCode, UserId, UserIdentity};
use fdash_json::{JsonObject, WireText};
use tokio::sync::watch;
use tokio::time::timeout;

pub use host_imports::HostImports;

use super::claimed_streams::ClaimedStreams;
use super::host_calls::GuestMethod;
use super::mapping::{from_runtime_error, to_runtime_caller};
use super::open_reads::{OpenReads, PermittedStream};
use super::runtime_peer::{GuestCall, RuntimePeer, runtime_error};
use crate::process::SandboxHello;

/// What a plugin process tells besides its answers. Heard on the process's own task: it must not wait.
#[derive(Debug)]
pub enum PluginProcessEvent {
    Log {
        level: LogLevel,
        message: WireText,
        /// What the log has of the plugin's own fields, under names that fdash uses for nothing else.
        fields: JsonObject,
    },
    /// Comes once, last.
    Exited(PluginHostExitReason),
}

pub type PluginProcessListener = Box<dyn Fn(PluginProcessEvent) + Send + Sync>;

/// Who serves the host imports of a plugin process. `log.write` and `source.read` it serves itself.
#[derive(Debug)]
pub enum Imports {
    /// `kv` and `settings`, for the caller of the guest call they act for; a plugin host.
    Store(Arc<dyn PluginStoreAccess>),
    /// All others; a job's sandbox.
    Job(Arc<dyn HostImports>),
}

/// The core's side of one plugin process: the runtime interface (ADR-0023) over the process link, the
/// handshake, guest calls with time limits, and the host imports. The bytes of a `source.read` come
/// from the mounts opened in this process. Streams the plugin writes (a `vfs.read` result) are claimed
/// by id. A message that is not the protocol kills the process. Process mechanics only:
/// [`super::ChildPluginHostPool`] owns the hosts, a job worker its sandboxes.
///
/// Its calls wait on the clock of the runtime they are made in. Copies are the same process.
#[derive(Debug, Clone)]
pub struct PluginProcess(Arc<Shared>);

struct Shared {
    plugin_id: String,
    process: Arc<dyn ManagedProcess>,
    peer: RuntimePeer,
    streams: ClaimedStreams,
    reads: OpenReads,
    imports: Imports,
    listener: PluginProcessListener,
    state: Mutex<State>,
    ended: watch::Sender<Option<PluginHostExitReason>>,
}

#[derive(Debug, Default)]
struct State {
    /// Mounts opened in this process: `source.read` reads through them.
    mounts: HashMap<u64, Arc<dyn MountSource>>,
    /// Callers of the guest calls still running, by call id; host imports act for them.
    callers: HashMap<u64, UserId>,
    /// How the process broke the protocol; it is ended for that.
    broken: Option<String>,
    stop_requested: bool,
}

impl fmt::Debug for Shared {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("Shared")
            .field("plugin_id", &self.plugin_id)
            .field("process", &self.process)
            .field("state", &self.state)
            .finish_non_exhaustive()
    }
}

impl Shared {
    fn state(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn end_reason(&self) -> Option<PluginHostExitReason> {
        *self.ended.borrow()
    }
}

/// What a guest call answered, and the stream it named.
#[derive(Debug)]
pub(super) struct Answered<T> {
    pub(super) value: T,
    pub(super) stream: Option<Box<dyn IncomingStream>>,
}

impl PluginProcess {
    /// Serves the link of a started process, on a task of the current runtime.
    pub fn serve(
        plugin_id: &str,
        started: StartedProcess,
        imports: Imports,
        listener: PluginProcessListener,
    ) -> Self {
        let StartedProcess { process, events } = started;
        let link: Arc<dyn fdash_application::ports::MessageTransport> = Arc::clone(&process) as _;
        let shared = Arc::new(Shared {
            plugin_id: plugin_id.to_owned(),
            process,
            peer: RuntimePeer::new(link),
            streams: ClaimedStreams::default(),
            reads: OpenReads::default(),
            imports,
            listener,
            state: Mutex::default(),
            ended: watch::Sender::new(None),
        });
        tokio::spawn(link::run(Arc::clone(&shared), events));
        Self(shared)
    }

    pub fn plugin_id(&self) -> &str {
        &self.0.plugin_id
    }

    pub fn pid(&self) -> u32 {
        self.0.process.pid()
    }

    /// Waits until the process has ended.
    pub async fn exited(&self) {
        let mut ended = self.0.ended.subscribe();
        // It fails only without its sender, which `self` holds.
        let _reason = ended.wait_for(Option::is_some).await;
    }

    /// `lifecycle.hello` (loading the plugin included): what fdash announces (ADR-0020) and the
    /// plugin's answer. Whether the answer is acceptable is the application's `incompatibility`.
    pub async fn handshake(
        &self,
        hello: &SandboxHello,
        context: RunContext,
        limit: Duration,
    ) -> Result<PluginHelloAnswer, DomainError> {
        let texts = |texts: &[String]| texts.iter().map(|text| text.as_str().into()).collect();
        let hello = HostHello {
            host_version: hello.host_version.as_str().into(),
            api_versions: texts(&hello.api_versions),
            capabilities: texts(&hello.capabilities),
            context,
            plugin_id: self.plugin_id().into(),
        };
        let mut call = self.0.peer.start(|_| LifecycleHelloParams { hello });
        let answer = within(Some(limit), &mut call).await;
        let answer = answer.map_err(|error| {
            let reason = match error.code {
                ErrorCode::Timeout => "timeout",
                _ => "loadFailed",
            };
            self.ended_or(|| {
                let details = [
                    ("pluginId", self.plugin_id().into()),
                    ("reason", reason.into()),
                ];
                from_runtime_error(&error, self.plugin_id()).with_details(details)
            })
        })?;
        let texts = |texts: Vec<WireText>| {
            let texts = texts.into_iter();
            texts
                .map(|text| text.to_string_lossy().into_owned())
                .collect()
        };
        Ok(PluginHelloAnswer {
            api_version: answer.api_version.to_string_lossy().into_owned(),
            requires: texts(answer.requires),
            uses: texts(answer.uses),
        })
    }

    /// A guest call that acts for nobody (`lifecycle.*`).
    pub(super) async fn notify<M: GuestMethod>(
        &self,
        params: M,
        limit: Duration,
    ) -> Result<M::Answer, DomainError> {
        self.check_running()?;
        let mut call = self.0.peer.start(|_| params);
        let answer = within(Some(limit), &mut call).await;
        answer.map_err(|error| self.failure(&error))
    }

    /// A guest call that acts for `caller`. Fails with `PLUGIN_ERROR`, `details.reason` the runtime
    /// error code (`timeout` when no answer came in time).
    pub async fn call<M: GuestMethod>(
        &self,
        caller: &UserIdentity,
        limit: Option<Duration>,
        params: impl FnOnce(CallInfo) -> M,
    ) -> Result<M::Answer, DomainError> {
        self.check_running()?;
        let (mut call, _running) = self.begin(caller, params);
        let answer = within(limit, &mut call).await;
        answer.map_err(|error| self.failure(&error))
    }

    /// A guest call whose answer names a stream the plugin opened for it (`stream_of`): the stream is
    /// claimed before the call's other streams are dropped. While too many of them are being read it waits,
    /// at most for `limit`. Fails with `protocolError` when a named stream never arrives.
    pub(super) async fn call_with_stream<M: GuestMethod>(
        &self,
        caller: &UserIdentity,
        limit: Duration,
        params: impl FnOnce(CallInfo) -> M,
        stream_of: impl FnOnce(&M::Answer) -> Option<u64>,
    ) -> Result<Answered<M::Answer>, DomainError> {
        self.check_running()?;
        let permit = timeout(limit, self.0.reads.permit()).await.map_err(|_| {
            let message = "Too many files of the plugin are being read";
            failure(self.plugin_id(), message, "timeout")
        })?;
        self.check_running()?;
        let (mut call, _running) = self.begin(caller, params);
        let answer = within(Some(limit), &mut call).await;
        let value = answer.map_err(|error| self.failure(&error))?;
        let Some(id) = stream_of(&value) else {
            let stream = None;
            return Ok(Answered { value, stream });
        };
        let stream = self.0.streams.take(id).await.ok_or_else(|| {
            let message = "The plugin's stream did not arrive";
            failure(self.plugin_id(), message, "protocolError")
        })?;
        let stream: Box<dyn IncomingStream> = Box::new(PermittedStream::new(stream, permit));
        let stream = Some(stream);
        Ok(Answered { value, stream })
    }

    /// Sends a guest call that acts for `caller`, who is remembered until the second value is dropped.
    fn begin<M: GuestMethod>(
        &self,
        caller: &UserIdentity,
        params: impl FnOnce(CallInfo) -> M,
    ) -> (GuestCall<'_, M>, RunningCall<'_>) {
        let call = self.0.peer.start(|id| {
            self.0.state().callers.insert(id, caller.id.clone());
            self.0.streams.call_started(id);
            params(CallInfo {
                id,
                caller: to_runtime_caller(caller),
            })
        });
        let running = RunningCall {
            shared: &self.0,
            id: call.id,
        };
        (call, running)
    }

    /// Claims a stream the plugin opened toward the core during a running call (an operation's
    /// output): it is no longer dropped with the call from now on, even before this is waited for.
    /// `None` when it does not arrive in time.
    pub fn take_stream(
        &self,
        id: u64,
    ) -> impl Future<Output = Option<Box<dyn IncomingStream>>> + Send + use<'_> {
        self.0.streams.take(id)
    }

    /// Whether mount `id` was opened in this process (a restarted process has none).
    pub(super) fn has_mount(&self, id: u64) -> bool {
        self.0.state().mounts.contains_key(&id)
    }

    /// Serves `source.read` of mount `id` from `source` until [`Self::forget_mount`].
    pub(super) fn remember_mount(&self, id: u64, source: Arc<dyn MountSource>) {
        self.0.state().mounts.insert(id, source);
    }

    pub(super) fn forget_mount(&self, id: u64) {
        self.0.state().mounts.remove(&id);
    }

    /// Asks the process to end by closing the link; the caller escalates with [`Self::kill`].
    pub fn request_stop(&self) {
        self.0.state().stop_requested = true;
        self.0.process.close();
    }

    pub fn kill(&self, signal: KillSignal) {
        self.0.state().stop_requested = true;
        self.0.process.kill(signal);
    }

    fn check_running(&self) -> Result<(), DomainError> {
        let message = "The plugin host is not running";
        match self.0.end_reason() {
            Some(_) => Err(failure(self.plugin_id(), message, "stopped")),
            None => Ok(()),
        }
    }

    fn failure(&self, error: &PluginError) -> DomainError {
        self.ended_or(|| from_runtime_error(error, self.plugin_id()))
    }

    /// A call fails for the end of the process, whatever it was told, once that has ended.
    fn ended_or(&self, failed: impl FnOnce() -> DomainError) -> DomainError {
        match self.0.end_reason() {
            Some(reason) => {
                let ended = || "The plugin host ended during the call".to_owned();
                let broke = |problem| format!("The plugin broke the protocol: {problem}");
                let message = self.protocol_problem().map_or_else(ended, broke);
                failure(self.plugin_id(), &message, reason.as_str())
            }
            None => failed(),
        }
    }
}

/// Forgets a call when it ends or is given up.
struct RunningCall<'a> {
    shared: &'a Shared,
    id: u64,
}

impl Drop for RunningCall<'_> {
    fn drop(&mut self) {
        self.shared.state().callers.remove(&self.id);
        self.shared.streams.call_ended(self.id);
    }
}

/// The answer to a call, or the error `timeout`; the plugin is told then that nobody waits any more.
async fn within<M: GuestMethod>(
    limit: Option<Duration>,
    call: &mut GuestCall<'_, M>,
) -> Result<M::Answer, PluginError> {
    let Some(limit) = limit else {
        return call.answer().await;
    };
    timeout(limit, call.answer()).await.unwrap_or_else(|_| {
        let message = format!("No answer to '{}' in time", M::METHOD);
        Err(runtime_error(ErrorCode::Timeout, message))
    })
}

fn failure(plugin_id: &str, message: &str, reason: &str) -> DomainError {
    DomainError::new(DomainErrorCode::PluginError, message)
        .with_details([("pluginId", plugin_id.into()), ("reason", reason.into())])
}
