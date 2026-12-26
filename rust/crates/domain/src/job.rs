//! A job: what it runs, its state, its progress and the drafts that wait for Start.

use std::collections::BTreeSet;
use std::sync::Arc;

use fdash_json::{Json, WireText};

use crate::conflict::ConflictPolicy;
use crate::device_kind::DeviceKind;
use crate::entry_name::EntryName;
use crate::errors::DomainError;
use crate::ids::{JobId, PlanId, RootId, UserId};
use crate::job_label::JobLabel;
use crate::plan::Plan;
use crate::vfs_path::VfsPath;

text_enum! {
    JobKind {
        /// Runs a plan in a worker.
        Plan = "plan",
        /// A plugin task in a sandbox.
        PluginTask = "pluginTask",
        /// Files the browser streams to the server, which writes them itself (ADR-0029): it takes no
        /// worker lane.
        Upload = "upload",
        /// Packs items with a plugin operation in a worker and streams the file to the browser
        /// (ADR-0033).
        Download = "download",
    }
}

text_enum! {
    JobStatus {
        /// Not started: a clipboard copy or cut, or a plugin's plan template; no target yet.
        Draft = "draft",
        Queued = "queued",
        Running = "running",
        /// A question (for example a conflict) waits for the user.
        WaitingInput = "waitingInput",
        Cancelling = "cancelling",
        Succeeded = "succeeded",
        Failed = "failed",
        Cancelled = "cancelled",
        /// The server stopped while the job was active; it can be resumed or discarded.
        Interrupted = "interrupted",
    }
}

text_enum! {
    JobPhase {
        Scanning = "scanning",
        Working = "working",
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct JobProgress {
    pub phase: JobPhase,
    /// Set while a running job holds its slot but its worker has not started yet, because the startup
    /// cleanup still removes partial files of an earlier run (R-B1). Live only: never stored, and
    /// dropped by every status change.
    pub waiting: bool,
    pub bytes_done: u64,
    pub bytes_total: Option<u64>,
    pub items_done: u64,
    pub items_total: Option<u64>,
    pub current_item: Option<VfsPath>,
}

impl JobProgress {
    /// Nothing done yet.
    pub const INITIAL: Self = Self {
        phase: JobPhase::Scanning,
        waiting: false,
        bytes_done: 0,
        bytes_total: None,
        items_done: 0,
        items_total: None,
        current_item: None,
    };
}

text_enum! {
    /// What a paste does with the sources of a clipboard draft.
    ClipboardMode {
        Copy = "copy",
        Cut = "cut",
    }
}

/// A clipboard draft (brief 11.5): Copy or Cut stored, pasted into a folder later.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TransferDraft {
    pub mode: ClipboardMode,
    pub sources: Vec<VfsPath>,
}

/// A plugin operation of a plan template: its inputs are fixed, its outputs are names below the
/// folder chosen at Start (no names: that folder itself).
#[derive(Debug, Clone, PartialEq)]
pub struct TemplateOperation {
    pub operation_id: String,
    pub input: Json,
    pub inputs: Vec<VfsPath>,
    pub declared_outputs: Vec<Vec<EntryName>>,
}

/// A job a plugin created to wait for Start (ADR-0027, owner decision 2026-12-21): Start runs it as a
/// plan of `plugin_id`'s operations into the folder shown then (`plan_template.rs`).
#[derive(Debug, Clone, PartialEq)]
pub struct PlanTemplateDraft {
    pub title: WireText,
    pub plugin_id: String,
    /// The plugin version that created it (for the user and the log; Start validates afresh).
    pub plugin_version: String,
    pub operations: Vec<TemplateOperation>,
    pub conflict_policy: ConflictPolicy,
}

/// A job that has not started yet (status `Draft`): what it will do once started.
#[derive(Debug, Clone, PartialEq)]
pub enum JobDraft {
    Transfer(TransferDraft),
    PlanTemplate(PlanTemplateDraft),
}

/// A plugin task (M5). `input` is validated by the plugin, not by the core.
#[derive(Debug, Clone, PartialEq)]
pub struct JobTask {
    pub plugin_id: String,
    pub task_name: String,
    pub input: Json,
    /// The plugin version the task was started with (OQ-5). After a restart a task of a removed
    /// plugin cannot be resumed; one whose plugin changed version starts again from the beginning.
    pub plugin_version: String,
    /// A plugin's page started it (ADR-0045).
    pub is_quiet: bool,
    /// The kind of device it was started on: its settings hold for the task (ADR-0053).
    pub device: Option<DeviceKind>,
}

/// What a finished job produced.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct JobResult {
    /// A plan produced by a plugin task, kept in the plan store until it expires.
    pub plan_id: Option<PlanId>,
    /// A report produced by a plugin task (stored with the job).
    pub report: Option<JobReport>,
    pub items_skipped: Option<u64>,
    pub warnings: Option<Vec<WireText>>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct JobReport {
    pub title: Option<WireText>,
    pub rows: u64,
}

/// What the user chose in the preview of a plan, by the indexes of its operations.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct PlanChoices {
    /// Left out.
    pub excluded: BTreeSet<usize>,
    /// Edits that may separate a file from its other names; without it such a file stays as it is.
    pub separate_links: BTreeSet<usize>,
}

impl PlanChoices {
    /// Whether the same runs with both: what is left out separates nothing.
    pub fn is_same_as(&self, other: &Self) -> bool {
        let separated = |choices: &Self| -> BTreeSet<usize> {
            let left_out = &choices.excluded;
            choices
                .separate_links
                .difference(left_out)
                .copied()
                .collect()
        };
        self.excluded == other.excluded && separated(self) == separated(other)
    }
}

/// Background execution of a plan or plugin task. Times are milliseconds since the Unix epoch. What
/// can be large (up to 50,000 operations) is shared, so a copy with another status is cheap.
#[derive(Debug, Clone, PartialEq)]
pub struct Job {
    pub id: JobId,
    pub kind: JobKind,
    pub status: JobStatus,
    pub owner_id: UserId,
    /// What the job does, as data the client renders (`job_label.rs`).
    pub label: JobLabel,
    pub plan: Option<Arc<Plan>>,
    /// What the user chose when the plan was submitted; `plan` has it already. The same plan submitted again with
    /// other choices is refused.
    pub choices: PlanChoices,
    /// The disks that were in the drives of the plan's paths when the job was made (ADR-0044), by their
    /// numbers. A drive has the same path whatever disk is in it, and the plan is for that disk only.
    pub disks: Vec<(RootId, u64)>,
    pub draft: Option<Arc<JobDraft>>,
    pub task: Option<Arc<JobTask>>,
    pub progress: JobProgress,
    pub result: Option<JobResult>,
    pub error: Option<DomainError>,
    pub created_at: i64,
    pub started_at: Option<i64>,
    pub finished_at: Option<i64>,
    /// 1 for the first run, incremented on every resume.
    pub attempt: u64,
    /// Why an interrupted job cannot be resumed, for the user: its stored plan or task could not be
    /// migrated to this version (D1), or what it needs is gone. It can only be discarded.
    pub not_resumable: Option<String>,
    /// Set on a failed job the user retried: the id of the new job that runs its plan again
    /// (`job_retry.rs`). The failed job stays in the history; the jobs bar shows only the retry.
    pub retried_as: Option<JobId>,
    /// The finished job this one takes back (ADR-0055). Nothing creates such a job yet.
    pub undoes: Option<JobId>,
    /// Whether all its attempts recorded what an undo has to know. Not of a job that an older version made, nor of
    /// a retry of one. What could not be stored is missing all the same: the job goes on without it.
    pub keeps_marks: bool,
}

impl Job {
    /// A task of a page that ended well and left nothing to look at: it is no part of the history
    /// (ADR-0045). Only a plugin's task can be one, and a task changes no files; the job of a plan never is.
    pub fn is_spent(&self) -> bool {
        let is_quiet = self.task.as_ref().is_some_and(|task| task.is_quiet);
        let ended_well = matches!(self.status, JobStatus::Succeeded | JobStatus::Cancelled);
        let left = self.result.as_ref();
        let left = left.is_some_and(|left| left.plan_id.is_some() || left.report.is_some());
        is_quiet && ended_well && !left
    }
}

/// What every new job is made of; the rest is given by what it does.
#[derive(Debug, Clone)]
pub struct NewJob {
    pub id: JobId,
    pub owner_id: UserId,
    pub now: i64,
}

impl NewJob {
    pub(crate) fn create(self, kind: JobKind, status: JobStatus, label: JobLabel) -> Job {
        Job {
            id: self.id,
            kind,
            status,
            owner_id: self.owner_id,
            label,
            plan: None,
            choices: PlanChoices::default(),
            disks: Vec::new(),
            draft: None,
            task: None,
            progress: JobProgress::INITIAL,
            result: None,
            error: None,
            created_at: self.now,
            started_at: None,
            finished_at: None,
            attempt: 1,
            not_resumable: None,
            retried_as: None,
            undoes: None,
            keeps_marks: true,
        }
    }
}
