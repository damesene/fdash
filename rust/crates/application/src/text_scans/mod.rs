//! Scans of text files for a viewer (ADR-0051): what is asked for, how many run at a time, and what is remembered of
//! them.

mod line_index;
mod scan_news;
#[cfg(test)]
mod tests;
mod text_indexes;

use std::ops::ControlFlow;
use std::pin::pin;
use std::sync::Arc;

use async_trait::async_trait;
use fdash_domain::{DomainError, DomainErrorCode};
use futures_util::StreamExt as _;
use futures_util::future::{Either, select};
use tokio::sync::{MutexGuard, Semaphore, SemaphorePermit};

pub use line_index::FoundLine;
use line_index::{Located, STEP_BYTES};
pub(crate) use scan_news::{NewsSender, told_in_background};
pub use scan_news::{ScanNews, ScanNewsStream};
use text_indexes::{FileLines, TextIndexes};

use crate::ports::{
    OTHER_BEGINNING, PlanPluginsLaunch, SOURCE_CHANGED, ScannedFile, TextEncoding, TextMatch,
    TextPart, TextScanEvent, TextScanRequest, TextScanTask, TextScanner, TextSearch,
};

/// How many scans run at a time in the whole core (ADR-0051, 7).
pub const MAX_SCANS: usize = 4;
/// The most memory of all line indexes.
const INDEX_BYTES: usize = 32 << 20;

/// A place in a text file. Past the end it is the last line.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TextAt {
    Byte(u64),
    /// The first line is 1.
    Line(u64),
}

/// What a search has found, part by part.
#[derive(Debug)]
pub(crate) enum FoundText {
    Matches(Vec<TextMatch>),
    Parts(Vec<TextPart>),
}

/// The file a scan is about.
#[derive(Debug, Clone)]
pub(crate) struct ScanSubject {
    pub(crate) file: ScannedFile,
    pub(crate) archive: Option<ScannedFile>,
    pub(crate) encoding: TextEncoding,
    pub(crate) plugins: Option<PlanPluginsLaunch>,
}

/// Who asked for a scan.
#[async_trait]
pub(crate) trait ScanWatch: Send + Sync {
    /// It waits until another scan has ended.
    fn waits(&self);
    /// So much of so many bytes were read.
    fn has_read(&self, read: u64, of: u64);
    /// Whether the scan may still go on, asked while it runs.
    async fn check(&self) -> Result<(), DomainError>;
}

/// Runs the scans, at most [`MAX_SCANS`] at a time in the order they were asked for, and keeps what they counted.
#[derive(Debug)]
pub(crate) struct TextScans {
    scanner: Arc<dyn TextScanner>,
    indexes: TextIndexes,
    slots: Semaphore,
}

impl TextScans {
    pub(crate) fn new(scanner: Arc<dyn TextScanner>) -> Self {
        Self::with_steps(scanner, STEP_BYTES)
    }

    fn with_steps(scanner: Arc<dyn TextScanner>, smallest_step: u64) -> Self {
        Self {
            scanner,
            indexes: TextIndexes::new(INDEX_BYTES, smallest_step),
            slots: Semaphore::new(MAX_SCANS),
        }
    }

    /// The line at a place. Counts what is not counted yet, one scan at a time for a file, and only as far as needed.
    pub(crate) async fn line(
        &self,
        subject: &ScanSubject,
        at: TextAt,
        watch: &dyn ScanWatch,
    ) -> Result<FoundLine, DomainError> {
        let archive = subject.archive.as_ref();
        let lines = self.indexes.of(&subject.file, archive, subject.encoding);
        let found = self.find(subject, &lines, at, watch).await;
        match found {
            // What was known of the smaller file is of another one.
            Err(error) if has_reason(&error, OTHER_BEGINNING) => {
                lines.forget();
                self.find(subject, &lines, at, watch).await
            }
            Err(error) if has_reason(&error, SOURCE_CHANGED) => {
                lines.forget();
                Err(error)
            }
            found => found,
        }
    }

    async fn find(
        &self,
        subject: &ScanSubject,
        lines: &FileLines,
        at: TextAt,
        watch: &dyn ScanWatch,
    ) -> Result<FoundLine, DomainError> {
        loop {
            let (line, byte) = match lines.locate(at) {
                Located::Missing(_) => {
                    self.count(subject, lines, at, watch).await?;
                    continue;
                }
                Located::Found { line, byte } => (line, byte),
                Located::AtBreak { line, within, nth } => {
                    let task = TextScanTask::Break { within, nth };
                    let (_, byte) = self.place(subject, lines, task, watch).await?;
                    (line, byte.ok_or_else(broken)?)
                }
                Located::InLine {
                    line,
                    within,
                    before,
                } => {
                    let task = TextScanTask::LineStart { within, before };
                    let (breaks, byte) = self.place(subject, lines, task, watch).await?;
                    (line + breaks, byte.unwrap_or(0))
                }
            };
            let lines = lines.lines();
            return Ok(FoundLine { line, byte, lines });
        }
    }

    /// Counts the steps that are missing for `at`, or waits for the scan that counts already.
    async fn count(
        &self,
        subject: &ScanSubject,
        lines: &FileLines,
        at: TextAt,
        watch: &dyn ScanWatch,
    ) -> Result<(), DomainError> {
        let _turn = turn_of(lines, watch).await;
        let Located::Missing(steps) = lines.locate(at) else {
            return Ok(());
        };
        let of = lines.bytes_of(&steps);
        lines.progress.send_replace((0, of));
        let mut has_counted = false;
        let task = TextScanTask::Count(steps);
        self.scan(subject, lines, task, watch, |event| match event {
            TextScanEvent::Steps(counted) => {
                has_counted = true;
                lines.record(counted);
                match lines.locate(at) {
                    Located::Missing(_) => ControlFlow::Continue(()),
                    _ => ControlFlow::Break(()),
                }
            }
            TextScanEvent::Progress(read) => {
                lines.progress.send_replace((read, of));
                watch.has_read(read, of);
                ControlFlow::Continue(())
            }
            _ => ControlFlow::Continue(()),
        })
        .await?;
        if has_counted { Ok(()) } else { Err(broken()) }
    }

    /// Hands on what a search finds, as it finds it. It counts the lines of the steps it reads whole as well.
    pub(crate) async fn search(
        &self,
        subject: &ScanSubject,
        search: &TextSearch,
        watch: &dyn ScanWatch,
        mut take: impl FnMut(FoundText) + Send,
    ) -> Result<(), DomainError> {
        let archive = subject.archive.as_ref();
        let lines = self.indexes.of(&subject.file, archive, subject.encoding);
        let of = search.within.end - search.within.start;
        let mut take = |event| {
            match event {
                TextScanEvent::Steps(counted) => lines.record(counted),
                // It also reads a little around what it searches.
                TextScanEvent::Progress(read) => watch.has_read(read.min(of), of),
                TextScanEvent::Matches(matches) => take(FoundText::Matches(matches)),
                TextScanEvent::Parts(parts) => take(FoundText::Parts(parts)),
                TextScanEvent::Place { .. } => {}
            }
            ControlFlow::Continue(())
        };
        let task = || TextScanTask::Matches(search.clone());
        let mut done = self.scan(subject, &lines, task(), watch, &mut take).await;
        if reason_is(&done, OTHER_BEGINNING) {
            // Nothing was found yet. What was known of the smaller file is of another one.
            lines.forget();
            done = self.scan(subject, &lines, task(), watch, &mut take).await;
        }
        if reason_is(&done, SOURCE_CHANGED) {
            lines.forget();
        }
        done
    }

    async fn place(
        &self,
        subject: &ScanSubject,
        lines: &FileLines,
        task: TextScanTask,
        watch: &dyn ScanWatch,
    ) -> Result<(u64, Option<u64>), DomainError> {
        let mut place = None;
        self.scan(subject, lines, task, watch, |event| {
            if let TextScanEvent::Place { breaks, byte } = event {
                place = Some((breaks, byte));
            }
            ControlFlow::Continue(())
        })
        .await?;
        place.ok_or_else(broken)
    }

    /// Runs one scan and hands on what it reports until `take` has enough, which ends the process.
    async fn scan(
        &self,
        subject: &ScanSubject,
        lines: &FileLines,
        task: TextScanTask,
        watch: &dyn ScanWatch,
        mut take: impl FnMut(TextScanEvent) -> ControlFlow<()> + Send,
    ) -> Result<(), DomainError> {
        let _slot = self.slot(watch).await?;
        let mut events = self.scanner.scan(TextScanRequest {
            file: subject.file.clone(),
            archive: subject.archive.clone(),
            encoding: subject.encoding,
            step_bytes: lines.step_bytes(),
            tail: lines.unverified_tail(),
            task,
            plugins: subject.plugins.clone(),
        });
        while let Some(event) = events.next().await {
            let event = event?;
            if matches!(event, TextScanEvent::Progress(_)) {
                watch.check().await?;
            } else {
                // It looks at the end of what was counted before anything else.
                lines.verify();
            }
            if take(event).is_break() {
                break;
            }
        }
        Ok(())
    }

    async fn slot(&self, watch: &dyn ScanWatch) -> Result<SemaphorePermit<'_>, DomainError> {
        if let Ok(slot) = self.slots.try_acquire() {
            return Ok(slot);
        }
        watch.waits();
        let slot = self.slots.acquire().await.map_err(|_| broken())?;
        watch.check().await?;
        Ok(slot)
    }
}

/// Waits for the scan that counts the lines of this file, and tells how far it is.
async fn turn_of<'lines>(
    lines: &'lines FileLines,
    watch: &dyn ScanWatch,
) -> MutexGuard<'lines, ()> {
    let mut turn = pin!(lines.counting.lock());
    let mut progress = lines.progress.subscribe();
    loop {
        let held = {
            let changed = pin!(progress.changed());
            match select(turn.as_mut(), changed).await {
                Either::Left((turn, _)) => Some(turn),
                Either::Right(_) => None,
            }
        };
        if let Some(turn) = held {
            return turn;
        }
        let (read, of) = *progress.borrow_and_update();
        watch.has_read(read, of);
    }
}

fn reason_is<T>(result: &Result<T, DomainError>, expected: &str) -> bool {
    result
        .as_ref()
        .err()
        .is_some_and(|error| has_reason(error, expected))
}

fn has_reason(error: &DomainError, expected: &str) -> bool {
    let reason = error.details.as_ref().and_then(|it| it.get("reason"));
    reason.and_then(|reason| reason.as_text()?.as_str()) == Some(expected)
}

fn broken() -> DomainError {
    let message = "The scan of the text file ended without its answer";
    DomainError::new(DomainErrorCode::ProtocolError, message)
}
