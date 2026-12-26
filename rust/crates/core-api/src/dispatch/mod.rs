//! From a request to its handler: checks, idempotency, errors.

mod api_errors;
mod context;
mod core_api;
mod idempotency;
mod own_task;
mod prepare;
mod reply;
mod route_table;

pub(crate) use api_errors::{ApiErrors, messages};
pub(crate) use context::Context;
pub use core_api::{CoreApi, CoreApiParts};
pub(crate) use idempotency::{idempotency_key, idempotency_scope};
pub(crate) use own_task::guarded;
pub use prepare::Input;
pub(crate) use prepare::prepare;
pub use prepare::{ApiRequest, BaseRevision};
pub use reply::Answer;
pub use reply::Reply;
pub use route_table::{BadPath, RouteMatch, match_route};
