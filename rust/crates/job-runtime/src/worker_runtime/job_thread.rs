//! The thread that runs the job and makes its file calls.

use std::any::Any;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::Arc;
use std::sync::mpsc::{Receiver, sync_channel};
use std::time::Duration;
use std::{io, thread};

use fdash_adapters::vfs::FileCallWatch;
use fdash_contracts::{WorkerJob, WorkerRoot, WorkerToSupervisorResult};
use fdash_domain::{DomainError, DomainErrorCode};

use super::cleanup_job::run_cleanup_job;
use super::job_context::JobContext;
use super::plan_job::run_plan_job;
use super::{WorkerOptions, results};
use crate::executor::RecordedSteps;
use crate::text_scan::run_text_scan;

/// Of the thread of the job. The executor goes down a folder tree by recursion, and on Linux a path can lead
/// through 2,000 folders; the usual 2 MiB are too few for that. Only what is used takes memory.
const STACK_BYTES: usize = 64 << 20;

/// The thread that runs the job and makes its file calls. It sends the result and closes the link.
#[derive(Debug)]
pub(super) struct JobThread {
    /// Hangs up when the thread ends.
    running: Receiver<()>,
}

impl JobThread {
    pub(super) fn start(
        job: WorkerJob,
        steps: RecordedSteps,
        calls: Option<Arc<FileCallWatch>>,
        options: WorkerOptions,
        context: Arc<JobContext>,
    ) -> io::Result<Self> {
        let (end, running) = sync_channel(0);
        thread::Builder::new()
            .name("job".to_owned())
            .stack_size(STACK_BYTES)
            .spawn(move || {
                let run = || run_job(&job, &steps, calls, &options, &context);
                // A bug is reported as a failure instead of the worker dying silently, so the job
                // shows why.
                let result = catch_unwind(AssertUnwindSafe(run))
                    .unwrap_or_else(|panic| results::failed(&unexpected(&text_of(&*panic))));
                context.flush_steps();
                context.end_with(result);
                drop(end);
            })?;
        Ok(Self { running })
    }

    /// Waits until the job has ended, at most for `limit`.
    pub(super) fn wait(&self, limit: Duration) {
        // Nothing is ever sent, so this ends with the thread or with the time.
        let _ended = self.running.recv_timeout(limit);
    }
}

fn run_job(
    job: &WorkerJob,
    steps: &RecordedSteps,
    calls: Option<Arc<FileCallWatch>>,
    options: &WorkerOptions,
    context: &Arc<JobContext>,
) -> WorkerToSupervisorResult {
    let roots = match options.roots.open(roots_of(job), calls) {
        Ok(roots) => roots,
        Err(error) => return results::failed(&error),
    };
    let plugins = options.plugins.as_deref();
    let outcome = match (job, plugins) {
        (WorkerJob::Plan(job), plugins) => run_plan_job(job, steps, &roots, plugins, context),
        (WorkerJob::Cleanup(job), _) => run_cleanup_job(job, &*roots, context),
        (WorkerJob::PluginTask(job), Some(plugins)) => {
            return plugins.run_task(job, &roots, context);
        }
        (WorkerJob::Download(job), Some(plugins)) => plugins.run_download(job, &roots, context),
        (WorkerJob::TextScan(job), plugins) => run_text_scan(job, &roots, plugins, context),
        (WorkerJob::PluginTask(_), None) => {
            return results::failed(&unsupported("This worker cannot start plugin sandboxes"));
        }
        (WorkerJob::Download(_), None) => {
            return results::failed(&unsupported("This worker cannot run plugin operations"));
        }
    };
    results::of_outcome(&outcome)
}

fn roots_of(job: &WorkerJob) -> &[WorkerRoot] {
    match job {
        WorkerJob::Plan(job) => &job.roots,
        WorkerJob::Cleanup(job) => &job.roots,
        WorkerJob::PluginTask(job) => &job.roots,
        WorkerJob::Download(job) => &job.roots,
        WorkerJob::TextScan(job) => &job.roots,
    }
}

fn unsupported(message: &str) -> DomainError {
    DomainError::new(DomainErrorCode::Unsupported, message)
}

pub(super) fn unexpected(reason: &str) -> DomainError {
    DomainError::new(DomainErrorCode::IoError, "The worker failed unexpectedly")
        .with_details([("reason", reason.into())])
}

fn text_of(panic: &(dyn Any + Send)) -> String {
    let text = panic.downcast_ref::<String>().map(String::as_str);
    let text = text.or_else(|| panic.downcast_ref::<&str>().copied());
    text.unwrap_or("unknown").to_owned()
}
