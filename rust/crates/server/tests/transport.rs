//! No counterpart: the tests of the HTTP transport over a real connection, one module for each test file of
//! `apps/server/src/transport`. What another core can prove as well is in `tooling/conformance`.
#![expect(
    clippy::disallowed_methods,
    clippy::expect_used,
    clippy::indexing_slicing,
    clippy::unwrap_used,
    reason = "tests write files and end where their own setup is wrong"
)]

mod support;

mod transport {
    pub(crate) mod event_socket;
    pub(crate) mod http_server;
    pub(crate) mod static_fallback;
    pub(crate) mod upload_job;
}
