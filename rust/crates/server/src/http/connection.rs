//! No counterpart: one HTTP connection. Node's HTTP server ends slow and idle connections by itself.

use std::convert::Infallible;
use std::io::{self, IoSlice};
use std::pin::{Pin, pin};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::task::{Context, Poll, ready};
use std::time::Duration;

use axum::body::{Body, Bytes};
use axum::extract::Request;
use axum::response::Response;
use hyper::body::{Body as HttpBody, Frame, Incoming, SizeHint};
use hyper::server::conn::http1;
use hyper::service::service_fn;
use hyper_util::rt::TokioIo;
use tokio::io::{AsyncRead, AsyncWrite, ReadBuf};
use tokio::sync::watch;
use tokio::time::{Instant, sleep_until};

/// How long a connection may wait. While a request is served nothing limits it, however long its upload
/// or its download takes, and an upgraded connection is the WebSocket's.
#[derive(Debug, Clone, Copy)]
pub(super) struct ConnectionLimits {
    /// From the first byte of a request, or from the start of the connection, to the end of its headers.
    pub(super) headers: Duration,
    /// Between an answer and the next request.
    pub(super) idle: Duration,
}

/// Serves the requests of one connection until it ends, waits for too long or `stopped` becomes true: then
/// the request being served gets its answer first.
pub(super) async fn serve_connection<I, A>(
    io: I,
    limits: ConnectionLimits,
    answer: impl Fn(Request) -> A,
    mut stopped: watch::Receiver<bool>,
) where
    I: AsyncRead + AsyncWrite + Unpin + Send + 'static,
    A: Future<Output = Response>,
{
    let waiting = Waiting::new(limits);
    let service = service_fn(|request: hyper::Request<Incoming>| {
        let served = Served::begin(&waiting);
        let answer = answer(request.map(Body::new));
        async move {
            let answer = answer.await;
            Ok::<_, Infallible>(answer.map(|body| AnswerBody {
                body,
                _served: served,
            }))
        }
    });
    let io = WatchedIo {
        io,
        waiting: waiting.clone(),
    };
    let mut builder = http1::Builder::new();
    // It would count the time between two requests as well.
    builder.header_read_timeout(None);
    let connection = builder.serve_connection(TokioIo::new(io), service);
    let mut connection = pin!(connection.with_upgrades());
    let mut too_long = pin!(waiting.too_long());
    let mut stop = pin!(async { drop(stopped.wait_for(|stopped| *stopped).await) });
    let mut is_stopping = false;
    loop {
        tokio::select! {
            biased;
            // A connection that broke has nobody to tell.
            _ = &mut connection => return,
            () = &mut too_long => return,
            () = &mut stop, if !is_stopping => {
                is_stopping = true;
                connection.as_mut().graceful_shutdown();
            }
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Phase {
    /// The headers of a request are awaited or arrive.
    Headers,
    Serving,
    /// The last request was answered and nothing came since.
    Idle,
}

/// What a connection waits for, and since when.
#[derive(Debug, Clone)]
struct Waiting {
    limits: ConnectionLimits,
    state: Arc<Mutex<(Phase, Instant)>>,
}

impl Waiting {
    fn new(limits: ConnectionLimits) -> Self {
        let state = Arc::new(Mutex::new((Phase::Headers, Instant::now())));
        Self { limits, state }
    }

    fn state(&self) -> MutexGuard<'_, (Phase, Instant)> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn received(&self) {
        let mut state = self.state();
        if state.0 == Phase::Idle {
            *state = (Phase::Headers, Instant::now());
        }
    }

    /// The end of an answer may still be on its way to a slow client.
    fn sent(&self) {
        let mut state = self.state();
        if state.0 == Phase::Idle {
            state.1 = Instant::now();
        }
    }

    /// Ends when the connection waited for too long. It wakes up once per limit and not once per request:
    /// whatever began since it last looked cannot be too long before it looks again.
    async fn too_long(&self) {
        let ConnectionLimits { headers, idle } = self.limits;
        loop {
            let now = Instant::now();
            let end = match *self.state() {
                (Phase::Headers, since) => since + headers,
                (Phase::Idle, since) => since + idle,
                (Phase::Serving, _) => now + headers.min(idle),
            };
            if end <= now {
                return;
            }
            sleep_until(end.min(now + headers.min(idle))).await;
        }
    }
}

/// A request being served, until its answer is sent and dropped.
#[derive(Debug)]
struct Served(Waiting);

impl Served {
    fn begin(waiting: &Waiting) -> Self {
        *waiting.state() = (Phase::Serving, Instant::now());
        Self(waiting.clone())
    }
}

impl Drop for Served {
    fn drop(&mut self) {
        *self.0.state() = (Phase::Idle, Instant::now());
    }
}

struct AnswerBody {
    body: Body,
    _served: Served,
}

impl HttpBody for AnswerBody {
    type Data = Bytes;
    type Error = axum::Error;

    fn poll_frame(
        mut self: Pin<&mut Self>,
        context: &mut Context<'_>,
    ) -> Poll<Option<Result<Frame<Bytes>, axum::Error>>> {
        Pin::new(&mut self.body).poll_frame(context)
    }

    fn is_end_stream(&self) -> bool {
        self.body.is_end_stream()
    }

    fn size_hint(&self) -> SizeHint {
        self.body.size_hint()
    }
}

/// The bytes of a connection, whose coming and going tell what it waits for.
struct WatchedIo<I> {
    io: I,
    waiting: Waiting,
}

impl<I: AsyncRead + Unpin> AsyncRead for WatchedIo<I> {
    fn poll_read(
        mut self: Pin<&mut Self>,
        context: &mut Context<'_>,
        buffer: &mut ReadBuf<'_>,
    ) -> Poll<io::Result<()>> {
        let before = buffer.filled().len();
        ready!(Pin::new(&mut self.io).poll_read(context, buffer))?;
        if buffer.filled().len() > before {
            self.waiting.received();
        }
        Poll::Ready(Ok(()))
    }
}

impl<I: AsyncWrite + Unpin> AsyncWrite for WatchedIo<I> {
    fn poll_write(
        mut self: Pin<&mut Self>,
        context: &mut Context<'_>,
        bytes: &[u8],
    ) -> Poll<io::Result<usize>> {
        let written = ready!(Pin::new(&mut self.io).poll_write(context, bytes))?;
        self.waiting.sent();
        Poll::Ready(Ok(written))
    }

    fn poll_write_vectored(
        mut self: Pin<&mut Self>,
        context: &mut Context<'_>,
        parts: &[IoSlice<'_>],
    ) -> Poll<io::Result<usize>> {
        let written = ready!(Pin::new(&mut self.io).poll_write_vectored(context, parts))?;
        self.waiting.sent();
        Poll::Ready(Ok(written))
    }

    fn is_write_vectored(&self) -> bool {
        self.io.is_write_vectored()
    }

    fn poll_flush(mut self: Pin<&mut Self>, context: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.io).poll_flush(context)
    }

    fn poll_shutdown(mut self: Pin<&mut Self>, context: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.io).poll_shutdown(context)
    }
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use axum::body::{Body, Bytes, to_bytes};
    use axum::extract::Request;
    use axum::response::Response;
    use futures_util::stream;
    use tokio::io::{AsyncReadExt as _, AsyncWriteExt as _, DuplexStream, duplex};
    use tokio::sync::watch;
    use tokio::time::{Instant, sleep};

    use super::{ConnectionLimits, serve_connection};

    const HEADERS: Duration = Duration::from_secs(60);
    const IDLE: Duration = Duration::from_secs(72);
    const GET: &[u8] = b"GET / HTTP/1.1\r\nhost: h\r\n\r\n";

    /// Answers with the number of bytes of the body; `/slow` sends ten pieces, one a minute.
    async fn answer(request: Request) -> Response {
        if request.uri().path() == "/slow" {
            let pieces = stream::unfold(0, |sent| async move {
                sleep(Duration::from_secs(60)).await;
                (sent < 10).then(|| (Ok::<_, axum::Error>(Bytes::from_static(b"piece")), sent + 1))
            });
            return Response::new(Body::from_stream(pieces));
        }
        let body = to_bytes(request.into_body(), usize::MAX).await.unwrap();
        Response::new(Body::from(body.len().to_string()))
    }

    /// The client's side of a connection. The clock is paused: it moves when everything waits.
    fn connect() -> (DuplexStream, watch::Sender<bool>) {
        let (client, server) = duplex(64 * 1024);
        let (stop, stopped) = watch::channel(false);
        let limits = ConnectionLimits {
            headers: HEADERS,
            idle: IDLE,
        };
        tokio::spawn(serve_connection(server, limits, answer, stopped));
        (client, stop)
    }

    /// Reads until `end` came.
    async fn read_to(client: &mut DuplexStream, end: &str) -> String {
        let mut text = String::new();
        while !text.ends_with(end) {
            let byte = client.read_u8().await.expect("more of the answer");
            text.push(byte.into());
        }
        text
    }

    /// How long the server keeps the connection from now on.
    async fn kept(client: &mut DuplexStream) -> Duration {
        let start = Instant::now();
        assert_eq!(client.read_to_end(&mut Vec::new()).await.unwrap(), 0);
        start.elapsed()
    }

    #[track_caller]
    fn assert_about(time: Duration, expected: Duration) {
        let late = time.checked_sub(expected);
        assert!(
            late.is_some_and(|late| late < Duration::from_secs(1)),
            "{time:?}"
        );
    }

    #[tokio::test(start_paused = true)]
    async fn a_connection_that_sends_nothing_ends_after_the_limit_of_the_headers() {
        let (mut client, _stop) = connect();
        assert_about(kept(&mut client).await, HEADERS);
    }

    #[tokio::test(start_paused = true)]
    async fn headers_that_come_byte_by_byte_get_no_more_time() {
        let (mut client, _stop) = connect();
        let start = Instant::now();
        while client.write_all(b"x").await.is_ok() {
            sleep(Duration::from_secs(10)).await;
            assert!(start.elapsed() < HEADERS * 2);
        }
        assert!(start.elapsed() >= HEADERS);
    }

    #[tokio::test(start_paused = true)]
    async fn an_answered_connection_is_kept_for_the_next_request_and_ends_when_none_comes() {
        let (mut client, _stop) = connect();
        for _ in 0..3 {
            client.write_all(GET).await.unwrap();
            read_to(&mut client, "\r\n\r\n0").await;
            sleep(IDLE.checked_sub(Duration::from_secs(1)).unwrap()).await;
        }
        assert_about(kept(&mut client).await, Duration::from_secs(1));
    }

    #[tokio::test(start_paused = true)]
    async fn the_next_request_has_its_own_time_for_its_headers() {
        let (mut client, _stop) = connect();
        client.write_all(GET).await.unwrap();
        read_to(&mut client, "\r\n\r\n0").await;
        sleep(Duration::from_secs(70)).await;
        client.write_all(b"GET /").await.unwrap();
        assert_about(kept(&mut client).await, HEADERS);
    }

    #[tokio::test(start_paused = true)]
    async fn a_slow_upload_is_not_cut() {
        let (mut client, _stop) = connect();
        let head = b"PUT / HTTP/1.1\r\nhost: h\r\ncontent-length: 10\r\n\r\n";
        client.write_all(head).await.unwrap();
        for _ in 0..10 {
            sleep(Duration::from_secs(300)).await;
            client.write_all(b"x").await.unwrap();
        }
        read_to(&mut client, "\r\n\r\n10").await;
        assert_about(kept(&mut client).await, IDLE);
    }

    #[tokio::test(start_paused = true)]
    async fn a_slow_download_is_not_cut() {
        let (mut client, _stop) = connect();
        client
            .write_all(b"GET /slow HTTP/1.1\r\nhost: h\r\n\r\n")
            .await
            .unwrap();
        let answer = read_to(&mut client, "\r\n0\r\n\r\n").await;
        assert_eq!(answer.matches("piece").count(), 10);
        assert_about(kept(&mut client).await, IDLE);
    }

    #[tokio::test(start_paused = true)]
    async fn a_stop_ends_an_idle_connection_at_once_and_a_busy_one_after_its_answer() {
        let (mut idle, stop) = connect();
        idle.write_all(GET).await.unwrap();
        read_to(&mut idle, "\r\n\r\n0").await;
        stop.send_replace(true);
        assert_about(kept(&mut idle).await, Duration::ZERO);

        let (mut busy, stop) = connect();
        busy.write_all(b"GET /slow HTTP/1.1\r\nhost: h\r\n\r\n")
            .await
            .unwrap();
        read_to(&mut busy, "piece").await;
        stop.send_replace(true);
        read_to(&mut busy, "\r\n0\r\n\r\n").await;
        assert_about(kept(&mut busy).await, Duration::ZERO);
    }
}
