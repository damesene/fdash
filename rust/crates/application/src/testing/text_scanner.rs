//! A scanner of text files that looks at texts in memory.

use std::collections::HashMap;
use std::ops::Range;
use std::sync::Mutex;

use fdash_domain::DomainError;
use futures_util::StreamExt as _;
use futures_util::stream;

use super::Recording;
use super::recording::lock;
use crate::ports::{
    CountedSteps, OTHER_BEGINNING, TextMatch, TextPart, TextScanEvent, TextScanEvents,
    TextScanRequest, TextScanTask, TextScanner, TextSearch, TextTail, WantedMatches,
};

/// Answers from the texts it was given, by the text form of their paths; UTF-8 only. Its digest of a tail is all the
/// text before it.
#[derive(Debug, Default)]
pub struct FakeTextScanner {
    pub requests: Recording<TextScanRequest>,
    texts: Mutex<HashMap<String, String>>,
    /// Come before what the next scan finds; one that ends with a failure finds nothing.
    first: Mutex<Vec<Result<TextScanEvent, DomainError>>>,
    /// Scans that never end.
    pub hangs: std::sync::atomic::AtomicBool,
}

impl FakeTextScanner {
    pub fn seed(&self, path: &str, text: &str) {
        lock(&self.texts).insert(path.to_owned(), text.to_owned());
    }

    /// What the next scan reports before anything else.
    pub fn report_first(&self, events: Vec<Result<TextScanEvent, DomainError>>) {
        *lock(&self.first) = events;
    }

    fn found(&self, request: &TextScanRequest) -> Vec<Result<TextScanEvent, DomainError>> {
        let texts = lock(&self.texts);
        let text = texts.get(&request.file.path.to_string());
        let text = text.map_or("", String::as_str);
        let text = text.get(..position(request.file.size)).unwrap_or(text);
        if let Some(tail) = &request.tail
            && digest(text, tail.end) != tail.digest
        {
            let error = DomainError::new(fdash_domain::DomainErrorCode::Conflict, "Other bytes");
            return vec![Err(error.with_details([("reason", OTHER_BEGINNING.into())]))];
        }
        match &request.task {
            TextScanTask::Count(steps) => {
                let steps = steps.iter().cloned().flatten();
                let count = |step| {
                    Ok(TextScanEvent::Steps(counted(
                        text,
                        step,
                        request.step_bytes,
                    )))
                };
                steps.map(count).collect()
            }
            TextScanTask::Break { within, nth } => {
                let byte = ends(text, within).get(position(*nth) - 1).copied();
                let breaks = *nth;
                vec![Ok(TextScanEvent::Place { breaks, byte })]
            }
            TextScanTask::Matches(search) => found_in(text, search),
            TextScanTask::LineStart { within, before } => {
                let inside = ends(text, within);
                let before = before.iter().flat_map(|before| ends(text, before)).last();
                let byte = inside.last().copied().or(before);
                let breaks = inside.len() as u64;
                vec![Ok(TextScanEvent::Place { breaks, byte })]
            }
        }
    }
}

impl TextScanner for FakeTextScanner {
    fn scan(&self, request: TextScanRequest) -> TextScanEvents {
        let mut events = std::mem::take(&mut *lock(&self.first));
        let hangs = self.hangs.load(std::sync::atomic::Ordering::Relaxed);
        if !hangs && events.last().is_none_or(Result::is_ok) {
            events.extend(self.found(&request));
        }
        self.requests.push(request);
        let events = stream::iter(events);
        if hangs {
            events.chain(stream::pending()).boxed()
        } else {
            events.boxed()
        }
    }
}

fn found_in(text: &str, search: &TextSearch) -> Vec<Result<TextScanEvent, DomainError>> {
    let fold = |text: &str| {
        if search.match_case {
            text.to_owned()
        } else {
            text.to_ascii_lowercase()
        }
    };
    let text = fold(text);
    let query = fold(&search.query);
    let found = text.match_indices(&query);
    let found = found.map(|(byte, text)| TextMatch {
        byte: byte as u64,
        bytes: text.len() as u64,
    });
    let found = found.filter(|found| search.within.contains(&found.byte));
    let matches: Vec<_> = match search.wanted {
        WantedMatches::First(limit) => found.take(position(limit)).collect(),
        WantedMatches::Last(limit) => {
            let all: Vec<_> = found.collect();
            all.into_iter().rev().take(position(limit)).collect()
        }
        WantedMatches::Parts { part_bytes } => {
            let mut parts: Vec<TextPart> = Vec::new();
            for found in found {
                let byte = found.byte - found.byte % part_bytes;
                match parts.last_mut().filter(|last| last.byte == byte) {
                    Some(last) => last.matches += 1,
                    None => parts.push(TextPart { byte, matches: 1 }),
                }
            }
            return vec![Ok(TextScanEvent::Parts(parts))];
        }
    };
    vec![Ok(TextScanEvent::Matches(matches))]
}

fn counted(text: &str, step: u64, step_bytes: u64) -> CountedSteps {
    let size = text.len() as u64;
    let start = step * step_bytes;
    let end = (start + step_bytes).min(size);
    CountedSteps {
        first: step,
        breaks: vec![u32::try_from(ends(text, &(start..end)).len()).expect("a short text")],
        tail: TextTail {
            end,
            digest: digest(text, end),
        },
        open: (end == size).then(|| !text.ends_with('\n')),
    }
}

/// Where the line breaks that lie in `range` end.
fn ends(text: &str, range: &Range<u64>) -> Vec<u64> {
    let breaks = text.bytes().zip(1..).filter(|(byte, _)| *byte == b'\n');
    let ends = breaks.map(|(_, end)| end);
    ends.filter(|end| range.start < *end && *end <= range.end)
        .collect()
}

fn digest(text: &str, end: u64) -> String {
    text.get(..position(end)).unwrap_or(text).to_owned()
}

fn position(at: u64) -> usize {
    usize::try_from(at).expect("a short text")
}
