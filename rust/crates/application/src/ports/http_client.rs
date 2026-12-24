//! Counterpart of `packages/application/src/ports/http-client.ts`.

use std::fmt;
use std::time::Duration;

use fdash_domain::DomainError;

use super::{ByteReader, CancelSignal};

/// One HTTP request a plugin task asked for, already checked against its network allowlist.
#[derive(Debug, Clone)]
pub struct HttpRequest {
    pub method: String,
    /// An absolute `http:` or `https:` URL.
    pub url: String,
    pub headers: Vec<(String, String)>,
    /// A text body; streamed request bodies are not supported yet.
    pub body: Option<String>,
    pub timeout: Duration,
    pub signal: CancelSignal,
}

#[derive(Debug)]
pub struct HttpResponse {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    /// The body as it arrives; reading it after the request's signal was cancelled fails.
    pub body: Box<dyn ByteReader>,
}

/// Outgoing HTTP for plugin tasks (brief 8.8, `http.fetch`). The caller checks the allowlist; the
/// client never follows redirects, so a redirect to another host reaches the plugin as a 3xx answer
/// whose `location` it may request again (checked again). It blocks: only the job worker uses it.
///
/// Errors: `IO_ERROR` when no answer arrives (connection refused, DNS, TLS, timeout), `CANCELLED`
/// when it was cancelled first.
pub trait HttpClient: fmt::Debug + Send + Sync {
    fn fetch(&self, request: HttpRequest) -> Result<HttpResponse, DomainError>;
}
