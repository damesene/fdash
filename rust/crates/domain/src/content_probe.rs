//! Counterpart of `packages/domain/src/content-probe.ts`.
//!
//! The content probe (ADR-0034, amendment "content probe"): declarative rules of file types,
//! evaluated by the core on the first bytes of a file, for names whose extension is missing or
//! claimed by several types (`.ts`: MPEG transport stream or TypeScript). No plugin code runs.

use std::cell::LazyCell;
use std::cmp::Reverse;

/// How many bytes of a file the probe reads at most.
pub const CONTENT_PROBE_BYTES: usize = 8192;

/// Bytes expected at an offset.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MagicBytes {
    pub offset: usize,
    pub bytes: Vec<u8>,
}

/// One rule of a file type, with a priority that settles overlapping rules before the length of the
/// match does.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ContentRule {
    pub priority: i64,
    pub test: ContentTest,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ContentTest {
    /// Every part must match.
    Magic(Vec<MagicBytes>),
    /// The core's text test, [`looks_like_text`].
    Text,
}

/// A type the probe may answer, with its rules, in the order that breaks remaining ties.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ContentCandidate<T> {
    pub id: T,
    pub rules: Vec<ContentRule>,
}

/// Share of control characters above which bytes are not text (`file` and `git` use similar tests).
const MAX_CONTROL_SHARE: f64 = 0.01;

/// Whether the first bytes of a file look like text: no NUL byte, almost no control characters
/// (tab, line breaks, form feed and escape allowed), and valid UTF-8 or else a single-byte encoding
/// (Latin-1, Windows-1252), as `git` and `file` decide. Empty content is text.
pub fn looks_like_text(head: &[u8]) -> bool {
    if head.contains(&0) {
        return false;
    }
    let controls = head
        .iter()
        .filter(|byte| is_strange_control(**byte))
        .count();
    let count = |length| f64::from(u32::try_from(length).unwrap_or(u32::MAX));
    count(controls) <= (count(head.len()) * MAX_CONTROL_SHARE).max(1.0)
}

fn is_strange_control(byte: u8) -> bool {
    byte.is_ascii_control() && !matches!(byte, 0x09..=0x0d | 0x1b)
}

/// The candidate whose rule matches `head` best: the highest priority, then the longest match, then
/// the earlier candidate. `None` when no rule matches (the extension decides then).
pub fn probe_content<'a, T>(head: &[u8], candidates: &'a [ContentCandidate<T>]) -> Option<&'a T> {
    let is_text =
        LazyCell::new(|| looks_like_text(head.get(..CONTENT_PROBE_BYTES).unwrap_or(head)));
    let matched_bytes = |test: &ContentTest| match test {
        ContentTest::Text => is_text.then_some(0),
        ContentTest::Magic(parts) => matched_magic(head, parts),
    };
    let matches = candidates.iter().flat_map(|candidate| {
        candidate.rules.iter().filter_map(|rule| {
            let length = matched_bytes(&rule.test)?;
            Some((Reverse((rule.priority, length)), &candidate.id))
        })
    });
    // Of equal matches `min_by_key` takes the first.
    matches.min_by_key(|(rank, _)| *rank).map(|(_, id)| id)
}

/// How many bytes the parts cover, or `None` when one does not match.
fn matched_magic(head: &[u8], parts: &[MagicBytes]) -> Option<usize> {
    parts.iter().try_fold(0, |length, part| {
        let found = head.get(part.offset..)?.starts_with(&part.bytes);
        found.then_some(length + part.bytes.len())
    })
}

/// Lower-case hex (`474000`) as bytes; the manifest schema guarantees the form, other text gives
/// `None`.
pub fn hex_bytes(hex: &str) -> Option<Vec<u8>> {
    let digit = |byte: &u8| {
        char::from(*byte)
            .to_digit(16)
            .and_then(|digit| u8::try_from(digit).ok())
    };
    let (pairs, []) = hex.as_bytes().as_chunks::<2>() else {
        return None;
    };
    pairs
        .iter()
        .map(|[high, low]| Some(digit(high)? << 4 | digit(low)?))
        .collect()
}
