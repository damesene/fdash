//! The changes of plugins that wait for the next start, as folders on disk.

#![expect(
    clippy::disallowed_methods,
    reason = "runs on a thread for file work (`run_blocking`)"
)]

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::{fs, io};

use fdash_application::plugins::PluginPendingChange;
use fdash_application::ports::{AppliedPluginChange, Logger, PendingPluginChange};
use fdash_domain::{DomainError, DomainErrorCode, PluginId};
use fdash_json::{Json, WireText};

use super::error::{io_error, not_found, storing_failed};
use super::pending_records::{MovingPackage, PendingSource};
use super::staging::remove_all;
use crate::plugins::discovery::{newest_first, sub_folders};
use crate::plugins::manifest::manifest_from_json;
use crate::server::StateFile;
use crate::system::{error_code, rename_with_retry};

/// The changes that wait for the next start, `<plugins_dir>/.pending`: one folder per plugin with
/// `package/` (with `source.json`) or `remove.json`. A folder stays until everything about its change is done
/// ([`PendingArea::finish`]), so a start that stopped anywhere is finished by the next one.
#[derive(Debug, Clone)]
pub(super) struct PendingArea {
    pub(super) plugins_dir: PathBuf,
    pub(super) data_dir: PathBuf,
    pub(super) logger: Arc<dyn Logger>,
}

/// How far a folder of the pending area is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Progress {
    /// Waits for a start, also after one that failed.
    Waiting,
    /// The package is in its place, the rest is not done.
    Moved,
    /// Only files nobody needs are left, or a confirmation stopped before the package arrived.
    Over,
}

impl Progress {
    fn of(folder: &Path) -> Self {
        if folder.join("remove.json").is_file() || folder.join("package").is_dir() {
            Self::Waiting
        } else if folder.join(MovingPackage::FILE).is_file() {
            Self::Moved
        } else {
            Self::Over
        }
    }
}

impl PendingArea {
    fn folder(&self) -> PathBuf {
        self.plugins_dir.join(".pending")
    }

    pub(super) fn folder_of(&self, id: &PluginId) -> PathBuf {
        self.folder().join(id.as_str())
    }

    /// The newest installed version folder of a plugin, as discovery picks it.
    pub(super) fn installed_version(&self, id: &PluginId) -> Option<String> {
        let mut versions = sub_folders(&self.plugins_dir.join(id.as_str())).ok()?;
        versions.sort_by(|a, b| newest_first(a, b));
        versions.into_iter().next()
    }

    /// An empty folder for a new change; the plugin's previous one is dropped.
    pub(super) fn begin(&self, id: &PluginId) -> io::Result<PathBuf> {
        let folder = self.folder_of(id);
        remove_all(&folder)?;
        fs::create_dir_all(&folder)?;
        Ok(folder)
    }

    /// The plugins with a folder here, by id. Anything else in the area is not fdash's.
    fn ids(&self) -> Vec<PluginId> {
        let Ok(entries) = fs::read_dir(self.folder()) else {
            return Vec::new();
        };
        let names = entries.filter_map(|entry| entry.ok()?.file_name().into_string().ok());
        let mut ids: Vec<_> = names
            .filter_map(|name| PluginId::parse(&name).ok())
            .collect();
        ids.sort_by(|a, b| a.as_str().cmp(b.as_str()));
        ids
    }

    /// Whether a change of the plugin waits for the next start. One that was carried out and only has to be finished
    /// cannot be cancelled any more.
    pub(super) fn is_waiting(&self, id: &PluginId) -> bool {
        Progress::of(&self.folder_of(id)) == Progress::Waiting
    }

    /// The changes that wait for the next start, in the order of applying.
    pub(super) fn waiting(&self) -> Vec<PendingPluginChange> {
        let ids = self.ids().into_iter();
        self.changes(ids.filter(|id| self.is_waiting(id)))
    }

    /// The changes of these plugins in the order of applying (brief 8.4): removals, then upgrades, then
    /// installs. A folder that cannot be read is left out and logged; it stays until the owner cancels
    /// it.
    fn changes(&self, ids: impl Iterator<Item = PluginId>) -> Vec<PendingPluginChange> {
        let mut changes = Vec::new();
        for id in ids {
            match self.change_of(&id) {
                Some(change) => changes.push(change),
                None => self.logger.warn(
                    "A pending plugin change cannot be read",
                    [("pluginId", id.as_str().into())],
                ),
            }
        }
        changes.sort_by_key(|change| match change.change {
            PluginPendingChange::Remove => 0,
            PluginPendingChange::Upgrade { .. } => 1,
            PluginPendingChange::Install { .. } => 2,
        });
        changes
    }

    /// Has the plugin removed at the next start, instead of any other change of it.
    pub(super) fn stage_removal(
        &self,
        id: &PluginId,
        delete_data: bool,
    ) -> Result<PendingPluginChange, DomainError> {
        let message = "The removal could not be staged";
        let folder = self.begin(id).map_err(|error| io_error(message, &error))?;
        let removal = [(WireText::from("deleteData"), Json::Bool(delete_data))];
        StateFile::new(folder.join("remove.json"))
            .write(&Json::Object(removal.into_iter().collect()))
            .map_err(|reason| storing_failed(message, reason))?;
        Ok(removal_of(id, delete_data))
    }

    pub(super) fn change_of(&self, id: &PluginId) -> Option<PendingPluginChange> {
        let folder = self.folder_of(id);
        if let Ok(Some(removal)) = StateFile::new(folder.join("remove.json")).read() {
            let &Json::Bool(delete_data) = removal.as_object()?.get("deleteData")? else {
                return None;
            };
            return Some(removal_of(id, delete_data));
        }
        let moving = MovingPackage::read(&folder);
        let (version, manifest) = if Progress::of(&folder) == Progress::Moved {
            (moving.as_ref()?.version.clone(), None)
        } else {
            let raw = StateFile::new(folder.join("package").join("manifest.json")).read();
            let manifest = manifest_from_json(raw.ok()??).ok()?;
            if manifest.id != *id {
                return None;
            }
            (manifest.version.clone(), Some(manifest))
        };
        let source = PendingSource::read(&folder)?;
        // After a start that stopped, the version before may be the one that moved aside.
        let is_upgrade = moving.is_some_and(|moving| moving.is_upgrade)
            || (manifest.is_some() && self.installed_version(id).is_some());
        Some(PendingPluginChange {
            plugin_id: id.as_str().to_owned(),
            change: if is_upgrade {
                PluginPendingChange::Upgrade { version }
            } else {
                PluginPendingChange::Install { version }
            },
            manifest,
            delete_data: false,
            repository: source.repository,
            keep_data: source.keep_data,
        })
    }

    /// Carries out every pending change at startup (brief 8.4), removals first: the plugin's folder is
    /// deleted (and its data folder when asked), an upgrade replaces the installed version folder, an
    /// install moves the package in. A change that fails is reported, its files are put back as far as
    /// possible and it stays pending. One that succeeds stays here until it is finished, and is answered
    /// again by every start until then.
    pub(super) fn apply(&self) -> Vec<AppliedPluginChange> {
        self.remove_rests();
        let changes = self.changes(self.ids().into_iter()).into_iter();
        let applied = changes.map(|change| {
            let folder = self.folder().join(&change.plugin_id);
            let done = match Progress::of(&folder) {
                Progress::Moved => Ok(()),
                _ => self.apply_one(&change, &folder),
            };
            let error = done.err().map(|reason| apply_error(&change, reason));
            AppliedPluginChange { change, error }
        });
        applied.collect()
    }

    /// Forgets a change that was carried out. What marks it goes first: a file of the rest may be held open (on
    /// Windows), and the next start tries again to remove it.
    pub(super) fn finish(&self, plugin_id: &str) -> Result<(), DomainError> {
        let id = PluginId::parse(plugin_id)
            .map_err(|_| not_found(format!("No plugin '{plugin_id}'"), plugin_id))?;
        let folder = self.folder_of(&id);
        let message = "The rest of an applied plugin change could not be removed";
        remove_all(&folder.join(MovingPackage::FILE))
            .and_then(|()| remove_all(&folder.join("remove.json")))
            .and_then(|()| remove_all(&folder))
            .map_err(|error| io_error(message, &error))
    }

    /// Removes the folders of finished changes. Never shown and never applied, they would stay for good (M5-14).
    fn remove_rests(&self) {
        for id in self.ids() {
            let folder = self.folder_of(&id);
            if Progress::of(&folder) != Progress::Over {
                continue;
            }
            let id = ("pluginId", Json::from(id.as_str()));
            let message = "Removing the rest of a pending plugin change that was applied";
            self.logger.info(message, [id.clone()]);
            if let Err(error) = remove_all(&folder) {
                let message = "The rest of a pending plugin change cannot be removed";
                let reason = ("reason", error_code(&error).into());
                self.logger.warn(message, [id, reason]);
            }
        }
    }

    fn apply_one(&self, change: &PendingPluginChange, pending: &Path) -> Result<(), &'static str> {
        let (version, is_upgrade) = match &change.change {
            PluginPendingChange::Remove => {
                return self.remove(change).map_err(|error| error_code(&error));
            }
            PluginPendingChange::Install { version } => (version, false),
            PluginPendingChange::Upgrade { version } => (version, true),
        };
        let moving = MovingPackage {
            version: version.clone(),
            is_upgrade,
        };
        moving.write(pending)?;
        self.move_in(change, pending, version)
            .map_err(|error| error_code(&error))
    }

    fn remove(&self, change: &PendingPluginChange) -> io::Result<()> {
        remove_all(&self.plugins_dir.join(&change.plugin_id))?;
        if change.delete_data {
            remove_all(&self.data_dir.join(&change.plugin_id))?;
        }
        Ok(())
    }

    /// The version before moves aside, so a failure can put it back.
    fn move_in(
        &self,
        change: &PendingPluginChange,
        pending: &Path,
        version: &str,
    ) -> io::Result<()> {
        let installed = self.plugins_dir.join(&change.plugin_id);
        let previous = pending.join("previous");
        // Without a version in its place, what is aside is the only copy: a start stopped here.
        let has_version = sub_folders(&installed).is_ok_and(|versions| !versions.is_empty());
        if has_version || !previous.is_dir() {
            remove_all(&previous)?;
            if has_version {
                rename_with_retry(&installed, &previous)?;
            }
        }
        let moved = fs::create_dir_all(&installed)
            .and_then(|()| rename_with_retry(&pending.join("package"), &installed.join(version)));
        moved.or_else(|failure| {
            if previous.is_dir() {
                remove_all(&installed)?;
                rename_with_retry(&previous, &installed)?;
            }
            Err(failure)
        })
    }
}

fn removal_of(id: &PluginId, delete_data: bool) -> PendingPluginChange {
    PendingPluginChange {
        plugin_id: id.as_str().to_owned(),
        change: PluginPendingChange::Remove,
        manifest: None,
        delete_data,
        repository: None,
        keep_data: false,
    }
}

fn apply_error(change: &PendingPluginChange, reason: &'static str) -> DomainError {
    let verb = match change.change {
        PluginPendingChange::Remove => "removed",
        PluginPendingChange::Upgrade { .. } => "upgraded",
        PluginPendingChange::Install { .. } => "installed",
    };
    let message = format!("The plugin could not be {verb}");
    DomainError::new(DomainErrorCode::IoError, message).with_details([
        ("pluginId", change.plugin_id.as_str().into()),
        ("reason", reason.into()),
    ])
}
