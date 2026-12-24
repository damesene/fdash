//! Counterpart of `withIcons` in `packages/adapters-node/src/plugins/fs-plugin-discovery.ts`.

#![expect(
    clippy::disallowed_methods,
    reason = "runs on a thread for file work (`spawn_blocking`)"
)]

use std::collections::HashMap;
use std::fs::{self, File};
use std::io::Read as _;
use std::path::Path;

use fdash_application::plugins::{ManifestIcon, PluginManifestInfo};

use super::svg_icon::{MAX_SVG_ICON_BYTES, sanitize_svg_icon};

/// The manifest with its command, category and file type icons read and sanitised (ADR-0026, OQ-7); a
/// missing or unsafe icon is the plugin's problem, named with its owner and the file.
pub(super) fn with_icons(
    location: &Path,
    mut manifest: PluginManifestInfo,
) -> Result<PluginManifestInfo, String> {
    let mut icons = Icons {
        location,
        read: HashMap::new(),
    };
    let contributes = &mut manifest.contributes;
    for command in &mut contributes.commands {
        let own = command.icon.iter_mut();
        let variants = command.variants.iter_mut();
        for icon in own.chain(variants.filter_map(|variant| variant.icon.as_mut())) {
            icons.fill(icon, "command", &command.id)?;
        }
    }
    for category in &mut contributes.categories {
        if let Some(icon) = &mut category.icon {
            icons.fill(icon, "category", &category.id)?;
        }
    }
    for file_type in &mut contributes.file_types {
        icons.fill(&mut file_type.icon, "file type", &file_type.id)?;
    }
    Ok(manifest)
}

struct Icons<'a> {
    location: &'a Path,
    /// The markup of each file, which several items may use.
    read: HashMap<String, String>,
}

impl Icons<'_> {
    fn fill(&mut self, icon: &mut ManifestIcon, kind: &str, id: &str) -> Result<(), String> {
        let file = &icon.file;
        let svg = match self.read.get(file) {
            Some(svg) => svg.clone(),
            None => read_icon(&self.location.join(file))
                .map_err(|reason| format!("The icon '{file}' of {kind} '{id}' {reason}"))?,
        };
        self.read.insert(file.clone(), svg.clone());
        icon.svg = Some(svg);
        Ok(())
    }
}

fn read_icon(path: &Path) -> Result<String, String> {
    let missing = |_| "is missing".to_owned();
    if !fs::metadata(path).map_err(missing)?.is_file() {
        return Err("is missing".to_owned());
    }
    let mut icon = Vec::new();
    // One byte more than allowed shows that it is too large.
    let limit = u64::try_from(MAX_SVG_ICON_BYTES + 1).unwrap_or(u64::MAX);
    let file = File::open(path).map_err(missing)?;
    file.take(limit).read_to_end(&mut icon).map_err(missing)?;
    sanitize_svg_icon(&icon)
}
