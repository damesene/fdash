//! Searches a range of a text file: for the first matches, for the last ones, or for how many each part has.

use std::collections::VecDeque;
use std::ops::{ControlFlow, Range};

use fdash_contracts::{
    TextEncodingDto, TextMatch, TextMatches, TextPart, TextParts, TextScanMatches, TextWanted,
    WorkerJobTextScan, WorkerToSupervisor,
};
use fdash_domain::DomainError;

use super::found_text::{Finder, Match, Query};
use super::line_breaks::LineBreaks;
use super::scan_source::ScanSource;
use super::step_counter::StepCounter;
use crate::worker_runtime::JobContext;

/// The most matches of one message.
const BATCH: usize = 1000;
/// How much is searched at a time from the end on.
const SEGMENT_BYTES: u64 = 1 << 20;
/// How far back the beginning of a line is looked for.
const LOOK_BACK: [u64; 2] = [64 << 10, 1 << 20];

/// Reports what `wanted` asks for, and the line breaks of the steps it reads whole.
///
/// Matches do not overlap, counted from the beginning of their line, so a search from any place finds the same ones. A line of
/// more than a megabyte before that place is the exception: there it counts from a megabyte before it.
pub(super) fn search(
    source: &mut ScanSource<'_>,
    wanted: &TextScanMatches,
    job: &WorkerJobTextScan,
    context: &JobContext,
) -> Result<(), DomainError> {
    let breaks = LineBreaks::of(job.encoding);
    let search = Search {
        context,
        query: Query::new(&wanted.query.to_string_lossy(), wanted.match_case)?,
        encoding: job.encoding,
        breaks,
        step_bytes: job.step_bytes,
        from: breaks.unit_at(wanted.within.from),
        to: wanted.within.to.min(source.size()),
    };
    let limit = |limit: u64| usize::try_from(limit).unwrap_or(usize::MAX);
    match &wanted.wanted {
        TextWanted::First(first) => search.forward(source, Found::first(limit(first.limit))),
        // Another place in an archive may cost all that is before it.
        TextWanted::Last(last) if job.archive.is_some() => {
            search.forward(source, Found::last(limit(last.limit)))
        }
        TextWanted::Last(last) => search.backward(source, limit(last.limit)),
        TextWanted::Parts(parts) => search.forward(source, Found::parts(parts.part_bytes)),
    }
}

/// A search for the matches that begin at `from` or later and before `to`.
#[derive(Debug)]
struct Search<'a> {
    context: &'a JobContext,
    query: Query,
    encoding: TextEncodingDto,
    breaks: LineBreaks,
    step_bytes: u64,
    from: u64,
    to: u64,
}

impl Search<'_> {
    fn forward(&self, source: &mut ScanSource<'_>, mut found: Found) -> Result<(), DomainError> {
        let start = self.line_start(source, self.from)?;
        let first_step = start / self.step_bytes;
        let read_from = first_step * self.step_bytes;
        let tail = source.tail_before(read_from)?;
        let steps = (self.step_bytes, source.size());
        let mut counter = StepCounter::new(self.context, self.breaks, steps, first_step, tail);
        self.find(
            source,
            read_from,
            start..self.to,
            &mut found,
            |bytes, found| {
                counter.take(bytes);
                found.report(self.context);
            },
        )?;
        counter.finish();
        found.finish(self.context);
        Ok(())
    }

    /// The last matches first, a segment of whole lines at a time from the end on.
    fn backward(&self, source: &mut ScanSource<'_>, limit: usize) -> Result<(), DomainError> {
        let mut left = limit;
        let mut to = self.to;
        while left > 0 && to > self.from {
            let from = self.breaks.unit_at(to.saturating_sub(SEGMENT_BYTES));
            let start = self.line_start(source, from.max(self.from))?;
            let mut found = Found::last(left);
            self.find(source, start, start..to, &mut found, |_, _| {})?;
            left -= found.finish(self.context);
            to = start;
        }
        Ok(())
    }

    /// Adds the matches that begin in `range`, whose start is that of a line, until there are enough. It reads from
    /// `read_from` on and tells `each_read`.
    fn find(
        &self,
        source: &mut ScanSource<'_>,
        read_from: u64,
        range: Range<u64>,
        found: &mut Found,
        mut each_read: impl FnMut(&[u8], &mut Found),
    ) -> Result<(), DomainError> {
        let add = |each: Match, found: &mut Found| {
            if each.byte >= range.end {
                return ControlFlow::Break(());
            }
            if each.byte < self.from {
                return ControlFlow::Continue(());
            }
            found.add(each)
        };
        // A match that begins before the end may reach beyond it.
        let read_to = range.end.saturating_add(self.query.longest() as u64);
        let read_to = read_to.min(source.size());
        let mut finder = Finder::new(&self.query, self.encoding, range.start);
        let mut before = range.start - read_from;
        let mut has_all = false;
        source.read(read_from..read_to, |bytes| {
            let skipped = usize::try_from(before).unwrap_or(usize::MAX);
            before = before.saturating_sub(bytes.len() as u64);
            let new = bytes.get(skipped..).unwrap_or_default();
            let flow = finder.take(new, &mut |each| add(each, found));
            has_all = flow.is_break();
            each_read(bytes, found);
            flow
        })?;
        if !has_all {
            // What is left ends with the text.
            let _all = finder.finish(&mut |each| add(each, found));
        }
        Ok(())
    }

    /// Where the line of `at` begins, or a place a megabyte before it.
    fn line_start(&self, source: &mut ScanSource<'_>, at: u64) -> Result<u64, DomainError> {
        let mut from = at;
        for back in LOOK_BACK {
            let to = from;
            from = at.saturating_sub(back);
            if let Some(start) = source.last_break(from..to, self.breaks)? {
                return Ok(start);
            }
        }
        Ok(from)
    }
}

/// What was found and not reported yet.
#[derive(Debug)]
enum Found {
    First {
        left: usize,
        batch: Vec<TextMatch>,
    },
    Last {
        most: usize,
        last: VecDeque<TextMatch>,
    },
    Parts {
        part_bytes: u64,
        parts: Vec<TextPart>,
    },
}

impl Found {
    const fn first(limit: usize) -> Self {
        let batch = Vec::new();
        Self::First { left: limit, batch }
    }

    const fn last(most: usize) -> Self {
        let last = VecDeque::new();
        Self::Last { most, last }
    }

    const fn parts(part_bytes: u64) -> Self {
        let parts = Vec::new();
        Self::Parts { part_bytes, parts }
    }

    fn add(&mut self, each: Match) -> ControlFlow<()> {
        let Match { byte, bytes } = each;
        match self {
            Self::First { left, batch } => {
                if *left > 0 {
                    batch.push(TextMatch { byte, bytes });
                    *left -= 1;
                }
                if *left == 0 {
                    return ControlFlow::Break(());
                }
            }
            Self::Last { most, last } => {
                if last.len() == *most {
                    last.pop_front();
                }
                last.push_back(TextMatch { byte, bytes });
            }
            Self::Parts { part_bytes, parts } => {
                let part = byte - byte % *part_bytes;
                match parts.last_mut().filter(|last| last.byte == part) {
                    Some(last) => last.matches += 1,
                    None => parts.push(TextPart {
                        byte: part,
                        matches: 1,
                    }),
                }
            }
        }
        ControlFlow::Continue(())
    }

    /// Reports what will not change any more.
    fn report(&mut self, context: &JobContext) {
        match self {
            Self::First { batch, .. } => send_matches(context, &std::mem::take(batch)),
            Self::Last { .. } => {}
            // The last one may have more.
            Self::Parts { parts, .. } => {
                let done = parts.len().saturating_sub(1);
                send_parts(context, parts.drain(..done).collect());
            }
        }
    }

    /// Reports all the rest, the last matches first; answers how many matches those were.
    fn finish(self, context: &JobContext) -> usize {
        match self {
            Self::First { batch, .. } => {
                let count = batch.len();
                send_matches(context, &batch);
                count
            }
            Self::Last { last, .. } => {
                let count = last.len();
                let matches: Vec<_> = last.into_iter().rev().collect();
                send_matches(context, &matches);
                count
            }
            Self::Parts { parts, .. } => {
                send_parts(context, parts);
                0
            }
        }
    }
}

fn send_matches(context: &JobContext, matches: &[TextMatch]) {
    for matches in matches.chunks(BATCH) {
        let matches = matches.to_vec();
        let message = WorkerToSupervisor::TextMatches(TextMatches { matches });
        context.outbox().send(&message);
    }
}

fn send_parts(context: &JobContext, parts: Vec<TextPart>) {
    if !parts.is_empty() {
        let message = WorkerToSupervisor::TextParts(TextParts { parts });
        context.outbox().send(&message);
    }
}
