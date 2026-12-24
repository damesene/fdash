//! Counterpart of `job-factory.test.ts`. The limit of a draft is in `tests/limits.rs`.

use std::sync::Arc;

use fdash_domain::{
    ClipboardMode, ConflictPolicy, DomainErrorCode, Job, JobDraft, JobKind, JobLabel, JobStatus,
    MAX_DRAFT_SOURCES, Operation, Plan, PlanOrigin, RootKey, UserId, VfsPath, add_to_draft,
    consume_draft, create_draft_job, create_plan_job,
};

use crate::support::{
    code, copy, items, job_id, move_to, name, new_job, path, paths, plan_id, texts,
};

fn plan(id: &str, operation: Operation) -> Arc<Plan> {
    Arc::new(Plan {
        id: plan_id(id),
        title: "Move 1 item".into(),
        origin: PlanOrigin::Core,
        operations: vec![operation],
        conflict_policy: ConflictPolicy::Ask,
    })
}

fn move_plan() -> Arc<Plan> {
    plan("p1", move_to("/media/a", "/media/b/a"))
}

fn sources(job: &Job) -> Vec<String> {
    match job.draft.as_deref() {
        Some(JobDraft::Transfer(draft)) => texts(&draft.sources),
        _ => Vec::new(),
    }
}

fn sensitive(_: &RootKey) -> bool {
    true
}

fn draft(mode: ClipboardMode, sources: &[&str]) -> Job {
    create_draft_job(new_job("j", 1), mode, &paths(sources), sensitive).expect("a draft")
}

#[test]
fn creates_a_queued_plan_job_owned_by_the_caller() {
    let job = create_plan_job(new_job("j1", 10), move_plan(), None);
    assert_eq!((job.kind, job.status), (JobKind::Plan, JobStatus::Queued));
    assert_eq!(job.owner_id, UserId::owner());
    assert_eq!((job.created_at, job.attempt), (10, 1));
    let label = JobLabel::Move {
        items: items(&["a"], 1),
        target: Some(path("/media/b")),
    };
    assert_eq!(job.label, label);
}

#[test]
fn rejects_an_empty_draft() {
    let empty = create_draft_job(new_job("j", 1), ClipboardMode::Copy, &[], sensitive);
    assert_eq!(code(empty), Some(DomainErrorCode::ValidationError));
}

#[test]
fn deduplicates_draft_sources_also_when_adding() {
    let draft = draft(ClipboardMode::Copy, &["/media/a", "/media/a"]);
    assert_eq!(sources(&draft), ["/media/a"]);
    let more = add_to_draft(&draft, &paths(&["/media/a", "/media/b"]), sensitive).expect("a draft");
    assert_eq!(sources(&more), ["/media/a", "/media/b"]);
    let label = JobLabel::Copy {
        items: items(&["a", "b"], 2),
        target: None,
    };
    assert_eq!(more.label, label);
}

#[test]
fn treats_paths_differing_only_in_case_as_one_item_on_case_insensitive_roots() {
    let only_media_is_case_sensitive = |root: &RootKey| root.as_str() == "media";
    let given = paths(&["/mac/Foo", "/mac/foo", "/media/Foo", "/media/foo"]);
    let draft = create_draft_job(
        new_job("j", 1),
        ClipboardMode::Cut,
        &given,
        only_media_is_case_sensitive,
    )
    .expect("a draft");
    assert_eq!(sources(&draft), ["/mac/Foo", "/media/Foo", "/media/foo"]);
    let label = JobLabel::Move {
        items: items(&["Foo", "Foo"], 3),
        target: None,
    };
    assert_eq!(draft.label, label);
    let more = add_to_draft(&draft, &paths(&["/mac/FOO"]), only_media_is_case_sensitive);
    assert_eq!(sources(&more.expect("a draft")).len(), 3);
}

#[test]
fn a_full_draft_accepts_an_item_it_holds_already() {
    let root = VfsPath::root(crate::support::media());
    let many: Vec<_> = (0..MAX_DRAFT_SOURCES)
        .map(|index| root.child(&name(&format!("a{index}"))))
        .collect();
    let full = create_draft_job(new_job("j", 1), ClipboardMode::Copy, &many, sensitive);
    let full = full.expect("as many as allowed");
    assert!(add_to_draft(&full, &paths(&["/media/a1"]), sensitive).is_ok());
    assert!(add_to_draft(&full, &paths(&["/media/b"]), sensitive).is_err());
}

#[test]
fn keeps_a_label_it_is_given() {
    // A retry keeps the label of the job that failed.
    let label = JobLabel::Text {
        text: "Copy 2 items".into(),
    };
    let job = create_plan_job(new_job("j1", 10), move_plan(), Some(label.clone()));
    assert_eq!(job.label, label);
}

#[test]
fn only_a_draft_accepts_more_items() {
    let job = create_plan_job(new_job("j1", 10), move_plan(), None);
    let added = add_to_draft(&job, &paths(&["/media/x"]), sensitive);
    assert_eq!(code(added), Some(DomainErrorCode::InvalidTransition));
}

#[test]
fn a_copy_or_cut_draft_becomes_the_queued_job_itself_with_its_id_once() {
    type Label = fn(Option<VfsPath>) -> JobLabel;
    let moved: Label = |target| JobLabel::Move {
        items: items(&["a"], 1),
        target,
    };
    let copied: Label = |target| JobLabel::Copy {
        items: items(&["a"], 1),
        target,
    };
    for (mode, label, operation) in [
        (ClipboardMode::Cut, moved, move_to("/media/a", "/media/b/a")),
        (ClipboardMode::Copy, copied, copy("/media/a", "/media/b/a")),
    ] {
        let draft = draft(mode, &["/media/a"]);
        assert_eq!(draft.label, label(None));
        let paste = plan("j", operation);
        let queued = consume_draft(&draft, paste.clone(), 2).expect("a queued job");
        assert_eq!(queued.id, job_id("j"));
        assert_eq!((queued.status, queued.created_at), (JobStatus::Queued, 1));
        assert_eq!(queued.plan, Some(paste.clone()));
        // Pasted, its label names the target too.
        assert_eq!(queued.label, label(Some(path("/media/b"))));
        assert!(consume_draft(&queued, paste, 3).is_err());
    }
    let job = create_plan_job(new_job("q", 1), move_plan(), None);
    assert!(consume_draft(&job, move_plan(), 2).is_err());
}
