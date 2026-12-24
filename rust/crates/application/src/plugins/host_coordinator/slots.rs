//! No counterpart: the maps of `PluginHostCoordinator` in
//! `packages/application/src/plugins/plugin-host-coordinator.ts`, behind one lock.

use std::collections::{HashMap, HashSet};

use fdash_domain::DomainError;
use futures_util::future::{BoxFuture, Shared};

use crate::plugins::crash_policy::{CrashPolicy, record_failure};
use crate::plugins::memory_recycling::record_recycle;

/// The start of a host, for everyone who waits for it.
pub(super) type Activation = Shared<BoxFuture<'static, Result<(), DomainError>>>;

/// Names one start of a host. A slot is replaced, never reused: a call or an activation that finds
/// another slot than its own learns that its host was stopped meanwhile.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct SlotId(u64);

/// A plugin's host as the coordinator sees it.
#[derive(Debug)]
pub(super) struct Slot {
    pub(super) id: SlotId,
    pub(super) phase: Phase,
}

#[derive(Debug)]
pub(super) enum Phase {
    Activating(Activation),
    Active(Usage),
}

#[derive(Debug)]
pub(super) struct Usage {
    pub(super) last_used: i64,
    /// Calls and leases.
    pub(super) in_flight: usize,
    /// Its memory is being read.
    pub(super) checking: bool,
}

impl Slot {
    pub(super) fn is_active(&self) -> bool {
        matches!(self.phase, Phase::Active(_))
    }

    /// Whether nothing uses the host, since `before` or earlier.
    pub(super) fn is_idle_since(&self, before: i64) -> bool {
        matches!(&self.phase, Phase::Active(usage) if usage.in_flight == 0 && usage.last_used <= before)
    }
}

#[derive(Debug, Default)]
struct Health {
    history: Vec<i64>,
    retry_at: i64,
}

#[derive(Debug, Default)]
pub(super) struct HostSlots {
    slots: HashMap<String, Slot>,
    last_id: u64,
    health: HashMap<String, Health>,
    /// Plugins the coordinator is stopping: their exit is not a crash.
    stopping: HashSet<String>,
    /// Times each plugin's host was recycled for its memory, within the crash policy's window.
    recycles: HashMap<String, Vec<i64>>,
}

impl HostSlots {
    pub(super) fn get(&self, plugin_id: &str) -> Option<&Slot> {
        self.slots.get(plugin_id)
    }

    pub(super) fn is_current(&self, plugin_id: &str, id: SlotId) -> bool {
        self.get(plugin_id).is_some_and(|slot| slot.id == id)
    }

    /// The use of the active host in slot `id`.
    pub(super) fn usage(&mut self, plugin_id: &str, id: SlotId) -> Option<&mut Usage> {
        let slot = self.slots.get_mut(plugin_id)?;
        match &mut slot.phase {
            Phase::Active(usage) if slot.id == id => Some(usage),
            _ => None,
        }
    }

    /// Counts one more call or lease of the plugin's active host.
    pub(super) fn begin_use(&mut self, plugin_id: &str) -> Option<SlotId> {
        let slot = self.slots.get_mut(plugin_id)?;
        let Phase::Active(usage) = &mut slot.phase else {
            return None;
        };
        usage.in_flight += 1;
        Some(slot.id)
    }

    pub(super) fn activating(
        &mut self,
        plugin_id: &str,
        start: impl FnOnce(SlotId) -> Activation,
    ) -> Activation {
        self.last_id += 1;
        let id = SlotId(self.last_id);
        let activation = start(id);
        let phase = Phase::Activating(activation.clone());
        self.slots.insert(plugin_id.to_owned(), Slot { id, phase });
        activation
    }

    /// The host in slot `id` is ready; `false` when the slot was taken away meanwhile.
    pub(super) fn activated(&mut self, plugin_id: &str, id: SlotId, now: i64) -> bool {
        let slot = self.slots.get_mut(plugin_id);
        let Some(slot) = slot.filter(|slot| slot.id == id) else {
            return false;
        };
        slot.phase = Phase::Active(Usage {
            last_used: now,
            in_flight: 0,
            checking: false,
        });
        true
    }

    /// Takes away the plugin's slot when `test` holds for it.
    pub(super) fn take_if(&mut self, plugin_id: &str, test: impl FnOnce(&Slot) -> bool) -> bool {
        let taken = self.get(plugin_id).is_some_and(test);
        if taken {
            self.slots.remove(plugin_id);
        }
        taken
    }

    /// As [`HostSlots::take_if`], for a host that is then stopped.
    pub(super) fn stop_if(&mut self, plugin_id: &str, test: impl FnOnce(&Slot) -> bool) -> bool {
        let taken = self.take_if(plugin_id, test);
        if taken {
            self.stopping.insert(plugin_id.to_owned());
        }
        taken
    }

    /// Takes away the plugin's slot, if it has one, to stop its host.
    pub(super) fn stop(&mut self, plugin_id: &str) {
        self.slots.remove(plugin_id);
        self.stopping.insert(plugin_id.to_owned());
    }

    pub(super) fn stopped(&mut self, plugin_id: &str) {
        self.stopping.remove(plugin_id);
    }

    pub(super) fn stop_all(&mut self) {
        let running = self.slots.drain().map(|(plugin_id, _)| plugin_id);
        self.stopping.extend(running);
    }

    /// The host ended on its own. `false` when that is no news: the coordinator stops it, or it is
    /// being activated (the activation reports it, so it counts once).
    pub(super) fn exited(&mut self, plugin_id: &str) -> bool {
        let is_activating = self.get(plugin_id).is_some_and(|slot| !slot.is_active());
        if is_activating || self.stopping.contains(plugin_id) {
            return false;
        }
        self.slots.remove(plugin_id);
        true
    }

    pub(super) fn plugins(&self) -> Vec<String> {
        self.slots.keys().cloned().collect()
    }

    /// The plugin's host must not start before this time (`Clock::elapsed`, as all times here).
    pub(super) fn retry_at(&self, plugin_id: &str) -> i64 {
        let health = self.health.get(plugin_id);
        health.map_or(0, |health| health.retry_at)
    }

    /// Counts a failure. The number of failures when they are too many: the plugin must be disabled.
    pub(super) fn failed(
        &mut self,
        plugin_id: &str,
        now: i64,
        policy: &CrashPolicy,
    ) -> Option<usize> {
        let health = self.health.entry(plugin_id.to_owned()).or_default();
        let verdict = record_failure(&health.history, now, policy);
        if verdict.disable {
            self.health.remove(plugin_id);
            return Some(verdict.history.len());
        }
        health.history = verdict.history;
        health.retry_at = verdict.retry_at;
        None
    }

    /// Counts a recycling for memory. The number of recycles when they are a streak to report.
    pub(super) fn recycled(&mut self, plugin_id: &str, now: i64, window_ms: i64) -> Option<usize> {
        let history = self.recycles.entry(plugin_id.to_owned()).or_default();
        let verdict = record_recycle(history, now, window_ms);
        *history = verdict.history;
        verdict.streak
    }

    /// Forgets the plugin's failures and recycles.
    pub(super) fn forget(&mut self, plugin_id: &str) {
        self.health.remove(plugin_id);
        self.recycles.remove(plugin_id);
    }
}
