//! Counterpart of `packages/job-runtime/src/executor/same-contents.ts`.

use fdash_application::ports::{CancelSignal, ReadOptions};
use fdash_domain::{DomainError, Entry, EntryKind, FileContent, VfsPath};
use sha2::{Digest as _, Sha256};

use super::byte_readers::{Checksum, sha256};
use super::execution_state::ExecutionState;
use super::step_window::GROUP_BYTES;

/// Whether two items hold the same: files the same bytes, by checksum, links the same target. A link
/// without a known target and any other kind of item are never the same, because nothing shows it.
/// A cancelled job still compares the files of a group, a few megabytes, so that none stays in both
/// places; only a large file is left as it is, because the user would wait for its checksum.
pub(super) fn same_contents(
    state: &ExecutionState<'_>,
    one: &Entry,
    other: &Entry,
) -> Result<bool, DomainError> {
    if one.kind != other.kind {
        return Ok(false);
    }
    if one.kind == EntryKind::Symlink {
        let target = link_target(one);
        return Ok(target.is_some() && target == link_target(other));
    }
    if one.kind != EntryKind::File || one.size != other.size {
        return Ok(false);
    }
    let is_large = one.size.unwrap_or(0) > GROUP_BYTES;
    let signal = is_large.then_some(state.input.signal);
    Ok(checksum_of(state, &one.path, signal)? == checksum_of(state, &other.path, signal)?)
}

/// Whether `entry` is a file with exactly this content, a small one from the plan.
pub(super) fn has_content(
    state: &ExecutionState<'_>,
    entry: &Entry,
    content: &FileContent,
) -> Result<bool, DomainError> {
    let size = u64::try_from(content.len()).ok();
    if entry.kind != EntryKind::File || entry.size != size {
        return Ok(false);
    }
    let wanted: Checksum = Sha256::digest(content.as_bytes()).into();
    Ok(checksum_of(state, &entry.path, None)? == wanted)
}

pub(super) fn link_target(entry: &Entry) -> Option<&VfsPath> {
    entry.symlink.as_ref()?.target.as_ref()
}

fn checksum_of(
    state: &ExecutionState<'_>,
    path: &VfsPath,
    signal: Option<&CancelSignal>,
) -> Result<Checksum, DomainError> {
    let mut opened = state.provider(path)?.read(path, READ_ALL)?;
    sha256(&mut *opened.data, signal)
}

/// The whole file, read right after it is opened.
pub(super) const READ_ALL: ReadOptions = ReadOptions {
    range: None,
    now: true,
};
