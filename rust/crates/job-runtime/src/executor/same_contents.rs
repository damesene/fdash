//! Counterpart of `packages/job-runtime/src/executor/same-contents.ts`.

use fdash_application::ports::{CancelSignal, ReadOptions};
use fdash_domain::{DomainError, DomainErrorCode, Entry, EntryKind, FileContent, VfsPath};
use sha2::{Digest as _, Sha256};

use super::byte_readers::{Checksum, sha256};
use super::execution_state::provider_of;
use super::step_window::GROUP_BYTES;
use super::types::ExecutionInput;

/// What a comparison of a source with its copy found.
#[derive(Debug, Clone, PartialEq)]
pub(super) enum Comparison {
    Same,
    Different,
    /// The copy could not be read, so nothing is known about its contents.
    Unreadable(DomainError),
}

impl Comparison {
    fn of(is_same: bool) -> Self {
        if is_same { Self::Same } else { Self::Different }
    }
}

/// Whether two items hold the same: files the same bytes, by checksum, links the same target. A link
/// without a known target and any other kind of item are never the same, because nothing shows it.
/// A cancelled job still compares the files of a group, a few megabytes, so that none stays in both
/// places; only a large file is left as it is, because the user would wait for its checksum. An
/// error is one of reading `source`, or a cancellation.
pub(super) fn compare_contents(
    input: &ExecutionInput<'_>,
    source: &Entry,
    copy: &Entry,
) -> Result<Comparison, DomainError> {
    if source.kind != copy.kind {
        return Ok(Comparison::Different);
    }
    if source.kind == EntryKind::Symlink {
        let target = link_target(source);
        let is_same = target.is_some() && target == link_target(copy);
        return Ok(Comparison::of(is_same));
    }
    if source.kind != EntryKind::File || source.size != copy.size {
        return Ok(Comparison::Different);
    }
    let is_large = source.size.unwrap_or(0) > GROUP_BYTES;
    let signal = is_large.then_some(input.signal);
    let wanted = checksum_of(input, &source.path, signal)?;
    compare_with(input, copy, &wanted, signal)
}

fn compare_with(
    input: &ExecutionInput<'_>,
    copy: &Entry,
    wanted: &Checksum,
    signal: Option<&CancelSignal>,
) -> Result<Comparison, DomainError> {
    match checksum_of(input, &copy.path, signal) {
        Ok(found) => Ok(Comparison::of(found == *wanted)),
        Err(error) if error.code == DomainErrorCode::Cancelled => Err(error),
        Err(error) => Ok(Comparison::Unreadable(error)),
    }
}

/// Whether `entry` is a file with exactly this content, a small one from the plan.
pub(super) fn has_content(
    input: &ExecutionInput<'_>,
    entry: &Entry,
    content: &FileContent,
) -> Result<bool, DomainError> {
    let size = u64::try_from(content.len()).ok();
    if entry.kind != EntryKind::File || entry.size != size {
        return Ok(false);
    }
    let wanted: Checksum = Sha256::digest(content.as_bytes()).into();
    Ok(compare_with(input, entry, &wanted, None)? == Comparison::Same)
}

pub(super) fn link_target(entry: &Entry) -> Option<&VfsPath> {
    entry.symlink.as_ref()?.target.as_ref()
}

fn checksum_of(
    input: &ExecutionInput<'_>,
    path: &VfsPath,
    signal: Option<&CancelSignal>,
) -> Result<Checksum, DomainError> {
    let mut opened = provider_of(input, path)?.read(path, READ_ALL)?;
    sha256(&mut *opened.data, signal)
}

/// The whole file, read right after it is opened.
pub(super) const READ_ALL: ReadOptions = ReadOptions {
    range: None,
    now: true,
};
