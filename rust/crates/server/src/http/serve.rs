//! Counterpart of `apps/server/src/transport/http/create-http-server.ts`: its start and its end.

use std::io;
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;

use axum::Router;
use axum::serve::ListenerExt as _;
use fdash_core_api::CoreApi;
use tokio::net::TcpListener;
use tokio::sync::watch;

use super::origin_guard::OriginGuard;
use super::transport::{Transport, answer};
use crate::static_files::WebApp;
use crate::ws::EventSockets;

/// How the core API is served over HTTP.
#[derive(Debug)]
pub struct HttpOptions {
    /// `server.publicUrl`, for the Origin check; without it the request's `Host` header counts.
    pub public_url: Option<String>,
    /// The built web app; without it only the API is served.
    pub web: Option<WebApp>,
    /// An event connection that sends no `hello` within this time is closed.
    pub hello_timeout: Duration,
    /// An event connection that misses the pong of a ping is closed.
    pub ping_interval: Duration,
}

impl Default for HttpOptions {
    fn default() -> Self {
        Self {
            public_url: None,
            web: None,
            hello_timeout: Duration::from_secs(10),
            ping_interval: Duration::from_secs(30),
        }
    }
}

/// Serves the core API on `listener` until `stop` ends: then it takes no more connections, closes the
/// event connections and those that wait for a request, and answers when the requests that still run have
/// their answers. The caller limits how long it waits for them.
pub async fn serve(
    listener: TcpListener,
    api: CoreApi,
    options: HttpOptions,
    stop: impl Future<Output = ()> + Send + 'static,
) -> io::Result<()> {
    let (stopping, stopped) = watch::channel(false);
    let transport = Transport {
        api,
        origins: OriginGuard::new(options.public_url.as_deref()),
        sockets: EventSockets::new(options.hello_timeout, options.ping_interval, stopped),
        web: options.web,
    };
    let router = Router::new()
        .fallback(answer)
        .with_state(Arc::new(transport));
    // As Node does: small answers must not wait for more bytes. A connection that is gone already fails
    // when it is read.
    let listener = listener.tap_io(|connection| drop(connection.set_nodelay(true)));
    axum::serve(
        listener,
        router.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(async move {
        stop.await;
        stopping.send_replace(true);
    })
    .await
}
