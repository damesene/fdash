//! Counterpart of `FakePluginHostPool` in `plugin-fakes.ts`.

use std::collections::{HashMap, HashSet};
use std::fmt;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use async_trait::async_trait;
use fdash_domain::{DomainError, DomainErrorCode};
use tokio::sync::oneshot;

use super::Recording;
use super::recording::lock;
use super::tasks::others_first;
use crate::ports::{
    PluginGuestAnswer, PluginGuestCall, PluginHelloAnswer, PluginHostCall, PluginHostEvent,
    PluginHostExitReason, PluginHostListener, PluginHostPool, PluginHostSpec,
};

type Hello = Result<PluginHelloAnswer, DomainError>;
type Behaviour = Arc<dyn Fn(&PluginHostCall) -> GuestResult + Send + Sync>;
type GuestResult = Result<PluginGuestAnswer, DomainError>;

/// Plugin hosts played by the test: records what the coordinator asks, answers the handshake, answers
/// calls with what [`FakePluginHostPool::answer_with`] set, and lets the test crash a host.
#[derive(Default)]
pub struct FakePluginHostPool {
    pub prepared: Recording<String>,
    /// Preparing this plugin fails.
    pub unprepared: Mutex<Option<String>>,
    pub activated: Recording<String>,
    pub released: Recording<String>,
    pub killed: Recording<String>,
    pub calls: Recording<PluginHostCall>,
    /// The answer to the handshake, by plugin; without one it is accepted.
    pub hello: Mutex<HashMap<String, Hello>>,
    /// While set, an activation waits until the test settles it with
    /// [`FakePluginHostPool::finish_activation`].
    pub defer_activations: AtomicBool,
    /// What `memory_usage` reads, by plugin; only while its host runs.
    pub memory: Mutex<HashMap<String, u64>>,
    behaviour: Mutex<Option<Behaviour>>,
    deferred: Mutex<Vec<Option<oneshot::Sender<Hello>>>>,
    running: Mutex<HashSet<String>>,
    listener: Mutex<Option<PluginHostListener>>,
}

fn plugin_error(plugin_id: &str, message: &str) -> DomainError {
    DomainError::new(DomainErrorCode::PluginError, message)
        .with_details([("pluginId", plugin_id.into())])
}

/// What a call without an answer in time ends with.
pub fn timed_out(call: &PluginHostCall) -> DomainError {
    let plugin_id = call.plugin_id.as_str().into();
    DomainError::new(DomainErrorCode::PluginError, "Timed out")
        .with_details([("pluginId", plugin_id), ("reason", "timeout".into())])
}

/// The answer to a call that answers nothing; `PLUGIN_ERROR` for one the test must answer itself.
pub fn default_answer(call: &PluginHostCall) -> GuestResult {
    match &call.call {
        PluginGuestCall::Activate(_) => Ok(PluginGuestAnswer::Activate(())),
        PluginGuestCall::OpenMount(_) => Ok(PluginGuestAnswer::OpenMount(())),
        PluginGuestCall::CloseMount(_) => Ok(PluginGuestAnswer::CloseMount(())),
        other => Err(plugin_error(&call.plugin_id, other.method())),
    }
}

impl FakePluginHostPool {
    /// Answers calls with `behaviour` from now on; before that with [`default_answer`].
    pub fn answer_with(
        &self,
        behaviour: impl Fn(&PluginHostCall) -> GuestResult + Send + Sync + 'static,
    ) {
        *lock(&self.behaviour) = Some(Arc::new(behaviour));
    }

    /// Settles deferred activation `index` (0 for the first that started); the host runs once its
    /// answer is `Ok`.
    ///
    /// # Panics
    /// When there is none, or it was settled already.
    pub fn finish_activation(&self, index: usize, answer: Hello) {
        let deferred = lock(&self.deferred).get_mut(index).and_then(Option::take);
        // The coordinator may have given up on it.
        drop(deferred.expect("a deferred activation").send(answer));
    }

    /// The answer of a plugin that gets on with this host.
    pub fn accepted() -> PluginHelloAnswer {
        PluginHelloAnswer {
            sdk_version: "0.1.0".to_owned(),
            requires: Vec::new(),
            uses: Vec::new(),
        }
    }

    /// The host of `plugin_id` dies on its own.
    pub fn crash(&self, plugin_id: &str, reason: PluginHostExitReason) {
        self.end(plugin_id, reason);
    }

    pub fn is_running(&self, plugin_id: &str) -> bool {
        lock(&self.running).contains(plugin_id)
    }

    fn end(&self, plugin_id: &str, reason: PluginHostExitReason) {
        if !lock(&self.running).remove(plugin_id) {
            return;
        }
        let listener = lock(&self.listener).clone();
        if let Some(listener) = listener {
            let plugin_ids = vec![plugin_id.to_owned()];
            listener(PluginHostEvent::Exited { plugin_ids, reason });
        }
    }
}

#[async_trait]
impl PluginHostPool for FakePluginHostPool {
    fn on_event(&self, listener: PluginHostListener) {
        *lock(&self.listener) = Some(listener);
    }

    async fn prepare(&self, spec: &PluginHostSpec) -> Result<(), DomainError> {
        let id = &spec.plugin_id;
        self.prepared.push(id.clone());
        if lock(&self.unprepared).as_ref() == Some(id) {
            return Err(plugin_error(id, "Not prepared"));
        }
        Ok(())
    }

    async fn activate(&self, spec: &PluginHostSpec) -> Hello {
        let id = &spec.plugin_id;
        self.activated.push(id.clone());
        let answer = if self.defer_activations.load(Ordering::SeqCst) {
            let (settle, settled) = oneshot::channel();
            lock(&self.deferred).push(Some(settle));
            let answer = settled.await;
            answer.unwrap_or_else(|_| Err(plugin_error(id, "The test ended")))
        } else {
            let hello = lock(&self.hello).get(id).cloned();
            hello.unwrap_or_else(|| Ok(Self::accepted()))
        }?;
        lock(&self.running).insert(id.clone());
        Ok(answer)
    }

    async fn call_export(&self, request: PluginHostCall) -> GuestResult {
        self.calls.push(request.clone());
        let is_running = self.is_running(&request.plugin_id);
        others_first().await;
        if !is_running {
            return Err(plugin_error(&request.plugin_id, "No host"));
        }
        let behaviour = lock(&self.behaviour).clone();
        behaviour.map_or_else(|| default_answer(&request), |behaviour| behaviour(&request))
    }

    async fn release(&self, plugin_id: &str) {
        self.released.push(plugin_id.to_owned());
        self.end(plugin_id, PluginHostExitReason::Stopped);
    }

    async fn memory_usage(&self, plugin_id: &str) -> Option<u64> {
        let memory = lock(&self.memory).get(plugin_id).copied();
        memory.filter(|_| self.is_running(plugin_id))
    }

    async fn kill(&self, plugin_id: &str) {
        self.killed.push(plugin_id.to_owned());
        self.end(plugin_id, PluginHostExitReason::Stopped);
    }

    async fn stop_all(&self) {
        let running: Vec<_> = lock(&self.running).iter().cloned().collect();
        for plugin_id in running {
            self.end(&plugin_id, PluginHostExitReason::Stopped);
        }
    }
}

impl fmt::Debug for FakePluginHostPool {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        let running = lock(&self.running);
        formatter
            .debug_struct("FakePluginHostPool")
            .field("running", &*running)
            .finish_non_exhaustive()
    }
}
