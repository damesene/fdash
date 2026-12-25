//! Uploaded plugin packages on disk, from the upload to the next start (ADR-0012).

#![expect(
    clippy::disallowed_methods,
    reason = "runs on a thread for file work (`run_blocking`)"
)]

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use async_trait::async_trait;
use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use fdash_application::plugins::{PluginHostOffer, PluginPendingChange};
use fdash_application::ports::{
    AppliedPluginChange, Clock, Logger, PendingPluginChange, PluginChangeEffect,
    PluginPackageManager, PluginPackageUpload, StagedPluginPackage,
};
use fdash_domain::{DomainError, DomainErrorCode, PluginId};
use fdash_json::Json;
use tokio::runtime::Handle;

use super::acceptance::{check_installed, check_origin, is_older};
use super::error::{PackageError, conflict, io_error, not_found, storing_failed};
use super::pending_area::PendingArea;
use super::pending_records::PendingSource;
use super::staged_record::{StagedRecord, discard_expired};
use super::staging::{PluginPackageLimits, receive_package, remove_all, unpack_package};
use crate::plugins::random_bytes::random_bytes;
use crate::system::{rename_with_retry, run_blocking};

#[derive(Debug, Clone)]
pub struct FsPluginPackageManagerOptions {
    /// Installed plugins, `<plugins_dir>/<id>/<version>/`, with `.pending/` and `.staging/` (brief
    /// 8.3).
    pub plugins_dir: PathBuf,
    /// Built-in plugins; their ids cannot be installed or removed.
    pub builtin_dir: PathBuf,
    /// Plugin settings and data folders, `<data_dir>/<id>/`.
    pub data_dir: PathBuf,
    pub offer: PluginHostOffer,
    pub clock: Arc<dyn Clock>,
    pub logger: Arc<dyn Logger>,
    pub limits: PluginPackageLimits,
}

/// Plugin packages on disk (brief 8.4, ADR-0012). An upload is unpacked into `.staging/<token>/` and
/// checked; confirming moves it to `.pending/<id>/package/`, a removal writes
/// `.pending/<id>/remove.json`, `apply_pending` carries them out at the next start, and `finish_applied` forgets
/// them. Every change
/// stays below `plugins_dir` and the plugin's data folder; all renames stay on one filesystem. Only
/// the server process calls it (principle 5). What began ends, also when its caller went away.
#[derive(Debug, Clone)]
pub struct FsPluginPackageManager(Arc<Packages>);

#[derive(Debug)]
struct Packages {
    options: FsPluginPackageManagerOptions,
    pending: PendingArea,
    /// Held while the staged or the pending packages change (see [`Packages::alone`]).
    changing: Mutex<()>,
}

impl FsPluginPackageManager {
    pub fn new(options: FsPluginPackageManagerOptions) -> Self {
        let pending = PendingArea {
            plugins_dir: options.plugins_dir.clone(),
            data_dir: options.data_dir.clone(),
            logger: Arc::clone(&options.logger),
        };
        Self(Arc::new(Packages {
            options,
            pending,
            changing: Mutex::default(),
        }))
    }

    async fn run<T: Send + 'static>(
        &self,
        work: impl FnOnce(&Packages) -> Result<T, DomainError> + Send + 'static,
    ) -> Result<T, DomainError> {
        let packages = Arc::clone(&self.0);
        run_blocking(move || work(&packages)).await
    }
}

#[async_trait]
impl PluginPackageManager for FsPluginPackageManager {
    fn change_effect(&self) -> PluginChangeEffect {
        PluginChangeEffect::AfterRestart
    }

    async fn stage_install(
        &self,
        upload: PluginPackageUpload,
    ) -> Result<StagedPluginPackage, DomainError> {
        let runtime = Handle::current();
        self.run(move |packages| packages.stage_install(upload, &runtime))
            .await
    }

    async fn commit(
        &self,
        token: &str,
        keep_data: bool,
    ) -> Result<PendingPluginChange, DomainError> {
        let token = token.to_owned();
        self.run(move |packages| packages.commit(&token, keep_data))
            .await
    }

    async fn stage_remove(
        &self,
        plugin_id: &str,
        delete_data: bool,
    ) -> Result<PendingPluginChange, DomainError> {
        let id = plugin_id.to_owned();
        self.run(move |packages| packages.stage_remove(&id, delete_data))
            .await
    }

    async fn cancel_pending(&self, plugin_id: &str) -> Result<(), DomainError> {
        let id = plugin_id.to_owned();
        self.run(move |packages| packages.cancel_pending(&id)).await
    }

    async fn list_pending(&self) -> Result<Vec<PendingPluginChange>, DomainError> {
        self.run(|packages| {
            let _alone = packages.alone();
            Ok(packages.pending.waiting())
        })
        .await
    }

    async fn delete_data(&self, plugin_id: &str) -> Result<(), DomainError> {
        let id = plugin_id.to_owned();
        self.run(move |packages| packages.delete_data(&id)).await
    }

    async fn finish_applied(&self, plugin_id: &str) -> Result<(), DomainError> {
        let id = plugin_id.to_owned();
        self.run(move |packages| {
            let _alone = packages.alone();
            packages.pending.finish(&id)
        })
        .await
    }

    async fn apply_pending(&self) -> Vec<AppliedPluginChange> {
        let applied = self.run(|packages| {
            let _alone = packages.alone();
            // What stays behind is overwritten by nothing and swept at the next start.
            drop(remove_all(&packages.staging_dir()));
            Ok(packages.pending.apply())
        });
        applied.await.unwrap_or_default()
    }
}

impl Packages {
    /// Lets one operation after the other at the staged and the pending packages: of two confirmations of
    /// one package at once, the second would remove what the first has just moved.
    fn alone(&self) -> MutexGuard<'_, ()> {
        self.changing.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn staging_dir(&self) -> PathBuf {
        self.options.plugins_dir.join(".staging")
    }

    fn info(&self, message: &str, id: &PluginId, fields: &[(&'static str, &str)]) {
        let fields = fields
            .iter()
            .map(|(name, value)| (*name, Json::from(*value)));
        let id = ("pluginId", Json::from(id.as_str()));
        let fields: Vec<_> = [id].into_iter().chain(fields).collect();
        self.options.logger.info(message, fields);
    }

    fn is_builtin(&self, id: &PluginId) -> bool {
        self.options.builtin_dir.join(id.as_str()).is_dir()
    }

    fn stage_install(
        &self,
        upload: PluginPackageUpload,
        runtime: &Handle,
    ) -> Result<StagedPluginPackage, DomainError> {
        self.sweep_expired();
        let token = URL_SAFE_NO_PAD.encode(random_bytes::<24>());
        let folder = self.staging_dir().join(&token);
        let staged = fs::create_dir_all(&folder)
            .map_err(PackageError::from)
            .and_then(|()| self.stage(upload, &folder, token, runtime));
        staged.map_err(|error| {
            drop(remove_all(&folder));
            error.or_failed("The package could not be stored")
        })
    }

    fn stage(
        &self,
        upload: PluginPackageUpload,
        folder: &Path,
        token: String,
        runtime: &Handle,
    ) -> Result<StagedPluginPackage, PackageError> {
        let options = &self.options;
        let origin = upload.origin.clone();
        let archive = folder.join("upload.zip");
        receive_package(upload, &archive, options.limits.max_package_bytes, runtime)?;
        let unpacked = folder.join("unpacked");
        let unpacked = unpack_package(&archive, &unpacked, &options.limits, &options.offer)?;
        fs::remove_file(archive)?;
        let manifest = unpacked.manifest;
        let id = &manifest.id;
        let installed = self.pending.installed_version(id);
        let version = manifest.version;
        if self.is_builtin(id) {
            return Err(conflict(format!("'{id}' is a built-in plugin"), id).into());
        }
        check_origin(id, &version, origin.as_ref())?;
        check_installed(id, &version, installed.as_deref(), origin.as_ref())?;
        let ttl = i64::try_from(options.limits.staged_ttl.as_millis()).unwrap_or(i64::MAX);
        let record = StagedRecord {
            id: manifest.id.clone(),
            version: version.clone(),
            root: ["unpacked".to_owned()]
                .into_iter()
                .chain(unpacked.sub_folder)
                .collect(),
            expires_at: options.clock.now().saturating_add(ttl),
            repository: origin.map(|origin| origin.repository),
        };
        record.write(folder)?;
        self.info("Plugin package staged", id, &[("version", &version)]);
        Ok(StagedPluginPackage {
            token,
            plugin_id: id.as_str().to_owned(),
            name: manifest.name,
            description: manifest.description,
            permissions: manifest.permissions,
            is_downgrade: installed
                .as_ref()
                .is_some_and(|installed| is_older(&version, installed)),
            is_other_source: false,
            version,
            upgrade_from: installed,
            expires_at: record.expires_at,
        })
    }

    fn commit(&self, token: &str, keep_data: bool) -> Result<PendingPluginChange, DomainError> {
        let _alone = self.alone();
        let found = StagedRecord::find(&self.staging_dir(), token, self.options.clock.now());
        let (folder, record) = found.ok_or_else(|| {
            let message = "No staged plugin package with this token";
            DomainError::new(DomainErrorCode::NotFound, message)
        })?;
        let StagedRecord {
            id,
            version,
            root,
            repository,
            ..
        } = record;
        let package = root.iter().fold(folder.clone(), |at, name| at.join(name));
        let source = PendingSource {
            repository,
            keep_data,
        };
        let begun = self.pending.begin(&id);
        let target = begun.map_err(|error| io_error("The package could not be staged", &error))?;
        // First: a package that is there without it would count as an upload.
        source
            .write(&target)
            .map_err(|reason| storing_failed("The package could not be staged", reason))?;
        let moved = {
            rename_with_retry(&package, &target.join("package")).and_then(|()| remove_all(&folder))
        };
        moved.map_err(|error| io_error("The package could not be staged", &error))?;
        let is_new = self.pending.installed_version(&id).is_none();
        let kind = if is_new { "install" } else { "upgrade" };
        let fields = [("change", kind), ("version", &*version)];
        self.info("Plugin change staged", &id, &fields);
        let change = self.pending.change_of(&id);
        Ok(change.unwrap_or_else(|| PendingPluginChange {
            plugin_id: id.as_str().to_owned(),
            change: if is_new {
                PluginPendingChange::Install { version }
            } else {
                PluginPendingChange::Upgrade { version }
            },
            manifest: None,
            delete_data: false,
            repository: source.repository,
            keep_data,
        }))
    }

    fn stage_remove(
        &self,
        plugin_id: &str,
        delete_data: bool,
    ) -> Result<PendingPluginChange, DomainError> {
        let not_installed = || not_found(format!("No installed plugin '{plugin_id}'"), plugin_id);
        // The id names folders below; only a valid id is ever joined into a path (M5-23).
        let id = PluginId::parse(plugin_id).map_err(|_| not_installed())?;
        if self.is_builtin(&id) {
            let message = "Built-in plugins cannot be removed; disable them";
            return Err(conflict(message, &id));
        }
        if self.pending.installed_version(&id).is_none() {
            return Err(not_installed());
        }
        let _alone = self.alone();
        let change = self.pending.stage_removal(&id, delete_data)?;
        self.info("Plugin change staged", &id, &[("change", "remove")]);
        Ok(change)
    }

    fn delete_data(&self, plugin_id: &str) -> Result<(), DomainError> {
        let id = PluginId::parse(plugin_id)
            .map_err(|_| not_found(format!("No plugin '{plugin_id}'"), plugin_id))?;
        remove_all(&self.options.data_dir.join(id.as_str()))
            .map_err(|error| io_error("The data of the plugin could not be deleted", &error))
    }

    fn cancel_pending(&self, plugin_id: &str) -> Result<(), DomainError> {
        let _alone = self.alone();
        let id = PluginId::parse(plugin_id).ok();
        let id = id.filter(|id| self.pending.is_waiting(id));
        let id =
            id.ok_or_else(|| not_found(format!("No pending change of '{plugin_id}'"), plugin_id))?;
        remove_all(&self.pending.folder_of(&id))
            .map_err(|error| io_error("The pending change could not be cancelled", &error))?;
        self.info("Pending plugin change cancelled", &id, &[]);
        Ok(())
    }

    /// Staged packages nobody confirmed in time are discarded. A folder without a record is an upload
    /// in progress (or one that failed); it is removed at the next start by `apply_pending`.
    fn sweep_expired(&self) {
        let _alone = self.alone();
        discard_expired(&self.staging_dir(), self.options.clock.now());
    }
}
