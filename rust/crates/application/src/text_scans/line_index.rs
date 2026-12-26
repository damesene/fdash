//! How many line breaks each step of a file has, and what follows from it.

use std::ops::Range;

use super::TextAt;
use crate::ports::{CountedSteps, TextTail};

/// The size of a step of a usual file.
pub(super) const STEP_BYTES: u64 = 64 << 10;
/// The most steps of a file; the steps of a larger one are larger.
const MAX_STEPS: u64 = 1 << 20;
/// The most gaps one scan fills; another one fills the rest.
const MAX_GAPS: usize = 1000;
const NOT_COUNTED: u32 = u32::MAX;

/// Of one file with this size (ADR-0051, 9): steps are counted in any order.
#[derive(Debug, Clone)]
pub(super) struct LineIndex {
    size: u64,
    step_bytes: u64,
    steps: Vec<u32>,
    /// Whether the last line ends without a line break, once the last step is counted.
    open: Option<bool>,
    /// At the end of the last counted step.
    tail: Option<TextTail>,
}

/// A line of a file.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct FoundLine {
    /// The first one is 1.
    pub line: u64,
    /// Where it starts.
    pub byte: u64,
    /// How many lines the file has, once all of it was counted.
    pub lines: Option<u64>,
}

/// What the index knows of a place.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum Located {
    Found {
        line: u64,
        byte: u64,
    },
    /// These steps have to be counted first.
    Missing(Vec<Range<u64>>),
    /// `line` starts behind the `nth` line break in `within`.
    AtBreak {
        line: u64,
        within: Range<u64>,
        nth: u64,
    },
    /// It is in the line that begins at the last line break of `within`, or without one at the last of `before`; `line`
    /// is that of the first byte of `within`.
    InLine {
        line: u64,
        within: Range<u64>,
        before: Option<Range<u64>>,
    },
}

impl LineIndex {
    /// Of a file nothing is known of. `smallest` is the size of its steps unless they would be too many.
    pub(super) fn new(size: u64, smallest: u64) -> Self {
        let step_bytes = step_bytes(size, smallest);
        Self {
            size,
            step_bytes,
            steps: vec![NOT_COUNTED; step_count(size, step_bytes)],
            open: (size == 0).then_some(true),
            tail: None,
        }
    }

    /// Of the same file after it grew to `size`: what was counted stays, but for a last step that was not whole.
    /// `None` when there is nothing to keep, or nothing to see by that it only grew.
    pub(super) fn grown(&self, size: u64) -> Option<Self> {
        let tail = self.tail.clone()?;
        if step_bytes(size, self.step_bytes) != self.step_bytes {
            return None;
        }
        let whole = usize::try_from(tail.end / self.step_bytes).ok()?;
        let mut steps = self.steps.clone();
        steps.truncate(whole);
        if steps.iter().all(|breaks| *breaks == NOT_COUNTED) {
            return None;
        }
        steps.resize(step_count(size, self.step_bytes), NOT_COUNTED);
        Some(Self {
            size,
            step_bytes: self.step_bytes,
            steps,
            open: None,
            tail: Some(tail),
        })
    }

    pub(super) const fn step_bytes(&self) -> u64 {
        self.step_bytes
    }

    pub(super) const fn tail(&self) -> Option<&TextTail> {
        self.tail.as_ref()
    }

    /// The memory it takes, about.
    pub(super) fn bytes(&self) -> usize {
        self.steps.capacity() * size_of::<u32>()
    }

    pub(super) fn record(&mut self, counted: CountedSteps) {
        let first = usize::try_from(counted.first).unwrap_or(usize::MAX);
        for (step, breaks) in self.steps.iter_mut().skip(first).zip(&counted.breaks) {
            *step = (*breaks).min(NOT_COUNTED - 1);
        }
        self.open = counted.open.or(self.open);
        let is_further = |tail: &TextTail| tail.end < counted.tail.end;
        if self.tail.as_ref().is_none_or(is_further) {
            self.tail = Some(counted.tail);
        }
    }

    /// How many lines the file has, once all of it was counted.
    pub(super) fn lines(&self) -> Option<u64> {
        let open = self.open?;
        let breaks = self.steps.iter().try_fold(0, |sum, step| add(sum, *step))?;
        Some((breaks + u64::from(open)).max(1))
    }

    /// The bytes of these steps.
    pub(super) fn bytes_of(&self, steps: &[Range<u64>]) -> u64 {
        let bytes = |steps: &Range<u64>| {
            let end = steps.end.saturating_mul(self.step_bytes).min(self.size);
            end.saturating_sub(steps.start * self.step_bytes)
        };
        steps.iter().map(bytes).sum()
    }

    pub(super) fn locate(&self, at: TextAt) -> Located {
        match at {
            TextAt::Byte(byte) => self.locate_byte(byte),
            TextAt::Line(line) => self.locate_line(line),
        }
    }

    fn locate_byte(&self, byte: u64) -> Located {
        let byte = byte.min(self.size.saturating_sub(1));
        let step = byte / self.step_bytes;
        let before = self.steps.iter().zip(0..step);
        let Some(breaks) = before.clone().try_fold(0, |sum, (it, _)| add(sum, *it)) else {
            return Located::Missing(self.gaps(step));
        };
        let start = step * self.step_bytes;
        if breaks == 0 && byte == start {
            return Located::Found { line: 1, byte: 0 };
        }
        let with_breaks = before.filter(|(breaks, _)| **breaks > 0);
        Located::InLine {
            line: 1 + breaks,
            within: start..byte,
            before: with_breaks.last().map(|(_, step)| self.range(step)),
        }
    }

    fn locate_line(&self, line: u64) -> Located {
        let line = self.lines().map_or(line, |lines| line.min(lines));
        if line <= 1 {
            return Located::Found { line: 1, byte: 0 };
        }
        let mut before = 0;
        for (breaks, step) in self.steps.iter().zip(0..) {
            let Some(after) = add(before, *breaks) else {
                break;
            };
            if after >= line - 1 {
                return Located::AtBreak {
                    line,
                    within: self.range(step),
                    nth: line - 1 - before,
                };
            }
            before = after;
        }
        // A scan of the gaps ends as soon as the line is found.
        Located::Missing(self.gaps(u64::MAX))
    }

    fn range(&self, step: u64) -> Range<u64> {
        let start = step * self.step_bytes;
        start..(start + self.step_bytes).min(self.size)
    }

    /// The steps before `end` that are not counted.
    fn gaps(&self, end: u64) -> Vec<Range<u64>> {
        let mut gaps: Vec<Range<u64>> = Vec::new();
        let missing = self.steps.iter().zip(0..end);
        for (_, step) in missing.filter(|(breaks, _)| **breaks == NOT_COUNTED) {
            if let Some(gap) = gaps.last_mut().filter(|gap| gap.end == step) {
                gap.end += 1;
            } else if gaps.len() == MAX_GAPS {
                break;
            } else {
                gaps.push(step..step + 1);
            }
        }
        gaps
    }
}

fn add(sum: u64, breaks: u32) -> Option<u64> {
    (breaks != NOT_COUNTED).then(|| sum + u64::from(breaks))
}

fn step_bytes(size: u64, smallest: u64) -> u64 {
    let mut step = smallest;
    while size.div_ceil(step) > MAX_STEPS {
        step *= 2;
    }
    step
}

fn step_count(size: u64, step_bytes: u64) -> usize {
    usize::try_from(size.div_ceil(step_bytes)).unwrap_or(usize::MAX)
}

#[cfg(test)]
mod tests {
    use std::ops::Range;

    use super::{LineIndex, Located, STEP_BYTES, TextAt};
    use crate::ports::{CountedSteps, TextTail};

    const STEP: u64 = 4;

    /// The steps of `text` as a scan reports them.
    fn count(text: &str, steps: Range<u64>) -> CountedSteps {
        let chunks: Vec<_> = text.as_bytes().chunks(4).collect();
        let from = usize::try_from(steps.start).unwrap();
        let to = usize::try_from(steps.end).unwrap();
        let of = |chunk: &&[u8]| chunk.split(|byte| *byte == b'\n').count() - 1;
        let end = (steps.end * STEP).min(text.len() as u64);
        CountedSteps {
            first: steps.start,
            breaks: chunks[from..to]
                .iter()
                .map(|chunk| u32::try_from(of(chunk)).unwrap())
                .collect(),
            tail: TextTail {
                end,
                digest: format!("to {end}"),
            },
            open: (end == text.len() as u64).then(|| !text.ends_with('\n')),
        }
    }

    /// Asks as `TextScans` does, with a scan that looks at `text`.
    fn find(index: &mut LineIndex, text: &str, at: TextAt) -> (u64, u64) {
        loop {
            match index.locate(at) {
                Located::Found { line, byte } => return (line, byte),
                Located::Missing(gaps) => {
                    for gap in gaps {
                        index.record(count(text, gap));
                    }
                }
                Located::AtBreak { line, within, nth } => {
                    let nth = usize::try_from(nth).unwrap() - 1;
                    return (line, ends(text, &within)[nth]);
                }
                Located::InLine {
                    line,
                    within,
                    before,
                } => {
                    let inside = ends(text, &within);
                    let before = before.map(|before| ends(text, &before));
                    let start = inside.last().copied();
                    let start = start.or_else(|| before.and_then(|ends| ends.last().copied()));
                    return (line + inside.len() as u64, start.unwrap_or(0));
                }
            }
        }
    }

    /// Where the line breaks that lie in `range` end.
    fn ends(text: &str, range: &Range<u64>) -> Vec<u64> {
        let breaks = text.bytes().zip(1..).filter(|(byte, _)| *byte == b'\n');
        let ends = breaks.map(|(_, end)| end);
        ends.filter(|end| range.start < *end && *end <= range.end)
            .collect()
    }

    #[test]
    fn finds_every_byte_and_line_as_reading_the_text_does() {
        let texts = [
            "",
            "a",
            "\n",
            "\n\n",
            "ab\ncd",
            "ab\ncd\n",
            "a\n\n\n\nbcdefghij\nk\nlmnop\n",
        ];
        for text in texts {
            let mut starts = vec![0];
            starts.extend(ends(text, &(0..text.len() as u64)));
            if starts.len() > 1 && text.ends_with('\n') {
                starts.pop();
            }
            for line in 1..=starts.len() as u64 + 2 {
                let mut index = LineIndex::new(text.len() as u64, STEP);
                let last = line.min(starts.len() as u64);
                let start = starts[usize::try_from(last).unwrap() - 1];
                let found = find(&mut index, text, TextAt::Line(line));
                assert_eq!(found, (last, start), "{text:?}, line {line}");
                if line > last {
                    assert_eq!(index.lines(), Some(last), "{text:?}");
                }
            }
            for byte in 0..text.len() as u64 + 2 {
                let mut index = LineIndex::new(text.len() as u64, STEP);
                let clamped = byte.min((text.len() as u64).saturating_sub(1));
                let line = starts.iter().filter(|start| **start <= clamped).count();
                let found = find(&mut index, text, TextAt::Byte(byte));
                let expected = (line as u64, starts[line - 1]);
                assert_eq!(found, expected, "{text:?}, byte {byte}");
            }
        }
    }

    #[test]
    fn asks_only_for_what_is_not_counted_and_only_as_far_as_needed() {
        let text = "a\nb\n".repeat(5);
        let mut index = LineIndex::new(20, STEP);
        index.record(count(&text, 1..2));
        assert_eq!(
            index.locate(TextAt::Byte(13)),
            Located::Missing(vec![0..1, 2..3])
        );
        assert_eq!(index.bytes_of(&[0..1, 2..3]), 8);
        index.record(count(&text, 2..5));
        assert_eq!(
            index.locate(TextAt::Line(9)),
            Located::Missing(std::iter::once(0..1).collect())
        );
        assert_eq!(index.lines(), None);
        index.record(count(&text, 0..1));
        assert_eq!(index.lines(), Some(10));
        assert_eq!(index.tail().unwrap().end, 20);
    }

    #[test]
    fn a_grown_file_keeps_its_whole_steps() {
        let text = "a\nb\nc\nd\ne\n";
        let mut index = LineIndex::new(10, STEP);
        assert!(index.grown(20).is_none());
        index.record(count(text, 0..3));
        let grown = index.grown(17).unwrap();
        assert_eq!(
            grown.locate(TextAt::Byte(16)),
            Located::Missing(std::iter::once(2..4).collect())
        );
        assert_eq!((grown.lines(), grown.tail().unwrap().end), (None, 10));
        assert!(LineIndex::new(3, STEP).grown(20).is_none());
    }

    #[test]
    fn the_steps_of_a_huge_file_are_larger() {
        let index = LineIndex::new(64 << 30, STEP_BYTES);
        assert_eq!((index.step_bytes(), index.bytes()), (STEP_BYTES, 4 << 20));
        assert_eq!(
            LineIndex::new((64 << 30) + 1, STEP_BYTES).step_bytes(),
            2 * STEP_BYTES
        );
    }
}
