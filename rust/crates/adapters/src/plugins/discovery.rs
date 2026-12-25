//! Finds the plugin packages in the built-in and the installed folder and reads their manifests.

#![expect(
    clippy::disallowed_methods,
    reason = "runs on a thread for file work (`run_blocking`)"
)]

use std::cmp::Ordering;
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use async_trait::async_trait;
use fdash_application::plugins::PluginManifestInfo;
use fdash_application::ports::{DiscoveredPlugin, Logger, PluginDiscovery, UnreadablePackage};
use fdash_contracts::{CategorySource, CategoryWarning, command_category_warnings};
use fdash_domain::{DomainError, DomainErrorCode, PluginSource, SemanticVersion};
use fdash_json::Json;

use super::icons::with_icons;
use super::manifest::{manifest_from_json, unknown_when_keys};
use crate::system::{error_code, run_blocking};

/// Finds plugin packages in the built-in and installed plugin folders and reads their manifests (brief
/// 8.3). Folders starting with `.` (the `.pending` staging area) and files are skipped. Nothing of a
/// plugin is executed.
#[derive(Debug, Clone)]
pub struct FsPluginDiscovery {
    /// Built-in plugins, `<builtin_dir>/<id>/manifest.json` (brief 8.3).
    pub builtin_dir: PathBuf,
    /// Installed plugins, `<installed_dir>/<id>/<version>/manifest.json`.
    pub installed_dir: PathBuf,
    pub logger: Arc<dyn Logger>,
}

#[async_trait]
impl PluginDiscovery for FsPluginDiscovery {
    async fn discover(&self) -> Vec<DiscoveredPlugin> {
        let discovery = self.clone();
        let found = run_blocking(move || Ok(discovery.find())).await;
        found.unwrap_or_default()
    }
}

impl FsPluginDiscovery {
    fn find(&self) -> Vec<DiscoveredPlugin> {
        let mut found = Vec::new();
        for id in self.folders(&self.builtin_dir) {
            let location = self.builtin_dir.join(&id);
            found.push(read_plugin_package(
                PluginSource::Builtin,
                &location,
                &id,
                None,
            ));
        }
        for id in self.folders(&self.installed_dir) {
            let mut versions = self.folders(&self.installed_dir.join(&id));
            versions.sort_by(|a, b| newest_first(a, b));
            let Some((newest, ignored)) = versions.split_first() else {
                continue;
            };
            if !ignored.is_empty() {
                let ignored = ignored.iter().map(|version| version.as_str().into());
                let message = "Plugin has several version folders; using the newest";
                self.logger.warn(
                    message,
                    [
                        ("pluginId", id.as_str().into()),
                        ("used", newest.as_str().into()),
                        ("ignored", Json::List(ignored.collect())),
                    ],
                );
            }
            let location = self.installed_dir.join(&id).join(newest);
            let source = PluginSource::Installed;
            found.push(read_plugin_package(source, &location, &id, Some(newest)));
        }
        for manifest in manifests(&found) {
            self.warn_when_keys(manifest);
        }
        self.warn_categories(&found);
        found
    }

    /// Logs, once per plugin, the when clause keys this fdash does not know (ADR-0025).
    fn warn_when_keys(&self, manifest: &PluginManifestInfo) {
        let keys = unknown_when_keys(manifest);
        if !keys.is_empty() {
            let message = "Plugin when clauses read unknown context keys; they count as unset";
            let keys = keys.iter().map(|key| key.as_str().into()).collect();
            let fields = [
                ("pluginId", manifest.id.as_str().into()),
                ("keys", Json::List(keys)),
            ];
            self.logger.warn(message, fields);
        }
    }

    /// Logs what the command categories of the found plugins clash on or leave undeclared (owner
    /// decision 2026-12-21): the same rule the web client resolves them with, never a failure.
    fn warn_categories(&self, found: &[DiscoveredPlugin]) {
        let sources = manifests(found).map(|manifest| {
            let commands = manifest.contributes.commands.iter();
            let categories = manifest.contributes.categories.iter();
            CategorySource {
                plugin_id: manifest.id.as_str(),
                declared: categories.map(|category| &*category.id).collect(),
                used: commands
                    .filter_map(|command| command.category.as_deref())
                    .collect(),
            }
        });
        for warning in command_category_warnings(&sources.collect::<Vec<_>>()) {
            let message = warning.to_string();
            match warning {
                CategoryWarning::Clash {
                    category_id,
                    plugin_id,
                    winner,
                } => self.logger.warn(
                    &message,
                    [
                        ("category", category_id.into()),
                        ("pluginId", plugin_id.into()),
                        ("winner", winner.into()),
                    ],
                ),
                CategoryWarning::Undeclared {
                    category_id,
                    plugin_ids,
                } => {
                    let plugins = plugin_ids.into_iter().map(Into::into).collect();
                    let fields = [
                        ("category", category_id.into()),
                        ("pluginIds", Json::List(plugins)),
                    ];
                    self.logger.warn(&message, fields);
                }
            }
        }
    }

    /// Sub-folders by name, without hidden ones; none when the folder is missing or unreadable.
    fn folders(&self, dir: &Path) -> Vec<String> {
        let folders = sub_folders(dir);
        folders.unwrap_or_else(|error| {
            if error.kind() != ErrorKind::NotFound {
                let fields = [("reason", error_code(&error).into())];
                self.logger.error("Cannot read a plugins folder", fields);
            }
            Vec::new()
        })
    }
}

fn manifests(found: &[DiscoveredPlugin]) -> impl Iterator<Item = &PluginManifestInfo> {
    found
        .iter()
        .filter_map(|plugin| plugin.package.as_ref().ok())
}

/// The names of the folders in a folder, in order, without hidden ones. A name that is no text cannot
/// be a plugin id or a version.
pub(super) fn sub_folders(dir: &Path) -> std::io::Result<Vec<String>> {
    let mut names = Vec::new();
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        if entry.file_type()?.is_dir()
            && let Ok(name) = entry.file_name().into_string()
            && !name.starts_with('.')
        {
            names.push(name);
        }
    }
    names.sort();
    Ok(names)
}

/// Reads and checks one package folder as discovery does (also used for staged packages).
pub(super) fn read_plugin_package(
    source: PluginSource,
    location: &Path,
    folder_id: &str,
    version: Option<&str>,
) -> DiscoveredPlugin {
    let package = read_manifest(location, folder_id, version);
    DiscoveredPlugin {
        source,
        // The folders come from the configuration, which is text.
        location: location.to_string_lossy().into_owned(),
        package: package.map_err(|problem| UnreadablePackage {
            folder_id: folder_id.to_owned(),
            version: version.map(ToOwned::to_owned),
            problem,
        }),
    }
}

fn invalid(message: impl Into<String>) -> DomainError {
    DomainError::new(DomainErrorCode::ValidationError, message)
}

fn read_manifest(
    location: &Path,
    folder_id: &str,
    version: Option<&str>,
) -> Result<PluginManifestInfo, DomainError> {
    let manifest = match fs::read(location.join("manifest.json")) {
        Ok(manifest) => manifest,
        Err(error) if error.kind() == ErrorKind::NotFound => {
            return Err(invalid("manifest.json is missing"));
        }
        Err(_) => return Err(invalid("manifest.json cannot be read")),
    };
    let manifest = Json::parse(&String::from_utf8_lossy(&manifest));
    let manifest = manifest.map_err(|_| invalid("manifest.json is not valid JSON"))?;
    let manifest = manifest_from_json(manifest)?;
    let id = &manifest.id;
    if id.as_str() != folder_id {
        let message = format!("The manifest id '{id}' differs from its folder '{folder_id}'");
        return Err(invalid(message));
    }
    if let Some(version) = version.filter(|version| *version != manifest.version) {
        let own = &manifest.version;
        let message = format!("The manifest version '{own}' differs from its folder '{version}'");
        return Err(invalid(message));
    }
    if let Some(server) = &manifest.entry.server
        && !location.join(server).is_file()
    {
        return Err(invalid(format!("The server entry '{server}' is missing")));
    }
    let contributes = &manifest.contributes;
    let viewers = contributes
        .viewers
        .iter()
        .map(|viewer| (&viewer.page, &viewer.id));
    let panels = contributes
        .side_panels
        .iter()
        .map(|panel| (&panel.page, &panel.id));
    for (page, id) in viewers.chain(panels) {
        if !location.join(page).is_file() {
            return Err(invalid(format!("The page '{page}' of '{id}' is missing")));
        }
    }
    with_icons(location, manifest).map_err(invalid)
}

/// Newest semantic version first; names that are not versions last, by name.
pub(super) fn newest_first(a: &str, b: &str) -> Ordering {
    match (SemanticVersion::parse(a), SemanticVersion::parse(b)) {
        (Some(left), Some(right)) => right.precedence(&left),
        (Some(_), None) => Ordering::Less,
        (None, Some(_)) => Ordering::Greater,
        (None, None) => a.cmp(b),
    }
}
