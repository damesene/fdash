//! Counterpart of how `supervised-worker.ts` starts a plan job, and what its plugins need besides (ADR-0042).

use std::sync::Arc;

use fdash_application::ports::ManagedProcess;
use fdash_contracts::{SupervisorToWorker, SupervisorToWorkerRecordedSteps, WorkerRecordedStep};
use fdash_domain::DomainError;

use super::super::compiled_forms::CompiledForms;
use super::super::start_job::plan_job;
use super::{SupervisedWorker, send};

impl SupervisedWorker {
    /// Before the worker starts.
    pub(in super::super) fn use_compiled(&mut self, compiled: CompiledForms) {
        self.compiled = compiled;
    }

    /// Sends `start` with the first page of recorded steps (F-07), and the others as they are read.
    pub(super) fn send_recorded(
        &mut self,
        page: Result<(Vec<WorkerRecordedStep>, bool), DomainError>,
        process: &Arc<dyn ManagedProcess>,
    ) {
        let page = match page {
            Ok(page) => page,
            Err(error) => return self.fail_job(error, process),
        };
        if self.is_started {
            let (steps, more) = page;
            let page = SupervisorToWorkerRecordedSteps { steps, more };
            send(&**process, &SupervisorToWorker::RecordedSteps(page));
        } else if let Some(plan) = &self.request.job.plan {
            self.is_started = true;
            let (job, contents) = plan_job(
                &self.request,
                plan,
                &self.roots,
                page,
                &self.options,
                &self.compiled,
                &**process,
            );
            if self.start(job, process) {
                contents.send(Arc::clone(&self.options.logger), self.job_id().clone());
            }
        }
    }
}
