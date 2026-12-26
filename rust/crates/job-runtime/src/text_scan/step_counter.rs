//! Counts the line breaks of whole steps of a file and reports them.

use fdash_contracts::{TextSteps, WorkerToSupervisor};

use super::line_breaks::LineBreaks;
use super::scan_source::{TAIL_BYTES, tail_digest};
use crate::worker_runtime::JobContext;

/// A report has at most the steps of 16 MiB of a usual file, and is at most so old.
const REPORT_STEPS: usize = 256;
const REPORT_INTERVAL_MS: i64 = 50;

/// Takes the bytes of a file in order from the start of a step on.
#[derive(Debug)]
pub(super) struct StepCounter<'a> {
    context: &'a JobContext,
    breaks: LineBreaks,
    step_bytes: u64,
    size: u64,
    /// Where the next byte is.
    at: u64,
    /// The line breaks of the step at `at` so far.
    current: u64,
    counted: Vec<u64>,
    /// The step that `counted` begins with.
    first: u64,
    /// The last bytes before `at`.
    tail: Vec<u8>,
    last_report: i64,
}

impl<'a> StepCounter<'a> {
    /// `tail` is what stands before the step `first`.
    pub(super) fn new(
        context: &'a JobContext,
        breaks: LineBreaks,
        (step_bytes, size): (u64, u64),
        first: u64,
        tail: Vec<u8>,
    ) -> Self {
        Self {
            context,
            breaks,
            step_bytes,
            size,
            at: first * step_bytes,
            current: 0,
            counted: Vec::new(),
            first,
            tail,
            last_report: context.clock().elapsed(),
        }
    }

    pub(super) fn take(&mut self, mut bytes: &[u8]) {
        while !bytes.is_empty() {
            let left = self.step_bytes - self.at % self.step_bytes;
            let length = usize::try_from(left).unwrap_or(usize::MAX).min(bytes.len());
            let (piece, rest) = bytes.split_at(length);
            bytes = rest;
            self.current += self.breaks.count(piece) as u64;
            self.at += length as u64;
            self.remember(piece);
            if self.at.is_multiple_of(self.step_bytes) || self.at == self.size {
                self.counted.push(std::mem::take(&mut self.current));
                let is_old = || {
                    let now = self.context.clock().elapsed();
                    now - self.last_report >= REPORT_INTERVAL_MS
                };
                if self.counted.len() >= REPORT_STEPS || is_old() {
                    self.report();
                }
            }
        }
    }

    /// Reports the last steps, when what was read ends with one of them.
    pub(super) fn finish(&mut self) {
        if self.at.is_multiple_of(self.step_bytes) || self.at == self.size {
            self.report();
        }
    }

    /// Reports the steps that were read whole and not reported yet.
    fn report(&mut self) {
        if self.counted.is_empty() {
            return;
        }
        let breaks = std::mem::take(&mut self.counted);
        let first = self.first;
        self.first += breaks.len() as u64;
        self.last_report = self.context.clock().elapsed();
        // Reports are made at the end of a step.
        let is_end = self.at == self.size;
        let message = TextSteps {
            first,
            breaks,
            end: self.at,
            digest: tail_digest(&self.tail).into(),
            open: is_end.then(|| !self.breaks.is_at_end(&self.tail, self.size)),
        };
        let message = WorkerToSupervisor::TextSteps(message);
        self.context.outbox().send(&message);
    }

    fn remember(&mut self, piece: &[u8]) {
        let most = usize::try_from(TAIL_BYTES).unwrap_or(usize::MAX);
        let new = piece.len().min(most);
        let kept = self.tail.len().min(most - new);
        self.tail.drain(..self.tail.len() - kept);
        self.tail.extend(piece.iter().skip(piece.len() - new));
    }
}
