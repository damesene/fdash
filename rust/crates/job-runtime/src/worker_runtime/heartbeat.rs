//! Counterpart of the timers in `packages/job-runtime/src/worker-runtime.ts`.

use std::sync::{Arc, Condvar, Mutex, PoisonError};
use std::time::Duration;
use std::{io, thread};

use fdash_adapters::vfs::FileCallWatch;
use fdash_contracts::{WorkerToSupervisor, WorkerToSupervisorHeartbeat};

use super::job_context::JobContext;

/// How often ended steps are sent.
const STEP_FLUSH_INTERVAL: Duration = Duration::from_millis(500);

/// The thread that says that the worker lives. It is not the one that runs the job, so it looks whether
/// that one hangs in a file call, and says nothing while it does (ADR-0040, 2). Ends when dropped.
#[derive(Debug)]
pub(super) struct Heartbeat {
    end: Arc<End>,
}

#[derive(Debug, Default)]
struct End {
    asked: Mutex<bool>,
    changed: Condvar,
}

impl End {
    /// Whether the end is asked for within `time`.
    fn within(&self, time: Duration) -> bool {
        let asked = self.asked.lock().unwrap_or_else(PoisonError::into_inner);
        let waited = self
            .changed
            .wait_timeout_while(asked, time, |asked| !*asked)
            .unwrap_or_else(PoisonError::into_inner);
        *waited.0
    }
}

impl Drop for Heartbeat {
    fn drop(&mut self) {
        *self
            .end
            .asked
            .lock()
            .unwrap_or_else(PoisonError::into_inner) = true;
        self.end.changed.notify_all();
    }
}

impl Heartbeat {
    /// `calls` are the file calls to watch, when the configuration says so.
    pub(super) fn start(
        context: Arc<JobContext>,
        interval: Duration,
        calls: Option<Arc<FileCallWatch>>,
    ) -> io::Result<Self> {
        let end = Arc::new(End::default());
        let asked = Arc::clone(&end);
        thread::Builder::new()
            .name("heartbeat".to_owned())
            .spawn(move || beat(&context, interval, calls.as_deref(), &asked))?;
        Ok(Self { end })
    }
}

fn beat(context: &JobContext, interval: Duration, calls: Option<&FileCallWatch>, end: &End) {
    let mut until_beat = interval;
    let mut until_flush = STEP_FLUSH_INTERVAL;
    let mut running = None;
    loop {
        let pause = until_beat.min(until_flush);
        if end.within(pause) {
            return;
        }
        until_beat -= pause;
        until_flush -= pause;
        if until_flush.is_zero() {
            until_flush = STEP_FLUSH_INTERVAL;
            context.flush_steps();
        }
        if until_beat.is_zero() {
            until_beat = interval;
            let call = calls.and_then(FileCallWatch::running);
            // The same call as at the last beat: it takes longer than the interval.
            let hangs = call.is_some() && call == running;
            running = call;
            if !hangs {
                let ts = u64::try_from(context.clock().now()).unwrap_or_default();
                let message = WorkerToSupervisorHeartbeat { ts };
                context
                    .outbox()
                    .send(&WorkerToSupervisor::Heartbeat(message));
            }
        }
    }
}
