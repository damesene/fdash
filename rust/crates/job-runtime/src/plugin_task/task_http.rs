//! Counterpart of `packages/job-runtime/src/plugin-task/task-http.ts`.

use std::thread;
use std::time::Duration;

use fdash_adapters::plugins::{PluginProcess, runtime_error, send_bytes};
use fdash_application::ports::{self, CancelSignal, HttpClient};
use fdash_contracts::plugin_runtime::{
    ErrorCode, HttpBody, HttpHeader, HttpRequest, HttpResponse, PluginError,
};
use fdash_contracts::{RefusedUrl, WireText, allowed_url};
use fdash_domain::DomainErrorCode;

/// A request without `timeoutMs` ends after this long; a longer one is cut to the maximum.
const DEFAULT_TIMEOUT_MS: u64 = 30_000;
const MAX_TIMEOUT_MS: u64 = 120_000;

/// Serves a task's `http.fetch` (WIT `http`): checks the URL against the allowlist, makes the request
/// through the worker's client (the sandbox has no network) and sends the body on a binary stream toward
/// the plugin, which is named in the answer.
pub(super) fn serve_http_fetch(
    request: &HttpRequest,
    http: &dyn HttpClient,
    allowlist: &[String],
    signal: &CancelSignal,
    plugin: &PluginProcess,
) -> Result<HttpResponse, PluginError> {
    let url =
        allowed_url(&request.url.to_string_lossy(), allowlist).map_err(
            |refused| match refused {
                RefusedUrl::Invalid => {
                    runtime_error(ErrorCode::InvalidInput, "The URL is not valid")
                }
                RefusedUrl::NotAllowed(host) => {
                    let message = format!("'{host}' is not in the plugin's network permission");
                    runtime_error(ErrorCode::PermissionDenied, message)
                }
            },
        )?;
    let body = match &request.body {
        None => None,
        Some(HttpBody::Text(body)) => Some(text(&body.val)),
        Some(HttpBody::Stream(_)) => {
            let message = "Streamed request bodies are not supported yet";
            return Err(runtime_error(ErrorCode::Unsupported, message));
        }
    };
    let headers = request.headers.iter();
    let timeout = request.timeout_ms.unwrap_or(DEFAULT_TIMEOUT_MS);
    let response = http.fetch(ports::HttpRequest {
        method: text(&request.method),
        url,
        headers: headers
            .map(|header| (text(&header.name), text(&header.value)))
            .collect(),
        body,
        timeout: Duration::from_millis(timeout.min(MAX_TIMEOUT_MS)),
        signal: signal.clone(),
    });
    let mut response = response.map_err(|error| {
        let code = match error.code {
            DomainErrorCode::Cancelled => ErrorCode::Cancelled,
            _ => ErrorCode::IoError,
        };
        runtime_error(code, error.message)
    })?;
    let stream = plugin.open_stream();
    let id = stream.id();
    let signal = signal.clone();
    let pump = thread::Builder::new().name("plugin http".to_owned());
    let started = pump.spawn(move || {
        // The plugin hears of a failure from the stream, which is aborted.
        let _sent = send_bytes(&mut *response.body, stream, &signal, |_| {});
    });
    started.map_err(|error| runtime_error(ErrorCode::IoError, error.to_string()))?;
    let headers = response.headers.into_iter();
    Ok(HttpResponse {
        status: response.status.into(),
        headers: headers
            .map(|(name, value)| HttpHeader {
                name: name.into(),
                value: value.into(),
            })
            .collect(),
        body: id.into(),
    })
}

fn text(text: &WireText) -> String {
    text.to_string_lossy().into_owned()
}
