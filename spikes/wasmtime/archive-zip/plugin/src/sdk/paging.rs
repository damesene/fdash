//! Pages of a listing.

use std::ops::Range;

use super::errors::failure;
use crate::fdash::plugin::types::{ErrorCode, PluginError};

/// Entries per page, so that a page stays a small message.
const PAGE: usize = 1000;

/// Which of `length` entries belong to the page at `cursor`, and the cursor of the next one.
pub(crate) fn page(
    length: usize,
    cursor: Option<&str>,
) -> Result<(Range<usize>, Option<String>), PluginError> {
    let start = cursor.map_or(Some(0), |cursor| cursor.parse().ok());
    let start = start
        .filter(|start| *start <= length)
        .ok_or_else(|| failure(ErrorCode::InvalidInput, "Unknown listing cursor"))?;
    let end = length.min(start + PAGE);
    Ok((start..end, (end < length).then(|| end.to_string())))
}
