//! Recorded steps of the stored jobs in memory, and pages of them.

use std::collections::BTreeMap;
use std::sync::Arc;

use async_trait::async_trait;
use fdash_domain::{
    DomainError, IntendedStep, JobFolder, JobStep, JobStepStatus, RecordedOutcome, RecordedStep,
    StepIntent, StepRef, ended_outcome,
};

use crate::ports::{RecordedStepPage, RecordedStepPageRequest, RecordedStepSource};

#[derive(Debug, Clone)]
pub(super) enum Step {
    /// With what it was about to do, where that is kept.
    Ended(JobStep, Option<StepIntent>),
    Begun(IntendedStep),
}

impl Step {
    pub(super) fn outcome(&self) -> Option<RecordedOutcome> {
        match self {
            Self::Begun(step) => Some(RecordedOutcome::Started {
                target: step.target.clone(),
                intent: step.intent.clone(),
            }),
            Self::Ended(step, begun) => ended_outcome(step, begun.as_ref()),
        }
    }
}

/// The page of `steps`, which are in the order of their refs.
pub(super) fn page_of(
    steps: Vec<RecordedStep>,
    page: &RecordedStepPageRequest,
) -> RecordedStepPage {
    let after = page.after.as_ref();
    let is_asked = |step: &RecordedStep| {
        after.is_none_or(|after| step.step_ref > *after)
            && (!page.whole_operations || step.step_ref.is_whole_operation())
    };
    let mut steps: Vec<_> = steps.into_iter().filter(is_asked).collect();
    let more = steps.len() > page.limit;
    steps.truncate(page.limit);
    RecordedStepPage { steps, more }
}

/// Recorded steps for a worker in tests: pages of done steps with these refs, in keyset order.
pub fn recorded_steps_of(refs: impl IntoIterator<Item = StepRef>) -> Arc<dyn RecordedStepSource> {
    let mut refs: Vec<_> = refs.into_iter().collect();
    refs.sort();
    refs.dedup();
    let done = refs.into_iter().map(|step_ref| RecordedStep {
        step_ref,
        outcome: RecordedOutcome::DONE,
    });
    Arc::new(DoneSteps(done.collect()))
}

#[derive(Debug)]
struct DoneSteps(Vec<RecordedStep>);

#[async_trait]
impl RecordedStepSource for DoneSteps {
    async fn page(
        &self,
        request: RecordedStepPageRequest,
    ) -> Result<RecordedStepPage, DomainError> {
        Ok(page_of(self.0.clone(), &request))
    }
}

pub(super) fn end_steps(known: &mut BTreeMap<StepRef, Step>, ended: &[JobStep]) {
    for step in ended {
        let intent = match known.get(&step.step_ref) {
            Some(Step::Begun(begun)) => Some(begun.intent.clone()),
            Some(Step::Ended(_, intent)) => intent.clone(),
            None => None,
        };
        // A failed step stays as it was begun.
        if step.status == JobStepStatus::Failed && intent.is_some() {
            continue;
        }
        let step_ref = step.step_ref.clone();
        known.insert(step_ref, Step::Ended(step.clone(), intent));
    }
}

/// A folder that is recorded again takes the place of its record.
pub(super) fn change_folders(known: &mut Vec<JobFolder>, changed: &[JobFolder]) {
    for folder in changed {
        known.retain(|known| {
            (known.operation_index, &known.path) != (folder.operation_index, &folder.path)
        });
        known.push(folder.clone());
    }
}
