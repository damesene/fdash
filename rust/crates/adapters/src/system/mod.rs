//! Counterpart of `system`, `events` and `identity` in `packages/adapters-node/src`: clock, ids,
//! log, end of the process, event bus, access policy and identity. Written by package B.

mod system_clock;

pub use system_clock::SystemClock;
