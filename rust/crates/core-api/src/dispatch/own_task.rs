//! Runs a change in a task of its own. The future of a request is dropped when its browser goes away, and a
//! panic would end its connection; the change must run to its end and be answered all the same.

use std::any::Any;
use std::panic::AssertUnwindSafe;

use fdash_application::ports::{Logger, TaskSpawner};
use fdash_domain::{DomainError, DomainErrorCode};
use futures_util::FutureExt as _;
use tokio::sync::oneshot;

fn internal() -> DomainError {
    DomainError::new(DomainErrorCode::IoError, "Internal server error")
}

/// The outcome of `work`; a panic is logged and answered as `IO_ERROR`.
pub(crate) async fn guarded<T>(
    logger: &(dyn Logger + 'static),
    work: impl Future<Output = Result<T, DomainError>>,
) -> Result<T, DomainError> {
    let ended = AssertUnwindSafe(work).catch_unwind().await;
    ended.unwrap_or_else(|panic| {
        let fields = [("error", panic_text(panic.as_ref()).into())];
        logger.error("Unhandled error in a request handler", fields);
        Err(internal())
    })
}

/// Runs `work` to its end, also when whoever waits for it goes away: a change must not stop halfway.
pub(crate) async fn in_own_task<T: Send + 'static>(
    tasks: &dyn TaskSpawner,
    work: impl Future<Output = Result<T, DomainError>> + Send + 'static,
) -> Result<T, DomainError> {
    let (sender, receiver) = oneshot::channel();
    let task = async move {
        // Nobody waits any more when this fails.
        drop(sender.send(work.await));
    };
    tasks.spawn(task.boxed());
    receiver.await.unwrap_or_else(|_| Err(internal()))
}

fn panic_text(panic: &(dyn Any + Send)) -> &str {
    let text = panic.downcast_ref::<&str>().copied();
    text.or_else(|| panic.downcast_ref::<String>().map(String::as_str))
        .unwrap_or("unknown panic")
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;
    use std::sync::atomic::{AtomicBool, Ordering};

    use fdash_application::testing::{RecordingLogger, TestTasks};
    use fdash_domain::DomainErrorCode;
    use futures_util::FutureExt as _;

    use super::{guarded, in_own_task};

    #[test]
    fn a_change_ends_although_its_browser_went_away() {
        let tasks = TestTasks::default();
        let done = Arc::new(AtomicBool::new(false));
        let change = Arc::clone(&done);
        let request = in_own_task(&tasks, async move {
            change.store(true, Ordering::SeqCst);
            Ok(())
        });
        assert_eq!(request.now_or_never(), None);
        assert!(!done.load(Ordering::SeqCst));
        tasks.settle();
        assert!(done.load(Ordering::SeqCst));
    }

    #[test]
    fn a_panic_is_logged_and_answered() {
        let tasks = TestTasks::default();
        let logger = RecordingLogger::default();
        let answer = tasks.run(guarded::<()>(&logger, async { panic!("boom") }));
        assert_eq!(answer.unwrap_err().code, DomainErrorCode::IoError);
        let records = logger.records.all();
        let reason = records[0].fields.get("error");
        assert_eq!(reason, Some(&"boom".into()));
    }
}
