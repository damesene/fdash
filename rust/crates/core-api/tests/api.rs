//! The core API as a transport uses it.
#![expect(
    clippy::panic,
    clippy::unwrap_used,
    reason = "a test ends where its own setup is wrong"
)]

mod support;

mod api {
    pub(crate) mod dispatcher;
    pub(crate) mod events;
    pub(crate) mod limits;
}
