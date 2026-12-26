//! The core API as a transport uses it: every route of the contracts, by name.

use std::sync::Arc;

use fdash_application::mounts::RootResolver;
use fdash_application::ports::{Clock, IdentityProvider, Logger, RequestMeta, TaskSpawner};
use fdash_application::use_cases::UseCases;
use fdash_contracts::{ApiError, RouteName, UserDataDefinition};
use fdash_domain::{DomainError, DomainErrorCode, UserIdentity};
use futures_util::FutureExt as _;
use futures_util::future::BoxFuture;

use super::api_errors::ApiErrors;
use super::context::Context;
use super::idempotency::{answer_cache, upload_cache};
use super::prepare::ApiRequest;
use super::reply::Answer;
use crate::events::{EventSession, EventSink, EventSource};
use crate::mapping::OsPaths;
use crate::modules::ModuleRoute;
use crate::streams::{StreamRequest, StreamResponse, respond};

/// The wired core and the facts of this deployment.
#[derive(Debug)]
pub struct CoreApiParts {
    pub use_cases: UseCases,
    pub identity: Arc<dyn IdentityProvider>,
    pub logger: Arc<dyn Logger>,
    pub clock: Arc<dyn Clock>,
    pub tasks: Arc<dyn TaskSpawner>,
    pub events: Arc<dyn EventSource>,
    /// Configured and mounted roots: a client's tabs keep their mounts open.
    pub mounts: RootResolver,
    /// The declared per-user data keys; values are checked with them.
    pub user_data: &'static [&'static UserDataDefinition],
    /// The routes of modules (ADR-0056).
    pub modules: Vec<ModuleRoute>,
    /// A limit that a client checks before it asks (`GET /me`).
    pub max_upload_bytes: u64,
    /// Build version of the deployed application.
    pub version: String,
    /// Changes with every start of the server (G36).
    pub start_id: String,
    /// OS locations of the configured roots; redacted from error bodies as a safety net.
    pub os_paths: Vec<String>,
    /// Whether responses and events are checked against their contracts before they leave.
    pub validate_responses: bool,
}

/// The transport-neutral core API (OQ-3 A): every route of the contracts, served the same way for every
/// transport. A transport (HTTP in the server, an IPC channel in a desktop app) only turns its requests
/// into [`ApiRequest`] or [`StreamRequest`] and the answers into its own framing. A copy is the same API.
#[derive(Debug, Clone)]
pub struct CoreApi(Arc<Context>);

impl CoreApi {
    pub fn new(parts: CoreApiParts) -> Self {
        Self(Arc::new(Context {
            answers: answer_cache(&parts.clock),
            uploads: upload_cache(&parts.clock),
            errors: ApiErrors {
                logger: parts.logger,
                os_paths: OsPaths::new(parts.os_paths),
            },
            use_cases: parts.use_cases,
            identity: parts.identity,
            tasks: parts.tasks,
            events: parts.events,
            mounts: parts.mounts,
            user_data: parts.user_data,
            modules: parts.modules,
            max_upload_bytes: parts.max_upload_bytes,
            version: parts.version,
            start_id: parts.start_id,
            validate_responses: parts.validate_responses,
        }))
    }

    /// Serves a JSON route: validates the request against its contract, resolves the caller through the
    /// `IdentityProvider`, runs a mutating request at most once per idempotency key, calls the use case
    /// and maps the result to its response. A mutating request ends also when the future is dropped.
    pub fn call<'a>(
        &'a self,
        name: RouteName,
        request: ApiRequest,
        meta: &'a RequestMeta,
    ) -> BoxFuture<'a, Result<Answer, ApiError>> {
        let answered = async move {
            let answer = match name.route() {
                Some(route) => self.0.handle(route, request, meta).await,
                None => Err(DomainError::new(
                    DomainErrorCode::Unsupported,
                    format!("No route {}", name.as_str()),
                )),
            };
            answer.map_err(|error| self.0.errors.body(&error))
        };
        answered.boxed()
    }

    /// Serves a stream route (F-19, ADR-0014): a file, or a request whose body is one. Failures are
    /// answers too, with the error body of the contracts.
    pub fn stream(&self, request: StreamRequest) -> BoxFuture<'_, StreamResponse> {
        respond(&self.0, request).boxed()
    }

    /// Opens the event protocol of one client connection (`WS /api/v1/events` over HTTP). `client_id`
    /// is unique per transport.
    pub fn open_events(
        &self,
        caller: &UserIdentity,
        client_id: String,
        sink: Arc<dyn EventSink>,
    ) -> EventSession {
        EventSession::new(Arc::clone(&self.0), caller.id.clone(), client_id, sink)
    }

    /// The caller of a request that has no route contract (an event connection).
    pub async fn identify(&self, meta: &RequestMeta) -> Result<UserIdentity, ApiError> {
        let identified = self.0.identity.identify(meta).await;
        identified.map_err(|error| self.0.errors.body(&error))
    }

    /// The error body of a failure the transport detects itself (CSRF, malformed framing).
    pub fn error_body(&self, error: &DomainError) -> ApiError {
        self.0.errors.body(error)
    }

    /// Build version of the deployed application.
    pub fn version(&self) -> &str {
        &self.0.version
    }
}
