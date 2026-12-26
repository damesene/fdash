//! What a job does, as data that a client words in its own language.

use fdash_json::WireText;

use crate::entry_name::EntryName;
use crate::job::ClipboardMode;
use crate::operation::Operation;
use crate::plan::{Plan, PlanOrigin};
use crate::vfs_path::VfsPath;

/// Most item names a label carries; with more items a client says how many there are.
pub const MAX_LABEL_NAMES: usize = 2;

/// The items a job works on: the names of the first few and how many there are in all.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct JobLabelItems {
    /// At most [`MAX_LABEL_NAMES`], in the order given; all of them when `count` is that small.
    pub names: Vec<EntryName>,
    pub count: usize,
}

/// What a job does, as data (owner decision 2026-12-21): the core never sends a finished sentence
/// for a job, clients render the short form ("Copy · a.txt") and the long form
/// (`Copy "a.txt" to /work/dst`) from it in their own language. Plain values only: names are entry
/// names, the target a path; the only text is a plugin's own wording and the text of a job stored
/// before labels were structured.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum JobLabel {
    /// `target` is the folder the items go to, absent while a clipboard draft waits for Start.
    Copy {
        items: JobLabelItems,
        target: Option<VfsPath>,
    },
    /// As `Copy`; also a cut clipboard draft.
    Move {
        items: JobLabelItems,
        target: Option<VfsPath>,
    },
    Delete {
        items: JobLabelItems,
    },
    /// Rename the one item in `items` to `new_name`.
    Rename {
        items: JobLabelItems,
        new_name: EntryName,
    },
    /// Create the folders `items` (the first ones of a tree) in `target`.
    NewFolder {
        items: JobLabelItems,
        target: VfsPath,
    },
    /// A plugin's job.
    Plugin {
        plugin_id: String,
        command_id: Option<String>,
        /// The plugin's wording: the title it gave its plan, task or waiting job, else its command's
        /// title from the manifest.
        title: WireText,
        /// The selection the command ran on when the title does not name it.
        items: Option<JobLabelItems>,
    },
    /// Upload `items` (the files and folders chosen or dropped, by their top-level names) into
    /// `target` (ADR-0029).
    Upload {
        items: JobLabelItems,
        target: VfsPath,
    },
    /// Download `items` (one folder, or items of one folder) as one file `file_name` (ADR-0033).
    Download {
        items: JobLabelItems,
        file_name: EntryName,
    },
    /// The text label of a job stored before labels were structured (schema 4 and older).
    Text {
        text: WireText,
    },
}

/// The items of `paths`: the names of the first few (a root has none) and the count.
pub fn label_items<'a>(paths: impl ExactSizeIterator<Item = &'a VfsPath>) -> JobLabelItems {
    let count = paths.len();
    let names = paths.filter_map(VfsPath::name);
    JobLabelItems {
        names: names.take(MAX_LABEL_NAMES).cloned().collect(),
        count,
    }
}

/// A clipboard draft's label: what it holds, no target yet.
pub fn draft_label(mode: ClipboardMode, sources: &[VfsPath]) -> JobLabel {
    let (items, target) = (label_items(sources.iter()), None);
    match mode {
        ClipboardMode::Copy => JobLabel::Copy { items, target },
        ClipboardMode::Cut => JobLabel::Move { items, target },
    }
}

/// The label of a job that runs `plan`, from what the plan does: a plugin's plan by its title, a
/// core plan by its operations (all of one kind, as the core builds them). A plan of mixed
/// operations, which the core does not build, is labelled with its title.
pub fn plan_label(plan: &Plan) -> JobLabel {
    match &plan.origin {
        PlanOrigin::Plugin { plugin_id } => JobLabel::Plugin {
            plugin_id: plugin_id.clone(),
            command_id: None,
            title: plan.title.clone(),
            items: None,
        },
        PlanOrigin::Core => core_label(&plan.operations).unwrap_or_else(|| JobLabel::Text {
            text: plan.title.clone(),
        }),
    }
}

fn core_label(operations: &[Operation]) -> Option<JobLabel> {
    let (first, others) = operations.split_first()?;
    let kind = first.operation_type();
    if others.iter().any(|other| other.operation_type() != kind) {
        return None;
    }
    let items = || {
        label_items(
            operations
                .iter()
                .filter_map(worked_on)
                .collect::<Vec<_>>()
                .into_iter(),
        )
    };
    match first {
        Operation::Copy { to, .. } => Some(JobLabel::Copy {
            items: items(),
            target: to.parent(),
        }),
        Operation::Move { to, .. } => Some(JobLabel::Move {
            items: items(),
            target: to.parent(),
        }),
        Operation::Delete { .. } => Some(JobLabel::Delete { items: items() }),
        Operation::Rename { new_name, .. } if others.is_empty() => Some(JobLabel::Rename {
            items: items(),
            new_name: new_name.clone(),
        }),
        Operation::Mkdir { path } => Some(JobLabel::NewFolder {
            items: items(),
            target: path.parent()?,
        }),
        Operation::Rename { .. }
        | Operation::WriteFile { .. }
        | Operation::EditFile(_)
        | Operation::Plugin(_) => None,
    }
}

/// The one item a core operation is about.
fn worked_on(operation: &Operation) -> Option<&VfsPath> {
    match operation {
        Operation::Copy { from: path, .. }
        | Operation::Move { from: path, .. }
        | Operation::Rename { path, .. }
        | Operation::Delete { path }
        | Operation::Mkdir { path } => Some(path),
        Operation::WriteFile { .. } | Operation::EditFile(_) | Operation::Plugin(_) => None,
    }
}
