//! What a request hears of its scan, which runs in the background and ends with the request.

use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::task::{Context, Poll};

use fdash_domain::DomainError;
use futures_util::StreamExt as _;
use futures_util::future::{BoxFuture, Either, FutureExt as _, select};
use futures_util::stream::{BoxStream, poll_fn};
use tokio::sync::mpsc::{UnboundedSender, unbounded_channel};

use crate::ports::TaskSpawner;

/// One thing a request hears of its scan, in order.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ScanNews<T> {
    /// It waits until another scan has ended.
    Waiting,
    /// So much of so many bytes were read, at most four times a second.
    Progress {
        read: u64,
        of: u64,
    },
    Found(T),
}

/// After a failure it has ended. Dropping it ends the scan.
pub type ScanNewsStream<T> = BoxStream<'static, Result<ScanNews<T>, DomainError>>;

/// Tells the request. Nothing waits here for a reader that is slow, so it holds up no other scan; what waits for it is
/// small, because progress is left out as long as some waits, and a scan finds a limited number of things.
#[derive(Debug, Clone)]
pub(crate) struct NewsSender<T> {
    news: UnboundedSender<Result<ScanNews<T>, DomainError>>,
    /// Those sent and not yet taken.
    waiting: Arc<AtomicUsize>,
}

impl<T> NewsSender<T> {
    pub(crate) fn found(&self, found: T) {
        self.send(ScanNews::Found(found));
    }

    pub(crate) fn waits(&self) {
        self.send(ScanNews::Waiting);
    }

    pub(crate) fn has_read(&self, read: u64, of: u64) {
        if self.waiting.load(Ordering::Relaxed) == 0 {
            self.send(ScanNews::Progress { read, of });
        }
    }

    fn send(&self, news: ScanNews<T>) {
        self.waiting.fetch_add(1, Ordering::Relaxed);
        // Nobody listens any more: the scan is about to be dropped.
        drop(self.news.send(Ok(news)));
    }
}

/// Runs what `scan` answers in the background, and drops it as soon as nobody listens any more.
pub(crate) fn told_in_background<T: Send + 'static>(
    tasks: &dyn TaskSpawner,
    scan: impl FnOnce(NewsSender<T>) -> BoxFuture<'static, Result<(), DomainError>>,
) -> ScanNewsStream<T> {
    let (news, mut heard) = unbounded_channel();
    let waiting = Arc::new(AtomicUsize::new(0));
    let work = scan(NewsSender {
        news: news.clone(),
        waiting: Arc::clone(&waiting),
    });
    tasks.spawn(
        async move {
            let gone = std::pin::pin!(news.closed());
            let ended = select(work, gone).await;
            if let Either::Left((Err(error), _)) = ended {
                drop(news.send(Err(error)));
            }
        }
        .boxed(),
    );
    let take = move |context: &mut Context<'_>| {
        let taken = heard.poll_recv(context);
        if matches!(taken, Poll::Ready(Some(Ok(_)))) {
            waiting.fetch_sub(1, Ordering::Relaxed);
        }
        taken
    };
    poll_fn(take).boxed()
}
