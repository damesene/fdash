//! Counterpart of `packages/core-api/src/mapping/path-query.ts`.

use fdash_domain::{DomainError, DomainErrorCode, VfsPath};
use fdash_json::WireText;

/// The text form of a path from a query string (`/media/a%2Fb`), as a `VfsPath`.
pub(crate) fn path_from_query(text: &WireText) -> Result<VfsPath, DomainError> {
    let parsed = text
        .as_str()
        .and_then(|text| VfsPath::parse_text(text).ok());
    parsed.ok_or_else(|| {
        DomainError::new(DomainErrorCode::ValidationError, "Invalid path")
            .with_details([("path", text.clone().into())])
    })
}
