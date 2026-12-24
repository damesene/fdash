//! Counterpart of `packages/adapters-node/src/http`.

mod request_headers;
mod ureq_http_client;

pub use ureq_http_client::UreqHttpClient;
