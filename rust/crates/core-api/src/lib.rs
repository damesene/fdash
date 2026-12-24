//! Counterpart of `packages/core-api`: the core API without a transport.

mod dispatch;
mod events;
mod handlers;
mod mapping;
mod streams;
pub mod wire;

pub use dispatch::{
    Answer, ApiRequest, BadPath, BaseRevision, CoreApi, CoreApiParts, RouteMatch, match_route,
};
pub use events::{EventListener, EventSession, EventSink, EventSource, EventSubscription};
pub use streams::{
    APP_HEADERS, RequestedRange, ResponseBody, ResponseHeaders, StreamRequest, StreamResponse,
    parse_range, status_of,
};
