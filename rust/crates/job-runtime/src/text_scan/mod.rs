//! Scans a text file for its supervisor (ADR-0051): counts line breaks and finds places. Answers numbers, never text.

mod decoded_text;
mod folded_text;
mod found_text;
mod line_breaks;
mod scan_source;
mod search;
mod step_counter;

use std::collections::HashMap;
use std::ops::{ControlFlow, Range};
use std::sync::Arc;

use fdash_application::ports::BlockingRoots;
use fdash_contracts::{
    TextByteRange, TextPlace, TextScan, TextStepRange, WorkerJobTextScan, WorkerToSupervisor,
};
use fdash_core_api::wire::from_path_dto;
use fdash_domain::{DomainError, DomainErrorCode};

use self::line_breaks::LineBreaks;
use self::scan_source::ScanSource;
use self::search::search;
use self::step_counter::StepCounter;
use crate::executor::{ExecutionOutcome, ExecutionStatus, Mounts};
use crate::worker_runtime::{JobContext, PluginJobs};

/// Runs a scan, with the archives its file lies in opened by their plugins.
pub(crate) fn run_text_scan(
    job: &WorkerJobTextScan,
    roots: &Arc<dyn BlockingRoots>,
    plugins: Option<&dyn PluginJobs>,
    context: &Arc<JobContext>,
) -> ExecutionOutcome {
    let run = |mounts: &Mounts| outcome_of(scan(job, &**roots, mounts, context));
    match plugins {
        Some(plugins) if !job.plugins.is_empty() => match from_path_dto(&job.file.path) {
            Ok(path) => plugins.run_scan(job, &path, roots, context, &run),
            Err(error) => ExecutionOutcome::failed(error),
        },
        _ => run(&HashMap::new()),
    }
}

fn outcome_of(result: Result<(), DomainError>) -> ExecutionOutcome {
    match result {
        Ok(()) => ExecutionOutcome::new(ExecutionStatus::Succeeded),
        Err(error) if error.code == DomainErrorCode::Cancelled => {
            ExecutionOutcome::new(ExecutionStatus::Cancelled)
        }
        Err(error) => ExecutionOutcome::failed(error),
    }
}

fn scan(
    job: &WorkerJobTextScan,
    roots: &dyn BlockingRoots,
    mounts: &Mounts,
    context: &JobContext,
) -> Result<(), DomainError> {
    let mut source = ScanSource::open(job, roots, mounts, context)?;
    let breaks = LineBreaks::of(job.encoding);
    let place = match &job.scan {
        TextScan::Count(count) => {
            for steps in &count.steps {
                count_steps(&mut source, steps, job.step_bytes, breaks, context)?;
            }
            None
        }
        TextScan::Matches(wanted) => {
            search(&mut source, wanted, job, context)?;
            None
        }
        TextScan::Break(wanted) => {
            let nth = wanted.nth;
            let byte = nth_break(&mut source, &wanted.within, nth, breaks)?;
            Some(TextPlace { breaks: nth, byte })
        }
        TextScan::LineStart(wanted) => {
            let (count, last) = breaks_in(&mut source, &wanted.within, breaks)?;
            let byte = match (last, &wanted.before) {
                (None, Some(before)) => breaks_in(&mut source, before, breaks)?.1,
                (last, _) => last,
            };
            let breaks = count;
            Some(TextPlace { breaks, byte })
        }
    };
    source.check_unchanged()?;
    if let Some(place) = place {
        context.outbox().send(&WorkerToSupervisor::TextPlace(place));
    }
    Ok(())
}

fn count_steps(
    source: &mut ScanSource<'_>,
    steps: &TextStepRange,
    step_bytes: u64,
    breaks: LineBreaks,
    context: &JobContext,
) -> Result<(), DomainError> {
    let size = source.size();
    let start = steps.from.saturating_mul(step_bytes).min(size);
    let end = steps.to.saturating_mul(step_bytes).min(size);
    let tail = source.tail_before(start)?;
    let mut counter = StepCounter::new(context, breaks, (step_bytes, size), steps.from, tail);
    source.read(start..end, |bytes| {
        counter.take(bytes);
        ControlFlow::Continue(())
    })?;
    counter.finish();
    Ok(())
}

/// Where the `nth` line break in the range ends.
fn nth_break(
    source: &mut ScanSource<'_>,
    within: &TextByteRange,
    nth: u64,
    breaks: LineBreaks,
) -> Result<Option<u64>, DomainError> {
    let mut at = within.from;
    let mut left = nth;
    let mut found = None;
    source.read(range_of(within), |bytes| {
        let count = breaks.count(bytes) as u64;
        if count >= left {
            let skipped = usize::try_from(left - 1).unwrap_or(usize::MAX);
            let end = breaks.ends(bytes).nth(skipped);
            found = end.map(|end| at + end as u64);
            return ControlFlow::Break(());
        }
        left -= count;
        at += bytes.len() as u64;
        ControlFlow::Continue(())
    })?;
    Ok(found)
}

/// How many line breaks are in the range and where the last one ends.
fn breaks_in(
    source: &mut ScanSource<'_>,
    within: &TextByteRange,
    breaks: LineBreaks,
) -> Result<(u64, Option<u64>), DomainError> {
    let mut at = within.from;
    let (mut count, mut last) = (0, None);
    source.read(range_of(within), |bytes| {
        count += breaks.count(bytes) as u64;
        let end = breaks.ends(bytes).next_back();
        last = end.map(|end| at + end as u64).or(last);
        at += bytes.len() as u64;
        ControlFlow::Continue(())
    })?;
    Ok((count, last))
}

const fn range_of(range: &TextByteRange) -> Range<u64> {
    range.from..range.to
}
