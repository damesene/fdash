//! Counterpart of the races in `drafts.test.ts`: what happens between a use case's look at a draft and
//! its change.

use std::fmt;
use std::sync::Arc;

use async_trait::async_trait;
use fdash_application::jobs::JobCoordinator;
use fdash_application::ports::{Clock as _, DraftChange, JobRepository as _, JobScheduler};
use fdash_application::testing::{InMemoryJobRepository, test_path};
use fdash_application::{JobAnswer, JobView};
use fdash_domain::{
    ClipboardMode, ConflictPolicy, DomainError, DomainErrorCode, IntendedStep, Job, JobDraft,
    JobId, Plan, TransferDraft,
};
use futures_util::FutureExt as _;
use futures_util::future::{BoxFuture, join};

use super::drafts::{create, roots, sources_of, transfer_of};
use super::support::{Setup, code};

type Before = Box<dyn Fn(JobId) -> BoxFuture<'static, ()> + Send + Sync>;

/// The coordinator, with `before` run right before each change of a draft.
struct Interrupted {
    jobs: Arc<JobCoordinator>,
    before: Before,
}

impl fmt::Debug for Interrupted {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("Interrupted")
    }
}

#[async_trait]
impl JobScheduler for Interrupted {
    async fn submit(&self, job: Job) -> Result<Job, DomainError> {
        self.jobs.submit(job).await
    }

    async fn create_draft(&self, job: Job) -> Result<Job, DomainError> {
        self.jobs.create_draft(job).await
    }

    async fn update_draft(&self, id: &JobId, change: DraftChange<'_>) -> Result<Job, DomainError> {
        (self.before)(id.clone()).await;
        self.jobs.update_draft(id, change).await
    }

    async fn consume_draft(&self, based_on: &Job, plan: Arc<Plan>) -> Result<Job, DomainError> {
        (self.before)(based_on.id.clone()).await;
        self.jobs.consume_draft(based_on, plan).await
    }

    async fn resume(&self, id: &JobId) -> Result<Job, DomainError> {
        self.jobs.resume(id).await
    }

    async fn retry(
        &self,
        failed_id: &JobId,
        retry: Job,
        carried: &[IntendedStep],
    ) -> Result<Job, DomainError> {
        self.jobs.retry(failed_id, retry, carried).await
    }

    async fn discard(&self, id: &JobId) -> Result<(), DomainError> {
        self.jobs.discard(id).await
    }

    async fn expire_drafts(&self, created_before: i64) -> Result<usize, DomainError> {
        self.jobs.expire_drafts(created_before).await
    }

    async fn cancel(&self, id: &JobId) -> Result<(), DomainError> {
        self.jobs.cancel(id).await
    }

    async fn answer(&self, id: &JobId, answer: JobAnswer) -> Result<(), DomainError> {
        self.jobs.answer(id, answer).await
    }

    fn live(&self, id: &JobId) -> Option<JobView> {
        self.jobs.live(id)
    }
}

#[test]
fn a_change_on_its_way_never_brings_an_expired_draft_back() {
    let test = Setup::with(roots, |core, deps| {
        // Both requests have loaded and checked their draft when the expiry runs; their change
        // reaches the scheduler right after it.
        let (jobs, clock) = (Arc::clone(&core.coordinator), Arc::clone(&core.clock));
        let before = move |_| {
            let (jobs, now) = (Arc::clone(&jobs), clock.now());
            async move { assert!(jobs.expire_drafts(now - 5).await.is_ok()) }.boxed()
        };
        deps.scheduler = Arc::new(Interrupted {
            jobs: Arc::clone(&core.coordinator),
            before: Box::new(before),
        });
    });
    let copy = create(&test, ClipboardMode::Copy, &["/media/docs/a.txt"]);
    let cut = create(&test, ClipboardMode::Cut, &["/media/docs/b.txt"]);
    let (copy, cut) = (copy.unwrap().id, cut.unwrap().id);
    test.core.clock.advance(10);
    let fresh = create(&test, ClipboardMode::Copy, &["/media/one"]).unwrap();
    let two = test_path("/media/two");
    let (add, paste) = (&test.use_cases.add_to_draft, &test.use_cases.paste_draft);
    let (added, pasted) = test.run(join(
        add.execute(&test.owner, &copy, vec![two.clone()]),
        paste.execute(&test.owner, &cut, &two, ConflictPolicy::Skip),
    ));
    assert_eq!(code(added), DomainErrorCode::NotFound);
    assert_eq!(code(pasted), DomainErrorCode::NotFound);
    assert_eq!(test.stored_ids(), [fresh.id.as_str()]);
    let mut removed = test.removed();
    removed.sort_by(|a, b| a.0.as_str().cmp(b.0.as_str()));
    let owner = || test.owner.id.clone();
    assert_eq!(removed, [(copy, owner()), (cut, owner())]);
}

/// Adds two spellings of a file of the root `windows`, as if it had been case-sensitive then.
async fn add_two_spellings(store: Arc<InMemoryJobRepository>, id: JobId) {
    let current = store.get(&id).await.unwrap();
    let mut draft: TransferDraft = transfer_of(&current).clone();
    let known = draft.sources.len();
    if known > 1 {
        return;
    }
    let spellings = ["/windows/A.txt", "/windows/a.txt"].map(test_path);
    draft.sources.extend(spellings);
    let changed = Job {
        draft: Some(Arc::new(JobDraft::Transfer(draft))),
        ..current
    };
    store.save(&changed).await.unwrap();
}

#[test]
fn compares_with_the_case_rule_of_roots_another_addition_brought_in_meanwhile() {
    let test = Setup::with(roots, |core, deps| {
        // Another addition lands between this request's look at the draft and its change: it
        // brings sources on a root this request has not resolved.
        let store = Arc::clone(&core.jobs);
        let before = move |id| add_two_spellings(Arc::clone(&store), id).boxed();
        deps.scheduler = Arc::new(Interrupted {
            jobs: Arc::clone(&core.coordinator),
            before: Box::new(before),
        });
    });
    let id = create(&test, ClipboardMode::Copy, &["/media/docs/a.txt"])
        .unwrap()
        .id;
    let sources = vec![test_path("/media/docs/b.txt")];
    let added = test
        .use_cases
        .add_to_draft
        .execute(&test.owner, &id, sources);
    let added = test.run(added).unwrap().job;
    let kept = ["/media/docs/a.txt", "/windows/A.txt", "/media/docs/b.txt"];
    assert_eq!(sources_of(&added), kept);
}
