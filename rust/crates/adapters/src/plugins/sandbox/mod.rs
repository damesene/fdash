//! Counterpart of the parts of `packages/job-runtime/src/plugin-sandbox` that wait for plugin processes.
//! They are async code, which the job runtime itself has none of (ADR-0040, 17).

mod mounted_vfs;
mod mounts;
mod plan_sandboxes;
mod runtime;
mod start;
mod worker_roots;

pub use mounts::{JobMounts, open_mounts};
pub use plan_sandboxes::{
    PlanSandboxes, PlanSandboxesOptions, SANDBOX_STOP_GRACE, SandboxedPlugin,
};
pub use runtime::SandboxRuntime;
pub use start::{
    SANDBOX_HELLO_TIMEOUT, SandboxLog, handshake_refusal, sandbox_hello, start_sandbox,
};
