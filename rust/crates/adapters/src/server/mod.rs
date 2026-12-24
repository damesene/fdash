//! Counterpart of `packages/adapters-node/src/server.ts`: what only the server process uses
//! (SQLite, JSON files, pending plans). The job runtime must not name it.

mod plans;
mod storage;

pub use plans::{MemoryPlanStore, MemoryPlanStoreOptions, estimate_plan_bytes};
pub use storage::{
    JsonPluginSettingsRepository, JsonPluginStateRepository, JsonUserDataStore,
    JsonUserDataStoreOptions, JsonUserSettingsRepository,
};
