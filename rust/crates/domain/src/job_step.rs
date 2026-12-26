//! The steps of a job (one file copied, one folder created) and their stable references.

use std::fmt;

use crate::entry_name::EntryName;
use crate::errors::DomainErrorCode;
use crate::path_text::{decode_segment, encode_segment};
use crate::step_intent::ItemMark;
use crate::vfs_path::VfsPath;

/// Stable identity of a step: operation index plus the path relative to the operation's source.
/// Resume skips steps by identity, so it stays correct when directory contents change between runs.
///
/// Format (version 1, versioned with the SQLite schema that stores it in `job_steps`):
/// `<operationIndex>:<segment>/<segment>`, each segment in canonical text form ([`encode_segment`]).
/// So the ref is Unicode for any name (bytes that are not UTF-8 are `%XX`) and unambiguous (a `/`
/// inside a name is `%2F`). Refs are ordered as the store orders them, by the bytes of their text.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct StepRef(String);

impl StepRef {
    pub fn new(operation_index: usize, relative: &[EntryName]) -> Self {
        let segments: Vec<String> = relative.iter().map(encode_segment).collect();
        Self(format!("{operation_index}:{}", segments.join("/")))
    }

    /// A ref made by [`StepRef::new`], read back from storage or a message.
    pub fn from_recorded(text: String) -> Self {
        Self(text)
    }

    /// The operation index and the relative path of a ref made by [`StepRef::new`]; `None` for any
    /// other text.
    pub fn parts(&self) -> Option<(usize, Vec<EntryName>)> {
        let (index, rest) = self.0.split_once(':')?;
        if !index.bytes().all(|byte| byte.is_ascii_digit()) {
            return None;
        }
        let segments = (!rest.is_empty()).then(|| rest.split('/'));
        let relative = segments
            .into_iter()
            .flatten()
            .map(|segment| decode_segment(segment).ok())
            .collect::<Option<_>>()?;
        Some((index.parse().ok()?, relative))
    }

    /// Whether it names a whole operation (`<index>:`), not an item in it.
    pub fn is_whole_operation(&self) -> bool {
        self.parts()
            .is_some_and(|(_, relative)| relative.is_empty())
    }

    /// Whether it names an item below the one `folder` names, in the same operation.
    pub fn is_below(&self, folder: &Self) -> bool {
        let Some(rest) = self.0.strip_prefix(folder.as_str()) else {
            return false;
        };
        // The ref of a whole operation ends with its colon.
        if folder.0.ends_with(':') {
            !rest.is_empty()
        } else {
            rest.starts_with('/')
        }
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl fmt::Display for StepRef {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(&self.0)
    }
}

text_enum! {
    JobStepStatus {
        Done = "done",
        Skipped = "skipped",
        Failed = "failed",
    }
}

text_enum! {
    /// How the item of a done step came to its target.
    StepEnding {
        /// By one rename, a folder with everything in it.
        Renamed = "renamed",
        /// Its content was copied; a move then removed the source.
        Copied = "copied",
        /// A folder: item by item, each a step of its own (its folders: `JobFolder`).
        Walked = "walked",
    }
}

/// One concrete unit of work (one file copied, one directory created), recorded as it completes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct JobStep {
    pub seq: u64,
    pub operation_index: usize,
    pub step_ref: StepRef,
    pub source: Option<VfsPath>,
    pub target: Option<VfsPath>,
    pub status: JobStepStatus,
    pub bytes: u64,
    pub error_code: Option<DomainErrorCode>,
    /// Only of a done copy, move or rename, and only when it is certain.
    pub ending: Option<StepEnding>,
    /// What the step made, looked up right after it: of a written file and of a move that copied.
    pub made: Option<ItemMark>,
}
