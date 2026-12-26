//! Plugins and uploaded packages as the API answers them.

use fdash_application::plugins::{
    ColumnType, ManifestContentRule, ManifestPage, ManifestRendition, ManifestViewer,
    PluginCategoryDeclaration, PluginColumnDeclaration, PluginCommandDeclaration,
    PluginCommandPlacement, PluginCommandVariant, PluginDownloadFormat, PluginFileAccess,
    PluginFileTypeDeclaration, PluginPendingChange, PluginVfsProviderSummary, PluginView,
};
use fdash_application::ports::{PluginChangeEffect, StagedPluginPackage};
use fdash_application::use_cases::PluginChange;
use fdash_contracts::{
    PluginCategoryDto, PluginChangeResponseDto, PluginChangeResponseEffective, PluginColumnDto,
    PluginColumnType, PluginCommandDto, PluginCommandPlacementsItem, PluginCommandVariantsItem,
    PluginDownloadDto, PluginDto, PluginFileTypeContentItem, PluginFileTypeContentItemMagicItem,
    PluginFileTypeDto, PluginPageDto, PluginPendingChangeDto, PluginPendingChangeInstall,
    PluginPendingChangeUpgrade, PluginPermissions, PluginPermissionsFs, PluginRenditionDto,
    PluginScreensItem, PluginSource as PluginSourceDto, PluginStatus as PluginStatusDto,
    PluginVfsProvider, PluginViewerDto, StagedPluginDto, StagedPluginPlugin,
    StagedPluginPluginPermissions, StagedPluginPluginPermissionsFs,
};
use fdash_domain::{PluginSource, PluginStatus};
use fdash_json::WireText;

use super::api_error::{OsPaths, to_api_error};
use super::values::{map_values, timestamp};
use crate::wire::count_to_dto;

map_values!(source_to_dto: PluginSource => PluginSourceDto { Builtin, Installed });
map_values!(status_to_dto: PluginStatus => PluginStatusDto { Enabled, Disabled, AutoDisabled, Failed });
map_values!(access_to_dto: PluginFileAccess => PluginPermissionsFs { None, Read });
map_values!(staged_access_to_dto: PluginFileAccess => StagedPluginPluginPermissionsFs { None, Read });
map_values!(column_type_to_dto: ColumnType => PluginColumnType { Text, Number, Date, Badge });
map_values!(effect_to_dto: PluginChangeEffect => PluginChangeResponseEffective { AfterRestart, Now });
map_values!(placement_to_dto: PluginCommandPlacement => PluginCommandPlacementsItem {
    ContextMenu, Toolbar, ActionDialog, Palette,
});

fn texts(texts: &[String]) -> Vec<WireText> {
    texts.iter().map(|text| text.as_str().into()).collect()
}

fn text(text: Option<&String>) -> Option<WireText> {
    text.map(|text| text.as_str().into())
}

/// A list the contract leaves out when it is empty.
fn unless_empty<T, U>(items: &[T], map: impl Fn(&T) -> U) -> Option<Vec<U>> {
    (!items.is_empty()).then(|| items.iter().map(map).collect())
}

/// A plugin as `GET /plugins` and the package routes answer it.
pub(crate) fn plugin_to_dto(view: &PluginView, os_paths: &OsPaths) -> PluginDto {
    let plugin = &view.plugin;
    let pending_error = view.pending_error.as_ref();
    PluginDto {
        id: plugin.id.as_str().into(),
        name: view.name.clone(),
        description: view.description.clone(),
        version: plugin.version.as_str().into(),
        source: source_to_dto(plugin.source),
        repository: text(view.repository.as_ref()),
        status: status_to_dto(plugin.status),
        reason: text(plugin.reason.as_ref()),
        permissions: PluginPermissions {
            fs: access_to_dto(view.permissions.fs),
            network: texts(&view.permissions.network),
        },
        pending: view.pending.as_ref().map(pending_to_dto),
        pending_error: pending_error.map(|error| to_api_error(error, os_paths).error),
        commands: view.commands.iter().map(command_to_dto).collect(),
        categories: unless_empty(&view.categories, category_to_dto),
        viewers: unless_empty(&view.viewers, viewer_to_dto),
        pages: unless_empty(&view.pages, page_to_dto),
        screens: unless_empty(&view.screens, |screen| PluginScreensItem {
            id: screen.id.as_str().into(),
            title: screen.title.clone(),
        }),
        file_types: unless_empty(&view.file_types, file_type_to_dto),
        downloads: unless_empty(&view.downloads, download_to_dto),
        has_settings: view.settings.is_some().then_some(true),
        columns: unless_empty(&view.columns, column_to_dto),
        vfs_providers: unless_empty(&view.vfs_providers, provider_to_dto),
        renditions: unless_empty(&view.renditions, rendition_to_dto),
        capabilities: unless_empty(&view.capabilities, |name| name.as_str().into()),
    }
}

fn pending_to_dto(pending: &PluginPendingChange) -> PluginPendingChangeDto {
    match pending {
        PluginPendingChange::Install { version } => {
            PluginPendingChangeDto::Install(PluginPendingChangeInstall {
                version: version.as_str().into(),
            })
        }
        PluginPendingChange::Upgrade { version } => {
            PluginPendingChangeDto::Upgrade(PluginPendingChangeUpgrade {
                version: version.as_str().into(),
            })
        }
        PluginPendingChange::Remove => PluginPendingChangeDto::Remove,
    }
}

fn command_to_dto(command: &PluginCommandDeclaration) -> PluginCommandDto {
    let placements = command.placements.iter().copied();
    PluginCommandDto {
        id: command.id.as_str().into(),
        title: command.title.clone(),
        placements: placements.map(placement_to_dto).collect(),
        when: text(command.when.as_ref()),
        keys: texts(&command.keys),
        icon_svg: text(command.icon_svg.as_ref()),
        variants: unless_empty(&command.variants, variant_to_dto),
        category: command.category.clone(),
        page: text(command.page.as_ref()),
    }
}

fn variant_to_dto(variant: &PluginCommandVariant) -> PluginCommandVariantsItem {
    PluginCommandVariantsItem {
        when: variant.when.as_str().into(),
        title: variant.title.clone(),
        icon_svg: text(variant.icon_svg.as_ref()),
    }
}

fn category_to_dto(category: &PluginCategoryDeclaration) -> PluginCategoryDto {
    PluginCategoryDto {
        id: category.id.clone(),
        title: category.title.clone(),
        icon_svg: text(category.icon_svg.as_ref()),
    }
}

fn viewer_to_dto(viewer: &ManifestViewer) -> PluginViewerDto {
    PluginViewerDto {
        id: viewer.id.as_str().into(),
        title: viewer.title.clone(),
        page: viewer.page.as_str().into(),
        file_types: viewer.file_types.clone(),
        extensions: viewer.extensions.clone(),
        mime_types: texts(&viewer.mime_types),
        mobile: viewer.mobile,
    }
}

fn page_to_dto(page: &ManifestPage) -> PluginPageDto {
    PluginPageDto {
        id: page.id.as_str().into(),
        title: page.title.clone(),
        page: page.page.as_str().into(),
        mobile: page.mobile,
    }
}

fn file_type_to_dto(file_type: &PluginFileTypeDeclaration) -> PluginFileTypeDto {
    PluginFileTypeDto {
        id: file_type.id.clone(),
        title: file_type.title.clone(),
        extensions: file_type.extensions.clone(),
        mime_types: texts(&file_type.mime_types),
        icon_svg: file_type.icon_svg.as_str().into(),
        badge: file_type.badge.clone(),
        content: unless_empty(&file_type.content, content_rule_to_dto),
    }
}

fn content_rule_to_dto(rule: &ManifestContentRule) -> PluginFileTypeContentItem {
    let magic = rule.magic.as_ref().map(|parts| {
        let parts = parts.iter();
        parts
            .map(|part| PluginFileTypeContentItemMagicItem {
                offset: count_to_dto(part.offset),
                hex: part.hex.as_str().into(),
            })
            .collect()
    });
    PluginFileTypeContentItem {
        priority: u64::try_from(rule.priority).unwrap_or(0),
        magic,
        text: rule.text.then_some(true),
    }
}

fn download_to_dto(download: &PluginDownloadFormat) -> PluginDownloadDto {
    PluginDownloadDto {
        operation_id: download.operation_id.as_str().into(),
        label: download.role.label.clone(),
        extension: download.role.extension.clone(),
        mime: download.role.mime.as_str().into(),
    }
}

fn column_to_dto(column: &PluginColumnDeclaration) -> PluginColumnDto {
    PluginColumnDto {
        id: column.id.as_str().into(),
        title: column.title.clone(),
        r#type: column_type_to_dto(column.column_type),
    }
}

fn provider_to_dto(provider: &PluginVfsProviderSummary) -> PluginVfsProvider {
    PluginVfsProvider {
        id: provider.id.as_str().into(),
        label: provider.label.clone(),
        extensions: provider.extensions.clone(),
    }
}

fn rendition_to_dto(rendition: &ManifestRendition) -> PluginRenditionDto {
    PluginRenditionDto {
        id: rendition.id.as_str().into(),
        file_types: rendition.file_types.clone(),
        extensions: rendition.extensions.clone(),
    }
}

/// A staged change with the plugin as it is listed now.
pub(crate) fn change_to_dto(change: &PluginChange, os_paths: &OsPaths) -> PluginChangeResponseDto {
    PluginChangeResponseDto {
        plugin: plugin_to_dto(&change.plugin, os_paths),
        effective: effect_to_dto(change.effective),
    }
}

/// A staged package and the permissions it asks for (OQ-4).
pub(crate) fn staged_to_dto(staged: &StagedPluginPackage) -> StagedPluginDto {
    StagedPluginDto {
        token: staged.token.clone(),
        plugin: StagedPluginPlugin {
            id: staged.plugin_id.clone(),
            name: staged.name.clone(),
            description: staged.description.clone(),
            version: staged.version.as_str().into(),
            permissions: StagedPluginPluginPermissions {
                fs: staged_access_to_dto(staged.permissions.fs),
                network: texts(&staged.permissions.network),
            },
        },
        upgrade_from: text(staged.upgrade_from.as_ref()),
        downgrade: staged.is_downgrade.then_some(true),
        other_source: staged.is_other_source.then_some(true),
        expires_at: timestamp(staged.expires_at),
    }
}
