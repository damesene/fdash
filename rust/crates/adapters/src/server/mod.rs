//! Counterpart of `packages/adapters-node/src/server.ts`: what only the server process uses
//! (SQLite, JSON files, pending plans). The job runtime must not name it.

mod plans;
#[macro_use]
mod storage;
pub(crate) mod sqlite;

pub use plans::{MemoryPlanStore, MemoryPlanStoreOptions, estimate_plan_bytes};
pub use sqlite::{
    MAX_LOG_LINES_PER_JOB, STEPS_PER_COPY, SqliteDatabase, SqliteError, SqliteJobRepository,
    SqlitePluginKvStore,
};
pub(crate) use storage::StateFile;
pub use storage::{
    JsonPluginSettingsRepository, JsonPluginStateRepository, JsonUserDataStore,
    JsonUserDataStoreOptions, JsonUserSettingsRepository,
};
