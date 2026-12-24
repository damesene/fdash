//! Counterpart of `apps/server/src/transport/http/create-http-server.ts` and `register-route.ts`.

use std::net::SocketAddr;
use std::sync::Arc;

use axum::extract::{ConnectInfo, Request, State};
use axum::http::Method;
use axum::http::request::Parts;
use axum::response::Response;
use fdash_application::ports::RequestMeta;
use fdash_contracts::{API_PREFIX, ApiError, decode_query};
use fdash_core_api::{ApiRequest, CoreApi, RouteMatch, StreamRequest, StreamResponse, match_route};
use fdash_domain::{DomainError, DomainErrorCode};
use fdash_json::JsonObject;
use futures_util::StreamExt as _;

use super::incoming_body::IncomingBody;
use super::json_body::{DEFAULT_BODY_LIMIT, Malformed, read_json};
use super::origin_guard::OriginGuard;
use super::outgoing::to_http;
use crate::static_files::WebApp;
use crate::ws::EventSockets;

/// The core API over HTTP: what a request needs besides itself.
#[derive(Debug)]
pub(crate) struct Transport {
    pub(crate) api: CoreApi,
    pub(crate) origins: OriginGuard,
    pub(crate) sockets: EventSockets,
    pub(crate) web: Option<WebApp>,
}

/// Answers every request.
pub(super) async fn answer(
    State(transport): State<Arc<Transport>>,
    ConnectInfo(address): ConnectInfo<SocketAddr>,
    request: Request,
) -> Response {
    let (parts, body) = request.into_parts();
    let meta = request_meta(&parts, address);
    // Whatever answers: the rest of the body is read or its connection closed.
    let body = IncomingBody::new(body);
    if parts.uri.path() == EVENTS_PATH && matches!(parts.method, Method::GET | Method::HEAD) {
        return match transport.upgrade(parts, &meta).await {
            Ok(upgraded) => upgraded,
            Err(refused) => transport.send(StreamResponse::error(&refused)),
        };
    }
    let answered = transport.serve(&parts, meta, body).await;
    transport.send(answered.unwrap_or_else(|error| transport.refuse(&error)))
}

const EVENTS_PATH: &str = "/api/v1/events";
const CAPABILITY_PATH: &str = "/api/v1/fs/cap";
const API_FOLDER: &str = "/api/v1/";

impl Transport {
    fn send(&self, answer: StreamResponse) -> Response {
        to_http(answer.with_versions(self.api.version()))
    }

    fn refuse(&self, error: &DomainError) -> StreamResponse {
        StreamResponse::error(&self.api.error_body(error))
    }

    /// `WS /api/v1/events`. Browsers cannot add headers to an upgrade, so the Origin check is the CSRF
    /// guard here (brief 12).
    async fn upgrade(
        self: &Arc<Self>,
        parts: Parts,
        meta: &RequestMeta,
    ) -> Result<Response, ApiError> {
        let checked = self.origins.check_origin(meta);
        checked.map_err(|error| self.api.error_body(&error))?;
        let caller = self.api.identify(meta).await?;
        let upgraded = self.sockets.upgrade(self.api.clone(), caller, parts).await;
        upgraded.ok_or_else(|| {
            let message = "This endpoint needs a WebSocket upgrade";
            self.api.error_body(&invalid(message))
        })
    }

    async fn serve(
        &self,
        parts: &Parts,
        meta: RequestMeta,
        body: IncomingBody,
    ) -> Result<StreamResponse, DomainError> {
        let (method, path) = (&parts.method, parts.uri.path());
        let route = match_route(method.as_str(), path);
        // Whatever its target, before anything else is looked at: also a request without a route is
        // covered, however its path is written (brief 12).
        if !matches!(*method, Method::GET | Method::HEAD | Method::OPTIONS) {
            self.origins.check_change(&meta)?;
        }
        if let Some(route) = route.map_err(|_| malformed(Malformed))? {
            // Strict decoding (G42): `+` stays a plus, invalid escapes and repeated keys are refused.
            let query = decode_query(parts.uri.query().unwrap_or_default());
            let query = query.ok_or_else(|| invalid("Malformed query string"))?;
            return self.serve_route(method, route, query, meta, body).await;
        }
        if *method == Method::OPTIONS && path == CAPABILITY_PATH {
            return Ok(StreamResponse::capability_preflight());
        }
        let file = self.web.as_ref().and_then(|web| {
            let is_api = path == API_PREFIX || path.starts_with(API_FOLDER);
            match *method {
                Method::GET if !is_api => web.serve(path, &meta).or_else(|| web.page(path, &meta)),
                Method::GET | Method::HEAD => web.serve(path, &meta),
                _ => None,
            }
        });
        file.ok_or_else(|| {
            let message = format!("No route {method} {}", parts.uri);
            DomainError::new(DomainErrorCode::NotFound, message)
        })
    }

    async fn serve_route(
        &self,
        method: &Method,
        route: RouteMatch,
        query: JsonObject,
        meta: RequestMeta,
        body: IncomingBody,
    ) -> Result<StreamResponse, DomainError> {
        if route.is_stream() {
            let request = StreamRequest {
                route,
                query,
                head: *method == Method::HEAD,
                meta,
                body: Some(body.boxed()),
            };
            return Ok(self.api.stream(request).await);
        }
        let RouteMatch { route, params } = route;
        let mut request = ApiRequest::from_headers(&meta, params, query);
        if !matches!(*method, Method::GET | Method::HEAD) {
            let limit = route.body_limit_bytes.unwrap_or(DEFAULT_BODY_LIMIT);
            let body = read_json(&meta, body, limit).await;
            request.body = body.map_err(malformed)?;
        }
        Ok(match self.api.call(route.name, request, &meta).await {
            Ok(answer) => StreamResponse::json(answer),
            Err(error) => StreamResponse::error(&error),
        })
    }
}

fn invalid(message: &str) -> DomainError {
    DomainError::new(DomainErrorCode::ValidationError, message)
}

fn malformed(Malformed: Malformed) -> DomainError {
    invalid("Malformed request")
}

/// What the identity provider may read from a request: its headers and the peer address. A header is read
/// as Latin-1, as Node does, so no value is lost.
fn request_meta(parts: &Parts, address: SocketAddr) -> RequestMeta {
    let headers = parts.headers.iter().map(|(name, value)| {
        let value = value.as_bytes().iter().copied().map(char::from).collect();
        (name.as_str().to_owned(), value)
    });
    RequestMeta {
        headers: headers.collect(),
        remote_address: Some(address.ip().to_string()),
    }
}
