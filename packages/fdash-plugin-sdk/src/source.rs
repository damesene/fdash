//! The file that a provider opened or a rendition is made of.

use crate::Incoming;
use crate::bindings::host::fdash::plugin::source;
use crate::types::PluginError;

/// Up to `length` bytes from `offset`; fewer only at the end of the file.
pub async fn read(
    call: u32,
    mount: u32,
    offset: u64,
    length: u64,
) -> Result<Incoming, PluginError> {
    source::read(call, mount, offset, length)
        .await
        .map(Incoming::new)
}
