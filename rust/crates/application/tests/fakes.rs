//! Counterpart of `packages/application/src/testing/fakes.test.ts` and `in-memory-vfs.test.ts`: the
//! fakes keep what the ports promise.
#![expect(
    clippy::unwrap_used,
    reason = "a test ends where its own setup is wrong"
)]

mod fakes {
    pub(crate) mod files;
    pub(crate) mod files_more;
    pub(crate) mod mounts;
    pub(crate) mod plugin_mounts;
    pub(crate) mod stores;
    pub(crate) mod transport;
}
