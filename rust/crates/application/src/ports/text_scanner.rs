//! Port: reads text files for the counts and places a viewer asks for (ADR-0051).

use std::fmt;
use std::ops::Range;

use fdash_domain::{DomainError, VfsPath, text_enum};
use futures_util::stream::BoxStream;

use super::PlanPluginsLaunch;

text_enum! {
    /// How the bytes of a text file are read. A line ends with a line feed in each of them.
    TextEncoding {
        Utf8 = "utf-8",
        Windows1252 = "windows-1252",
        Utf16Le = "utf-16le",
        Utf16Be = "utf-16be",
    }
}

/// A file as it was when a scan was asked for; the scan fails when it is another one by its end.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ScannedFile {
    pub path: VfsPath,
    pub size: u64,
    pub mtime_ms: i64,
    /// `None` where the provider cannot tell.
    pub identity: Option<String>,
}

/// What a file has just before a place, to see later whether it only grew.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TextTail {
    pub end: u64,
    /// Of the bytes before `end`; only the scanner knows of how many and how.
    pub digest: String,
}

/// What a scan looks for.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TextScanTask {
    /// Counts the line breaks of these steps, in this order: `Steps`.
    Count(Vec<Range<u64>>),
    /// Where the `nth` line break in `within` ends, of which the first is 1: `Place`.
    Break { within: Range<u64>, nth: u64 },
    /// The line breaks that end in `within`, and where the last of them ends; when there is none, where the last
    /// one in `before` does: `Place`.
    LineStart {
        within: Range<u64>,
        before: Option<Range<u64>>,
    },
}

#[derive(Debug, Clone)]
pub struct TextScanRequest {
    /// Read up to this size, whatever was added since.
    pub file: ScannedFile,
    /// The outermost archive that `file` lies in.
    pub archive: Option<ScannedFile>,
    pub encoding: TextEncoding,
    /// The size of a step; the last one of the file may be shorter.
    pub step_bytes: u64,
    /// The scan fails with the reason [`OTHER_BEGINNING`] when the file has something else there.
    pub tail: Option<TextTail>,
    pub task: TextScanTask,
    /// The plugins that open the archives `file` lies in.
    pub plugins: Option<PlanPluginsLaunch>,
}

/// The line breaks in each step a scan read whole, from the step `first` on.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CountedSteps {
    pub first: u64,
    pub breaks: Vec<u32>,
    /// What stands at the end of the last of them.
    pub tail: TextTail,
    /// With the last step of the file: whether its last line ends without a line break.
    pub open: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TextScanEvent {
    /// How many bytes of what it has to read it has read, at most four times a second.
    Progress(u64),
    Steps(CountedSteps),
    Place {
        breaks: u64,
        byte: Option<u64>,
    },
}

/// `details.reason` of a scan of a file that has other bytes at `tail` than it had: it did not only grow.
pub const OTHER_BEGINNING: &str = "otherBeginning";
/// `details.reason` of a scan of a file that was changed meanwhile, other than by growing.
pub const SOURCE_CHANGED: &str = "sourceChanged";

/// What a scan reports, in order; after a failure it has ended.
pub type TextScanEvents = BoxStream<'static, Result<TextScanEvent, DomainError>>;

/// Runs each scan in a process of its own, with the one root it needs and read-only. It answers numbers, never text.
/// Dropping the events ends the process. A process that says nothing for too long is killed. Such
/// a scan, and one whose process ends without a result, fails with `IO_ERROR` and `details.reason` `unresponsive`
/// or `crashed`.
pub trait TextScanner: fmt::Debug + Send + Sync {
    fn scan(&self, request: TextScanRequest) -> TextScanEvents;
}
