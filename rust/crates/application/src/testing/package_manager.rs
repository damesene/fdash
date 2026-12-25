//! Plugin packages played by the test.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};

use async_trait::async_trait;
use fdash_domain::{DomainError, DomainErrorCode};
use futures_util::TryStreamExt as _;

use super::recording::lock;
use crate::plugins::{PluginManifestInfo, PluginPendingChange};
use crate::ports::{
    AppliedPluginChange, PendingPluginChange, PluginChangeEffect, PluginPackageManager,
    PluginPackageUpload, StagedPluginPackage,
};

/// Plugin packages played by the test. Applying pending changes moves them into `installed` (or fails
/// for the ids in `failing`), as the file adapter does on disk.
#[derive(Debug, Default)]
pub struct InMemoryPluginPackageManager {
    /// The manifest an upload with this file name holds.
    pub packages: HashMap<String, PluginManifestInfo>,
    /// Versions of the plugins already there.
    pub installed: Mutex<HashMap<String, String>>,
    pub builtin: HashSet<String>,
    pub failing: HashSet<String>,
    /// `delete_data` fails.
    pub keeps_data: AtomicBool,
    /// `finish_applied` fails, as after a stop before it.
    pub stays_unfinished: AtomicBool,
    /// The plugins whose data was deleted without removing them.
    pub data_deleted: Mutex<Vec<String>>,
    state: Mutex<Packages>,
}

#[derive(Debug, Default)]
struct Packages {
    /// With the repository each came from.
    staged: HashMap<String, (PluginManifestInfo, Option<String>)>,
    pending: BTreeMap<String, PendingPluginChange>,
    /// Applied and not finished.
    applied: BTreeMap<String, PendingPluginChange>,
    tokens: u32,
}

fn error(code: DomainErrorCode, message: &str, plugin_id: &str) -> DomainError {
    DomainError::new(code, message).with_details([("pluginId", plugin_id.into())])
}

impl InMemoryPluginPackageManager {
    fn stage(&self, change: PendingPluginChange) -> PendingPluginChange {
        let mut state = lock(&self.state);
        let id = change.plugin_id.clone();
        state.applied.remove(&id);
        state.pending.insert(id, change.clone());
        change
    }
}

#[async_trait]
impl PluginPackageManager for InMemoryPluginPackageManager {
    fn change_effect(&self) -> PluginChangeEffect {
        PluginChangeEffect::AfterRestart
    }

    async fn stage_install(
        &self,
        upload: PluginPackageUpload,
    ) -> Result<StagedPluginPackage, DomainError> {
        let origin = upload.origin;
        // Read to the end, as the file adapter does.
        upload.data.try_for_each(|_| async { Ok(()) }).await?;
        let manifest = self.packages.get(&upload.file_name).ok_or_else(|| {
            let message = "manifest.json is missing";
            DomainError::new(DomainErrorCode::ValidationError, message)
        })?;
        let id = manifest.id.as_str();
        let conflict = |message| Err(error(DomainErrorCode::Conflict, message, id));
        if self.builtin.contains(id) {
            return conflict("This is a built-in plugin");
        }
        let current = lock(&self.installed).get(id).cloned();
        if let Some(origin) = &origin
            && (origin.plugin_id != id || origin.version != manifest.version)
        {
            let message = "The package is another one";
            return Err(error(DomainErrorCode::ValidationError, message, id));
        }
        let replaces = origin
            .as_ref()
            .is_some_and(|from| from.replaces_same_version);
        if current.as_ref() == Some(&manifest.version) && !replaces {
            return conflict("This version is installed already");
        }
        let mut state = lock(&self.state);
        state.tokens += 1;
        let token = format!("staged-token-{:04}", state.tokens);
        let repository = origin.map(|from| from.repository);
        let staged = (manifest.clone(), repository);
        state.staged.insert(token.clone(), staged);
        Ok(StagedPluginPackage {
            token,
            plugin_id: id.to_owned(),
            name: manifest.name.clone(),
            description: None,
            version: manifest.version.clone(),
            permissions: manifest.permissions.clone(),
            upgrade_from: current,
            is_downgrade: false,
            is_other_source: false,
            expires_at: 15 * 60_000,
        })
    }

    async fn commit(
        &self,
        token: &str,
        keep_data: bool,
    ) -> Result<PendingPluginChange, DomainError> {
        let (manifest, repository) = lock(&self.state).staged.remove(token).ok_or_else(|| {
            let message = "No staged package with this token";
            DomainError::new(DomainErrorCode::NotFound, message)
        })?;
        let version = manifest.version.clone();
        let change = if lock(&self.installed).contains_key(manifest.id.as_str()) {
            PluginPendingChange::Upgrade { version }
        } else {
            PluginPendingChange::Install { version }
        };
        Ok(self.stage(PendingPluginChange {
            plugin_id: manifest.id.as_str().to_owned(),
            change,
            manifest: Some(manifest),
            delete_data: false,
            repository,
            keep_data,
        }))
    }

    async fn stage_remove(
        &self,
        plugin_id: &str,
        delete_data: bool,
    ) -> Result<PendingPluginChange, DomainError> {
        if self.builtin.contains(plugin_id) {
            let message = "Built-in plugins cannot be removed";
            return Err(error(DomainErrorCode::Conflict, message, plugin_id));
        }
        if !lock(&self.installed).contains_key(plugin_id) {
            return Err(error(
                DomainErrorCode::NotFound,
                "No such plugin",
                plugin_id,
            ));
        }
        Ok(self.stage(PendingPluginChange {
            plugin_id: plugin_id.to_owned(),
            change: PluginPendingChange::Remove,
            manifest: None,
            delete_data,
            repository: None,
            keep_data: false,
        }))
    }

    async fn cancel_pending(&self, plugin_id: &str) -> Result<(), DomainError> {
        let cancelled = lock(&self.state).pending.remove(plugin_id);
        let missing = || error(DomainErrorCode::NotFound, "No pending change", plugin_id);
        cancelled.map(drop).ok_or_else(missing)
    }

    async fn list_pending(&self) -> Result<Vec<PendingPluginChange>, DomainError> {
        Ok(lock(&self.state).pending.values().cloned().collect())
    }

    async fn delete_data(&self, plugin_id: &str) -> Result<(), DomainError> {
        if self.keeps_data.load(Ordering::Relaxed) {
            let message = "The data is in use";
            return Err(error(DomainErrorCode::IoError, message, plugin_id));
        }
        lock(&self.data_deleted).push(plugin_id.to_owned());
        Ok(())
    }

    async fn finish_applied(&self, plugin_id: &str) -> Result<(), DomainError> {
        if self.stays_unfinished.load(Ordering::Relaxed) {
            let message = "The files are in use";
            return Err(error(DomainErrorCode::IoError, message, plugin_id));
        }
        lock(&self.state).applied.remove(plugin_id);
        Ok(())
    }

    async fn apply_pending(&self) -> Vec<AppliedPluginChange> {
        let mut state = lock(&self.state);
        let mut installed = lock(&self.installed);
        state.staged.clear();
        let mut changes: Vec<_> = state.pending.values().cloned().collect();
        changes.sort_by_key(|change| match change.change {
            PluginPendingChange::Remove => 0,
            PluginPendingChange::Upgrade { .. } => 1,
            PluginPendingChange::Install { .. } => 2,
        });
        let unfinished: Vec<_> = state.applied.values().cloned().collect();
        let unfinished = unfinished.into_iter().map(|change| AppliedPluginChange {
            change,
            error: None,
            is_in_place: true,
        });
        let applied = changes.into_iter().map(|change| {
            let id = change.plugin_id.clone();
            if self.failing.contains(&id) {
                let message = "The package could not be moved";
                let error = Some(DomainError::new(DomainErrorCode::IoError, message));
                return AppliedPluginChange {
                    change,
                    error,
                    is_in_place: false,
                };
            }
            state.pending.remove(&id);
            state.applied.insert(id.clone(), change.clone());
            match &change.change {
                PluginPendingChange::Remove => installed.remove(&id),
                PluginPendingChange::Install { version }
                | PluginPendingChange::Upgrade { version } => installed.insert(id, version.clone()),
            };
            let error = None;
            AppliedPluginChange {
                change,
                error,
                is_in_place: true,
            }
        });
        unfinished.chain(applied).collect()
    }
}
