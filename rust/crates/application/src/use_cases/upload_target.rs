//! Counterpart of the choice of a target in `packages/application/src/use-cases/upload-file.ts`.

use std::sync::Arc;

use fdash_domain::{
    DomainError, DomainErrorCode, Entry, EntryKind, EntryName, VfsPath, numbered_name,
};

use super::UploadConflict;
use crate::ports::VfsProvider;

/// Numbered names tried for `Rename` before giving up.
const MAX_NUMBERED_NAMES: u64 = 10_000;

/// Where the upload goes: `wanted`, or with `Rename` the first free numbered name.
pub(super) async fn free_target(
    provider: &Arc<dyn VfsProvider>,
    wanted: &VfsPath,
    name: &EntryName,
    conflict: UploadConflict,
) -> Result<VfsPath, DomainError> {
    let taken = |message: &str| {
        Err(DomainError::new(DomainErrorCode::AlreadyExists, message)
            .with_details([("path", wanted.to_string().into())]))
    };
    let Some(existing) = found(provider, wanted).await? else {
        return Ok(wanted.clone());
    };
    match conflict {
        UploadConflict::Overwrite if existing.kind == EntryKind::File => Ok(wanted.clone()),
        UploadConflict::Fail | UploadConflict::Overwrite => taken("An item with this name exists"),
        UploadConflict::Rename => {
            let dir = wanted.parent().unwrap_or_else(|| wanted.clone());
            for number in 2..MAX_NUMBERED_NAMES {
                let candidate = dir.child(&numbered_name(name, number));
                if found(provider, &candidate).await?.is_none() {
                    return Ok(candidate);
                }
            }
            taken("No free numbered name was found")
        }
    }
}

async fn found(
    provider: &Arc<dyn VfsProvider>,
    path: &VfsPath,
) -> Result<Option<Entry>, DomainError> {
    match provider.stat(path).await {
        Ok(entry) => Ok(Some(entry)),
        Err(error) if error.code == DomainErrorCode::NotFound => Ok(None),
        Err(error) => Err(error),
    }
}
