//! Dropping a pending plugin change: for a cancel, and for the one that takes its place.

#![expect(
    clippy::disallowed_methods,
    reason = "runs on a thread for file work (`run_blocking`)"
)]

use std::path::{Path, PathBuf};
use std::{fs, io};

use fdash_domain::{DomainError, DomainErrorCode, PluginId};
use fdash_json::Json;

use super::error::io_error;
use super::pending_area::{PendingArea, is_in_place};
use super::pending_records::MovingPackage;
use super::staging::remove_all;
use crate::system::{error_code, rename_with_retry};

impl PendingArea {
    /// Refuses a new change of a plugin whose last one is in place and not finished: without its files nobody
    /// would know any more whose data the plugin finds.
    pub(super) fn check_finished(&self, id: &PluginId) -> Result<(), DomainError> {
        if !is_in_place(&self.folder_of(id)) {
            return Ok(());
        }
        let message = format!("The last change of '{id}' is not finished; restart fdash first");
        let details = [
            ("pluginId", id.as_str().into()),
            ("reason", "restartFirst".into()),
        ];
        Err(DomainError::new(DomainErrorCode::Conflict, message).with_details(details))
    }

    /// An empty folder for a new change; the plugin's previous one is dropped. `message` says what failed.
    pub(super) fn begin(&self, id: &PluginId, message: &str) -> Result<PathBuf, DomainError> {
        self.check_finished(id)?;
        let folder = self.folder_of(id);
        self.drop_change(id)
            .and_then(|()| remove_all(&folder))
            .and_then(|()| fs::create_dir_all(&folder))
            .map_err(|error| io_error(message, &error))?;
        Ok(folder)
    }

    /// Drops the change that waits for the next start. A stop after any step leaves either that change or nothing of
    /// it: a version that a failed start left aside goes back first, as it may be the only copy, and `moving.json`
    /// goes before the package, as alone it says that the package is in place. Files that cannot be removed stay for
    /// the next start.
    pub(super) fn drop_change(&self, id: &PluginId) -> io::Result<()> {
        let folder = self.folder_of(id);
        remove_all(&folder.join("remove.json"))?;
        if is_in_place(&folder) {
            return Ok(());
        }
        let package = folder.join("package");
        if package.is_dir() {
            let previous = folder.join("previous");
            if previous.is_dir() && self.installed_version(id).is_none() {
                self.put_back(id.as_str(), &previous)?;
            }
            remove_all(&folder.join(MovingPackage::FILE))?;
            // In one step: a package that lost some of its files would still wait.
            let dropped = folder.join("dropped");
            remove_all(&dropped)?;
            rename_with_retry(&package, &dropped)?;
        }
        if let Err(error) = remove_all(&folder) {
            self.note_rest(id, &error);
        }
        Ok(())
    }

    pub(super) fn put_back(&self, plugin_id: &str, previous: &Path) -> io::Result<()> {
        let installed = self.plugins_dir.join(plugin_id);
        remove_all(&installed)?;
        rename_with_retry(previous, &installed)
    }

    pub(super) fn note_rest(&self, id: &PluginId, error: &io::Error) {
        let id = ("pluginId", Json::from(id.as_str()));
        let message = "The rest of a pending plugin change cannot be removed";
        let reason = ("reason", error_code(error).into());
        self.logger.warn(message, [id, reason]);
    }
}
