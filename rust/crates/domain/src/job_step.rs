//! Counterpart of `packages/domain/src/job-step.ts`.

use std::fmt;

use crate::entry_name::EntryName;
use crate::errors::DomainErrorCode;
use crate::path_text::encode_segment;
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
}
