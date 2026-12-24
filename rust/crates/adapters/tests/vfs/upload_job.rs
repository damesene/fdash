//! Counterpart of `packages/adapters-node/src/vfs/upload-job.test.ts`: the temporary file of a cancelled
//! upload is gone from a real disk (ADR-0029).

use std::sync::Arc;
use std::time::Duration;

use bytes::Bytes;
use fdash_adapters::system::TokioTaskSpawner;
use fdash_application::jobs::{JobCoordinator, JobCoordinatorDeps, JobCoordinatorLimits};
use fdash_application::mounts::{RootResolver, RootResolverOptions};
use fdash_application::ports::{
    ByteSource, CancelSource, JobRepository as _, JobScheduler as _, byte_source,
};
use fdash_application::testing::{FakeArchiveFactory, FixedAccessPolicy, TestCore, test_path};
use fdash_application::use_cases::{CreateUploadOutcome, UseCaseDeps, UseCases};
use fdash_domain::{
    DomainErrorCode as Code, EntryName, JobStatus, UploadConflictPolicy, UploadFileSpec, UploadRun,
    UserIdentity,
};
use futures_util::{StreamExt as _, stream};
use tokio::sync::oneshot;

use crate::folder::{TestFolder, code};

/// `first`, then the rest when `more` is told so.
fn held(first: &'static [u8], rest: &'static [u8], more: oneshot::Receiver<()>) -> ByteSource {
    let rest = async move {
        let _ = more.await;
        Ok(Bytes::from_static(rest))
    };
    let first = stream::iter([Ok(Bytes::from_static(first))]);
    first.chain(stream::once(rest)).boxed()
}

fn names(path: &str) -> Vec<EntryName> {
    let names = path.split('/').map(EntryName::parse);
    names.collect::<Result<_, _>>().unwrap()
}

fn file(path: &str, size: u64) -> UploadFileSpec {
    let path = names(path);
    UploadFileSpec { path, size }
}

#[tokio::test]
async fn writes_the_files_and_folders_and_a_cancel_mid_file_leaves_no_temporary_file() {
    let folder = TestFolder::new();
    let registry = Arc::new(folder.registry(&[("media", "root", true)]));
    let core = TestCore::new(FixedAccessPolicy::allow());
    // As in the server: a task goes on while the test waits for the disk.
    let tasks = Arc::new(TokioTaskSpawner::new(
        tokio::runtime::Handle::current(),
        core.logger.clone(),
    ));
    let coordinator = Arc::new(JobCoordinator::new(JobCoordinatorDeps {
        jobs: core.jobs.clone(),
        pool: core.workers.clone(),
        roots: registry.clone(),
        events: core.events.clone(),
        clock: core.clock.clone(),
        logger: core.logger.clone(),
        tasks: tasks.clone(),
        limits: JobCoordinatorLimits {
            max_concurrent: 4,
            max_concurrent_per_root: 2,
            fast_lane_slots: 2,
        },
        plugin_tasks: None,
    }));
    let use_cases = UseCases::new(UseCaseDeps {
        resolver: RootResolver::new(RootResolverOptions {
            registry: registry.clone(),
            factory: Arc::new(FakeArchiveFactory::new(core.clock.clone())),
            clock: core.clock.clone(),
            tasks,
            idle_grace_ms: 1_000,
        }),
        roots: registry,
        scheduler: coordinator.clone(),
        uploads: coordinator.clone(),
        ..core.deps()
    });
    let (owner, request) = (UserIdentity::owner(), CancelSource::new());
    let run = UploadRun {
        target: test_path("/media/docs"),
        folders: vec![names("tree/empty")],
        files: vec![file("tree/b.txt", 2), file("big.bin", 8)],
        conflict_policy: UploadConflictPolicy::Ask,
    };
    let created = use_cases.create_upload_job.execute(&owner, run).await;
    let CreateUploadOutcome::Started(job) = created.unwrap() else {
        panic!("a name is taken");
    };
    let send = |index, data| {
        let (send, signal) = (&use_cases.send_upload_file, request.signal());
        send.execute(&owner, &job.id, index, data, signal, None)
    };
    send(0, byte_source("AA")).await.unwrap();
    assert_eq!(folder.text("root/docs/tree/b.txt"), "AA");
    assert_eq!(folder.names("root/docs/tree"), ["b.txt", "empty"]);

    let (go_on, more) = oneshot::channel();
    let sending = send(1, held(&[1; 4], &[2; 4], more));
    let cancelled = async {
        // The bytes so far are in a temporary file next to where the file goes.
        let is_temporary = |name: &String| name.starts_with(".fdash-upload-");
        while !folder.names("root/docs").iter().any(is_temporary) {
            tokio::time::sleep(Duration::from_millis(1)).await;
        }
        coordinator.cancel(&job.id).await.unwrap();
        // The cancelled upload may have let go of its source already.
        let _ = go_on.send(());
    };
    let (result, ()) = tokio::join!(sending, cancelled);
    assert_eq!(code(result), Some(Code::Cancelled));
    assert_eq!(folder.names("root/docs"), ["a.txt", "tree"]);
    let stored = core.jobs.get(&job.id).await.unwrap();
    assert_eq!(stored.status, JobStatus::Cancelled);
    assert_eq!(stored.progress.items_done, 1);
}
