//! Port: makes unique ids.

use std::fmt;

/// Unique identifiers that sort by creation time at millisecond resolution (`UUIDv7` in the default
/// adapter). Ids created within the same millisecond have no defined order; callers that need a total
/// order sort by timestamp first.
pub trait IdGenerator: fmt::Debug + Send + Sync {
    /// A text every id type accepts.
    fn next(&self) -> String;
}
