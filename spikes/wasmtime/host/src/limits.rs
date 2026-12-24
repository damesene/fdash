//! What a plugin may use.

use wasmtime::{Config, Engine, ResourceLimiter, Result, StoreLimits, StoreLimitsBuilder};

#[derive(Debug, Clone, Copy, Default)]
pub struct Limits {
    /// Of the plugin's own memory, together.
    pub memory_bytes: Option<usize>,
}

pub fn engine() -> Result<Engine> {
    let mut config = Config::new();
    config.wasm_component_model(true);
    Engine::new(&config)
}

/// The limits, and what the plugin's memory grew to. It never shrinks, so this is its peak.
pub(crate) struct Memory {
    pub(crate) limits: StoreLimits,
    pub(crate) bytes: usize,
}

impl Memory {
    pub(crate) fn new(limits: Limits) -> Self {
        let mut store = StoreLimitsBuilder::new().trap_on_grow_failure(true);
        if let Some(bytes) = limits.memory_bytes {
            store = store.memory_size(bytes);
        }
        Self {
            limits: store.build(),
            bytes: 0,
        }
    }
}

impl ResourceLimiter for Memory {
    fn memory_growing(
        &mut self,
        current: usize,
        desired: usize,
        maximum: Option<usize>,
    ) -> Result<bool> {
        let allowed = self.limits.memory_growing(current, desired, maximum)?;
        if allowed {
            self.bytes += desired - current;
        }
        Ok(allowed)
    }
    fn table_growing(
        &mut self,
        current: usize,
        desired: usize,
        maximum: Option<usize>,
    ) -> Result<bool> {
        self.limits.table_growing(current, desired, maximum)
    }
}
