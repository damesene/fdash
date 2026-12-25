//! Plugin tasks: jobs whose whole work is plugin code (ADR-0024).

mod runner;
mod store_requests;
mod task_files;
mod task_http;
mod throttled_progress;

pub(crate) use runner::run_plugin_task;
pub(crate) use task_files::TaskFiles;
