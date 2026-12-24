//! Counterpart of `job-label.test.ts`.

use fdash_domain::{
    ClipboardMode, ConflictPolicy, JobLabel, MAX_LABEL_NAMES, Operation, Plan, PlanOrigin,
    TransferKind, TransferPlanInput, build_create_folder_plan, build_create_folders_plan,
    build_delete_plan, build_rename_plan, build_transfer_plan, draft_label, label_items,
    plan_label,
};

use crate::support::{delete, items, mkdir, name, names, path, paths, plan_id};

#[test]
fn name_the_first_few_items_and_count_all_of_them() {
    let of = |texts: &[&str]| label_items(paths(texts).iter());
    assert_eq!(MAX_LABEL_NAMES, 2);
    assert_eq!(of(&["/m/a", "/m/b", "/m/c"]), items(&["a", "b"], 3));
    // A root has no name; it still counts.
    assert_eq!(of(&["/m", "/m/b"]), items(&["b"], 2));
}

#[test]
fn label_a_clipboard_draft_by_what_it_holds_a_cut_as_a_move_without_a_target() {
    let copied = JobLabel::Copy {
        items: items(&["a.txt"], 1),
        target: None,
    };
    let cut = JobLabel::Move {
        items: items(&["Movies"], 1),
        target: None,
    };
    assert_eq!(
        draft_label(ClipboardMode::Copy, &paths(&["/m/a.txt"])),
        copied
    );
    assert_eq!(draft_label(ClipboardMode::Cut, &paths(&["/m/Movies"])), cut);
}

#[test]
fn label_a_copy_or_move_with_its_items_and_the_target_folder() {
    let label = |kind, sources: &[&str], target: &str| {
        let plan = build_transfer_plan(TransferPlanInput {
            id: plan_id("p1"),
            kind,
            sources: &paths(sources),
            target_dir: &path(target),
            conflict_policy: ConflictPolicy::Ask,
        });
        plan_label(&plan.expect("a plan"))
    };
    let one = JobLabel::Copy {
        items: items(&["a.txt"], 1),
        target: Some(path("/work/dst")),
    };
    assert_eq!(
        label(TransferKind::Copy, &["/work/a.txt"], "/work/dst"),
        one
    );
    let many = JobLabel::Move {
        items: items(&["a", "b"], 3),
        target: Some(path("/backup")),
    };
    let sources = ["/work/a", "/work/b", "/work/c"];
    assert_eq!(label(TransferKind::Move, &sources, "/backup"), many);
}

#[test]
fn label_a_delete_a_rename_and_new_folders() {
    let id = || plan_id("p1");
    let items_a = items(&["a.txt"], 1);
    let deleted = build_delete_plan(id(), &paths(&["/m/a.txt"])).expect("a plan");
    assert_eq!(
        plan_label(&deleted),
        JobLabel::Delete {
            items: items_a.clone()
        }
    );
    let renamed = build_rename_plan(id(), &path("/m/a.txt"), name("b.txt")).expect("a plan");
    let label = JobLabel::Rename {
        items: items_a,
        new_name: name("b.txt"),
    };
    assert_eq!(plan_label(&renamed), label);
    let new_folder = |shown: &[&str], count| JobLabel::NewFolder {
        items: items(shown, count),
        target: path("/m/x"),
    };
    let folder = build_create_folder_plan(id(), &path("/m/x"), &name("new"));
    assert_eq!(plan_label(&folder), new_folder(&["new"], 1));
    let tree = [names(&["a", "b"]), names(&["c"])];
    let tree = build_create_folders_plan(id(), &path("/m/x"), &tree).expect("a plan");
    assert_eq!(plan_label(&tree), new_folder(&["a", "c"], 3));
}

#[test]
fn label_a_plugins_plan_with_its_title_a_plan_of_mixed_operations_with_its_title_as_text() {
    let label = |title: &str, origin: PlanOrigin, operations: Vec<Operation>| {
        plan_label(&Plan {
            id: plan_id("p1"),
            title: title.into(),
            origin,
            operations,
            conflict_policy: ConflictPolicy::Ask,
        })
    };
    let zip = PlanOrigin::Plugin {
        plugin_id: "archive-zip".to_owned(),
    };
    let plugin = JobLabel::Plugin {
        plugin_id: "archive-zip".to_owned(),
        command_id: None,
        title: "Unpack the archive".into(),
        items: None,
    };
    assert_eq!(
        label("Unpack the archive", zip, vec![mkdir("/m/x")]),
        plugin
    );
    let mixed = vec![mkdir("/m/x"), delete("/m/y")];
    let text = JobLabel::Text {
        text: "Tidy up".into(),
    };
    assert_eq!(label("Tidy up", PlanOrigin::Core, mixed), text);
}
