//! Reads a `manifest.json` and maps it to the core's form.

use std::collections::HashSet;

use fdash_application::plugins::{
    ColumnType, FileSignature, ManifestCategory, ManifestColumn, ManifestCommand,
    ManifestCommandVariant, ManifestContentRule, ManifestFileType, ManifestForm, ManifestIcon,
    ManifestMagic, ManifestOperation, ManifestPage, ManifestRendition, ManifestReport,
    ManifestScreen, ManifestVfsProvider, ManifestViewer, PluginCapabilities,
    PluginCommandPlacement, PluginContributions, PluginDownloadRole, PluginEntry, PluginFileAccess,
    PluginManifestInfo, PluginPermissions, PluginRuntime,
};
use fdash_contracts::{
    self as dto, PLUGIN_MANIFEST_VERSION, PluginManifest, Wire as _, WireText, check_when,
    format_when_error, newer_manifest_version, parse_plugin_manifest,
};
use fdash_domain::{DomainError, DomainErrorCode, OutputKind, PluginId, hex_bytes};
use fdash_json::{Json, number_text};

use super::mapping::from_form_schema;

/// Most validation issues listed in an error; the rest are counted.
const MAX_ISSUES: usize = 10;

/// Reads a `manifest.json` value at the boundary (principle 10): the contract schema checks it, then it
/// is mapped to the core's model. Errors are `VALIDATION_ERROR` naming the fields (`details.issues`) or
/// the newer manifest format.
pub(super) fn manifest_from_json(raw: Json) -> Result<PluginManifestInfo, DomainError> {
    if let Some(newer) = newer_manifest_version(&raw) {
        let newer = number_text(newer);
        let message = format!(
            "manifest.json has manifestVersion {newer}; this fdash reads version {PLUGIN_MANIFEST_VERSION}"
        );
        return Err(DomainError::new(DomainErrorCode::ValidationError, message));
    }
    let manifest = parse_plugin_manifest(raw).map_err(|issues| {
        let issues = issues.into_iter().map(|issue| {
            let path = if issue.path.is_empty() {
                "(root)"
            } else {
                &issue.path
            };
            format!("{path}: {}", issue.message)
        });
        invalid(&issues.collect::<Vec<_>>())
    })?;
    let problem = when_clauses(&manifest).find_map(|(field, source)| {
        let error = check_when(&source).err()?;
        Some(format!("{field}: {}", format_when_error(&source, &error)))
    });
    match problem {
        Some(problem) => Err(invalid(&[problem])),
        None => to_info(manifest),
    }
}

fn invalid(issues: &[String]) -> DomainError {
    let first = issues.get(..3).unwrap_or(issues).join("; ");
    let listed = issues
        .iter()
        .take(MAX_ISSUES)
        .map(|issue| issue.as_str().into());
    let count = u32::try_from(issues.len()).unwrap_or(u32::MAX);
    let message = format!("manifest.json is invalid: {first}");
    DomainError::new(DomainErrorCode::ValidationError, message).with_details([
        ("issues", Json::List(listed.collect())),
        ("issueCount", count.into()),
    ])
}

/// Every when clause of a manifest with the field it is in (`contributes.commands.0.when`).
fn when_clauses(manifest: &PluginManifest) -> impl Iterator<Item = (String, String)> {
    let commands = manifest.contributes.commands.iter().enumerate();
    commands.flat_map(|(index, command)| {
        let field = format!("contributes.commands.{index}");
        let own = command.when.iter().map({
            let field = field.clone();
            move |when| (format!("{field}.when"), text(when))
        });
        let variants = command
            .variants
            .iter()
            .enumerate()
            .map(move |(at, variant)| (format!("{field}.variants.{at}.when"), text(&variant.when)));
        own.chain(variants)
    })
}

/// Context keys the manifest's when clauses read that this fdash does not know (ADR-0025), once each:
/// they evaluate to `undefined`, so the commands stay hidden.
pub(super) fn unknown_when_keys(manifest: &PluginManifestInfo) -> Vec<String> {
    let commands = manifest.contributes.commands.iter();
    let clauses = commands.flat_map(|command| {
        let variants = command.variants.iter().map(|variant| &variant.when);
        command.when.iter().chain(variants)
    });
    let mut seen = HashSet::new();
    clauses
        .filter_map(|clause| check_when(clause).ok())
        .flatten()
        .filter(|key| seen.insert(key.clone()))
        .collect()
}

/// A text the core keeps as Unicode. A lone surrogate in it becomes a character that fits no file, no
/// key and no version.
fn text(text: &WireText) -> String {
    text.to_string_lossy().into_owned()
}

fn icon(file: &WireText) -> ManifestIcon {
    let file = text(file);
    ManifestIcon { file, svg: None }
}

fn offset(offset: u64) -> usize {
    usize::try_from(offset).unwrap_or(usize::MAX)
}

fn to_info(manifest: PluginManifest) -> Result<PluginManifestInfo, DomainError> {
    Ok(PluginManifestInfo {
        id: PluginId::parse(&manifest.id)?,
        name: manifest.name,
        version: manifest.version,
        api: text(&manifest.api),
        description: manifest.description,
        entry: PluginEntry {
            server: manifest.entry.server.as_ref().map(text),
            runtime: match manifest.entry.runtime {
                dto::PluginManifestEntryRuntime::Js => PluginRuntime::Js,
                dto::PluginManifestEntryRuntime::Wasm => PluginRuntime::Wasm,
            },
        },
        capabilities: PluginCapabilities {
            requires: manifest.capabilities.requires,
            uses: manifest.capabilities.uses,
        },
        activation: manifest.activation,
        permissions: PluginPermissions {
            fs: match manifest.permissions.fs {
                dto::PluginManifestPermissionsFs::None => PluginFileAccess::None,
                dto::PluginManifestPermissionsFs::Read => PluginFileAccess::Read,
            },
            network: manifest.permissions.network,
        },
        contributes: contributions(manifest.contributes),
    })
}

/// The items of a list, each mapped.
fn each<T, U>(items: Vec<T>, map: impl FnMut(T) -> U) -> Vec<U> {
    items.into_iter().map(map).collect()
}

fn contributions(from: dto::PluginManifestContributes) -> PluginContributions {
    PluginContributions {
        commands: each(from.commands, command),
        categories: each(from.categories, |category| ManifestCategory {
            id: category.id,
            title: category.title,
            icon: category.icon.as_ref().map(icon),
        }),
        columns: each(from.columns, |column| ManifestColumn {
            id: column.id,
            title: column.title,
            column_type: match column.r#type {
                dto::PluginManifestContributesColumnsItemType::Text => ColumnType::Text,
                dto::PluginManifestContributesColumnsItemType::Number => ColumnType::Number,
                dto::PluginManifestContributesColumnsItemType::Date => ColumnType::Date,
                dto::PluginManifestContributesColumnsItemType::Badge => ColumnType::Badge,
            },
        }),
        forms: each(from.forms, |form| ManifestForm {
            id: form.id,
            title: form.title,
            schema: form.schema.to_json(),
        }),
        reports: each(from.reports, |report| ManifestReport {
            id: report.id,
            title: report.title,
            columns: each(report.columns, |column| column.to_json()),
        }),
        file_types: each(from.file_types, file_type),
        renditions: each(from.renditions, |rendition| ManifestRendition {
            id: rendition.id,
            file_types: rendition.file_types,
            extensions: rendition.extensions,
        }),
        vfs_providers: each(from.vfs_providers, |provider| ManifestVfsProvider {
            id: provider.id,
            label: provider.label,
            extensions: provider.extensions,
            signatures: each(provider.signatures, |signature| FileSignature {
                offset: offset(signature.offset),
                // The schema lets only pairs of hex digits through.
                bytes: hex_bytes(&signature.hex).unwrap_or_default(),
            }),
        }),
        operations: each(from.operations, operation),
        viewers: each(from.viewers, |viewer| ManifestViewer {
            id: viewer.id,
            title: viewer.title,
            page: text(&viewer.page),
            file_types: viewer.file_types,
            extensions: viewer.extensions,
            mime_types: viewer.mime_types,
            mobile: viewer.mobile,
        }),
        pages: each(from.pages, |page| ManifestPage {
            id: page.id,
            title: page.title,
            page: text(&page.page),
            mobile: page.mobile,
        }),
        screens: each(from.screens.unwrap_or_default(), |screen| ManifestScreen {
            id: screen.id,
            title: screen.title,
        }),
        settings: from.settings.map(from_form_schema),
    }
}

fn command(command: dto::PluginManifestContributesCommandsItem) -> ManifestCommand {
    use dto::PluginManifestContributesCommandsItemPlacementsItem as Placement;
    ManifestCommand {
        id: command.id,
        title: command.title,
        placements: each(command.placements, |placement| match placement {
            Placement::ContextMenu => PluginCommandPlacement::ContextMenu,
            Placement::Toolbar => PluginCommandPlacement::Toolbar,
            Placement::ActionDialog => PluginCommandPlacement::ActionDialog,
            Placement::Palette => PluginCommandPlacement::Palette,
        }),
        when: command.when.as_ref().map(text),
        keys: command.keys.iter().map(text).collect(),
        icon: command.icon.as_ref().map(icon),
        variants: each(command.variants, |variant| ManifestCommandVariant {
            when: text(&variant.when),
            title: variant.title,
            icon: variant.icon.as_ref().map(icon),
        }),
        category: command.category,
        page: command.page,
    }
}

fn file_type(from: dto::PluginManifestContributesFileTypesItem) -> ManifestFileType {
    ManifestFileType {
        id: from.id,
        title: from.title,
        extensions: from.extensions,
        mime_types: from.mime_types,
        icon: icon(&from.icon),
        badge: from.badge,
        content: each(from.content, |rule| ManifestContentRule {
            priority: i64::try_from(rule.priority).unwrap_or(i64::MAX),
            magic: rule.magic.map(|magic| {
                each(magic, |magic| ManifestMagic {
                    offset: offset(magic.offset),
                    hex: magic.hex,
                })
            }),
            text: rule.text,
        }),
    }
}

fn operation(from: dto::PluginManifestContributesOperationsItem) -> ManifestOperation {
    ManifestOperation {
        id: from.id,
        title: from.title,
        output: match from.output {
            dto::PluginManifestContributesOperationsItemOutput::File => OutputKind::File,
            dto::PluginManifestContributesOperationsItemOutput::Directory => OutputKind::Directory,
        },
        form: from.form.map(|form| form.to_json()),
        download: from.download.map(|download| PluginDownloadRole {
            label: download.label,
            extension: download.extension,
            mime: download.mime,
        }),
    }
}
