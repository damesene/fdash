//! What the route handlers share, and the way of a request to its handler.

use std::fmt;
use std::sync::Arc;

use fdash_application::mounts::RootResolver;
use fdash_application::ports::{IdentityProvider, Logger, RequestMeta, TaskSpawner};
use fdash_application::use_cases::UseCases;
use fdash_contracts::{Route, RouteName, UserDataDefinition};
use fdash_domain::{DomainError, DomainErrorCode};
use futures_util::future::{BoxFuture, FutureExt as _, ready};

use super::api_errors::ApiErrors;
use super::idempotency::{AnswerCache, UploadCache, idempotency_key, idempotency_scope};
use super::own_task::{guarded, in_own_task};
use super::prepare::{ApiRequest, Input, prepare};
use super::reply::{Answer, Reply};
use crate::events::EventSource;
use crate::handlers::{Handled, handler};
use crate::modules::ModuleRoute;
use crate::streams::is_stream_route;

/// What the route handlers share: the wired core and the facts of this deployment.
pub(crate) struct Context {
    pub(crate) use_cases: UseCases,
    pub(crate) identity: Arc<dyn IdentityProvider>,
    pub(crate) tasks: Arc<dyn TaskSpawner>,
    pub(crate) events: Arc<dyn EventSource>,
    pub(crate) mounts: RootResolver,
    pub(crate) user_data: &'static [&'static UserDataDefinition],
    pub(crate) max_upload_bytes: u64,
    pub(crate) version: String,
    pub(crate) start_id: String,
    pub(crate) validate_responses: bool,
    /// The routes that this crate does not serve itself.
    pub(crate) modules: Vec<ModuleRoute>,
    pub(crate) errors: ApiErrors,
    pub(crate) answers: AnswerCache,
    pub(crate) uploads: UploadCache,
}

impl fmt::Debug for Context {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        let mut fields = formatter.debug_struct("Context");
        fields.field("version", &self.version);
        fields.finish_non_exhaustive()
    }
}

impl Context {
    pub(crate) fn logger(&self) -> &(dyn Logger + 'static) {
        self.errors.logger.as_ref()
    }

    /// Serves a JSON route.
    pub(crate) async fn handle(
        self: &Arc<Self>,
        route: &'static Route,
        request: ApiRequest,
        meta: &RequestMeta,
    ) -> Result<Answer, DomainError> {
        let mut input = prepare(self.identity.as_ref(), route, request, meta).await?;
        let api = Arc::clone(self);
        if !route.mutating {
            return api.answer(route, input).await;
        }
        let Some(key) = idempotency_key(input.idempotency_key.take())? else {
            return self
                .to_the_end(async move { api.answer(route, input).await })
                .await;
        };
        let scope = idempotency_scope(input.caller()?, route);
        let fingerprint = input.fingerprint();
        self.to_the_end(async move {
            let work = Arc::clone(&api);
            let work = async move { Ok(work.answer(route, input).await) };
            let outcome = api.answers.run(&scope, &key, &fingerprint, work).await?;
            let Ok(answer) = outcome;
            answer
        })
        .await
    }

    /// Runs a change in a task of its own (`in_own_task`).
    pub(crate) async fn to_the_end<T: Send + 'static>(
        &self,
        work: impl Future<Output = Result<T, DomainError>> + Send + 'static,
    ) -> Result<T, DomainError> {
        in_own_task(self.tasks.as_ref(), work).await
    }

    async fn answer(&self, route: &'static Route, input: Input) -> Result<Answer, DomainError> {
        let handled = self.handled(route.name, input);
        let reply = guarded(self.logger(), handled).await?;
        self.written(route, reply)
    }

    /// Runs the handler of a JSON route, one of this crate or of a module.
    fn handled(&self, name: RouteName, input: Input) -> BoxFuture<'_, Handled> {
        if let Some(handle) = handler(name) {
            return handle(self, input);
        }
        if let Some(route) = self.modules.iter().find(|route| route.name == name) {
            return (route.handle)(input);
        }
        let message = if is_stream_route(name) {
            format!("The route {} answers with a stream", name.as_str())
        } else {
            format!("Nothing serves the route {}", name.as_str())
        };
        ready(Err(DomainError::new(DomainErrorCode::Unsupported, message))).boxed()
    }

    /// The answer as text. When responses are validated it is checked against the contract first, so both
    /// sides of the wire are checked against the same schema (ADR-0040, point 7).
    pub(crate) fn written(&self, route: &Route, reply: Reply) -> Result<Answer, DomainError> {
        if self.validate_responses
            && let Some(schema) = route.response
        {
            let issues = schema.check(reply.to_json().as_ref());
            if !issues.is_empty() {
                return Err(self.errors.mismatch(route, &issues));
            }
        }
        Ok(reply.into_answer())
    }
}
