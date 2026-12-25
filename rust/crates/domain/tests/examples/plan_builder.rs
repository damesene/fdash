//! The plans of the core's own actions: copy, move, new folder, rename and delete.

use fdash_domain::{
    ConflictPolicy, DomainError, Plan, PlanOrigin, TransferKind, TransferPlanInput,
    build_create_folder_plan, build_create_folders_plan, build_delete_plan, build_rename_plan,
    build_transfer_plan,
};

use crate::support::{mkdir, move_to, name, names, path, paths, plan_id, rename};

fn transfer(
    kind: TransferKind,
    sources: &[&str],
    target: &str,
    conflict_policy: ConflictPolicy,
) -> Result<Plan, DomainError> {
    build_transfer_plan(TransferPlanInput {
        id: plan_id("p1"),
        kind,
        sources: &paths(sources),
        target_dir: &path(target),
        conflict_policy,
    })
}

#[test]
fn maps_every_source_to_its_name_in_the_target_folder_with_the_chosen_operation() {
    let sources = ["/media/a.txt", "/media/dir"];
    let plan = transfer(
        TransferKind::Move,
        &sources,
        "/backup/x",
        ConflictPolicy::Rename,
    )
    .expect("a plan");
    assert_eq!(
        plan.operations,
        [
            move_to("/media/a.txt", "/backup/x/a.txt"),
            move_to("/media/dir", "/backup/x/dir"),
        ]
    );
    assert_eq!(plan.conflict_policy, ConflictPolicy::Rename);
    assert_eq!(plan.origin, PlanOrigin::Core);
    assert_eq!(plan.title, "Move 2 items to /backup/x");
}

#[test]
fn rejects_an_empty_selection_and_a_root_as_source() {
    let copy = |sources: &[&str], target| {
        transfer(TransferKind::Copy, sources, target, ConflictPolicy::Ask)
    };
    assert!(copy(&[], "/media").is_err());
    assert!(copy(&["/media"], "/backup").is_err());
}

#[test]
fn builds_a_mkdir_plan_below_the_parent() {
    let plan = build_create_folder_plan(plan_id("p1"), &path("/media/a"), &name("new"));
    assert_eq!(plan.operations, [mkdir("/media/a/new")]);
    assert!(!plan.requires_confirmation());
}

#[test]
fn creates_a_folder_tree_parents_first_each_folder_once_the_ones_between_included() {
    let build = |folders: &[&[&str]]| {
        let folders: Vec<_> = folders.iter().map(|folder| names(folder)).collect();
        build_create_folders_plan(plan_id("p1"), &path("/media/a"), &folders)
    };
    let plan = build(&[&["x", "y", "z"], &["x"], &["w"], &["x", "v"]]).expect("a plan");
    assert_eq!(
        plan.operations,
        [
            mkdir("/media/a/x"),
            mkdir("/media/a/w"),
            mkdir("/media/a/x/y"),
            mkdir("/media/a/x/v"),
            mkdir("/media/a/x/y/z"),
        ]
    );
    assert_eq!(plan.title, "Create 5 folders in /media/a");
    let one = build(&[&["x"]]).expect("a plan");
    assert_eq!(one.title, "Create folder \"x\"");
    assert!(build(&[&[]]).is_err());
}

#[test]
fn refuses_to_rename_a_root_or_to_the_same_name() {
    let build = |at, new_name| build_rename_plan(plan_id("p1"), &path(at), name(new_name));
    assert!(build("/media", "x").is_err());
    assert!(build("/media/a", "a").is_err());
    let plan = build("/media/a", "b").expect("a plan");
    assert_eq!(plan.operations, [rename("/media/a", "b")]);
}

#[test]
fn delete_plans_always_require_confirmation() {
    let plan = build_delete_plan(plan_id("p1"), &paths(&["/media/a"])).expect("a plan");
    assert!(plan.requires_confirmation());
    assert!(build_delete_plan(plan_id("p1"), &[]).is_err());
}
