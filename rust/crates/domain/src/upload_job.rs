//! Counterpart of `packages/domain/src/upload-job.ts`.
//!
//! An upload as a job (owner decision 2026-12-21, ADR-0029): the files and folders of one user
//! action (an Upload, a drop, a share) go into one target folder as one job. The server writes the
//! bytes the browser streams; the job only describes what comes and how far it is.

use std::collections::HashSet;

use fdash_json::MAX_SAFE_INTEGER;

use crate::entry_name::EntryName;
use crate::errors::{DomainError, DomainErrorCode};
use crate::job::{Job, JobKind, JobPhase, JobProgress, JobStatus, NewJob};
use crate::job_label::{JobLabel, JobLabelItems, MAX_LABEL_NAMES};
use crate::plan_builder::ancestors_and_self;
use crate::vfs_path::VfsPath;

/// Most files and folders one upload names (the plan routes' `MAX_PLAN_SOURCES`).
pub const MAX_UPLOAD_ITEMS: usize = 50_000;

/// A file the browser will send: its path below the target (its name last) and its size.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UploadFileSpec {
    pub path: Vec<EntryName>,
    pub size: u64,
}

text_enum! {
    /// What an existing name does.
    UploadConflictPolicy {
        /// Refuses it: the client asks before the job starts and comes back with another policy.
        Ask = "ask",
        /// Replaces a file.
        Overwrite = "overwrite",
        /// Picks `name (2).ext`.
        Rename = "rename",
    }
}

/// Everything one upload job receives.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UploadRun {
    pub target: VfsPath,
    /// In the order the browser sends them; the index of a file is its place here.
    pub files: Vec<UploadFileSpec>,
    /// Folders to create below the target (empty ones too), as paths of names.
    pub folders: Vec<Vec<EntryName>>,
    pub conflict_policy: UploadConflictPolicy,
}

text_enum! {
    /// Why an upload stopped without the user cancelling it.
    UploadInterruption {
        ClientGone = "clientGone",
        ServerRestarted = "serverRestarted",
        Stalled = "stalled",
    }
}

/// The error an interrupted upload fails with; it cannot be resumed, only uploaded again.
pub fn upload_interrupted(reason: UploadInterruption) -> DomainError {
    let message = match reason {
        UploadInterruption::ClientGone => "The browser stopped sending the upload",
        UploadInterruption::ServerRestarted => "fdash restarted during the upload",
        UploadInterruption::Stalled => "No file of the upload arrived for too long",
    };
    DomainError::new(DomainErrorCode::UploadInterrupted, message)
        .with_details([("reason", reason.as_str().into())])
}

/// Every folder the upload creates, shallow ones first: the listed folders and the folders of every
/// file, each once.
pub fn upload_folders(run: &UploadRun) -> Vec<&[EntryName]> {
    let listed = run.folders.iter().map(Vec::as_slice);
    let of_files = run
        .files
        .iter()
        .filter_map(|file| file.path.split_last().map(|(_, folder)| folder));
    let mut seen = HashSet::new();
    let mut folders: Vec<_> = listed
        .chain(of_files)
        .flat_map(ancestors_and_self)
        .filter(|folder| seen.insert(*folder))
        .collect();
    folders.sort_by_key(|folder| folder.len());
    folders
}

/// An upload's label: its top-level names (a dropped folder by its name) and the target.
pub fn upload_label(run: &UploadRun) -> JobLabel {
    let paths = run.files.iter().map(|file| &file.path).chain(&run.folders);
    let mut seen = HashSet::new();
    let top: Vec<&EntryName> = paths
        .filter_map(|path| path.first())
        .filter(|name| seen.insert(*name))
        .collect();
    JobLabel::Upload {
        items: JobLabelItems {
            names: top.iter().copied().take(MAX_LABEL_NAMES).cloned().collect(),
            count: top.len(),
        },
        target: run.target.clone(),
    }
}

/// Refuses items that cannot be one upload.
fn check_items(run: &UploadRun) -> Result<(), DomainError> {
    let refused = |reason: &str| Err(DomainError::validation(reason));
    let count = run.files.len() + run.folders.len();
    if count == 0 {
        return refused("An upload needs at least one file or folder");
    }
    if count > MAX_UPLOAD_ITEMS {
        return refused(&format!(
            "An upload names at most {MAX_UPLOAD_ITEMS} files and folders"
        ));
    }
    let folders: HashSet<_> = upload_folders(run).into_iter().collect();
    let mut files = HashSet::new();
    for UploadFileSpec { path, size } in &run.files {
        if path.is_empty() {
            return refused("A file of an upload needs a name");
        }
        if i64::try_from(*size).map_or(true, |size| size > MAX_SAFE_INTEGER) {
            return refused("A file size must be a whole number of bytes");
        }
        if files.contains(path.as_slice()) {
            return refused("An upload names a file twice");
        }
        if folders.contains(path.as_slice()) {
            return refused("An upload names one path as a file and as a folder");
        }
        files.insert(path.as_slice());
    }
    if run.folders.iter().any(Vec::is_empty) {
        return refused("A folder of an upload needs a name");
    }
    Ok(())
}

/// A new queued upload job (the coordinator starts it at once): labelled with what comes
/// ([`upload_label`]), its totals known from the start, so its progress counts bytes and files.
pub fn create_upload_job(new: NewJob, run: &UploadRun) -> Result<Job, DomainError> {
    check_items(run)?;
    let sizes = run.files.iter().map(|file| file.size);
    Ok(Job {
        progress: JobProgress {
            phase: JobPhase::Working,
            bytes_total: Some(sizes.fold(0, u64::saturating_add)),
            items_total: u64::try_from(run.files.len()).ok(),
            ..JobProgress::INITIAL
        },
        ..new.create(JobKind::Upload, JobStatus::Queued, upload_label(run))
    })
}
