//! The stores in memory, and who a request comes from.

use std::sync::Arc;

use fdash_application::SettingsDocument;
use fdash_application::plugins::{NewForm, PendingForms, PluginCommandContext};
use fdash_application::ports::{
    IdentityProvider, JobListFilter, JobOwner, JobRepository, PlanStore, RecordedStepPage,
    RecordedStepPageRequest, RequestMeta, UrlSigner, UserSettingsRepository,
};
use fdash_application::testing::{
    FakeClock, FakeIdentityProvider, FakeUrlSigner, InMemoryJobRepository, InMemoryPlanStore,
    InMemoryUserSettingsRepository, SequentialIds, run,
};
use fdash_domain::{
    ConflictPolicy, DomainErrorCode, FormSchema, Job, JobId, JobStatus, JobStep, JobStepStatus,
    NewJob, Plan, PlanId, PlanOrigin, RecordedOutcome, RecordedStep, StepRef, UserId, UserIdentity,
    create_plan_job,
};

use fdash_json::Record;

use super::files::code;

fn user(id: &str) -> UserId {
    UserId::parse(id).unwrap()
}

fn plan() -> Arc<Plan> {
    Arc::new(Plan {
        id: PlanId::parse("p1").unwrap(),
        title: "t".into(),
        origin: PlanOrigin::Core,
        operations: Vec::new(),
        conflict_policy: ConflictPolicy::Ask,
    })
}

fn job(id: &str, owner: &str, now: i64) -> Job {
    let new = NewJob {
        id: JobId::parse(id).unwrap(),
        owner_id: user(owner),
        now,
    };
    create_plan_job(new, plan(), None)
}

fn ids(jobs: &[Job]) -> Vec<&str> {
    jobs.iter().map(|job| job.id.as_str()).collect()
}

fn everyones() -> JobListFilter {
    JobListFilter {
        owner: JobOwner::All,
        statuses: None,
        limit: None,
    }
}

#[test]
fn a_plan_is_its_owners_and_expires_after_the_last_access() {
    let clock = Arc::new(FakeClock::new(0));
    let store = InMemoryPlanStore::new(clock.clone());
    let plan = plan();
    let get = |owner: &str| code(run(store.get(&plan.id, &user(owner))));
    run(store.put(Arc::clone(&plan), &user("alice")));
    assert_eq!(get("bob"), Some(DomainErrorCode::PlanExpired));
    for _ in 0..2 {
        clock.advance(20 * 60_000);
        assert_eq!(get("alice"), None);
    }
    let holds = |owner: &str| run(store.holds(&plan.id, &user(owner)));
    assert!(!holds("bob"));
    clock.advance(30 * 60_000);
    assert!(holds("alice"));
    // Asking was no access.
    clock.advance(1);
    assert!(!holds("alice"));
    assert_eq!(get("alice"), Some(DomainErrorCode::PlanExpired));
}

#[test]
fn jobs_are_filtered_by_owner_and_status_newest_first() {
    let jobs = InMemoryJobRepository::default();
    for job in [
        job("j1", "alice", 1),
        job("j2", "bob", 2),
        job("j3", "alice", 3),
    ] {
        run(jobs.save(&job)).unwrap();
    }
    let owned = JobListFilter {
        owner: JobOwner::User(user("alice")),
        ..everyones()
    };
    assert_eq!(ids(&run(jobs.list(owned)).unwrap()), ["j3", "j1"]);
    let running = JobListFilter {
        statuses: Some(vec![JobStatus::Running]),
        ..everyones()
    };
    assert_eq!(run(jobs.list(running)), Ok(Vec::new()));
}

#[test]
fn recorded_steps_come_page_by_page_without_the_failed_ones() {
    let step = |index: usize, status| JobStep {
        seq: 1,
        operation_index: index,
        step_ref: StepRef::new(index, &[]),
        source: None,
        target: None,
        status,
        bytes: 0,
        error_code: None,
        ending: None,
        made: None,
    };
    let recorded = |index: usize, outcome| RecordedStep {
        step_ref: StepRef::new(index, &[]),
        outcome,
    };
    let jobs = InMemoryJobRepository::default();
    let id = JobId::parse("j1").unwrap();
    let steps = [
        step(0, JobStepStatus::Done),
        step(1, JobStepStatus::Failed),
        step(2, JobStepStatus::Skipped),
        step(3, JobStepStatus::Done),
    ];
    run(jobs.save_steps(&id, &steps)).unwrap();
    let page = |after| {
        let asked = RecordedStepPageRequest {
            whole_operations: false,
            after,
            limit: 2,
        };
        run(jobs.recorded_steps(&id, asked))
    };
    let first = RecordedStepPage {
        steps: vec![
            recorded(0, RecordedOutcome::DONE),
            recorded(2, RecordedOutcome::Skipped),
        ],
        more: true,
    };
    assert_eq!(page(None), Ok(first));
    let last = RecordedStepPage {
        steps: vec![recorded(3, RecordedOutcome::DONE)],
        more: false,
    };
    assert_eq!(page(Some(StepRef::new(2, &[]))), Ok(last));
}

#[test]
fn only_old_finished_jobs_are_pruned() {
    let jobs = InMemoryJobRepository::default();
    let ended = |id: &str, at| Job {
        status: JobStatus::Succeeded,
        finished_at: Some(at),
        ..job(id, "alice", 1)
    };
    let draft = Job {
        status: JobStatus::Draft,
        ..job("j4", "alice", 1)
    };
    for job in [
        ended("j1", 10),
        ended("j2", 100),
        job("j3", "alice", 1),
        draft,
    ] {
        run(jobs.save(&job)).unwrap();
    }
    assert_eq!(run(jobs.prune(50)), Ok(1));
    let left = run(jobs.list(everyones())).unwrap();
    assert_eq!(ids(&left), ["j4", "j3", "j2"]);
}

#[test]
fn settings_refuse_a_change_of_an_outdated_revision() {
    let settings = InMemoryUserSettingsRepository::default();
    let alice = user("alice");
    assert_eq!(run(settings.get(&alice)).unwrap().revision, 0);
    let save = |theme: &str, revision| {
        let settings_of_alice = SettingsDocument {
            values: [("theme", theme.into())].into_iter().collect(),
            ..SettingsDocument::default()
        };
        run(settings.save(&alice, settings_of_alice, revision))
    };
    let dark = save("dark", 0).unwrap();
    assert_eq!(dark.revision, 1);
    assert_eq!(dark.value.values.get("theme"), Some(&"dark".into()));
    let stale = save("light", 0);
    assert_eq!(code(stale), Some(DomainErrorCode::Conflict));
    assert_eq!(run(settings.get(&alice)), Ok(dark));
}

#[test]
fn a_request_comes_from_the_user_it_names_once() {
    let provider = FakeIdentityProvider::default();
    let identify = |names: &[&str]| {
        let headers = names.iter().copied();
        let headers = headers.map(|name| ("x-test-user".to_owned(), name.to_owned()));
        let request = RequestMeta {
            headers: headers.collect(),
            remote_address: None,
        };
        run(provider.identify(&request))
    };
    assert_eq!(identify(&[]), Ok(UserIdentity::owner()));
    assert_eq!(identify(&["bob"]).unwrap().id, user("bob"));
    let denied = Some(DomainErrorCode::PermissionDenied);
    assert_eq!(code(identify(&["a", "b"])), denied);
    assert_eq!(code(identify(&["jane.doe"])), denied);
}

#[test]
fn a_signer_knows_only_its_own_tokens() {
    let signer = FakeUrlSigner::default();
    let token = signer.sign("péče");
    assert_eq!(signer.verify(&token).as_deref(), Some("péče"));
    assert_eq!(FakeUrlSigner { key: "other" }.verify(&token), None);
    assert_eq!(signer.verify(&token.to_uppercase()), None);
    assert_eq!(signer.verify("zz.test"), None);
}

#[test]
fn a_form_waits_for_its_owner_until_it_is_answered_too_old_or_one_too_many() {
    let clock = Arc::new(FakeClock::default());
    let forms = PendingForms::new(clock.clone(), Arc::new(SequentialIds::new("form")));
    let open = |owner: &str| {
        forms.open(NewForm {
            owner_id: user(owner),
            plugin_id: "acme".to_owned(),
            title: "t".into(),
            schema: FormSchema::default(),
            values: Record::default(),
            submit_command: "acme.go".to_owned(),
            context: None,
            invoked_at: PluginCommandContext::default(),
        })
    };
    let waits = |owner: &str, plugin: &str, id: &str| forms.get(&user(owner), plugin, id).is_some();
    let bobs = open("bob");
    let first = open("alice");
    assert!(waits("alice", "acme", &first.id));
    assert!(!waits("bob", "acme", &first.id));
    assert!(!waits("alice", "other", &first.id));

    let later: Vec<_> = (0..20).map(|_| open("alice")).collect();
    assert!(!waits("alice", "acme", &first.id));
    assert!(later.iter().all(|form| waits("alice", "acme", &form.id)));
    assert!(waits("bob", "acme", &bobs.id));

    forms.close(&bobs.id);
    assert!(!waits("bob", "acme", &bobs.id));
    clock.advance(30 * 60_000);
    assert!(!later.iter().any(|form| waits("alice", "acme", &form.id)));
}
