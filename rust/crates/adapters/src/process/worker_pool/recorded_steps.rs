//! Counterpart of `packages/adapters-node/src/process/recorded-step-pager.ts`.

use std::sync::Arc;

use fdash_application::ports::{RecordedStepPage, RecordedStepPageRequest, RecordedStepSource};
use fdash_contracts::{RECORDED_STEPS_PAGE_SIZE, WorkerRecordedStep};
use fdash_core_api::wire::{count_from_dto, recorded_step_to_dto};
use fdash_domain::{DomainError, StepRef};
use futures_util::future::BoxFuture;

/// The page being read, if one is.
type Reading = Option<BoxFuture<'static, Result<RecordedStepPage, DomainError>>>;

/// Pages of the steps a job recorded in earlier attempts (F-07): the first page goes with the `start`
/// message, the worker asks for the others one by one. Each page is read from the store only when it
/// is needed (keyset after the last ref sent), so the server never holds all steps.
pub(super) struct RecordedStepPager {
    source: Arc<dyn RecordedStepSource>,
    after: Option<StepRef>,
    offered: bool,
    reading: Reading,
}

impl std::fmt::Debug for RecordedStepPager {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("RecordedStepPager")
            .field("after", &self.after)
            .field("offered", &self.offered)
            .field("reading", &self.reading.is_some())
            .finish_non_exhaustive()
    }
}

impl RecordedStepPager {
    pub(super) fn new(source: Arc<dyn RecordedStepSource>) -> Self {
        Self {
            source,
            after: None,
            offered: false,
            reading: None,
        }
    }

    /// Begins to read the next page.
    pub(super) fn read(&mut self) {
        self.offered = false;
        let source = Arc::clone(&self.source);
        let request = RecordedStepPageRequest {
            whole_operations: false,
            after: self.after.clone(),
            limit: count_from_dto(RECORDED_STEPS_PAGE_SIZE),
        };
        self.reading = Some(Box::pin(async move { source.page(request).await }));
    }

    /// Begins to read the page the worker asked for; false when none was offered to it.
    pub(super) fn read_offered(&mut self) -> bool {
        let offered = self.offered;
        if offered {
            self.read();
        }
        offered
    }

    /// The page being read, with whether another one follows; waits for ever while none is read.
    pub(super) async fn page(&mut self) -> Result<(Vec<WorkerRecordedStep>, bool), DomainError> {
        let Some(reading) = &mut self.reading else {
            return std::future::pending().await;
        };
        let page = reading.await;
        self.reading = None;
        let page = page?;
        let limit = count_from_dto(RECORDED_STEPS_PAGE_SIZE);
        let steps = page.steps.get(..limit).unwrap_or(&page.steps);
        if let Some(last) = steps.last() {
            self.after = Some(last.step_ref.clone());
        }
        // A source that claims more but sends nothing would make the worker ask for ever.
        self.offered = page.more && !steps.is_empty();
        Ok((
            steps.iter().map(recorded_step_to_dto).collect(),
            self.offered,
        ))
    }
}
