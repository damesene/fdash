//! Counterpart of `packages/job-runtime/src/executor/temporary-file.ts`.

use fdash_application::ports::BlockingVfs;
use fdash_domain::{DomainError, DomainErrorCode, VfsPath};

/// Makes a temporary file or link of this job at `path` with `make`, which refuses an existing item.
/// One of the same name can only survive from a killed earlier attempt: it is removed and `make` runs
/// once more. Nothing is looked up when there is none, which is nearly always.
pub(super) fn make_temporary(
    provider: &dyn BlockingVfs,
    path: &VfsPath,
    mut make: impl FnMut() -> Result<(), DomainError>,
) -> Result<(), DomainError> {
    match make() {
        Err(error) if error.code == DomainErrorCode::AlreadyExists => {
            remove_temporary(provider, path);
            make()
        }
        result => result,
    }
}

/// Removes a temporary file that is not needed any more. One that stays was announced, so the server
/// removes it when the job ends.
pub(super) fn remove_temporary(provider: &dyn BlockingVfs, path: &VfsPath) {
    let _removed = provider.remove(path, false);
}
