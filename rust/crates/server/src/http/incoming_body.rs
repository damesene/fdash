//! The body of a request, and what becomes of one that nobody read.

use std::pin::Pin;
use std::task::{Context, Poll, ready};

use axum::body::{Body, BodyDataStream, Bytes, HttpBody as _};
use fdash_domain::{DomainError, DomainErrorCode};
use futures_util::{Stream, StreamExt as _};
use tokio::runtime::Handle;

/// What is read of a refused body to keep its connection; more closes it (M5-25).
const REFUSED_BODY_DRAIN_BYTES: usize = 1024 * 1024;

/// The body of a request. What nobody read of it when it is dropped (a refused upload) is read and
/// thrown away, so that the client gets its answer and the connection can serve the next request; when
/// more than the limit keeps arriving, the connection is closed instead. A client cannot make the server
/// read an unbounded body it already refused.
pub(super) struct IncomingBody(Option<BodyDataStream>);

impl IncomingBody {
    pub(super) fn new(body: Body) -> Self {
        Self((!body.is_end_stream()).then(|| body.into_data_stream()))
    }
}

impl Stream for IncomingBody {
    type Item = Result<Bytes, DomainError>;

    fn poll_next(mut self: Pin<&mut Self>, context: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        let Some(body) = &mut self.0 else {
            return Poll::Ready(None);
        };
        match ready!(body.poll_next_unpin(context)) {
            Some(Ok(bytes)) => Poll::Ready(Some(Ok(bytes))),
            Some(Err(error)) => {
                self.0 = None;
                let message = format!("The request ended early: {error}");
                Poll::Ready(Some(Err(DomainError::new(
                    DomainErrorCode::IoError,
                    message,
                ))))
            }
            None => {
                self.0 = None;
                Poll::Ready(None)
            }
        }
    }
}

impl Drop for IncomingBody {
    fn drop(&mut self) {
        // Without a runtime the server has ended, and its connections with it.
        if let (Some(rest), Ok(runtime)) = (self.0.take(), Handle::try_current()) {
            runtime.spawn(drain(rest, REFUSED_BODY_DRAIN_BYTES));
        }
    }
}

/// Reads `body` to its end or until more than `limit` bytes came, and says whether it ended.
async fn drain<E>(mut body: impl Stream<Item = Result<Bytes, E>> + Unpin, limit: usize) -> bool {
    let mut seen = 0;
    while let Some(Ok(bytes)) = body.next().await {
        seen += bytes.len();
        if seen > limit {
            return false;
        }
    }
    true
}

#[cfg(test)]
mod tests {
    use axum::body::Bytes;
    use futures_util::StreamExt as _;
    use futures_util::stream;

    use super::drain;

    /// Whether a body of `count` pieces is read to its end, and how many pieces are read.
    async fn drained(count: usize) -> (bool, usize) {
        let mut read = 0;
        let pieces = stream::iter(0..count).inspect(|_| read += 1);
        let pieces = pieces.map(|_| Ok::<_, ()>(Bytes::from_static(&[0; 512])));
        (drain(pieces, 1024).await, read)
    }

    #[tokio::test(flavor = "current_thread")]
    async fn reads_a_short_rest_to_its_end_and_leaves_a_long_one() {
        assert_eq!(drained(1).await, (true, 1));
        assert_eq!(drained(2).await, (true, 2));
        assert_eq!(drained(4).await, (false, 3));
    }
}
