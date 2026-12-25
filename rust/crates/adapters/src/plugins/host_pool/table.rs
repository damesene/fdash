//! The running hosts of `ChildPluginHostPool`, whose activations overlap when one waits for a compiler
//! (ADR-0042).

use std::collections::HashMap;
use std::collections::hash_map::Entry;
use std::fmt;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use fdash_application::ports::{PluginHostEvent, PluginHostListener};

use crate::plugins::plugin_process::{PluginProcess, PluginProcessEvent};

/// What the listeners of the hosts share with the pool.
#[derive(Default)]
pub(super) struct Shared {
    hosts: Mutex<Hosts>,
    pub(super) listener: Mutex<Option<PluginHostListener>>,
}

#[derive(Debug, Default)]
pub(super) struct Hosts {
    /// Tells a host apart from its successor of the same plugin.
    last_run: u64,
    pub(super) by_plugin: HashMap<String, Host>,
    /// The last activation of each plugin; none once the plugin was stopped. One that finds another number than
    /// its own starts no host, because nobody would end it.
    pub(super) activations: HashMap<String, u64>,
}

#[derive(Debug, Clone)]
pub(super) struct Host {
    pub(super) run: u64,
    pub(super) process: Arc<PluginProcess>,
}

impl fmt::Debug for Shared {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        self.hosts.fmt(formatter)
    }
}

impl Shared {
    pub(super) fn hosts(&self) -> MutexGuard<'_, Hosts> {
        self.hosts.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Forgets a host; `false` when a later one of the same plugin has taken its place.
    pub(super) fn forget(&self, plugin_id: &str, run: u64) -> bool {
        match self.hosts().by_plugin.entry(plugin_id.to_owned()) {
            Entry::Occupied(host) if host.get().run == run => {
                host.remove();
                true
            }
            Entry::Occupied(_) => false,
            Entry::Vacant(_) => true,
        }
    }

    /// Begins an activation, which outdates the one before it.
    pub(super) fn begin(&self, plugin_id: &str) -> u64 {
        let mut hosts = self.hosts();
        hosts.last_run += 1;
        let run = hosts.last_run;
        hosts.activations.insert(plugin_id.to_owned(), run);
        run
    }

    /// Outdates the activation that has not started its host yet, and takes the host out of the table.
    pub(super) fn stop(&self, plugin_id: &str) -> Option<Host> {
        let mut hosts = self.hosts();
        hosts.activations.remove(plugin_id);
        hosts.by_plugin.remove(plugin_id)
    }

    fn tell(&self, event: PluginHostEvent) {
        let listener = self.listener.lock();
        let listener = listener.unwrap_or_else(PoisonError::into_inner).clone();
        if let Some(listener) = listener {
            listener(event);
        }
    }

    pub(super) fn heard(&self, plugin_id: &str, run: u64, event: PluginProcessEvent) {
        let plugin_id = plugin_id.to_owned();
        self.tell(match event {
            // Its successor would be taken for the one that ended.
            PluginProcessEvent::Exited(_) if !self.forget(&plugin_id, run) => return,
            PluginProcessEvent::Log {
                level,
                message,
                fields,
            } => PluginHostEvent::Log {
                plugin_id,
                level,
                message,
                fields,
            },
            PluginProcessEvent::Exited(reason) => PluginHostEvent::Exited {
                plugin_ids: vec![plugin_id],
                reason,
            },
        });
    }
}
