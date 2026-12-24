//! Cancel, stop, kill, and a disk that does not answer afterwards.

use std::sync::Arc;
use std::sync::atomic::Ordering;

use async_trait::async_trait;
use fdash_application::ports::{
    ByteSource, KillSignal, ListOptions, OpenedContent, ReadOptions, RenameOptions, VfsProvider,
    WorkerEvent, WorkerExitReason, WriteOptions,
};
use fdash_application::testing::InMemoryVfs;
use fdash_domain::{DirectoryListing, DomainError, Entry, RootCapabilities, VfsPath};

use super::harness::{PARTIAL, Setup, media};
use crate::fake_process::{advance, assert_event, seconds, settle};

#[tokio::test(start_paused = true)]
async fn a_stop_asks_first_then_kills_and_waits_for_the_exit() {
    let setup = Setup::new();
    let worker = setup.start();
    let handle = Arc::clone(&worker.started.handle);
    let stopping = tokio::spawn(async move { handle.stop().await });
    settle().await;
    assert_eq!(
        worker.process.messages(),
        [r#"{"type":"cancel","reason":"restart"}"#]
    );
    assert!(worker.process.signals.is_empty());
    assert!(!stopping.is_finished());
    advance(seconds(2)).await;
    assert_eq!(worker.process.signals.all(), [KillSignal::Kill]);
    assert!(stopping.is_finished());
    // A worker that has ended is stopped and killed at once.
    assert!(worker.started.handle.stop().await);
    worker.started.handle.kill().await;
}

#[tokio::test(start_paused = true)]
async fn a_stop_gives_up_a_worker_that_is_still_there_after_the_kill() {
    let setup = Setup::new();
    let worker = setup.start();
    worker.process.stuck.store(true, Ordering::SeqCst);
    let handle = Arc::clone(&worker.started.handle);
    let stopping = tokio::spawn(async move { handle.stop().await });
    settle().await;
    advance(seconds(2)).await;
    assert_eq!(worker.process.signals.all(), [KillSignal::Kill]);
    advance(seconds(2)).await;
    assert!(!stopping.is_finished());
    advance(seconds(1)).await;
    assert!(stopping.is_finished());
    assert!(!stopping.await.expect("it answers"));
}

#[tokio::test(start_paused = true)]
async fn a_cancel_asks_then_terminates_then_kills() {
    let setup = Setup::new();
    let mut worker = setup.start();
    worker.started.handle.cancel("user");
    settle().await;
    assert_eq!(
        worker.process.messages(),
        [r#"{"type":"cancel","reason":"user"}"#]
    );
    advance(seconds(4)).await;
    // Asking again does not give it more time.
    worker.started.handle.cancel("user");
    settle().await;
    advance(seconds(1)).await;
    assert_eq!(worker.process.signals.all(), [KillSignal::Term]);
    advance(seconds(3)).await;
    assert_eq!(
        worker.process.signals.all(),
        [KillSignal::Term, KillSignal::Kill]
    );
    assert_event!(
        worker.events().await.last(),
        WorkerEvent::Exited {
            reason: WorkerExitReason::KilledAfterCancel,
            ..
        }
    );
}

#[tokio::test(start_paused = true)]
async fn a_worker_that_never_stops_sending_is_still_ended() {
    let setup = Setup::new();
    let mut worker = setup.start();
    worker.started.handle.cancel("user");
    settle().await;
    for _ in 0..8 {
        for _ in 0..1_000 {
            worker.process.say(r#"{"type":"heartbeat","ts":1}"#);
        }
        advance(seconds(1)).await;
    }
    assert_event!(
        worker.events().await.last(),
        WorkerEvent::Exited {
            reason: WorkerExitReason::KilledAfterCancel,
            ..
        }
    );
}

/// The files in memory on a disk that never answers a removal.
#[derive(Debug)]
struct HungDisk(Arc<InMemoryVfs>);

#[async_trait]
impl VfsProvider for HungDisk {
    fn root(&self) -> &VfsPath {
        VfsProvider::root(&*self.0)
    }

    fn capabilities(&self) -> &RootCapabilities {
        VfsProvider::capabilities(&*self.0)
    }

    async fn list(&self, _: &VfsPath, _: ListOptions) -> Result<DirectoryListing, DomainError> {
        std::future::pending().await
    }

    async fn stat(&self, _: &VfsPath) -> Result<Entry, DomainError> {
        std::future::pending().await
    }

    async fn folder_lineage(&self, _: &VfsPath) -> Result<Vec<String>, DomainError> {
        std::future::pending().await
    }

    async fn read(
        &self,
        _: &VfsPath,
        _: ReadOptions,
    ) -> Result<OpenedContent<ByteSource>, DomainError> {
        std::future::pending().await
    }

    async fn free_space(&self) -> Result<Option<u64>, DomainError> {
        std::future::pending().await
    }

    async fn mkdir(&self, _: &VfsPath, _: Option<&VfsPath>) -> Result<(), DomainError> {
        std::future::pending().await
    }

    async fn write(
        &self,
        _: &VfsPath,
        _: &mut ByteSource,
        _: WriteOptions,
    ) -> Result<(), DomainError> {
        std::future::pending().await
    }

    async fn symlink(&self, _: &VfsPath, _: &VfsPath) -> Result<(), DomainError> {
        std::future::pending().await
    }

    async fn rename(&self, _: &VfsPath, _: &VfsPath, _: RenameOptions) -> Result<(), DomainError> {
        std::future::pending().await
    }

    async fn sync(&self, _: &[VfsPath]) -> Result<(), DomainError> {
        std::future::pending().await
    }

    async fn remove(&self, _: &VfsPath, _: bool) -> Result<(), DomainError> {
        std::future::pending().await
    }

    async fn dispose(&self) {}
}

#[tokio::test(start_paused = true)]
async fn the_job_ends_when_the_disk_of_a_partial_file_does_not_answer() {
    let setup = Setup::with_provider(Arc::new(HungDisk(media())));
    let mut worker = setup.start();
    let started = format!(r#"{{"type":"stepStarted","ref":"0:","partial":{PARTIAL}}}"#);
    worker.process.say(&started);
    settle().await;
    let handle = Arc::clone(&worker.started.handle);
    let killing = tokio::spawn(async move { handle.kill().await });
    settle().await;
    advance(seconds(9)).await;
    assert!(!killing.is_finished());
    advance(seconds(1)).await;
    assert!(killing.is_finished());
    let expected = ["/media/out/.fdash-partial-job-1-1"];
    assert_event!(
        worker.events().await.last(),
        WorkerEvent::Exited { left_files, .. }
            if left_files.iter().map(ToString::to_string).eq(expected)
    );
    assert_eq!(setup.logger.records.len(), 1);
}
