//! No counterpart: what `PluginManager` in `packages/application/src/plugins/plugin-manager.ts` reads
//! from the manifests of enabled plugins.

use fdash_domain::ProviderId;
use fdash_json::{Json, JsonObject};

use super::{PluginManifestInfo, PluginOperationDeclaration, VfsProviderDeclaration};

pub(super) fn vfs_providers(manifest: &PluginManifestInfo) -> Vec<VfsProviderDeclaration> {
    let id = manifest.id.as_str();
    let providers = manifest.contributes.vfs_providers.iter();
    let declared = providers.filter_map(|provider| {
        Some(VfsProviderDeclaration {
            // The manifest's schema gives every provider an id that fits.
            provider_id: ProviderId::parse(&format!("{id}.{}", provider.id)).ok()?,
            plugin_id: id.to_owned(),
            label: provider.label.clone(),
            extensions: provider.extensions.clone(),
            signatures: provider.signatures.clone(),
        })
    });
    declared.collect()
}

pub(super) fn operations(manifest: &PluginManifestInfo) -> Vec<PluginOperationDeclaration> {
    let operations = manifest.contributes.operations.iter();
    let declared = operations.map(|operation| PluginOperationDeclaration {
        plugin_id: manifest.id.as_str().to_owned(),
        operation_id: operation.id.clone(),
        title: operation.title.clone(),
        output: operation.output,
        input_schema: operation.form.clone().unwrap_or_else(empty_form),
        download: operation.download.clone(),
    });
    declared.collect()
}

/// The schema of an operation without a form.
fn empty_form() -> Json {
    let properties = Json::Object(JsonObject::default());
    let form = [("type", "object".into()), ("properties", properties)];
    Json::Object(form.into_iter().collect())
}

/// `assets` and the folder of each page, each once; `None` for a plugin without pages.
pub(super) fn page_folders(manifest: &PluginManifestInfo) -> Option<Vec<Vec<String>>> {
    let contributes = &manifest.contributes;
    let viewers = contributes.viewers.iter().map(|viewer| &viewer.page);
    let panels = contributes.side_panels.iter().map(|panel| &panel.page);
    let mut pages = viewers.chain(panels).peekable();
    pages.peek()?;
    let mut folders = vec![vec!["assets".to_owned()]];
    for page in pages {
        // The manifest check refuses a page outside a folder.
        if let Some((folder, _)) = page.rsplit_once('/') {
            let folder = folder.split('/').map(str::to_owned).collect();
            if !folders.contains(&folder) {
                folders.push(folder);
            }
        }
    }
    Some(folders)
}
