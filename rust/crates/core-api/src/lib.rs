//! The core API without a transport: routes by name, streams, events and the mapping to the contracts.

mod dispatch;
mod events;
mod handlers;
mod mapping;
pub mod modules;
mod streams;
#[cfg(feature = "testing")]
pub mod testing;
pub mod wire;

pub use dispatch::{
    Answer, ApiRequest, BadPath, BaseRevision, CoreApi, CoreApiParts, RouteMatch, match_route,
};
pub use events::{EventListener, EventSession, EventSink, EventSource, EventSubscription};
pub use handlers::is_core_route;
pub use streams::{
    APP_HEADERS, RequestedRange, ResponseBody, ResponseHeaders, StreamRequest, StreamResponse,
    parse_range, status_of,
};
