//! Counterpart of `apps/server/src/transport/http/create-http-server.ts`: its start and its end.

use std::io;
use std::pin::pin;
use std::sync::Arc;
use std::time::Duration;

use axum::serve::Listener;
use fdash_core_api::CoreApi;
use tokio::net::TcpListener;
use tokio::sync::watch;

use super::connection::{ConnectionLimits, serve_connection};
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
    /// A connection whose request has not all of its headers within this time is closed. The default is
    /// Node's `headersTimeout`.
    pub headers_timeout: Duration,
    /// A connection that sends no request within this time after an answer is closed. The default is
    /// Fastify's `keepAliveTimeout`.
    pub keep_alive_timeout: Duration,
}

impl Default for HttpOptions {
    fn default() -> Self {
        Self {
            public_url: None,
            web: None,
            hello_timeout: Duration::from_secs(10),
            ping_interval: Duration::from_secs(30),
            headers_timeout: Duration::from_secs(60),
            keep_alive_timeout: Duration::from_secs(72),
        }
    }
}

/// Serves the core API on `listener` until `stop` ends: then it takes no more connections, closes the
/// event connections and those that wait for a request, and answers when the requests that still run have
/// their answers. The caller limits how long it waits for them.
pub async fn serve(
    mut listener: TcpListener,
    api: CoreApi,
    options: HttpOptions,
    stop: impl Future<Output = ()> + Send + 'static,
) -> io::Result<()> {
    let (stopping, stopped) = watch::channel(false);
    let transport = Transport {
        api,
        origins: OriginGuard::new(options.public_url.as_deref()),
        sockets: EventSockets::new(
            options.hello_timeout,
            options.ping_interval,
            stopped.clone(),
        ),
        web: options.web,
    };
    let transport = Arc::new(transport);
    let limits = ConnectionLimits {
        headers: options.headers_timeout,
        idle: options.keep_alive_timeout,
    };
    // Every connection holds a receiver, so this is closed when the last one has ended.
    let (connections, _) = watch::channel(());
    let mut stop = pin!(stop);
    loop {
        let (connection, address) = tokio::select! {
            biased;
            () = &mut stop => break,
            // Waits a second after an error of the system, such as too many open files.
            accepted = Listener::accept(&mut listener) => accepted,
        };
        // As Node does: small answers must not wait for more bytes. A connection that is gone already
        // fails when it is read.
        drop(connection.set_nodelay(true));
        let transport = Arc::clone(&transport);
        let answer = move |request| answer(Arc::clone(&transport), address, request);
        let (stopped, open) = (stopped.clone(), connections.subscribe());
        tokio::spawn(async move {
            serve_connection(connection, limits, answer, stopped).await;
            drop(open);
        });
    }
    drop(listener);
    stopping.send_replace(true);
    connections.closed().await;
    Ok(())
}
