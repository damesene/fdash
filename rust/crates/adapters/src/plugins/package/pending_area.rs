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

use super::error::{io_error, storing_failed};
use super::staging::remove_all;
use crate::plugins::discovery::{newest_first, sub_folders};
use crate::plugins::manifest::manifest_from_json;
use crate::server::StateFile;
use crate::system::{error_code, rename_with_retry};

/// The changes that wait for the next start, `<plugins_dir>/.pending`: one folder per plugin with
/// `package/` (and `source.json`) or `remove.json`.
#[derive(Debug, Clone)]
pub(super) struct PendingArea {
    pub(super) plugins_dir: PathBuf,
    pub(super) data_dir: PathBuf,
    pub(super) logger: Arc<dyn Logger>,
}

/// What `source.json` says of the package beside it.
#[derive(Debug, Default)]
pub(super) struct PendingSource {
    /// The repository it came from; absent for an upload.
    pub(super) repository: Option<String>,
    pub(super) keep_data: bool,
}

impl PendingSource {
    /// Without the file it was staged by an fdash that knew only uploads.
    fn read(folder: &Path) -> Option<Self> {
        let Some(source) = StateFile::new(folder.join("source.json")).read().ok()? else {
            return Some(Self::default());
        };
        let source = source.as_object()?;
        let repository = match source.get("repository") {
            Some(from) => Some(from.as_text()?.as_str()?.to_owned()),
            None => None,
        };
        Some(Self {
            repository,
            keep_data: source.get("keepData") == Some(&Json::Bool(true)),
        })
    }

    pub(super) fn write(&self, folder: &Path) -> Result<(), &'static str> {
        let repository = self.repository.as_deref();
        let repository = repository.map(|from| (WireText::from("repository"), from.into()));
        let keep_data = ("keepData".into(), Json::Bool(self.keep_data));
        let source = repository.into_iter().chain([keep_data]).collect();
        StateFile::new(folder.join("source.json")).write(&Json::Object(source))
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

    /// The pending changes in the order of applying (brief 8.4): removals, then upgrades, then
    /// installs. A folder that cannot be read is left out and logged; it stays until the owner cancels
    /// it.
    pub(super) fn changes(&self) -> Vec<PendingPluginChange> {
        let mut changes = Vec::new();
        for id in self.ids() {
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
        let raw = StateFile::new(folder.join("package").join("manifest.json")).read();
        let manifest = manifest_from_json(raw.ok()??).ok()?;
        if manifest.id != *id {
            return None;
        }
        let source = PendingSource::read(&folder)?;
        let version = manifest.version.clone();
        Some(PendingPluginChange {
            plugin_id: id.as_str().to_owned(),
            change: match self.installed_version(id) {
                None => PluginPendingChange::Install { version },
                Some(_) => PluginPendingChange::Upgrade { version },
            },
            manifest: Some(manifest),
            delete_data: false,
            repository: source.repository,
            keep_data: source.keep_data,
        })
    }

    /// Carries out every pending change at startup (brief 8.4), removals first: the plugin's folder is
    /// deleted (and its data folder when asked), an upgrade replaces the installed version folder, an
    /// install moves the package in. A change that fails is reported, its files are put back as far as
    /// possible and it stays pending.
    pub(super) fn apply(&self) -> Vec<AppliedPluginChange> {
        self.remove_finished();
        let changes = self.changes().into_iter();
        let applied = changes.map(|change| {
            let folder = self.folder().join(&change.plugin_id);
            let done = self
                .apply_one(&change, &folder)
                .and_then(|()| remove_all(&folder));
            let error = done.err().map(|error| apply_error(&change, &error));
            AppliedPluginChange { change, error }
        });
        applied.collect()
    }

    /// Removes pending folders with neither `remove.json` nor `package/`: a change applied by a start
    /// that stopped before it removed the folder (the package was moved into place, an upgrade's
    /// `previous/` copy may remain). Never shown and never applied, they would stay for good (M5-14).
    fn remove_finished(&self) {
        for id in self.ids() {
            let folder = self.folder_of(&id);
            if folder.join("remove.json").is_file() || folder.join("package").is_dir() {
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

    fn apply_one(&self, change: &PendingPluginChange, pending: &Path) -> io::Result<()> {
        let installed = self.plugins_dir.join(&change.plugin_id);
        let move_in = |version: &str| {
            fs::create_dir_all(&installed)?;
            rename_with_retry(&pending.join("package"), &installed.join(version))
        };
        match &change.change {
            PluginPendingChange::Remove => {
                remove_all(&installed)?;
                if change.delete_data {
                    remove_all(&self.data_dir.join(&change.plugin_id))?;
                }
                Ok(())
            }
            PluginPendingChange::Install { version } => move_in(version),
            PluginPendingChange::Upgrade { version } => {
                // The old version folders move aside, so a failure can put them back.
                let previous = pending.join("previous");
                remove_all(&previous)?;
                if installed.is_dir() {
                    rename_with_retry(&installed, &previous)?;
                }
                move_in(version).or_else(|failure| {
                    remove_all(&installed)?;
                    if previous.is_dir() {
                        rename_with_retry(&previous, &installed)?;
                    }
                    Err(failure)
                })
            }
        }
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

fn apply_error(change: &PendingPluginChange, error: &io::Error) -> DomainError {
    let verb = match change.change {
        PluginPendingChange::Remove => "removed",
        PluginPendingChange::Upgrade { .. } => "upgraded",
        PluginPendingChange::Install { .. } => "installed",
    };
    let message = format!("The plugin could not be {verb}");
    DomainError::new(DomainErrorCode::IoError, message).with_details([
        ("pluginId", change.plugin_id.as_str().into()),
        ("reason", error_code(error).into()),
    ])
}
