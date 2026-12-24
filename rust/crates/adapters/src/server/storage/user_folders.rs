//! Counterpart of the user folders in `packages/adapters-node/src/storage/per-user-json-file.ts`.

use std::path::{Path, PathBuf};

use fdash_domain::{DomainError, DomainErrorCode, UserId};

use super::state_file::names_in;

/// The folder of a user's files below the configuration folder. A [`UserId`] has only letters, digits,
/// `-` and `_`, so it is safe as a folder name.
pub(super) fn user_folder(config_folder: &Path, user_id: &UserId) -> PathBuf {
    config_folder.join("users").join(user_id.as_str())
}

/// The users with stored files, by name. It blocks. `message` is the error's when the folder cannot be
/// read.
pub(super) fn stored_users(
    config_folder: &Path,
    message: &str,
) -> Result<Vec<UserId>, DomainError> {
    let names = names_in(&config_folder.join("users")).map_err(|reason| {
        DomainError::new(DomainErrorCode::IoError, message)
            .with_details([("file", "users".into()), ("reason", reason.into())])
    })?;
    let users = names.unwrap_or_default().into_iter();
    Ok(users.filter_map(|name| UserId::parse(&name).ok()).collect())
}
