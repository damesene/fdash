//! The file a scan reads: whether it is still the one it was asked about, and its bytes.

use std::fmt::Write as _;
use std::ops::{ControlFlow, Range};
use std::sync::Arc;

use fdash_application::ports::{
    BlockingRoots, BlockingVfs, OTHER_BEGINNING, ReadOptions, SOURCE_CHANGED,
};
use fdash_contracts::{ScannedFile, TextProgress, WorkerJobTextScan, WorkerToSupervisor};
use fdash_core_api::wire::from_path_dto;
use fdash_domain::{DomainError, DomainErrorCode, Entry, EntryKind, VfsPath};
use fdash_json::to_integer;
use sha2::{Digest as _, Sha256};

use super::line_breaks::LineBreaks;
use crate::executor::Mounts;
use crate::worker_runtime::JobContext;

/// How much is read at a time: a number of whole characters in every encoding.
const READ_BYTES: usize = 1 << 20;
/// How many bytes before a place tell later whether a file only grew.
pub(super) const TAIL_BYTES: u64 = 1024;
/// At most four a second.
const PROGRESS_INTERVAL_MS: i64 = 250;

/// The file of a scan, opened again for each range that is read.
#[derive(Debug)]
pub(super) struct ScanSource<'a> {
    context: &'a JobContext,
    file: Watched<'a>,
    /// The outermost archive the file lies in.
    archive: Option<Watched<'a>>,
    buffer: Vec<u8>,
    read: u64,
    last_progress: i64,
}

/// A file and what it was when the scan was asked for.
#[derive(Debug)]
struct Watched<'a> {
    vfs: Arc<dyn BlockingVfs>,
    path: VfsPath,
    asked: &'a ScannedFile,
}

impl<'a> ScanSource<'a> {
    /// Fails when the file is another one already, or has other bytes where it was counted before it grew.
    pub(super) fn open(
        job: &'a WorkerJobTextScan,
        roots: &dyn BlockingRoots,
        mounts: &Mounts,
        context: &'a JobContext,
    ) -> Result<Self, DomainError> {
        let archive = job.archive.as_ref();
        let archive = archive.map(|archive| Watched::new(archive, roots, mounts));
        let mut source = Self {
            context,
            file: Watched::new(&job.file, roots, mounts)?,
            archive: archive.transpose()?,
            buffer: Vec::new(),
            read: 0,
            last_progress: context.clock().elapsed(),
        };
        source.check_unchanged()?;
        if let Some(tail) = &job.tail {
            let found = source.tail_before(tail.end)?;
            if tail.digest != *tail_digest(&found) {
                let message = "The file did not only grow";
                return Err(changed(message, OTHER_BEGINNING, &source.file.path));
            }
        }
        Ok(source)
    }

    /// The size the scan was asked for.
    pub(super) const fn size(&self) -> u64 {
        self.file.asked.size
    }

    /// Fails when the file was changed since the scan was asked for, other than by growing.
    pub(super) fn check_unchanged(&self) -> Result<(), DomainError> {
        self.file.check(true)?;
        let archive = self.archive.as_ref();
        archive.map_or(Ok(()), |archive| archive.check(false))
    }

    /// The last bytes before `end`, as many as a digest is made of.
    pub(super) fn tail_before(&mut self, end: u64) -> Result<Vec<u8>, DomainError> {
        let mut tail = Vec::new();
        self.each_chunk(end.saturating_sub(TAIL_BYTES)..end, false, |bytes| {
            tail.extend_from_slice(bytes);
            ControlFlow::Continue(())
        })?;
        Ok(tail)
    }

    /// Where the last line break in `range` ends. This reading is not told as progress.
    pub(super) fn last_break(
        &mut self,
        range: Range<u64>,
        breaks: LineBreaks,
    ) -> Result<Option<u64>, DomainError> {
        let mut at = range.start;
        let mut last = None;
        self.each_chunk(range, false, |bytes| {
            let end = breaks.ends(bytes).next_back();
            last = end.map(|end| at + end as u64).or(last);
            at += bytes.len() as u64;
            ControlFlow::Continue(())
        })?;
        Ok(last)
    }

    /// Reads a range from its start and hands on its bytes, a megabyte at a time, until `take` has enough.
    pub(super) fn read(
        &mut self,
        range: Range<u64>,
        take: impl FnMut(&[u8]) -> ControlFlow<()>,
    ) -> Result<(), DomainError> {
        self.each_chunk(range, true, take)
    }

    fn each_chunk(
        &mut self,
        range: Range<u64>,
        counts: bool,
        mut take: impl FnMut(&[u8]) -> ControlFlow<()>,
    ) -> Result<(), DomainError> {
        let mut left = range.end.saturating_sub(range.start);
        if left == 0 {
            return Ok(());
        }
        let options = ReadOptions::between(range.start, range.end);
        let mut data = self.file.vfs.read(&self.file.path, options)?.data;
        while left > 0 {
            let length = usize::try_from(left).unwrap_or(READ_BYTES).min(READ_BYTES);
            self.buffer.resize(length, 0);
            let mut filled = 0;
            while let Some(room) = self
                .buffer
                .get_mut(filled..)
                .filter(|room| !room.is_empty())
            {
                if self.context.signal().is_cancelled() {
                    let message = "The scan was stopped";
                    return Err(DomainError::new(DomainErrorCode::Cancelled, message));
                }
                match data.read(room)? {
                    0 => return Err(self.file.changed()),
                    read => filled += read,
                }
            }
            left -= length as u64;
            if counts {
                self.read += length as u64;
            }
            if take(&self.buffer).is_break() {
                break;
            }
            self.tell_progress();
        }
        Ok(())
    }

    fn tell_progress(&mut self) {
        let now = self.context.clock().elapsed();
        if now - self.last_progress >= PROGRESS_INTERVAL_MS {
            self.last_progress = now;
            let message = TextProgress { read: self.read };
            let message = WorkerToSupervisor::TextProgress(message);
            self.context.outbox().send(&message);
        }
    }
}

impl<'a> Watched<'a> {
    fn new(
        asked: &'a ScannedFile,
        roots: &dyn BlockingRoots,
        mounts: &Mounts,
    ) -> Result<Self, DomainError> {
        let path = from_path_dto(&asked.path)?;
        let vfs = if path.mount().is_none() {
            roots.provider(path.root_id())?
        } else {
            let mounted = mounts.get(path.root_key()).cloned();
            mounted.ok_or_else(|| {
                let message = "This scan cannot open the archive this path is in";
                DomainError::new(DomainErrorCode::Unsupported, message)
            })?
        };
        Ok(Self { vfs, path, asked })
    }

    fn check(&self, may_grow: bool) -> Result<(), DomainError> {
        let now = self.vfs.stat(&self.path)?;
        let asked = self.asked;
        let is_file = now.kind == EntryKind::File && self.has_same_identity(&now);
        let is_same =
            now.size == Some(asked.size) && Some(now.mtime_ms) == to_integer(asked.mtime_ms);
        let grew = may_grow && now.identity.is_some() && now.size > Some(asked.size);
        if is_file && (is_same || grew) {
            return Ok(());
        }
        Err(self.changed())
    }

    fn has_same_identity(&self, now: &Entry) -> bool {
        let asked = self.asked.identity.as_ref().map(|it| it.to_string_lossy());
        now.identity.as_deref() == asked.as_deref()
    }

    fn changed(&self) -> DomainError {
        let message = "The file was changed while it was read";
        changed(message, SOURCE_CHANGED, &self.path)
    }
}

fn changed(message: &str, reason: &str, path: &VfsPath) -> DomainError {
    DomainError::new(DomainErrorCode::Conflict, message)
        .with_details([("reason", reason.into()), ("path", path.to_string().into())])
}

/// Of the bytes `tail_before` answers.
pub(super) fn tail_digest(tail: &[u8]) -> String {
    let digest = Sha256::digest(tail);
    digest.iter().fold(String::new(), |mut text, byte| {
        // Writing to a string cannot fail.
        let _written = write!(text, "{byte:02x}");
        text
    })
}
