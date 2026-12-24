//! Counterpart of `packages/job-runtime/src/executor/progress-tracker.ts`.

use fdash_application::ports::Clock;
use fdash_domain::{JobPhase, JobProgress, VfsPath};

use super::types::ExecutionReporter;

/// At most four progress messages per second (brief 7.3).
const PROGRESS_INTERVAL_MS: i64 = 250;

/// Counts work done and reports it, throttled; phase changes and the end are always reported.
#[derive(Debug)]
pub(crate) struct ProgressTracker<'a> {
    clock: &'a dyn Clock,
    reporter: &'a dyn ExecutionReporter,
    /// Its totals may be behind what is done; [`Self::snapshot`] never is.
    counted: JobProgress,
    last_report: Option<i64>,
}

impl<'a> ProgressTracker<'a> {
    pub(crate) fn new(clock: &'a dyn Clock, reporter: &'a dyn ExecutionReporter) -> Self {
        Self {
            clock,
            reporter,
            counted: JobProgress::INITIAL,
            last_report: None,
        }
    }

    /// Ends the scan: totals become known and the working phase starts.
    pub(crate) fn start_working(&mut self, items: u64, bytes: u64) {
        self.counted.phase = JobPhase::Working;
        self.counted.items_total = Some(items);
        self.counted.bytes_total = Some(bytes);
        self.flush();
    }

    /// Work found only while working (a move that has to merge into an existing folder).
    pub(super) fn add_totals(&mut self, items: u64, bytes: u64) {
        let counted = &mut self.counted;
        counted.items_total = Some(counted.items_total.unwrap_or(0).saturating_add(items));
        counted.bytes_total = Some(counted.bytes_total.unwrap_or(0).saturating_add(bytes));
    }

    pub(super) fn current(&mut self, path: Option<&VfsPath>) {
        self.counted.current_item = path.cloned();
        self.report();
    }

    pub(crate) fn add_bytes(&mut self, bytes: u64) {
        self.counted.bytes_done = self.counted.bytes_done.saturating_add(bytes);
        self.report();
    }

    pub(super) fn add_items(&mut self, items: u64) {
        self.counted.items_done = self.counted.items_done.saturating_add(items);
        self.report();
    }

    pub(crate) fn flush(&mut self) {
        self.last_report = Some(self.clock.elapsed());
        self.reporter.progress(&self.snapshot());
    }

    fn snapshot(&self) -> JobProgress {
        let counted = &self.counted;
        JobProgress {
            bytes_total: counted
                .bytes_total
                .map(|total| total.max(counted.bytes_done)),
            items_total: counted
                .items_total
                .map(|total| total.max(counted.items_done)),
            ..counted.clone()
        }
    }

    fn report(&mut self) {
        let now = self.clock.elapsed();
        if self
            .last_report
            .is_none_or(|last| now.saturating_sub(last) >= PROGRESS_INTERVAL_MS)
        {
            self.flush();
        }
    }
}
