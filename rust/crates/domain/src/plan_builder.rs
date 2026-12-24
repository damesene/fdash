//! Counterpart of `packages/domain/src/plan-builder.ts`.
//!
//! Builders for the plans of core user actions. They only shape operations; checks that need no I/O
//! are done by `validate_plan`, checks that need I/O by use cases and again by the worker.

use std::collections::HashSet;

use crate::conflict::ConflictPolicy;
use crate::entry_name::EntryName;
use crate::errors::DomainError;
use crate::ids::PlanId;
use crate::operation::Operation;
use crate::plan::{Plan, PlanOrigin};
use crate::vfs_path::VfsPath;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TransferKind {
    Copy,
    Move,
}

#[derive(Debug, Clone)]
pub struct TransferPlanInput<'a> {
    pub id: PlanId,
    pub kind: TransferKind,
    pub sources: &'a [VfsPath],
    pub target_dir: &'a VfsPath,
    pub conflict_policy: ConflictPolicy,
}

pub fn build_transfer_plan(input: TransferPlanInput<'_>) -> Result<Plan, DomainError> {
    let TransferPlanInput {
        id,
        kind,
        sources,
        target_dir,
        conflict_policy,
    } = input;
    if sources.is_empty() {
        return Err(DomainError::validation("Nothing to transfer"));
    }
    let transfer = |from: &VfsPath| {
        let Some(name) = from.name() else {
            let error = DomainError::validation("A root cannot be copied or moved as an item");
            return Err(error.with_details([("path", from.to_string().into())]));
        };
        let (from, to) = (from.clone(), target_dir.child(name));
        Ok(match kind {
            TransferKind::Copy => Operation::Copy { from, to },
            TransferKind::Move => Operation::Move { from, to },
        })
    };
    let operations = sources.iter().map(transfer).collect::<Result<_, _>>()?;
    let verb = match kind {
        TransferKind::Copy => "Copy",
        TransferKind::Move => "Move",
    };
    let title = format!("{verb} {} to {target_dir}", describe_items(sources));
    Ok(core_plan(id, title, operations, conflict_policy))
}

pub fn build_create_folder_plan(id: PlanId, parent: &VfsPath, name: &EntryName) -> Plan {
    let path = parent.child(name);
    let title = format!("Create folder \"{name}\"");
    core_plan(
        id,
        title,
        vec![Operation::Mkdir { path }],
        ConflictPolicy::Ask,
    )
}

/// A tree of folders below `parent` in one plan (folders dropped from the computer, brief 11.5):
/// each folder given (as names from `parent` on) and every folder between it and `parent`, parents
/// first, each once. A folder that exists already is kept as it is when the job runs (`Mkdir` of a
/// folder is done).
pub fn build_create_folders_plan(
    id: PlanId,
    parent: &VfsPath,
    folders: &[Vec<EntryName>],
) -> Result<Plan, DomainError> {
    let mut seen = HashSet::new();
    let mut tree: Vec<&[EntryName]> = folders
        .iter()
        .flat_map(|names| ancestors_and_self(names))
        .filter(|names| seen.insert(*names))
        .collect();
    // A stable sort: parents first, otherwise in the order given.
    tree.sort_by_key(|names| names.len());
    let title = match tree.as_slice() {
        [] => return Err(DomainError::validation("No folder to create")),
        [[name]] => format!("Create folder \"{name}\""),
        _ => format!("Create {} folders in {parent}", tree.len()),
    };
    let operations = tree.into_iter().map(|names| Operation::Mkdir {
        path: parent.descendant(names),
    });
    Ok(core_plan(
        id,
        title,
        operations.collect(),
        ConflictPolicy::Ask,
    ))
}

/// `[a, b, c]` gives `[a]`, `[a, b]` and `[a, b, c]`.
pub(crate) fn ancestors_and_self(names: &[EntryName]) -> impl Iterator<Item = &[EntryName]> {
    (1..=names.len()).filter_map(|depth| names.get(..depth))
}

pub fn build_rename_plan(
    id: PlanId,
    path: &VfsPath,
    new_name: EntryName,
) -> Result<Plan, DomainError> {
    let Some(current) = path.name() else {
        return Err(DomainError::validation("A root cannot be renamed"));
    };
    if *current == new_name {
        return Err(DomainError::validation(
            "The new name equals the current name",
        ));
    }
    let title = format!("Rename \"{current}\" to \"{new_name}\"");
    let operation = Operation::Rename {
        path: path.clone(),
        new_name,
    };
    Ok(core_plan(id, title, vec![operation], ConflictPolicy::Ask))
}

pub fn build_delete_plan(id: PlanId, paths: &[VfsPath]) -> Result<Plan, DomainError> {
    if paths.is_empty() {
        return Err(DomainError::validation("Nothing to delete"));
    }
    let title = format!("Delete {}", describe_items(paths));
    let operations = paths.iter().cloned().map(|path| Operation::Delete { path });
    Ok(core_plan(
        id,
        title,
        operations.collect(),
        ConflictPolicy::Skip,
    ))
}

fn core_plan(
    id: PlanId,
    title: String,
    operations: Vec<Operation>,
    conflict_policy: ConflictPolicy,
) -> Plan {
    Plan {
        id,
        title: title.into(),
        origin: PlanOrigin::Core,
        operations,
        conflict_policy,
    }
}

fn describe_items(paths: &[VfsPath]) -> String {
    match paths {
        [path] => match path.name() {
            Some(name) => format!("\"{name}\""),
            None => format!("\"{path}\""),
        },
        _ => format!("{} items", paths.len()),
    }
}
