//! No counterpart: how wasmtime runs plugins, and the limit of their memory. In Node that is a flag.

use wasmtime::{Config, Engine, Error, ResourceLimiter, Result, bail};

pub(crate) fn engine() -> Result<Engine> {
    let mut config = Config::new();
    config.wasm_component_model(true);
    Engine::new(&config)
}

/// Bounds what the memories and tables of a plugin take together, because a component may have many of
/// them. Growing past the limit is a trap: a plugin that is out of memory cannot go on anyway, and so the
/// log says why it ended.
#[derive(Debug)]
pub(crate) struct MemoryLimit {
    limit: usize,
    used: usize,
}

impl MemoryLimit {
    pub(crate) fn new(limit: usize) -> Self {
        Self { limit, used: 0 }
    }

    fn grow(&mut self, by: usize) -> Result<bool> {
        let wanted = self.used.saturating_add(by);
        if wanted > self.limit {
            let limit = self.limit >> 20;
            bail!("the plugin needs more memory than its limit of {limit} MB");
        }
        self.used = wanted;
        Ok(true)
    }
}

impl ResourceLimiter for MemoryLimit {
    fn memory_growing(
        &mut self,
        current: usize,
        desired: usize,
        _maximum: Option<usize>,
    ) -> Result<bool> {
        self.grow(desired.saturating_sub(current))
    }

    /// The system has no more memory, or the plugin's own maximum is reached.
    fn memory_grow_failed(&mut self, error: Error) -> Result<()> {
        Err(error)
    }

    fn table_growing(
        &mut self,
        current: usize,
        desired: usize,
        _maximum: Option<usize>,
    ) -> Result<bool> {
        let elements = desired.saturating_sub(current);
        self.grow(elements.saturating_mul(size_of::<usize>()))
    }

    fn table_grow_failed(&mut self, error: Error) -> Result<()> {
        Err(error)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const PAGE: usize = 1 << 16;

    #[test]
    fn counts_all_memories_and_tables_together() {
        let mut memory = MemoryLimit::new(4 * PAGE);
        assert!(memory.memory_growing(0, PAGE, None).unwrap());
        assert!(memory.memory_growing(0, PAGE, None).unwrap());
        assert!(memory.memory_growing(PAGE, 2 * PAGE, None).unwrap());
        assert!(memory.table_growing(0, PAGE / 8, None).unwrap());
        assert!(memory.memory_growing(PAGE, 2 * PAGE, None).is_err());
        assert!(memory.table_growing(PAGE / 8, PAGE / 8 + 1, None).is_err());
        assert!(memory.memory_growing(0, usize::MAX, None).is_err());
    }
}
