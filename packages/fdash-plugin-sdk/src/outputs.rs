//! The outputs of an operation.

use crate::Outgoing;
pub use crate::bindings::host::fdash::plugin::outputs::mkdir;
use crate::bindings::host::fdash::plugin::outputs::{OutputDecision, begin};
use crate::types::{PluginError, VfsPath};

/// Starts an output file; None when the plan's conflict policy keeps the one that exists.
pub async fn create(
    call: u32,
    path: VfsPath,
    mtime_ms: Option<i64>,
) -> Result<Option<Outgoing>, PluginError> {
    let stream = Outgoing::open(call).await?;
    match begin(call, path, stream.id(), mtime_ms).await? {
        OutputDecision::Write => Ok(Some(stream)),
        OutputDecision::Skip => Ok(None),
    }
}
