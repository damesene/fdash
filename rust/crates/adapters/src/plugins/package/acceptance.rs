//! Whether a package may take the place of what is installed, and is the one its repository names.

use fdash_application::ports::PackageOrigin;
use fdash_domain::{DomainError, DomainErrorCode, PluginId, SemanticVersion};

use super::error::{about, conflict};

/// Refuses a package that is another plugin or version than its repository says.
pub(super) fn check_origin(
    id: &PluginId,
    version: &str,
    origin: Option<&PackageOrigin>,
) -> Result<(), DomainError> {
    let Some(origin) = origin else { return Ok(()) };
    if origin.plugin_id == id.as_str() && origin.version == version {
        return Ok(());
    }
    let message = format!(
        "The repository names {} {}, and the package is {id} {version}",
        origin.plugin_id, origin.version
    );
    Err(about(
        DomainErrorCode::ValidationError,
        message,
        id.as_str(),
    ))
}

/// Refuses the version that is installed already, unless it comes from another source now.
pub(super) fn check_installed(
    id: &PluginId,
    version: &str,
    installed: Option<&str>,
    origin: Option<&PackageOrigin>,
) -> Result<(), DomainError> {
    let replaces_same = origin.is_some_and(|origin| origin.replaces_same_version);
    if installed != Some(version) || replaces_same {
        return Ok(());
    }
    let message = format!("Version {version} of '{id}' is installed already");
    Err(conflict(message, id))
}

/// Whether the first version is lower than the second.
pub(super) fn is_older(version: &str, than: &str) -> bool {
    let parsed = SemanticVersion::parse(version).zip(SemanticVersion::parse(than));
    parsed.is_some_and(|(version, than)| version.precedence(&than).is_lt())
}
