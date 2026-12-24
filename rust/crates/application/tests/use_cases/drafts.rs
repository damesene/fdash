//! Counterpart of `drafts.test.ts`; its races are in `draft_races.rs`.

use std::sync::Arc;

use fdash_application::ports::JobScheduler as _;
use fdash_application::testing::{InMemoryVfs, TestCore, test_path};
use fdash_domain::{
    ClipboardMode, ConflictPolicy, DomainError, DomainErrorCode, Job, JobDraft, JobId, JobLabel,
    JobStatus, MAX_DRAFT_SOURCES, Operation, TransferDraft, UserIdentity, VfsPath,
};
use futures_util::future::join;

use super::support::{Setup, code, detail, guest, name, root};

/// The writable root `media`, `windows` that ignores case, and the read-only `archive`.
pub(crate) fn roots(core: &TestCore) -> Vec<Arc<InMemoryVfs>> {
    let media = root(core, "/media");
    media
        .seed_file("/docs/a.txt", "a")
        .seed_file("/docs/b.txt", "b")
        .seed_dir("/one/sub")
        .seed_dir("/two");
    let windows = root(core, "/windows").with_capabilities(|can| can.case_sensitive = false);
    windows.seed_file("/A.txt", "A");
    let archive = root(core, "/archive").with_capabilities(|can| can.writable = false);
    archive.seed_file("/r.txt", "r").seed_dir("/in");
    [media, windows, archive].map(Arc::new).into()
}

fn paths(texts: &[&str]) -> Vec<VfsPath> {
    texts.iter().map(|text| test_path(text)).collect()
}

pub(crate) fn create(
    test: &Setup,
    mode: ClipboardMode,
    sources: &[&str],
) -> Result<Job, DomainError> {
    let create = &test.use_cases.create_draft;
    let created = create.execute(&test.owner, mode, paths(sources));
    test.run(created).map(|view| view.job)
}

fn add(test: &Setup, who: &UserIdentity, id: &JobId, sources: &[&str]) -> Result<Job, DomainError> {
    let added = test.use_cases.add_to_draft.execute(who, id, paths(sources));
    test.run(added).map(|view| view.job)
}

fn paste(
    test: &Setup,
    id: &JobId,
    target: &str,
    policy: ConflictPolicy,
) -> Result<Job, DomainError> {
    let (paste, target) = (&test.use_cases.paste_draft, test_path(target));
    let pasted = paste.execute(&test.owner, id, &target, policy);
    test.run(pasted).map(|view| view.job)
}

pub(crate) fn transfer_of(job: &Job) -> &TransferDraft {
    let draft = job.draft.as_deref().and_then(|draft| match draft {
        JobDraft::Transfer(draft) => Some(draft),
        JobDraft::PlanTemplate(_) => None,
    });
    draft.unwrap()
}

pub(crate) fn sources_of(job: &Job) -> Vec<String> {
    let sources = transfer_of(job).sources.iter();
    sources.map(ToString::to_string).collect()
}

const BOTH: [&str; 2] = ["/media/docs/a.txt", "/media/docs/b.txt"];
const A: [&str; 1] = ["/media/docs/a.txt"];

#[test]
fn stores_a_copy_or_cut_as_a_draft_job_and_announces_it() {
    let test = Setup::new(roots);
    let job = create(&test, ClipboardMode::Cut, &BOTH).unwrap();
    assert_eq!(
        (job.status, &job.owner_id),
        (JobStatus::Draft, &test.owner.id)
    );
    let JobLabel::Move { items, target } = &job.label else {
        panic!("{:?}", job.label);
    };
    assert_eq!(items.names, [name("a.txt"), name("b.txt")]);
    assert_eq!((items.count, target), (2, &None));
    assert_eq!(transfer_of(&job).mode, ClipboardMode::Cut);
    assert_eq!(test.status(&job.id), JobStatus::Draft);
    let updated: Vec<_> = test.updated().iter().map(|job| job.id.clone()).collect();
    assert_eq!(updated, std::slice::from_ref(&job.id));
    let drafts = Some(&[JobStatus::Draft][..]);
    let listed = test.use_cases.list_jobs.execute(&test.owner, drafts);
    let listed = test.run(listed).unwrap().into_iter();
    let listed: Vec<_> = listed.map(|view| view.job.id).collect();
    assert_eq!(listed, [job.id]);
}

#[test]
fn drops_duplicates_by_the_case_rules_of_each_root_and_refuses_roots_and_unknown_roots() {
    let test = Setup::new(roots);
    let sources = [
        "/windows/A.txt",
        "/windows/a.txt",
        "/media/docs/a.txt",
        "/media/docs/A.txt",
    ];
    let job = create(&test, ClipboardMode::Copy, &sources).unwrap();
    let kept = ["/windows/A.txt", "/media/docs/a.txt", "/media/docs/A.txt"];
    assert_eq!(sources_of(&job), kept);
    let refused = |sources: &[&str]| code(create(&test, ClipboardMode::Copy, sources));
    assert_eq!(refused(&["/media"]), DomainErrorCode::ValidationError);
    assert_eq!(refused(&["/nowhere/x"]), DomainErrorCode::NotFound);
    assert_eq!(refused(&[]), DomainErrorCode::ValidationError);
}

#[test]
fn adds_sources_to_a_draft_also_two_additions_at_once_but_not_to_that_of_someone_else() {
    let test = Setup::new(roots);
    let id = create(&test, ClipboardMode::Copy, &A).unwrap().id;
    let add_both = &test.use_cases.add_to_draft;
    let (first, second) = test.run(join(
        add_both.execute(&test.owner, &id, paths(&["/media/docs/b.txt"])),
        add_both.execute(
            &test.owner,
            &id,
            paths(&["/media/one", "/media/docs/a.txt"]),
        ),
    ));
    assert!(first.is_ok() && second.is_ok());
    let stored = test.stored(&id).unwrap();
    let all = ["/media/docs/a.txt", "/media/docs/b.txt", "/media/one"];
    assert_eq!(sources_of(&stored), all);
    let JobLabel::Copy { items, target } = &stored.label else {
        panic!("{:?}", stored.label);
    };
    assert_eq!(items.names, [name("a.txt"), name("b.txt")]);
    assert_eq!((items.count, target), (3, &None));
    let foreign = add(&test, &guest(), &id, &["/media/two"]);
    assert_eq!(code(foreign), DomainErrorCode::NotFound);
}

#[test]
fn turns_a_copy_draft_into_the_job_of_its_first_paste_and_refuses_a_second() {
    let test = Setup::new(roots);
    let id = create(&test, ClipboardMode::Copy, &BOTH).unwrap().id;
    let pasted = paste(&test, &id, "/media/one", ConflictPolicy::Rename).unwrap();
    assert_eq!((&pasted.id, pasted.status), (&id, JobStatus::Running));
    let plan = pasted.plan.unwrap();
    assert_eq!(plan.id.as_str(), id.as_str());
    assert_eq!(plan.conflict_policy, ConflictPolicy::Rename);
    let copy = |name| Operation::Copy {
        from: test_path(&format!("/media/docs/{name}")),
        to: test_path(&format!("/media/one/{name}")),
    };
    assert_eq!(plan.operations, [copy("a.txt"), copy("b.txt")]);
    let JobLabel::Copy { items, target } = pasted.label else {
        panic!("{:?}", pasted.label);
    };
    assert_eq!((items.count, target), (2, Some(test_path("/media/one"))));
    let again = paste(&test, &id, "/media/two", ConflictPolicy::Skip);
    assert_eq!(code(again), DomainErrorCode::InvalidTransition);
    assert_eq!(test.started(), std::slice::from_ref(&id));
    assert_eq!(test.stored_ids(), [id.as_str()]);
    assert_eq!(test.status(&id), JobStatus::Running);
}

#[test]
fn turns_a_cut_draft_into_the_job_of_its_first_paste_and_refuses_a_second() {
    let test = Setup::new(roots);
    let id = create(&test, ClipboardMode::Cut, &BOTH).unwrap().id;
    let pasted = paste(&test, &id, "/media/one", ConflictPolicy::Skip).unwrap();
    assert_eq!((&pasted.id, pasted.status), (&id, JobStatus::Running));
    let plan = pasted.plan.unwrap();
    let is_move = |operation: &Operation| matches!(operation, Operation::Move { .. });
    assert!(plan.operations.len() == 2 && plan.operations.iter().all(is_move));
    assert_eq!(plan.id.as_str(), id.as_str());
    assert_eq!(test.started().len(), 1);
    let again = paste(&test, &id, "/media/two", ConflictPolicy::Skip);
    assert_eq!(code(again), DomainErrorCode::InvalidTransition);
    let added = add(&test, &test.owner, &id, &["/media/one"]);
    assert_eq!(code(added), DomainErrorCode::InvalidTransition);
    assert_eq!(test.status(&id), JobStatus::Running);
}

#[test]
fn pastes_a_cut_draft_once_when_two_pastes_arrive_at_the_same_time() {
    let test = Setup::new(roots);
    let id = create(&test, ClipboardMode::Cut, &BOTH).unwrap().id;
    let (one, two) = (test_path("/media/one"), test_path("/media/two"));
    let paste = &test.use_cases.paste_draft;
    let (first, second) = test.run(join(
        paste.execute(&test.owner, &id, &one, ConflictPolicy::Skip),
        paste.execute(&test.owner, &id, &two, ConflictPolicy::Skip),
    ));
    assert_ne!(first.is_ok(), second.is_ok());
    let refused = first.err().or(second.err()).unwrap();
    assert_eq!(refused.code, DomainErrorCode::InvalidTransition);
    assert_eq!(test.started().len(), 1);
    assert_eq!(test.status(&id), JobStatus::Running);
}

#[test]
fn leaves_the_draft_as_it_was_when_a_paste_fails_its_checks() {
    let test = Setup::new(roots);
    let cut = create(&test, ClipboardMode::Cut, &A).unwrap().id;
    // The plan validator refuses the move: its target root is read-only.
    let read_only = paste(&test, &cut, "/archive/in", ConflictPolicy::Skip).unwrap_err();
    assert_eq!(read_only.code, DomainErrorCode::ValidationError);
    assert!(detail(&read_only, "issues").contains("ROOT_READ_ONLY"));
    let copy = create(&test, ClipboardMode::Copy, &A).unwrap().id;
    let no_folder = paste(&test, &copy, "/media/docs/b.txt", ConflictPolicy::Skip);
    assert_eq!(code(no_folder), DomainErrorCode::NotADirectory);
    let missing = paste(&test, &copy, "/media/none", ConflictPolicy::Skip);
    assert_eq!(code(missing), DomainErrorCode::NotFound);
    let both = (test.status(&cut), test.status(&copy));
    assert_eq!(both, (JobStatus::Draft, JobStatus::Draft));
    assert_eq!(test.started(), []);
}

#[test]
fn clears_a_draft_by_discarding_it() {
    let test = Setup::new(roots);
    let id = create(&test, ClipboardMode::Copy, &BOTH).unwrap().id;
    let discarded = test.use_cases.discard_job.execute(&test.owner, &id);
    test.run(discarded).unwrap();
    assert_eq!(test.removed(), [(id.clone(), test.owner.id.clone())]);
    let pasted = paste(&test, &id, "/media/one", ConflictPolicy::Skip);
    assert_eq!(code(pasted), DomainErrorCode::NotFound);
}

#[test]
fn refuses_a_paste_built_from_sources_that_changed_meanwhile() {
    let test = Setup::new(roots);
    let id = create(&test, ClipboardMode::Cut, &A).unwrap().id;
    add(&test, &test.owner, &id, &["/media/docs/b.txt"]).unwrap();
    let pasted = paste(&test, &id, "/media/one", ConflictPolicy::Skip).unwrap();
    let plan = pasted.plan.unwrap();
    assert_eq!(plan.operations.len(), 2);
    // The coordinator itself refuses a plan built from an older state of the draft.
    let other = create(&test, ClipboardMode::Cut, &["/media/one"]).unwrap();
    let older = JobDraft::Transfer(TransferDraft {
        mode: ClipboardMode::Cut,
        sources: Vec::new(),
    });
    let older = Job {
        draft: Some(Arc::new(older)),
        ..other.clone()
    };
    let stale = test.run(test.core.coordinator.consume_draft(&older, plan));
    assert_eq!(code(stale), DomainErrorCode::Conflict);
    assert_eq!(test.status(&other.id), JobStatus::Draft);
}

#[test]
fn refuses_a_cut_on_a_read_only_root_at_once_but_not_a_copy() {
    let test = Setup::new(roots);
    let read_only = "/archive/r.txt";
    let created = create(&test, ClipboardMode::Cut, &["/media/docs/a.txt", read_only]);
    let created = created.unwrap_err();
    assert_eq!(created.code, DomainErrorCode::RootReadOnly);
    assert_eq!(detail(&created, "path"), format!("\"{read_only}\""));
    assert_eq!(test.stored_ids().len(), 0);
    let cut = create(&test, ClipboardMode::Cut, &A).unwrap().id;
    let added = add(&test, &test.owner, &cut, &[read_only]);
    assert_eq!(code(added), DomainErrorCode::RootReadOnly);
    assert_eq!(sources_of(&test.stored(&cut).unwrap()), A);
    let copy = create(&test, ClipboardMode::Copy, &[read_only]).unwrap();
    assert_eq!(sources_of(&copy), [read_only]);
}

#[test]
fn caps_a_draft_with_what_was_added() {
    let test = Setup::new(roots);
    let many = |count: usize, prefix: &str| {
        let path = |index| test_path(&format!("/media/docs/{prefix}{index}"));
        (0..count).map(path).collect::<Vec<_>>()
    };
    let sources = many(MAX_DRAFT_SOURCES - 1, "a");
    let create = &test.use_cases.create_draft;
    let created = create.execute(&test.owner, ClipboardMode::Copy, sources);
    let id = test.run(created).unwrap().job.id;
    let add = |count| {
        let sources = many(count, "b");
        let added = test
            .use_cases
            .add_to_draft
            .execute(&test.owner, &id, sources);
        test.run(added)
    };
    let too_many = add(2).unwrap_err();
    assert_eq!(too_many.code, DomainErrorCode::ValidationError);
    assert_eq!(detail(&too_many, "limit"), MAX_DRAFT_SOURCES.to_string());
    let stored = test.stored(&id).unwrap();
    assert_eq!(transfer_of(&stored).sources.len(), MAX_DRAFT_SOURCES - 1);
    let full = add(1).unwrap().job;
    assert_eq!(transfer_of(&full).sources.len(), MAX_DRAFT_SOURCES);
}

#[test]
fn refuses_a_paste_into_the_same_folder_and_a_cut_folder_into_itself() {
    let test = Setup::new(roots);
    let refused = |id, target, message: &str| {
        let error = paste(&test, id, target, ConflictPolicy::Rename).unwrap_err();
        assert_eq!(error.code, DomainErrorCode::ValidationError);
        let issues = detail(&error, "issues");
        assert!(
            issues.contains("CYCLE") && issues.contains(message),
            "{issues}"
        );
    };
    let copy = create(&test, ClipboardMode::Copy, &A).unwrap().id;
    let there = "'/media/docs/a.txt' is already in this folder";
    refused(&copy, "/media/docs", there);
    let cut = create(&test, ClipboardMode::Cut, &["/media/one"])
        .unwrap()
        .id;
    let into_itself = "'/media/one' cannot be moved into itself";
    refused(&cut, "/media/one/sub", into_itself);
    refused(&cut, "/media", "'/media/one' is already in this folder");
    assert_eq!(test.status(&cut), JobStatus::Draft);
    assert_eq!(test.started(), []);
}
