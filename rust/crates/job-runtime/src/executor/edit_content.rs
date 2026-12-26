//! The content of an edited file: whether the old one is the expected one, and the new one from its pieces.

use fdash_application::ports::{ByteRange, ByteReader, FileReplacement, ReadOptions};
use fdash_domain::{
    DomainError, DomainErrorCode, EditPiece, ExpectedFile, FileEdit, FilePart, StepIntent, VfsPath,
};
use sha2::{Digest as _, Sha256};

use super::execution_state::ExecutionState;
use super::simple_operations::new_file;

const CHUNK: usize = 1024 * 1024;

/// Whether the opened file has the size, the time and the parts the plugin saw.
pub(super) fn is_expected(
    state: &ExecutionState<'_>,
    file: &dyn FileReplacement,
    expected: &ExpectedFile,
) -> Result<bool, DomainError> {
    let now = file.original();
    if (now.size, now.mtime_ms) != (expected.size, expected.mtime_ms) {
        return Ok(false);
    }
    for part in &expected.parts {
        if !has_part(state, file, part.offset, part)? {
            return Ok(false);
        }
    }
    Ok(true)
}

/// Whether the opened file is what the edit makes: an earlier attempt was killed after it replaced the file.
/// The bytes it took over from the old one cannot be compared any more, all others are.
pub(super) fn is_result(
    state: &ExecutionState<'_>,
    file: &dyn FileReplacement,
    edit: &FileEdit,
    intent: &StepIntent,
) -> Result<bool, DomainError> {
    let now = file.original();
    let found = new_file(&edit.path, Some(now.size), now.mtime_ms);
    if now.size != edit.new_size() || !intent.source.looks_like(&found) {
        return Ok(false);
    }
    let mut content = edit.content.as_bytes();
    let mut position = 0;
    for piece in &edit.pieces {
        let length = piece.length();
        let is_there = match piece {
            EditPiece::Old { .. } => true,
            EditPiece::New { .. } => {
                let (bytes, rest) = split(content, length);
                content = rest;
                let sha256 = Sha256::digest(bytes).into();
                let part = FilePart {
                    offset: position,
                    length,
                    sha256,
                };
                has_part(state, file, position, &part)?
            }
            EditPiece::Zeros { .. } => {
                let mut is_zero = true;
                read_original(state, file, position, length, |bytes| {
                    is_zero &= bytes.iter().all(|byte| *byte == 0);
                    Ok(())
                })? && is_zero
            }
            EditPiece::File { part, .. } => has_part(state, file, position, part)?,
        };
        if !is_there {
            return Ok(false);
        }
        position = position.saturating_add(length);
    }
    Ok(true)
}

/// Writes the whole new content, piece by piece.
pub(super) fn write_pieces(
    state: &mut ExecutionState<'_>,
    file: &mut dyn FileReplacement,
    edit: &FileEdit,
) -> Result<(), DomainError> {
    let mut content = edit.content.as_bytes();
    for piece in &edit.pieces {
        match piece {
            EditPiece::Old { offset, length } => {
                copy_old(state, file, *offset, *length, &edit.path)?;
            }
            EditPiece::New { length } => {
                let (bytes, rest) = split(content, *length);
                content = rest;
                write_all(state, file, bytes)?;
            }
            EditPiece::Zeros { length } => {
                let zeros = vec![0; chunk_of(*length)];
                let mut left = *length;
                while left > 0 {
                    let (bytes, _) = zeros.split_at(chunk_of(left).min(zeros.len()));
                    add(state, file, bytes)?;
                    left = left.saturating_sub(size(bytes.len()));
                }
            }
            EditPiece::File { path, part } => copy_other(state, file, path, part)?,
        }
    }
    Ok(())
}

/// The error of a file that is not what it was when the plan was made or the job began.
pub(super) fn changed(path: &VfsPath) -> DomainError {
    let message = "The file changed since the plan was made";
    DomainError::new(DomainErrorCode::IoError, message).with_details([
        ("path", path.to_string().into()),
        ("reason", "changed".into()),
    ])
}

/// Writes bytes that are in memory, in chunks, so that a cancelled job ends soon.
pub(super) fn write_all(
    state: &mut ExecutionState<'_>,
    file: &mut dyn FileReplacement,
    bytes: &[u8],
) -> Result<(), DomainError> {
    let mut chunks = bytes.chunks(CHUNK);
    chunks.try_for_each(|chunk| add(state, file, chunk))
}

fn add(
    state: &mut ExecutionState<'_>,
    file: &mut dyn FileReplacement,
    bytes: &[u8],
) -> Result<(), DomainError> {
    state.check_cancelled()?;
    file.write(bytes)?;
    state.progress.add_bytes(size(bytes.len()));
    Ok(())
}

fn copy_old(
    state: &mut ExecutionState<'_>,
    file: &mut dyn FileReplacement,
    offset: u64,
    length: u64,
    path: &VfsPath,
) -> Result<(), DomainError> {
    let mut buffer = vec![0; chunk_of(length)];
    let (mut position, mut left) = (offset, length);
    while left > 0 {
        let (wanted, _) = buffer.split_at_mut(chunk_of(left).min(CHUNK));
        let read = file.read_original(wanted, position)?;
        if read == 0 {
            return Err(changed(path));
        }
        let (bytes, _) = wanted.split_at(read.min(wanted.len()));
        add(state, file, bytes)?;
        position = position.saturating_add(size(read));
        left = left.saturating_sub(size(read));
    }
    Ok(())
}

/// Bytes of another file, which must be those the plugin saw. A wrong one is found when all are written, but
/// before the file is replaced.
fn copy_other(
    state: &mut ExecutionState<'_>,
    file: &mut dyn FileReplacement,
    path: &VfsPath,
    part: &FilePart,
) -> Result<(), DomainError> {
    let options = ReadOptions {
        range: Some(ByteRange {
            start: part.offset,
            end: Some(part.offset.saturating_add(part.length)),
        }),
        ..ReadOptions::default()
    };
    let opened = state.provider(path)?.read(path, options);
    let mut opened = opened.map_err(|error| match error.code {
        DomainErrorCode::NotFound
        | DomainErrorCode::NotADirectory
        | DomainErrorCode::PermissionDenied
        | DomainErrorCode::ValidationError => changed(path),
        _ => error,
    })?;
    let data: &mut dyn ByteReader = &mut *opened.data;
    let mut hash = Sha256::new();
    let mut buffer = vec![0; chunk_of(part.length)];
    let mut left = part.length;
    while left > 0 {
        let (wanted, _) = buffer.split_at_mut(chunk_of(left).min(CHUNK));
        let read = data.read(wanted)?;
        if read == 0 {
            return Err(changed(path));
        }
        let (bytes, _) = wanted.split_at(read.min(wanted.len()));
        hash.update(bytes);
        add(state, file, bytes)?;
        left = left.saturating_sub(size(read));
    }
    if hash.finalize()[..] != part.sha256 {
        return Err(changed(path));
    }
    Ok(())
}

/// Whether the opened file has the bytes of `part` at `position`.
fn has_part(
    state: &ExecutionState<'_>,
    file: &dyn FileReplacement,
    position: u64,
    part: &FilePart,
) -> Result<bool, DomainError> {
    let mut hash = Sha256::new();
    let is_whole = read_original(state, file, position, part.length, |bytes| {
        hash.update(bytes);
        Ok(())
    })?;
    Ok(is_whole && hash.finalize()[..] == part.sha256)
}

/// Gives `take` the bytes from `position`; false when the file ends before all of them.
fn read_original(
    state: &ExecutionState<'_>,
    file: &dyn FileReplacement,
    position: u64,
    length: u64,
    mut take: impl FnMut(&[u8]) -> Result<(), DomainError>,
) -> Result<bool, DomainError> {
    let mut buffer = vec![0; chunk_of(length)];
    let (mut position, mut left) = (position, length);
    while left > 0 {
        state.check_cancelled()?;
        let (wanted, _) = buffer.split_at_mut(chunk_of(left).min(CHUNK));
        let read = file.read_original(wanted, position)?;
        if read == 0 {
            return Ok(false);
        }
        let (bytes, _) = wanted.split_at(read.min(wanted.len()));
        take(bytes)?;
        position = position.saturating_add(size(read));
        left = left.saturating_sub(size(read));
    }
    Ok(true)
}

/// `length`, at most a chunk.
fn chunk_of(length: u64) -> usize {
    usize::try_from(length).unwrap_or(CHUNK).min(CHUNK)
}

fn size(length: usize) -> u64 {
    u64::try_from(length).unwrap_or(u64::MAX)
}

fn split(bytes: &[u8], length: u64) -> (&[u8], &[u8]) {
    let length = usize::try_from(length).unwrap_or(usize::MAX);
    bytes.split_at(length.min(bytes.len()))
}
