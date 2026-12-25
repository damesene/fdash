//! Outgoing HTTP requests of plugins.

mod public_resolver;
mod request_headers;
mod ureq_http_client;

pub use ureq_http_client::UreqHttpClient;
