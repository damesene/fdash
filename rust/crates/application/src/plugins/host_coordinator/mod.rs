//! Counterpart of `packages/application/src/plugins/plugin-host-coordinator.ts`.

mod activation;
mod failures;
mod memory;
mod prepare;
mod slots;

use std::sync::{Arc, Mutex, MutexGuard, PoisonError, Weak};
use std::time::Duration;

use async_trait::async_trait;
use fdash_domain::{DomainError, DomainErrorCode, UserIdentity};
use fdash_json::Json;
use futures_util::FutureExt as _;
use tokio::sync::oneshot;

use slots::{HostSlots, Slot, SlotId};

use super::{CrashPolicy, PluginDirectory, PluginHostOffer, PluginHosts, PluginLease};
use crate::ports::{
    Clock, Logger, PluginGuestAnswer, PluginGuestCall, PluginHostCall, PluginHostPool, TaskSpawner,
};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PluginHostLimits {
    /// Per-call timeout (brief 8.1: default 5 s).
    pub call_timeout: Duration,
    /// Timeout of `vfs.open`, which reads an archive's index (a large central directory takes longer
    /// than an ordinary call).
    pub open_timeout: Duration,
    /// Timeout of `renditions.render`, which decodes a whole image (ADR-0034).
    pub render_timeout: Duration,
    /// A host without calls for this long is stopped (brief 8.4: default 5 minutes).
    pub idle_ms: i64,
    pub crash_policy: CrashPolicy,
    /// A host whose resident set is above this many bytes after its calls is started afresh before the
    /// next one (`plugins.recycleAboveMegabytes`); never recycled for memory when absent.
    pub recycle_above_bytes: Option<u64>,
}

#[derive(Debug, Clone)]
pub struct PluginHostCoordinatorDeps {
    pub pool: Arc<dyn PluginHostPool>,
    pub plugins: Arc<dyn PluginDirectory>,
    pub clock: Arc<dyn Clock>,
    pub logger: Arc<dyn Logger>,
    /// Runs every call to its end, also when whoever made it went away: others may wait for the same
    /// host, and one that hangs must be noticed.
    pub tasks: Arc<dyn TaskSpawner>,
    pub offer: PluginHostOffer,
    pub limits: PluginHostLimits,
}

/// Lifecycle of plugin hosts (brief 8.4, 8.10, ADR-0011): activates a plugin on its first call (start,
/// handshake, the plugin's `activate`), stops idle hosts (`sweep_idle`, run periodically by the
/// composition root), restarts crashed hosts lazily after a backoff, kills a host whose call hung until
/// its timeout, and asks the manager to disable a plugin after repeated failures or to fail it when its
/// handshake shows it cannot run here. Pure coordination over `PluginHostPool`: no processes, no timers;
/// time comes from the `Clock`. Copies share their hosts.
#[derive(Debug, Clone)]
pub struct PluginHostCoordinator(Arc<Hosts>);

#[derive(Debug)]
struct Hosts {
    deps: PluginHostCoordinatorDeps,
    slots: Mutex<HostSlots>,
}

#[derive(Debug, Clone, Copy)]
enum End {
    Release,
    Kill,
}

impl PluginHostCoordinator {
    pub fn new(deps: PluginHostCoordinatorDeps) -> Self {
        let pool = Arc::clone(&deps.pool);
        let slots = Mutex::default();
        let hosts = Arc::new(Hosts { deps, slots });
        let listener: Weak<_> = Arc::downgrade(&hosts);
        pool.on_event(Arc::new(move |event| {
            if let Some(hosts) = listener.upgrade() {
                hosts.on_event(event);
            }
        }));
        Self(hosts)
    }

    /// Whether the plugin's host is running (activated).
    pub fn is_active(&self, plugin_id: &str) -> bool {
        let slots = self.0.slots();
        slots.get(plugin_id).is_some_and(Slot::is_active)
    }

    /// Stops hosts without calls for longer than the idle limit.
    pub async fn sweep_idle(&self) {
        let hosts = &self.0;
        let before = hosts.deps.clock.elapsed() - hosts.deps.limits.idle_ms;
        let plugins = hosts.slots().plugins();
        for plugin_id in plugins {
            let is_idle = hosts
                .slots()
                .stop_if(&plugin_id, |slot| slot.is_idle_since(before));
            if is_idle {
                let fields = [("pluginId", plugin_id.as_str().into())];
                hosts.deps.logger.info("Stopping idle plugin host", fields);
                hosts.end(&plugin_id, End::Release).await;
            }
        }
    }

    /// Stops every host; called once at shutdown.
    pub async fn stop_all(&self) {
        self.0.slots().stop_all();
        self.0.deps.pool.stop_all().await;
    }

    /// Runs `work` in a task of its own, so it goes on when the caller is dropped. `None` when the core
    /// ended before it did.
    async fn to_its_end<T: Send + 'static>(
        &self,
        work: impl Future<Output = T> + Send + 'static,
    ) -> Option<T> {
        let (done, ended) = oneshot::channel();
        let task = work.map(|result| drop(done.send(result)));
        self.0.deps.tasks.spawn(task.boxed());
        ended.await.ok()
    }
}

#[async_trait]
impl PluginHosts for PluginHostCoordinator {
    async fn call_export(
        &self,
        plugin_id: &str,
        call: PluginGuestCall,
        caller: &UserIdentity,
    ) -> Result<PluginGuestAnswer, DomainError> {
        let hosts = Arc::clone(&self.0);
        let call = hosts.call(plugin_id.to_owned(), call, caller.clone());
        let answer = self.to_its_end(call).await;
        answer.unwrap_or_else(|| Err(stopped(plugin_id, "The plugin stopped")))
    }

    fn lease(&self, plugin_id: &str) -> PluginLease {
        match self.0.begin_use(plugin_id) {
            Some(in_use) => PluginLease::new(move || drop(in_use)),
            None => PluginLease::none(),
        }
    }

    /// Forgets the plugin's failures as well.
    async fn stop(&self, plugin_id: &str) {
        let hosts = Arc::clone(&self.0);
        let plugin_id = plugin_id.to_owned();
        let stop = async move {
            {
                let mut slots = hosts.slots();
                slots.forget(&plugin_id);
                slots.stop(&plugin_id);
            }
            hosts.end(&plugin_id, End::Release).await;
        };
        self.to_its_end(stop).await;
    }

    async fn recycle(&self, plugin_id: &str) {
        let hosts = Arc::clone(&self.0);
        let plugin_id = plugin_id.to_owned();
        let recycle = async move {
            let is_active = hosts.slots().stop_if(&plugin_id, Slot::is_active);
            if is_active {
                hosts.end(&plugin_id, End::Kill).await;
            }
        };
        self.to_its_end(recycle).await;
    }
}

/// A call or a lease of a host, until it is dropped.
struct InUse {
    hosts: Arc<Hosts>,
    plugin_id: String,
    slot: SlotId,
}

impl Drop for InUse {
    fn drop(&mut self) {
        self.hosts.end_use(&self.plugin_id, self.slot);
    }
}

impl Hosts {
    async fn call(
        self: Arc<Self>,
        plugin_id: String,
        call: PluginGuestCall,
        caller: UserIdentity,
    ) -> Result<PluginGuestAnswer, DomainError> {
        if let Some(activation) = self.activation(&plugin_id, &call, &caller)? {
            activation.await?;
        }
        let in_use = self
            .begin_use(&plugin_id)
            .ok_or_else(|| stopped(&plugin_id, "The plugin stopped"))?;
        let method = call.method();
        let limits = &self.deps.limits;
        let request = PluginHostCall {
            plugin_id: plugin_id.clone(),
            timeout: match &call {
                PluginGuestCall::OpenMount(_) => limits.open_timeout,
                PluginGuestCall::Render(_) => limits.render_timeout,
                _ => limits.call_timeout,
            },
            call,
            caller,
        };
        let result = self.deps.pool.call_export(request).await;
        // One hang is one failure: concurrent calls to a hung host each time out, but only the first
        // still finds the host it ran on; the others see it stopped already (M5-4).
        let has_hung = result.as_ref().is_err_and(is_timeout)
            && self
                .slots()
                .stop_if(&plugin_id, |slot| slot.id == in_use.slot);
        if has_hung {
            let fields = [
                ("pluginId", plugin_id.as_str().into()),
                ("method", method.into()),
            ];
            let logger = &self.deps.logger;
            logger.warn("Plugin call timed out; stopping its host", fields);
            self.end(&plugin_id, End::Kill).await;
            self.failed(&plugin_id, "timed out").await;
        }
        result
    }

    fn begin_use(self: &Arc<Self>, plugin_id: &str) -> Option<InUse> {
        let slot = self.slots().begin_use(plugin_id)?;
        Some(InUse {
            hosts: Arc::clone(self),
            plugin_id: plugin_id.to_owned(),
            slot,
        })
    }

    /// Once nothing uses the host any more: checks its memory in the background.
    fn end_use(self: &Arc<Self>, plugin_id: &str, slot: SlotId) {
        let mut slots = self.slots();
        let Some(usage) = slots.usage(plugin_id, slot) else {
            return;
        };
        usage.in_flight -= 1;
        usage.last_used = self.deps.clock.elapsed();
        let Some(limit) = self.deps.limits.recycle_above_bytes else {
            return;
        };
        if usage.in_flight == 0 && !usage.checking {
            usage.checking = true;
            drop(slots);
            let check = Arc::clone(self).check_memory(plugin_id.to_owned(), slot, limit);
            self.deps.tasks.spawn(check.boxed());
        }
    }

    /// Ends the host of a plugin whose slot was taken away to stop it.
    async fn end(&self, plugin_id: &str, how: End) {
        match how {
            End::Release => self.deps.pool.release(plugin_id).await,
            End::Kill => self.deps.pool.kill(plugin_id).await,
        }
        self.slots().stopped(plugin_id);
    }

    fn slots(&self) -> MutexGuard<'_, HostSlots> {
        self.slots.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

fn is_timeout(error: &DomainError) -> bool {
    let details = error.details.as_ref();
    let reason = details.and_then(|details| details.get("reason"));
    let reason = reason.and_then(Json::as_text);
    reason.is_some_and(|reason| *reason == "timeout")
}

fn stopped(plugin_id: &str, message: &str) -> DomainError {
    DomainError::new(DomainErrorCode::PluginError, message)
        .with_details([("pluginId", plugin_id.into()), ("reason", "stopped".into())])
}
