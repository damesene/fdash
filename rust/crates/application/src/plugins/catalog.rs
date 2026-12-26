//! The list of known plugins, made of the packages found at the start and the stored state.

use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use fdash_domain::{Plugin, PluginId, PluginSource, PluginStatus};

use super::{
    ManifestCategory, ManifestColumn, ManifestCommand, ManifestCommandVariant, ManifestFileType,
    ManifestIcon, ManifestOperation, ManifestVfsProvider, PluginCategoryDeclaration,
    PluginColumnDeclaration, PluginCommandDeclaration, PluginCommandPlacement,
    PluginCommandVariant, PluginDownloadFormat, PluginFileAccess, PluginFileTypeDeclaration,
    PluginHostOffer, PluginManifestInfo, PluginPermissions, PluginVfsProviderSummary, PluginView,
    check_manifest,
};
use crate::ports::{DisabledBy, DiscoveredPlugin, PluginStateRecord, UnreadablePackage};

/// A plugin the manager knows: what is listed, plus what the core needs to run it.
#[derive(Debug, Clone)]
pub(super) struct CatalogEntry {
    pub(super) view: Arc<PluginView>,
    /// Absent for a package whose manifest could not be read.
    pub(super) manifest: Option<Arc<PluginManifestInfo>>,
    pub(super) location: String,
    /// A new plugin whose installation waits for the next start: listed, never run (brief 8.4).
    pub(super) staged: bool,
}

impl CatalogEntry {
    pub(super) fn id(&self) -> &str {
        self.view.plugin.id.as_str()
    }
}

/// Combines the packages found at startup with the stored state (pure): a package that cannot run is
/// `Failed` with the first problem as its reason; otherwise the stored choice applies (no record:
/// enabled). A built-in plugin wins over an installed one with the same id, which then fails.
pub(super) fn build_catalog(
    discovered: Vec<DiscoveredPlugin>,
    records: &[PluginStateRecord],
    offer: &PluginHostOffer,
) -> Vec<CatalogEntry> {
    let records: HashMap<_, _> = records
        .iter()
        .map(|record| (record.id.as_str(), record))
        .collect();
    let packages = with_ids(discovered);
    let builtin = packages
        .iter()
        .filter(|(_, found)| found.source == PluginSource::Builtin);
    let builtin: HashSet<_> = builtin.map(|(id, _)| id.clone()).collect();
    let mut seen = HashSet::new();
    let entries = packages.into_iter().map(|(id, found)| {
        let is_first = seen.insert(id.clone());
        let source = found.source;
        let manifest = match found.package {
            Ok(manifest) => manifest,
            Err(package) => return unreadable(id, source, found.location, package),
        };
        let is_taken = !is_first || (source == PluginSource::Installed && builtin.contains(&id));
        let problem = if is_taken {
            Some(format!("the id '{id}' belongs to a built-in plugin"))
        } else {
            check_manifest(&manifest, offer).into_iter().next()
        };
        let record = records.get(id.as_str()).copied();
        let (status, reason) = stored_status(record);
        let repository = record
            .filter(|_| source == PluginSource::Installed)
            .and_then(|record| record.repository.clone());
        let version = manifest.version.clone();
        let plugin = Plugin {
            id,
            version,
            source,
            status,
            reason,
        };
        let plugin = match problem {
            Some(problem) => plugin.fail(problem),
            None => plugin,
        };
        CatalogEntry {
            view: Arc::new(PluginView {
                repository,
                ..full_view(plugin, &manifest)
            }),
            manifest: Some(Arc::new(manifest)),
            location: found.location,
            staged: false,
        }
    });
    entries.collect()
}

/// Each package with its id. The folder of an unreadable package may have a name that is no plugin id;
/// it then gets one made from the name that no other package has.
fn with_ids(discovered: Vec<DiscoveredPlugin>) -> Vec<(PluginId, DiscoveredPlugin)> {
    let own_id = |found: &DiscoveredPlugin| match &found.package {
        Ok(manifest) => Some(manifest.id.clone()),
        Err(package) => PluginId::parse(&package.folder_id).ok(),
    };
    let mut taken: HashSet<_> = discovered.iter().filter_map(own_id).collect();
    let mut with_ids = Vec::with_capacity(discovered.len());
    for found in discovered {
        let made = || {
            let folder = found.package.as_ref().err()?.folder_id.as_str();
            made_up_id(folder, &taken)
        };
        // There are always more numbers than packages, so an id is found.
        if let Some(id) = own_id(&found).or_else(made) {
            taken.insert(id.clone());
            with_ids.push((id, found));
        }
    }
    with_ids
}

/// Room for a number after the longest made-up id.
const MAX_MADE_UP_LENGTH: usize = 48;

fn made_up_id(folder: &str, taken: &HashSet<PluginId>) -> Option<PluginId> {
    let allowed = |character: char| match character.to_ascii_lowercase() {
        character @ ('a'..='z' | '0'..='9') => character,
        _ => '-',
    };
    let text: String = folder.chars().map(allowed).collect();
    let text = text.trim_matches('-');
    let text: String = text.chars().take(MAX_MADE_UP_LENGTH).collect();
    let base = if text.is_empty() { "plugin" } else { &text };
    let numbered = (2_u32..).map(|number| format!("{base}-{number}"));
    let mut candidates = std::iter::once(base.to_owned()).chain(numbered);
    candidates.find_map(|id| {
        let id = PluginId::parse(&id).ok()?;
        (!taken.contains(&id)).then_some(id)
    })
}

fn stored_status(state: Option<&PluginStateRecord>) -> (PluginStatus, Option<String>) {
    match state {
        Some(state) if !state.enabled => {
            let status = match state.disabled_by {
                Some(DisabledBy::Crashes) => PluginStatus::AutoDisabled,
                Some(DisabledBy::Owner) | None => PluginStatus::Disabled,
            };
            (status, state.reason.clone())
        }
        _ => (PluginStatus::Enabled, None),
    }
}

fn unreadable(
    id: PluginId,
    source: PluginSource,
    location: String,
    package: UnreadablePackage,
) -> CatalogEntry {
    let permissions = PluginPermissions {
        fs: PluginFileAccess::None,
        network: Vec::new(),
    };
    let plugin = Plugin {
        id,
        version: package.version.unwrap_or_else(|| "unknown".to_owned()),
        source,
        status: PluginStatus::Failed,
        reason: Some(package.problem.message),
    };
    CatalogEntry {
        view: Arc::new(PluginView {
            name: package.folder_id.into(),
            ..bare_view(plugin, permissions)
        }),
        manifest: None,
        location,
        staged: false,
    }
}

/// A plugin that contributes nothing, named by its id.
pub(super) fn bare_view(plugin: Plugin, permissions: PluginPermissions) -> PluginView {
    PluginView {
        name: plugin.id.as_str().into(),
        plugin,
        description: None,
        permissions,
        repository: None,
        pending: None,
        pending_error: None,
        commands: Vec::new(),
        categories: Vec::new(),
        capabilities: Vec::new(),
        viewers: Vec::new(),
        pages: Vec::new(),
        screens: Vec::new(),
        file_types: Vec::new(),
        downloads: Vec::new(),
        settings: None,
        columns: Vec::new(),
        vfs_providers: Vec::new(),
        renditions: Vec::new(),
    }
}

fn full_view(plugin: Plugin, manifest: &PluginManifestInfo) -> PluginView {
    let contributes = &manifest.contributes;
    let capabilities = &manifest.capabilities;
    let operations = contributes.operations.iter();
    let file_types = contributes.file_types.iter();
    let providers = contributes.vfs_providers.iter();
    PluginView {
        name: manifest.name.clone(),
        description: manifest.description.clone(),
        commands: contributes.commands.iter().map(command).collect(),
        categories: contributes.categories.iter().map(category).collect(),
        capabilities: [&*capabilities.requires, &capabilities.uses].concat(),
        viewers: contributes.viewers.clone(),
        pages: contributes.pages.clone(),
        screens: contributes.screens.clone(),
        file_types: file_types.filter_map(file_type).collect(),
        downloads: operations.filter_map(download_format).collect(),
        settings: contributes.settings.clone(),
        columns: contributes.columns.iter().map(column).collect(),
        vfs_providers: providers
            .map(|provider| vfs_provider(&manifest.id, provider))
            .collect(),
        renditions: contributes.renditions.clone(),
        ..bare_view(plugin, manifest.permissions.clone())
    }
}

fn svg(icon: Option<&ManifestIcon>) -> Option<String> {
    icon.and_then(|icon| icon.svg.clone())
}

fn command(command: &ManifestCommand) -> PluginCommandDeclaration {
    let placements = PluginCommandPlacement::ALL.iter().copied();
    PluginCommandDeclaration {
        id: command.id.clone(),
        title: command.title.clone(),
        placements: placements
            .filter(|placement| command.placements.contains(placement))
            .collect(),
        when: command.when.clone(),
        keys: command.keys.clone(),
        icon_svg: svg(command.icon.as_ref()),
        variants: command.variants.iter().map(variant).collect(),
        category: command.category.clone(),
        page: command.page.clone(),
    }
}

fn variant(variant: &ManifestCommandVariant) -> PluginCommandVariant {
    PluginCommandVariant {
        when: variant.when.clone(),
        title: variant.title.clone(),
        icon_svg: svg(variant.icon.as_ref()),
    }
}

fn category(category: &ManifestCategory) -> PluginCategoryDeclaration {
    PluginCategoryDeclaration {
        id: category.id.clone(),
        title: category.title.clone(),
        icon_svg: svg(category.icon.as_ref()),
    }
}

fn column(column: &ManifestColumn) -> PluginColumnDeclaration {
    PluginColumnDeclaration {
        id: column.id.clone(),
        title: column.title.clone(),
        column_type: column.column_type,
    }
}

fn vfs_provider(plugin_id: &PluginId, provider: &ManifestVfsProvider) -> PluginVfsProviderSummary {
    PluginVfsProviderSummary {
        id: format!("{plugin_id}.{}", provider.id),
        label: provider.label.clone(),
        extensions: provider.extensions.clone(),
    }
}

fn download_format(operation: &ManifestOperation) -> Option<PluginDownloadFormat> {
    let role = operation.download.clone()?;
    let operation_id = operation.id.clone();
    Some(PluginDownloadFormat { operation_id, role })
}

/// A type whose icon was not read (only fakes skip the discovery) is left out.
fn file_type(file_type: &ManifestFileType) -> Option<PluginFileTypeDeclaration> {
    Some(PluginFileTypeDeclaration {
        id: file_type.id.clone(),
        title: file_type.title.clone(),
        extensions: file_type.extensions.clone(),
        mime_types: file_type.mime_types.clone(),
        icon_svg: file_type.icon.svg.clone()?,
        badge: file_type.badge.clone(),
        content: file_type.content.clone(),
    })
}

#[cfg(test)]
mod tests {
    use fdash_domain::{DomainError, DomainErrorCode, OutputKind, PluginSource, PluginStatus};

    use super::{CatalogEntry, build_catalog};
    use crate::plugins::{
        ManifestOperation, PluginDownloadFormat, PluginDownloadRole, PluginFileAccess,
        PluginHostOffer, PluginManifestInfo,
    };
    use crate::ports::{DisabledBy, DiscoveredPlugin, PluginStateRecord, UnreadablePackage};
    use crate::testing::{discovered, test_manifest};

    fn builtin(manifest: PluginManifestInfo) -> DiscoveredPlugin {
        discovered(manifest, PluginSource::Builtin)
    }

    fn catalog(
        packages: impl Into<Vec<DiscoveredPlugin>>,
        states: &[PluginStateRecord],
    ) -> Vec<CatalogEntry> {
        let offer = PluginHostOffer {
            api_versions: vec!["0.1.0".to_owned()],
            capabilities: Vec::new(),
        };
        build_catalog(packages.into(), states, &offer)
    }

    fn off(id: &str, by: DisabledBy, reason: Option<&str>, crash_count: u32) -> PluginStateRecord {
        PluginStateRecord {
            id: id.to_owned(),
            enabled: false,
            disabled_by: Some(by),
            reason: reason.map(str::to_owned),
            crash_count,
            installed_version: None,
            repository: None,
        }
    }

    fn broken(folder: &str) -> DiscoveredPlugin {
        let problem = "manifest.json: name is required";
        DiscoveredPlugin {
            source: PluginSource::Installed,
            location: format!("/config/plugins/{folder}/1.0.0"),
            package: Err(UnreadablePackage {
                folder_id: folder.to_owned(),
                version: Some("1.0.0".to_owned()),
                problem: DomainError::new(DomainErrorCode::ValidationError, problem),
            }),
        }
    }

    #[test]
    fn enables_plugins_without_a_record_and_applies_stored_choices() {
        let packages = ["a", "b", "c"].map(|id| builtin(test_manifest(id)));
        let by_owner = Some("Disabled by the owner");
        let states = [
            off("b", DisabledBy::Owner, by_owner, 0),
            off("c", DisabledBy::Crashes, Some("3 crashes"), 3),
        ];
        let catalog = catalog(packages, &states);
        let listed: Vec<_> = catalog
            .iter()
            .map(|entry| {
                let plugin = &entry.view.plugin;
                (entry.id(), plugin.status, plugin.reason.as_deref())
            })
            .collect();
        let expected = [
            ("a", PluginStatus::Enabled, None),
            ("b", PluginStatus::Disabled, by_owner),
            ("c", PluginStatus::AutoDisabled, Some("3 crashes")),
        ];
        assert_eq!(listed, expected);
    }

    #[test]
    fn lists_the_download_formats_its_operations_with_the_download_role() {
        let zip = PluginDownloadRole {
            label: "Zip archive".into(),
            extension: ".zip".to_owned(),
            mime: "application/zip".to_owned(),
        };
        let operation = |id: &str, output, download| ManifestOperation {
            id: id.to_owned(),
            title: id.into(),
            output,
            form: None,
            download,
        };
        let mut manifest = test_manifest("archive-zip");
        manifest.capabilities.uses = vec!["operation.download".to_owned()];
        manifest.contributes.operations = vec![
            operation("pack", OutputKind::File, Some(zip.clone())),
            operation("unpack", OutputKind::Directory, None),
        ];
        let catalog = catalog([builtin(manifest)], &[]);
        let view = &catalog[0].view;
        assert_eq!(view.plugin.status, PluginStatus::Enabled);
        let pack = PluginDownloadFormat {
            operation_id: "pack".to_owned(),
            role: zip,
        };
        assert_eq!(view.downloads, [pack]);
    }

    #[test]
    fn lists_unreadable_packages_as_failed_with_their_problem() {
        let catalog = catalog([broken("broken")], &[]);
        let view = &catalog[0].view;
        assert_eq!(catalog[0].id(), "broken");
        assert_eq!(view.name, "broken");
        assert_eq!(view.plugin.version, "1.0.0");
        assert_eq!(view.plugin.status, PluginStatus::Failed);
        let reason = view.plugin.reason.as_deref();
        assert_eq!(reason, Some("manifest.json: name is required"));
        assert_eq!(view.permissions.fs, PluginFileAccess::None);
        assert!(catalog[0].manifest.is_none());
    }

    #[test]
    fn gives_a_folder_whose_name_is_no_id_one_that_nothing_else_has() {
        let packages = [
            broken("Acme Zip"),
            broken("acme zip"),
            broken("..."),
            builtin(test_manifest("acme-zip")),
        ];
        let catalog = catalog(packages, &[]);
        let ids: Vec<_> = catalog.iter().map(CatalogEntry::id).collect();
        assert_eq!(ids, ["acme-zip-2", "acme-zip-3", "plugin", "acme-zip"]);
        assert_eq!(catalog[0].view.name, "Acme Zip");
        assert_eq!(catalog[3].view.plugin.status, PluginStatus::Enabled);
    }

    #[test]
    fn fails_a_plugin_that_does_not_fit_whatever_the_owner_chose() {
        let mut manifest = test_manifest("a");
        manifest.api = "^2.0.0".to_owned();
        let catalog = catalog([builtin(manifest)], &[off("a", DisabledBy::Owner, None, 0)]);
        let plugin = &catalog[0].view.plugin;
        assert_eq!(plugin.status, PluginStatus::Failed);
        assert!(
            plugin
                .reason
                .as_ref()
                .unwrap()
                .contains("requires plugin API ^2.0.0")
        );
    }

    #[test]
    fn keeps_the_built_in_plugin_when_an_installed_one_has_its_id() {
        let mut newer = test_manifest("text");
        newer.version = "9.0.0".to_owned();
        let packages = [
            builtin(test_manifest("text")),
            discovered(newer, PluginSource::Installed),
        ];
        let catalog = catalog(packages, &[]);
        let listed: Vec<_> = catalog
            .iter()
            .map(|entry| (entry.view.plugin.source, entry.view.plugin.status))
            .collect();
        let expected = [
            (PluginSource::Builtin, PluginStatus::Enabled),
            (PluginSource::Installed, PluginStatus::Failed),
        ];
        assert_eq!(listed, expected);
        let reason = catalog[1].view.plugin.reason.as_deref();
        assert_eq!(reason, Some("the id 'text' belongs to a built-in plugin"));
    }
}
