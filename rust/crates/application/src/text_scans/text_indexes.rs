//! The line indexes of the files last asked about.

use std::collections::VecDeque;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use tokio::sync::watch;

use super::TextAt;
use super::line_index::{LineIndex, Located};
use crate::ports::{CountedSteps, ScannedFile, TextEncoding, TextTail};

/// What an index counts as at least, with everything around it.
const LEAST_BYTES: usize = 64 << 10;

/// Line breaks are found in the same places for all encodings of one kind.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Units {
    Bytes,
    LittleEndian,
    BigEndian,
}

/// The indexes of the files last asked about, those of the others dropped above a number of bytes in all (ADR-0051, 10).
#[derive(Debug)]
pub(super) struct TextIndexes {
    max_bytes: usize,
    smallest_step: u64,
    /// The last used one is last.
    kept: Mutex<VecDeque<(Units, Arc<FileLines>)>>,
}

/// The index of one state of a file. A file that changed gets another one.
#[derive(Debug)]
pub(super) struct FileLines {
    file: ScannedFile,
    archive: Option<ScannedFile>,
    known: Mutex<Known>,
    /// Held by the one scan that counts.
    pub(super) counting: tokio::sync::Mutex<()>,
    /// How much of how many bytes that scan has read.
    pub(super) progress: watch::Sender<(u64, u64)>,
}

#[derive(Debug)]
struct Known {
    index: LineIndex,
    /// Whether the file has what the index says it has, or grew since and nobody looked yet.
    verified: bool,
}

impl TextIndexes {
    pub(super) const fn new(max_bytes: usize, smallest_step: u64) -> Self {
        let kept = Mutex::new(VecDeque::new());
        Self {
            max_bytes,
            smallest_step,
            kept,
        }
    }

    /// The index of a file as it is now (ADR-0051, 13): the one there is when the file did not change, one that keeps
    /// what was counted when it only grew, otherwise an empty one.
    pub(super) fn of(
        &self,
        file: &ScannedFile,
        archive: Option<&ScannedFile>,
        encoding: TextEncoding,
    ) -> Arc<FileLines> {
        let units = Units::of(encoding);
        let mut kept = self.kept.lock().unwrap_or_else(PoisonError::into_inner);
        let is_same =
            |(of, lines): &(Units, Arc<FileLines>)| *of == units && lines.file.path == file.path;
        let known = kept.iter().position(is_same);
        let known = known.and_then(|at| kept.remove(at)).map(|(_, lines)| lines);
        let lines = match known {
            Some(lines) if lines.is_of(file, archive) => lines,
            known => {
                let grown = known.and_then(|lines| lines.grown(file, archive));
                let verified = grown.is_none();
                let index = grown.unwrap_or_else(|| LineIndex::new(file.size, self.smallest_step));
                Arc::new(FileLines {
                    file: file.clone(),
                    archive: archive.cloned(),
                    known: Mutex::new(Known { index, verified }),
                    counting: tokio::sync::Mutex::default(),
                    progress: watch::Sender::default(),
                })
            }
        };
        kept.push_back((units, Arc::clone(&lines)));
        let mut bytes: usize = kept.iter().map(|(_, lines)| lines.bytes()).sum();
        while bytes > self.max_bytes
            && kept.len() > 1
            && let Some((_, dropped)) = kept.pop_front()
        {
            bytes -= dropped.bytes();
        }
        lines
    }
}

impl Units {
    const fn of(encoding: TextEncoding) -> Self {
        match encoding {
            TextEncoding::Utf8 | TextEncoding::Windows1252 => Self::Bytes,
            TextEncoding::Utf16Le => Self::LittleEndian,
            TextEncoding::Utf16Be => Self::BigEndian,
        }
    }
}

impl FileLines {
    pub(super) fn locate(&self, at: TextAt) -> Located {
        self.known().index.locate(at)
    }

    pub(super) fn lines(&self) -> Option<u64> {
        self.known().index.lines()
    }

    pub(super) fn step_bytes(&self) -> u64 {
        self.known().index.step_bytes()
    }

    pub(super) fn bytes_of(&self, steps: &[std::ops::Range<u64>]) -> u64 {
        self.known().index.bytes_of(steps)
    }

    /// What a scan has to see in the file before it may rely on this index.
    pub(super) fn unverified_tail(&self) -> Option<TextTail> {
        let known = self.known();
        known.index.tail().filter(|_| !known.verified).cloned()
    }

    /// A scan saw it.
    pub(super) fn verify(&self) {
        self.known().verified = true;
    }

    pub(super) fn record(&self, counted: CountedSteps) {
        self.known().index.record(counted);
    }

    /// The file did not only grow: nothing is known of it.
    pub(super) fn forget(&self) {
        let mut known = self.known();
        known.index = LineIndex::new(self.file.size, known.index.step_bytes());
        known.verified = true;
    }

    fn is_of(&self, file: &ScannedFile, archive: Option<&ScannedFile>) -> bool {
        self.file == *file && self.archive.as_ref() == archive
    }

    fn grown(&self, file: &ScannedFile, archive: Option<&ScannedFile>) -> Option<LineIndex> {
        let is_same = file.identity.is_some() && file.identity == self.file.identity;
        let grew = is_same && archive.is_none() && file.size > self.file.size;
        grew.then(|| self.known().index.grown(file.size))?
    }

    fn bytes(&self) -> usize {
        self.known().index.bytes().max(LEAST_BYTES)
    }

    fn known(&self) -> MutexGuard<'_, Known> {
        self.known.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use super::{LEAST_BYTES, TextIndexes};
    use crate::ports::{CountedSteps, ScannedFile, TextEncoding, TextTail};
    use crate::testing::test_path;

    fn file(name: &str, size: u64, identity: Option<&str>) -> ScannedFile {
        ScannedFile {
            path: test_path(&format!("/media/{name}")),
            size,
            mtime_ms: i64::try_from(size).unwrap(),
            identity: identity.map(Into::into),
        }
    }

    fn first_step() -> CountedSteps {
        CountedSteps {
            first: 0,
            breaks: vec![2],
            tail: TextTail {
                end: 4,
                digest: "4".into(),
            },
            open: None,
        }
    }

    const UTF8: TextEncoding = TextEncoding::Utf8;

    #[test]
    fn an_index_is_of_one_state_of_a_file_read_in_one_way() {
        let indexes = TextIndexes::new(1 << 20, 4);
        let log = file("a.log", 9, Some("1"));
        let lines = indexes.of(&log, None, UTF8);
        for same in [UTF8, TextEncoding::Windows1252] {
            assert!(Arc::ptr_eq(&lines, &indexes.of(&log, None, same)));
        }
        assert!(!Arc::ptr_eq(
            &lines,
            &indexes.of(&log, None, TextEncoding::Utf16Le)
        ));
        lines.record(first_step());
        let grown = indexes.of(&file("a.log", 12, Some("1")), None, UTF8);
        assert_eq!(grown.unverified_tail(), Some(first_step().tail));
        grown.verify();
        assert_eq!(grown.unverified_tail(), None);
        for other in [file("a.log", 13, Some("2")), file("a.log", 14, None)] {
            let other = indexes.of(&other, None, UTF8);
            other.record(first_step());
            assert_eq!(other.unverified_tail(), None);
        }
    }

    #[test]
    fn those_not_used_for_longest_go_first() {
        let indexes = TextIndexes::new(2 * LEAST_BYTES, 4);
        let [a, b, c] = ["a", "b", "c"].map(|name| file(name, 5, None));
        let (first, second) = (indexes.of(&a, None, UTF8), indexes.of(&b, None, UTF8));
        indexes.of(&a, None, UTF8);
        indexes.of(&c, None, UTF8);
        assert!(Arc::ptr_eq(&first, &indexes.of(&a, None, UTF8)));
        assert!(!Arc::ptr_eq(&second, &indexes.of(&b, None, UTF8)));
    }
}
