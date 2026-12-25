//! Receives an uploaded package, unpacks it and checks it, within limits.

#![expect(
    clippy::disallowed_methods,
    reason = "runs on a thread for file work (`run_blocking`)"
)]

use std::fs::{self, File};
use std::io::{self, Write as _};
use std::path::Path;
use std::time::Duration;

use fdash_application::plugins::{
    ComponentApi, PluginHostOffer, PluginManifestInfo, PluginRuntime, check_manifest,
};
use fdash_application::ports::PluginPackageUpload;
use fdash_contracts::plugin_runtime::PLUGIN_API_PACKAGE;
use fdash_domain::{DomainError, DomainErrorCode, PluginSource};
use fdash_json::Json;
use futures_util::StreamExt as _;
use tokio::runtime::Handle;

use super::component_check::component_problem;
use super::error::{PackageError, storing_failed};
use super::zip_extract::{ZipLimits, extract_zip};
use crate::plugins::discovery::read_plugin_package;
use crate::plugins::manifest::manifest_from_json;
use crate::server::StateFile;

/// Limits of an uploaded plugin package (decisions log "M5 L4: plugin package limits").
#[derive(Debug, Clone, Copy)]
pub struct PluginPackageLimits {
    /// Size of the uploaded archive.
    pub max_package_bytes: u64,
    pub max_entries: usize,
    pub max_unpacked_bytes: u64,
    /// How long a staged package waits for the owner's confirmation.
    pub staged_ttl: Duration,
}

pub const PLUGIN_PACKAGE_LIMITS: PluginPackageLimits = PluginPackageLimits {
    max_package_bytes: 64 * 1024 * 1024,
    max_entries: 10_000,
    max_unpacked_bytes: 256 * 1024 * 1024,
    staged_ttl: Duration::from_mins(30),
};

fn refused(message: impl Into<String>) -> DomainError {
    DomainError::new(DomainErrorCode::ValidationError, message)
}

/// Writes the uploaded bytes to `file`, refusing more than `max_bytes` (`VALIDATION_ERROR`). Waits for
/// them on this thread, so an upload whose browser went away still ends with its failure.
pub(super) fn receive_package(
    upload: PluginPackageUpload,
    file: &Path,
    max_bytes: u64,
    runtime: &Handle,
) -> Result<(), PackageError> {
    let too_large = || {
        let limit = i64::try_from(max_bytes).map_or(Json::Null, |limit| {
            Json::Number(fdash_json::from_integer(limit))
        });
        refused(format!(
            "A plugin package may have at most {max_bytes} bytes"
        ))
        .with_details([("maxBytes", limit)])
    };
    if upload.size_bytes.is_some_and(|size| size > max_bytes) {
        return Err(too_large().into());
    }
    let mut file = File::create_new(file)?;
    let mut data = upload.data;
    let mut left = max_bytes;
    while let Some(chunk) = runtime.block_on(data.next()) {
        let chunk = chunk.map_err(|error| match &upload.origin {
            // It says why the download failed.
            Some(_) => error,
            None => storing_failed("The package could not be stored", "unknown"),
        })?;
        let length = u64::try_from(chunk.len()).unwrap_or(u64::MAX);
        left = left.checked_sub(length).ok_or_else(too_large)?;
        file.write_all(&chunk)?;
    }
    Ok(())
}

/// A package that was unpacked and checked.
pub(super) struct UnpackedPackage {
    /// The name of the package's folder in the folder it was unpacked into, when it has one.
    pub(super) sub_folder: Option<String>,
    pub(super) manifest: PluginManifestInfo,
}

/// Unpacks a received package into `folder` and reads it: the manifest at the top or in one folder at
/// the top (`<id>/manifest.json`, brief 8.2), the same checks as discovery, and the rules this fdash
/// has for manifests (range of API versions, capabilities) and for components.
pub(super) fn unpack_package(
    archive: &Path,
    folder: &Path,
    limits: &PluginPackageLimits,
    offer: &PluginHostOffer,
) -> Result<UnpackedPackage, PackageError> {
    let zip_limits = ZipLimits {
        max_entries: limits.max_entries,
        max_total_bytes: limits.max_unpacked_bytes,
    };
    extract_zip(archive, folder, zip_limits)?;
    let sub_folder = sub_folder(folder)?;
    let root = sub_folder
        .as_ref()
        .map_or_else(|| folder.to_owned(), |name| folder.join(name));
    let raw = StateFile::new(root.join("manifest.json")).read();
    let raw = raw.ok().flatten();
    let raw = raw.ok_or_else(|| refused("manifest.json is not valid JSON"))?;
    let manifest = manifest_from_json(raw)?;
    let (id, version) = (manifest.id.as_str(), &*manifest.version);
    let read = read_plugin_package(PluginSource::Installed, &root, id, Some(version));
    let manifest = read.package.map_err(|package| package.problem)?;
    let mut problems = check_manifest(&manifest, offer);
    if problems.is_empty() {
        problems.extend(unfit_component(&root, &manifest, offer)?);
    }
    if let Some(first) = problems.first() {
        let listed = problems
            .iter()
            .take(10)
            .map(|problem| problem.as_str().into());
        let error = refused(format!("The plugin cannot run on this fdash: {first}"));
        return Err(error
            .with_details([("problems", Json::List(listed.collect()))])
            .into());
    }
    Ok(UnpackedPackage {
        sub_folder,
        manifest,
    })
}

/// Why the plugin's component cannot run here; `None` as well for a plugin without one.
fn unfit_component(
    root: &Path,
    manifest: &PluginManifestInfo,
    offer: &PluginHostOffer,
) -> io::Result<Option<String>> {
    let versions = offer.api_versions_for(PluginRuntime::Wasm);
    let (Some(server), PluginRuntime::Wasm, Some(version)) = (
        &manifest.entry.server,
        manifest.entry.runtime,
        versions.first(),
    ) else {
        return Ok(None);
    };
    let api = ComponentApi {
        package: PLUGIN_API_PACKAGE,
        version,
    };
    component_problem(File::open(root.join(server))?, api)
}

/// Where `manifest.json` lies: at the top (`None`) or in the only sub-folder.
fn sub_folder(folder: &Path) -> Result<Option<String>, PackageError> {
    if folder.join("manifest.json").is_file() {
        return Ok(None);
    }
    let missing = || refused("The package has no manifest.json at its top");
    let entries = match fs::read_dir(folder) {
        Ok(entries) => entries.collect::<io::Result<Vec<_>>>()?,
        // An archive without entries makes no folder.
        Err(error) if error.kind() == io::ErrorKind::NotFound => Vec::new(),
        Err(error) => return Err(error.into()),
    };
    let [only] = entries.as_slice() else {
        return Err(missing().into());
    };
    let name = only.file_name().into_string().map_err(|_| missing())?;
    if !folder.join(&name).join("manifest.json").is_file() {
        return Err(missing().into());
    }
    Ok(Some(name))
}

/// Removes a file or a folder with all in it, if it is there.
pub(super) fn remove_all(path: &Path) -> io::Result<()> {
    let removed = match fs::symlink_metadata(path) {
        Ok(info) if info.is_dir() => fs::remove_dir_all(path),
        Ok(_) => fs::remove_file(path),
        Err(error) => Err(error),
    };
    match removed {
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        removed => removed,
    }
}
