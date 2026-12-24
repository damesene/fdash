//! Counterpart of the tests of `upload-jobs.test.ts` on uploads that do not come to their end.

use std::sync::Arc;

use fdash_application::jobs::{JobCoordinator, JobCoordinatorDeps, JobCoordinatorLimits};
use fdash_application::ports::{ByteSource, CancelSource, JobScheduler as _};
use fdash_application::testing::InMemoryRootRegistry;
use fdash_domain::{DomainErrorCode, JobStatus};
use futures_util::future::join;
use futures_util::{StreamExt as _, stream};
use tokio::sync::oneshot;

use super::support::{bytes, code, detail};
use super::upload_jobs::{setup, upload};

/// Bytes that come in two parts, the second when the test says so.
struct Held {
    source: ByteSource,
    /// Ends when the first part was taken.
    started: oneshot::Receiver<()>,
    release: oneshot::Sender<()>,
}

fn held(first: &'static str, rest: &'static str) -> Held {
    let (start, started) = oneshot::channel();
    let (release, released) = oneshot::channel();
    let later = stream::once(async move {
        start.send(()).unwrap();
        released.await.unwrap();
        Ok(rest.into())
    });
    let source = bytes(&[first]).chain(later).boxed();
    Held {
        source,
        started,
        release,
    }
}

#[test]
fn cancelled_in_a_file_it_removes_the_temporary_file_and_refuses_later_ones() {
    let uploads = setup(None);
    let (test, request) = (&uploads.test, CancelSource::new());
    let job = uploads.start(upload(&[("big.bin", 10), ("next.bin", 1)], &[]));
    let held = held("12345", "67890");
    let sending = uploads.send(&job.id, 0, held.source, &request);
    let cancelling = async {
        held.started.await.unwrap();
        test.core.coordinator.cancel(&job.id).await.unwrap();
        // The write may have stopped already and dropped the source.
        let _ = held.release.send(());
    };
    let (sent, ()) = test.run(join(sending, cancelling));
    assert_eq!(code(sent), DomainErrorCode::Cancelled);
    let statuses: Vec<_> = test.updated().iter().map(|job| job.status).collect();
    let expected = [
        JobStatus::Running,
        JobStatus::Cancelling,
        JobStatus::Cancelled,
    ];
    assert_eq!(statuses, expected);
    assert_eq!(test.status(&job.id), JobStatus::Cancelled);
    assert_eq!(uploads.names("/media/up"), ["a.txt", "photos"]);
    let later = uploads.send_now(&job.id, 1, "x");
    assert_eq!(code(later), DomainErrorCode::InvalidTransition);
}

#[test]
fn cancelled_between_files_it_ends_at_once() {
    let uploads = setup(None);
    let job = uploads.start(upload(&[("1", 1), ("2", 1)], &[]));
    uploads.send_now(&job.id, 0, "1").unwrap();
    let test = &uploads.test;
    test.run(test.core.coordinator.cancel(&job.id)).unwrap();
    let stored = test.stored(&job.id).unwrap();
    assert_eq!(
        (stored.status, stored.progress.items_done),
        (JobStatus::Cancelled, 1)
    );
}

#[test]
fn fails_with_a_clear_reason_when_the_browser_goes_away_in_a_file() {
    let uploads = setup(None);
    let (test, request) = (&uploads.test, CancelSource::new());
    let job = uploads.start(upload(&[("cut.bin", 10)], &[]));
    let held = held("12345", "67890");
    let sending = uploads.send(&job.id, 0, held.source, &request);
    let leaving = async {
        held.started.await.unwrap();
        request.cancel();
        let _ = held.release.send(());
    };
    let (sent, ()) = test.run(join(sending, leaving));
    assert!(sent.is_err());
    let stored = test.stored(&job.id).unwrap();
    assert_eq!(stored.status, JobStatus::Failed);
    let error = stored.error.unwrap();
    assert_eq!(error.code, DomainErrorCode::UploadInterrupted);
    assert_eq!(detail(&error, "reason"), r#""clientGone""#);
    assert_eq!(uploads.names("/media/up"), ["a.txt", "photos"]);
}

#[test]
fn fails_a_running_upload_when_the_server_starts_again() {
    let uploads = setup(None);
    let job = uploads.start(upload(&[("x", 1)], &[]));
    let core = &uploads.test.core;
    let restarted = JobCoordinator::new(JobCoordinatorDeps {
        jobs: core.jobs.clone(),
        pool: core.workers.clone(),
        roots: Arc::new(InMemoryRootRegistry::default()),
        events: core.events.clone(),
        clock: core.clock.clone(),
        logger: core.logger.clone(),
        tasks: Arc::new(core.tasks.clone()),
        limits: JobCoordinatorLimits {
            max_concurrent: 4,
            max_concurrent_per_root: 2,
            fast_lane_slots: 2,
        },
        plugin_tasks: None,
    });
    core.run(restarted.start()).unwrap();
    let stored = uploads.test.stored(&job.id).unwrap();
    assert_eq!(stored.status, JobStatus::Failed);
    let error = stored.error.unwrap();
    assert_eq!(error.code, DomainErrorCode::UploadInterrupted);
    assert_eq!(detail(&error, "reason"), r#""serverRestarted""#);
}
