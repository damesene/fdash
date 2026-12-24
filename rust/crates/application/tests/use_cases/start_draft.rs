//! Counterpart of `start-draft.test.ts`.

use std::sync::Arc;

use fdash_application::ports::{Clock as _, JobScheduler as _};
use fdash_application::testing::{InMemoryVfs, TestCore, test_path};
use fdash_domain::{
    ClipboardMode, ConflictPolicy, DomainError, DomainErrorCode, Job, JobId, JobLabel, JobStatus,
    NewJob, Operation, PlanOrigin, PlanTemplateDraft, TemplateOperation, UserIdentity,
    create_template_draft_job,
};
use fdash_json::Json;

use super::download_jobs::operation;
use super::drafts::create;
use super::support::{Setup, code, detail, guest, job_id, name, root};

fn roots(core: &TestCore) -> Vec<Arc<InMemoryVfs>> {
    let media = root(core, "/media");
    media
        .seed_file("/in/backup.zip", "zip")
        .seed_file("/docs/a.txt", "a")
        .seed_dir("/out");
    let archive = root(core, "/archive").with_capabilities(|can| can.writable = false);
    archive.seed_dir("/in");
    vec![Arc::new(media), Arc::new(archive)]
}

/// With the template `t1`, which unpacks an archive with the plugin's operation `unpack`.
fn setup() -> Setup {
    let test = Setup::new(roots);
    let mut operations = test.core.plugins.operations.lock().unwrap();
    operations.push(operation("unpack", false));
    drop(operations);
    let template = PlanTemplateDraft {
        title: "Unpack backup.zip".into(),
        plugin_id: "archive-zip".to_owned(),
        plugin_version: "1.1.0".to_owned(),
        operations: vec![TemplateOperation {
            operation_id: "unpack".to_owned(),
            input: Json::Null,
            inputs: vec![test_path("/media/in/backup.zip")],
            declared_outputs: vec![vec![name("backup")]],
        }],
        conflict_policy: ConflictPolicy::Skip,
    };
    let new = NewJob {
        id: job_id("t1"),
        owner_id: test.owner.id.clone(),
        now: test.core.clock.now(),
    };
    let job = create_template_draft_job(new, template, None).unwrap();
    test.run(test.core.coordinator.create_draft(job)).unwrap();
    test
}

fn start(
    test: &Setup,
    who: &UserIdentity,
    id: &JobId,
    target: &str,
    policy: Option<ConflictPolicy>,
) -> Result<Job, DomainError> {
    let (start, target) = (&test.use_cases.start_draft, test_path(target));
    let started = start.execute(who, id, &target, policy);
    test.run(started).map(|view| view.job)
}

#[test]
fn runs_a_template_into_the_folder_given_at_start_with_its_own_conflict_policy_once() {
    let (test, id) = (setup(), job_id("t1"));
    let policy = Some(ConflictPolicy::Ask);
    let job = start(&test, &test.owner, &id, "/media/out", policy).unwrap();
    assert_eq!((&job.id, job.status), (&id, JobStatus::Running));
    let JobLabel::Plugin {
        plugin_id, title, ..
    } = &job.label
    else {
        panic!("{:?}", job.label);
    };
    assert_eq!(plugin_id, "archive-zip");
    assert_eq!(*title, *"Unpack backup.zip");
    let plan = job.plan.unwrap();
    assert_eq!(
        (plan.id.as_str(), plan.conflict_policy),
        ("t1", ConflictPolicy::Skip)
    );
    let origin = PlanOrigin::Plugin {
        plugin_id: "archive-zip".to_owned(),
    };
    assert_eq!(plan.origin, origin);
    let [Operation::Plugin(operation)] = plan.operations.as_slice() else {
        panic!("{:?}", plan.operations);
    };
    assert_eq!(operation.plugin_id, "archive-zip");
    assert_eq!(operation.operation_id, "unpack");
    assert_eq!(operation.inputs, [test_path("/media/in/backup.zip")]);
    assert_eq!(operation.declared_outputs, [test_path("/media/out/backup")]);
    assert_eq!(test.updated().last().unwrap().id, id);
    let again = start(&test, &test.owner, &id, "/media/out", None);
    assert_eq!(code(again), DomainErrorCode::InvalidTransition);
}

#[test]
fn starts_a_clipboard_draft_like_a_paste_asking_about_conflicts_unless_told_otherwise() {
    let test = setup();
    for mode in [ClipboardMode::Copy, ClipboardMode::Cut] {
        let id = create(&test, mode, &["/media/docs/a.txt"]).unwrap().id;
        let job = start(&test, &test.owner, &id, "/media/out", None).unwrap();
        assert_eq!(job.id, id);
        assert_ne!(job.status, JobStatus::Draft);
        let plan = job.plan.unwrap();
        assert_eq!(plan.id.as_str(), id.as_str());
        assert_eq!(plan.conflict_policy, ConflictPolicy::Ask);
        let expected = match plan.operations.as_slice() {
            [Operation::Copy { .. }] => ClipboardMode::Copy,
            [Operation::Move { .. }] => ClipboardMode::Cut,
            other => panic!("{other:?}"),
        };
        assert_eq!(mode, expected);
        let again = start(&test, &test.owner, &id, "/media/out", None);
        assert_eq!(code(again), DomainErrorCode::InvalidTransition);
    }
    assert_eq!(test.status(&job_id("t1")), JobStatus::Draft);
}

#[test]
fn leaves_the_template_waiting_when_start_fails_its_checks() {
    let (test, id) = (setup(), job_id("t1"));
    let read_only = start(&test, &test.owner, &id, "/archive/in", None).unwrap_err();
    assert_eq!(read_only.code, DomainErrorCode::ValidationError);
    assert!(detail(&read_only, "issues").contains("ROOT_READ_ONLY"));
    let foreign = start(&test, &guest(), &id, "/media/out", None);
    assert_eq!(code(foreign), DomainErrorCode::NotFound);
    // The registry lists the operations of enabled plugins only.
    test.core.plugins.operations.lock().unwrap().clear();
    assert!(start(&test, &test.owner, &id, "/media/out", None).is_err());
    assert_eq!(test.status(&id), JobStatus::Draft);
}

#[test]
fn a_waiting_template_expires_like_a_clipboard_draft() {
    let (test, id) = (setup(), job_id("t1"));
    test.core.clock.advance(10);
    let before = test.core.clock.now() - 5;
    let expired = test.run(test.core.coordinator.expire_drafts(before));
    assert_eq!(expired.unwrap(), 1);
    assert_eq!(code(test.stored(&id)), DomainErrorCode::NotFound);
    assert_eq!(test.removed(), [(id, test.owner.id.clone())]);
}
