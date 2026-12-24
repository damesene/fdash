//! Counterpart of `packages/domain/src/download-job.ts`.
//!
//! A download as a job (owner decision 2026-12-21, ADR-0033): a folder, or several items of one
//! folder, packed by a plugin operation of the `download` role into one file that the server
//! streams to the browser. Nothing is written to disk; the job cannot be resumed.

use std::collections::HashSet;

use fdash_json::Json;

use crate::conflict::ConflictPolicy;
use crate::entry_name::EntryName;
use crate::errors::{DomainError, DomainErrorCode};
use crate::ids::PlanId;
use crate::job::{Job, JobKind, JobStatus, NewJob};
use crate::job_label::{JobLabel, label_items};
use crate::operation::{Operation, PluginOperation};
use crate::plan::{Plan, PlanOrigin};
use crate::vfs_path::VfsPath;

/// Most items one download names (the plan routes' `MAX_PLAN_SOURCES`).
pub const MAX_DOWNLOAD_ITEMS: usize = 50_000;

/// Everything one download job needs while it runs (kept in memory, never stored).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DownloadRun {
    /// The plugin and its operation with the `download` role.
    pub plugin_id: String,
    pub operation_id: String,
    /// The items packed, all in one folder.
    pub sources: Vec<VfsPath>,
    /// The file name the browser saves (`photos.zip`).
    pub file_name: EntryName,
    /// The file's MIME type, from the operation's role.
    pub mime: String,
}

text_enum! {
    /// Why a download stopped without the user cancelling it.
    DownloadInterruption {
        ServerRestarted = "serverRestarted",
        NotFetched = "notFetched",
    }
}

/// The error an interrupted download fails with; it cannot be resumed, only started again.
pub fn download_interrupted(reason: DownloadInterruption) -> DomainError {
    let message = match reason {
        DownloadInterruption::ServerRestarted => "fdash restarted during the download",
        DownloadInterruption::NotFetched => "The browser did not fetch the download",
    };
    DomainError::new(DomainErrorCode::DownloadInterrupted, message)
        .with_details([("reason", reason.as_str().into())])
}

/// The name of the downloaded file: the one item's name, or the name of the folder holding several
/// items (a mount's root: its archive's name without the extension; a configured root: its id),
/// followed by `extension` (`.zip`).
pub fn download_file_name(sources: &[VfsPath], extension: &str) -> Result<EntryName, DomainError> {
    let named = match sources {
        [] => return Err(no_items()),
        [item] => Some(item.clone()),
        [first, ..] => first.parent(),
    };
    let root_id = sources
        .first()
        .map(|item| item.root_id().as_str().as_bytes());
    let base = named
        .as_ref()
        .and_then(own_name)
        .or(root_id)
        .unwrap_or_default();
    EntryName::from_bytes(&[base, extension.as_bytes()].concat())
}

/// The name of an item, or for the root of a mount its archive's without the extension.
fn own_name(path: &VfsPath) -> Option<&[u8]> {
    path.name().map(EntryName::as_bytes).or_else(|| {
        let (stem, _) = path.mount()?.source.name()?.split_extension();
        Some(stem)
    })
}

fn no_items() -> DomainError {
    DomainError::validation("A download needs at least one item")
}

/// Refuses sources that cannot be one download.
fn check_sources(sources: &[VfsPath]) -> Result<(), DomainError> {
    let refused = |reason: &str| Err(DomainError::validation(reason));
    let Some((first, rest)) = sources.split_first() else {
        return Err(no_items());
    };
    if sources.len() > MAX_DOWNLOAD_ITEMS {
        return refused(&format!(
            "A download names at most {MAX_DOWNLOAD_ITEMS} items"
        ));
    }
    if sources.iter().any(VfsPath::is_root) {
        return refused("A root cannot be downloaded as one file");
    }
    let folder = first.parent();
    let mut seen = HashSet::from([first]);
    for path in rest {
        if path.parent() != folder {
            return refused("The items of a download must be in one folder");
        }
        if !seen.insert(path) {
            return refused("A download names an item twice");
        }
    }
    Ok(())
}

/// A download's label: the items and the file name.
pub fn download_label(run: &DownloadRun) -> JobLabel {
    JobLabel::Download {
        items: label_items(run.sources.iter()),
        file_name: run.file_name.clone(),
    }
}

/// A new queued download job: it starts only when the browser fetches it. It holds no plan: what it
/// runs ([`download_plan`]) lives with its run in memory.
pub fn create_download_job(new: NewJob, run: &DownloadRun) -> Result<Job, DomainError> {
    check_sources(&run.sources)?;
    Ok(new.create(JobKind::Download, JobStatus::Queued, download_label(run)))
}

/// What a download runs: one step of its plugin's operation with the items as inputs and no declared
/// outputs (its one output is the stream to the browser, named by the file name only). Used to find
/// the plugins it needs and the mounts it reads; never validated as a plan of files.
pub fn download_plan(id: PlanId, run: &DownloadRun) -> Plan {
    Plan {
        id,
        title: run.file_name.to_text(),
        origin: PlanOrigin::Plugin {
            plugin_id: run.plugin_id.clone(),
        },
        operations: vec![Operation::Plugin(PluginOperation {
            plugin_id: run.plugin_id.clone(),
            operation_id: run.operation_id.clone(),
            input: Json::Null,
            inputs: run.sources.clone(),
            declared_outputs: Vec::new(),
        })],
        conflict_policy: ConflictPolicy::Overwrite,
    }
}
