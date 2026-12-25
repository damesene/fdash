//! Outgoing HTTP over `ureq`, without following redirects.

use std::collections::BTreeMap;
use std::io::Read as _;
use std::sync::Arc;
use std::thread;

use bytes::Bytes;
use fdash_application::ports::{ByteReader, CancelSignal, HttpClient, HttpRequest, HttpResponse};
use fdash_domain::{DomainError, DomainErrorCode};
use rustls::crypto::CryptoProvider;
use tokio::runtime::{self, Runtime};
use tokio::sync::{mpsc, oneshot};
use ureq::http::header::{CONTENT_TYPE, HeaderMap, HeaderValue, SET_COOKIE};
use ureq::http::{Method, Request, Response};
use ureq::tls::{RootCerts, TlsConfig};
use ureq::unversioned::transport::DefaultConnector;
use ureq::{Agent, Body};

use super::public_resolver::PublicResolver;
use super::request_headers::request_headers;

const READ_CHUNK: usize = 64 * 1024;

/// [`HttpClient`] over `ureq` (brief 8.8). Redirects are never followed, so every host a plugin reaches
/// passes its allowlist; the request ends at its timeout or when the job is cancelled, also while the
/// body is still read. Each request has a thread of its own, because neither a lookup of a name nor,
/// on Windows, a read of a connection can be interrupted: after a cancel nobody waits for that thread,
/// which ends with its call, at the timeout at the latest.
#[derive(Debug, Clone)]
pub struct UreqHttpClient {
    crypto: Arc<CryptoProvider>,
    is_public_only: bool,
}

impl UreqHttpClient {
    #[expect(
        deprecated,
        reason = "ring has no post-quantum key exchange; the other provider needs CMake and a C compiler"
    )]
    pub fn new() -> Self {
        let crypto = Arc::new(rustls::crypto::ring::default_provider());
        Self {
            crypto,
            is_public_only: false,
        }
    }

    /// One that reaches no `https:` host of the local network, for addresses that a stranger wrote.
    pub fn for_public_hosts() -> Self {
        Self {
            is_public_only: true,
            ..Self::new()
        }
    }

    /// An agent of one request, because a cancel shuts it down with its connections.
    fn agent(&self, request: &HttpRequest) -> Agent {
        let tls = TlsConfig::builder()
            .root_certs(RootCerts::WebPki)
            .unversioned_rustls_crypto_provider(Arc::clone(&self.crypto));
        let config = Agent::config_builder()
            .tls_config(tls.build())
            .timeout_global(Some(request.timeout))
            .max_redirects(0)
            .max_redirects_will_error(false)
            .http_status_as_error(false)
            .allow_non_standard_methods(true)
            // Node reads no proxy from the environment either.
            .proxy(None)
            .user_agent("fdash");
        let config = config.build();
        if self.is_public_only {
            let connector = DefaultConnector::default();
            return Agent::with_parts(config, connector, PublicResolver::default());
        }
        config.new_agent()
    }
}

impl Default for UreqHttpClient {
    fn default() -> Self {
        Self::new()
    }
}

impl HttpClient for UreqHttpClient {
    fn fetch(&self, request: HttpRequest) -> Result<HttpResponse, DomainError> {
        let signal = request.signal.clone();
        if signal.is_cancelled() {
            return Err(cancelled());
        }
        let failed = |reason: String| io_error("The HTTP request failed", reason);
        let agent = self.agent(&request);
        let (head_sender, head) = oneshot::channel();
        let (chunk_sender, chunks) = mpsc::channel(1);
        let runtime = runtime::Builder::new_current_thread().build();
        let mut body = ResponseBody {
            chunks,
            current: Bytes::new(),
            is_ended: false,
            signal,
            agent: agent.clone(),
            runtime: runtime.map_err(|error| failed(error.to_string()))?,
        };
        let thread = thread::Builder::new().name("http".to_owned());
        thread
            .spawn(move || match send(&agent, &request) {
                Ok(response) => {
                    let (head, body) = response.into_parts();
                    if head_sender.send(Ok(head)).is_ok() {
                        read_body(body, &chunk_sender);
                    }
                }
                // Without a receiver the job was cancelled.
                Err(reason) => drop(head_sender.send(Err(reason))),
            })
            .map_err(|error| failed(error.to_string()))?;
        let head = body.wait(async |_| head.await)?;
        let head = head
            .unwrap_or_else(|_| Err("The request ended without an answer".to_owned()))
            .map_err(failed)?;
        Ok(HttpResponse {
            status: head.status.as_u16(),
            headers: text_headers(&head.headers),
            body: Box::new(body),
        })
    }
}

fn cancelled() -> DomainError {
    DomainError::new(DomainErrorCode::Cancelled, "The job was cancelled")
}

fn io_error(message: &str, reason: String) -> DomainError {
    DomainError::new(DomainErrorCode::IoError, message).with_details([("reason", reason.into())])
}

/// Sends the request as `fetch` does.
fn send(agent: &Agent, request: &HttpRequest) -> Result<Response<Body>, String> {
    let method = method(&request.method)?;
    let takes_body = method != Method::GET && method != Method::HEAD;
    let expects_body = [Method::PATCH, Method::POST, Method::PUT].contains(&method);
    let mut outgoing = Request::new(());
    *outgoing.method_mut() = method;
    *outgoing.uri_mut() = request.url.parse().map_err(|_| "Invalid URL".to_owned())?;
    let body_length = request.body.as_ref().map(String::len);
    *outgoing.headers_mut() = request_headers(&request.headers, body_length)?;
    let answer = match &request.body {
        Some(_) if !takes_body => {
            return Err("Request with GET/HEAD method cannot have body".into());
        }
        Some(body) => {
            let text = HeaderValue::from_static("text/plain;charset=UTF-8");
            outgoing.headers_mut().entry(CONTENT_TYPE).or_insert(text);
            agent.run(outgoing.map(|()| body))
        }
        // `Content-Length: 0`, which servers want to see.
        None if expects_body => agent.run(outgoing.map(|()| "")),
        None => agent.run(outgoing),
    };
    answer.map_err(|error| error.to_string())
}

/// The methods `fetch` knows in any case, others as they are, and none it refuses.
fn method(name: &str) -> Result<Method, String> {
    const ANY_CASE: [&str; 6] = ["DELETE", "GET", "HEAD", "OPTIONS", "POST", "PUT"];
    let upper = name.to_ascii_uppercase();
    let invalid = || format!("'{name}' is not a valid HTTP method");
    if matches!(&*upper, "CONNECT" | "TRACE" | "TRACK") {
        return Err(invalid());
    }
    let name = if ANY_CASE.contains(&&*upper) {
        &upper
    } else {
        name
    };
    name.parse().map_err(|_| invalid())
}

/// The headers as `fetch` lists them: by name, the values of one name in one text, but every cookie
/// on its own.
fn text_headers(headers: &HeaderMap) -> Vec<(String, String)> {
    let mut texts = BTreeMap::<&str, Vec<String>>::new();
    for (name, value) in headers {
        let value = value.as_bytes().iter().copied().map(char::from).collect();
        texts.entry(name.as_str()).or_default().push(value);
    }
    let lines = texts.into_iter().flat_map(|(name, values)| {
        let values = if name == SET_COOKIE.as_str() {
            values
        } else {
            vec![values.join(", ")]
        };
        values.into_iter().map(|value| (name.to_owned(), value))
    });
    lines.collect()
}

/// Reads the body and hands its pieces over, the end as an empty one. Stops when nobody wants them.
fn read_body(body: Body, chunks: &mpsc::Sender<Result<Bytes, String>>) {
    let mut reader = body.into_reader();
    let mut buffer = vec![0; READ_CHUNK];
    loop {
        let read = reader.read(&mut buffer).map_err(|error| error.to_string());
        let chunk = read.map(|read| Bytes::copy_from_slice(buffer.get(..read).unwrap_or_default()));
        let is_last = chunk.as_ref().map_or(true, Bytes::is_empty);
        if chunks.blocking_send(chunk).is_err() || is_last {
            return;
        }
    }
}

/// The body as it arrives. Dropping it closes the connection.
#[derive(Debug)]
struct ResponseBody {
    chunks: Chunks,
    current: Bytes,
    is_ended: bool,
    signal: CancelSignal,
    agent: Agent,
    runtime: Runtime,
}

type Chunks = mpsc::Receiver<Result<Bytes, String>>;

impl ResponseBody {
    /// Waits on this thread for something from the thread of the request, or the cancel.
    fn wait<T>(&mut self, next: impl AsyncFnOnce(&mut Chunks) -> T) -> Result<T, DomainError> {
        let (signal, chunks) = (&self.signal, &mut self.chunks);
        self.runtime.block_on(async {
            tokio::select! {
                biased;
                () = signal.cancelled() => Err(cancelled()),
                next = next(chunks) => Ok(next),
            }
        })
    }
}

impl Drop for ResponseBody {
    fn drop(&mut self) {
        self.agent.clone().shutdown();
    }
}

impl ByteReader for ResponseBody {
    fn read(&mut self, buffer: &mut [u8]) -> Result<usize, DomainError> {
        let broken = |reason| io_error("The HTTP response broke off", reason);
        if self.current.is_empty() && !self.is_ended && !buffer.is_empty() {
            let chunk = self.wait(async |chunks| chunks.recv().await)?;
            let chunk = chunk.ok_or_else(|| broken("its reader stopped".to_owned()))?;
            self.current = chunk.map_err(broken)?;
            self.is_ended = self.current.is_empty();
        }
        let length = buffer.len().min(self.current.len());
        let (target, _) = buffer.split_at_mut(length);
        target.copy_from_slice(&self.current.split_to(length));
        Ok(length)
    }
}
