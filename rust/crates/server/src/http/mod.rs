//! Counterpart of `apps/server/src/transport/http`: the core API over HTTP. Everything that is HTTP is
//! here and nothing else: the framing, the CSRF and Origin rules, the size of a body.

mod connection;
mod incoming_body;
mod json_body;
mod origin_guard;
mod outgoing;
mod serve;
mod transport;

pub use serve::{HttpOptions, serve};
pub(crate) use transport::CAPABILITY_PATH;
