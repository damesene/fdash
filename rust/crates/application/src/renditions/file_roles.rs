//! Counterpart of `packages/application/src/renditions/file-roles.ts`.

use std::collections::HashSet;
use std::sync::Arc;

use fdash_domain::{
    ContentCandidate, ContentRule, ContentTest, EntryName, MagicBytes, PluginSource, hex_bytes,
};

use super::RenditionProvider;
use crate::plugins::{ManifestContentRule, PluginFileTypeDeclaration, PluginView};

/// Which roles of the enabled plugins apply to a file by its name and probed content (ADR-0034):
/// rendition providers and content rules of file types.
#[derive(Debug)]
pub(crate) struct FileRoles<'a> {
    /// In the usual order: installed before built-in (they override), then by id.
    plugins: Vec<&'a PluginView>,
}

impl<'a> FileRoles<'a> {
    pub(crate) fn new(plugins: &'a [Arc<PluginView>]) -> Self {
        let views = plugins.iter().map(AsRef::as_ref);
        let mut plugins: Vec<&PluginView> = views.filter(|view| view.plugin.is_active()).collect();
        plugins.sort_by_key(|view| {
            let is_builtin = view.plugin.source == PluginSource::Builtin;
            (is_builtin, view.plugin.id.as_str())
        });
        Self { plugins }
    }

    /// The provider for a file: the first whose extensions or file types match. A probed type that the
    /// provider does not name rules out an extension match (a `.ts` that is TypeScript is no video).
    pub(crate) fn provider_for(
        &self,
        name: &EntryName,
        probed: Option<&str>,
    ) -> Option<RenditionProvider> {
        let name = lower_case(name);
        // The probed type when the content decided, else every type that declares the extension.
        let types: Vec<_> = if let Some(probed) = probed {
            vec![probed]
        } else {
            let claiming = self.file_types().filter(|known| claims(known, &name));
            claiming.map(|known| known.id.as_str()).collect()
        };
        let mut roles = self.plugins.iter().flat_map(|view| {
            let renditions = view.renditions.iter();
            renditions.map(|rendition| (&view.plugin, rendition))
        });
        let (plugin, rendition) = roles.find(|(_, rendition)| {
            let mut file_types = rendition.file_types.iter();
            file_types.any(|known| types.contains(&known.as_str()))
                || (probed.is_none() && has_extension(&name, &rendition.extensions))
        })?;
        Some(RenditionProvider {
            plugin_id: plugin.id.as_str().to_owned(),
            version: plugin.version.clone(),
            rendition_id: rendition.id.clone(),
        })
    }

    /// The types the probe chooses between for a file: those declaring its extension, or every type with
    /// content rules when none does (a file without an extension, or an unknown one). Only types with
    /// rules take part; the order breaks ties.
    pub(crate) fn content_candidates(&self, name: &EntryName) -> Vec<ContentCandidate<&'a str>> {
        let name = lower_case(name);
        let is_claimed = self.file_types().any(|known| claims(known, &name));
        let chosen = self
            .file_types()
            .filter(|known| !is_claimed || claims(known, &name));
        chosen
            .filter_map(|known| candidate(known, |_| true))
            .collect()
    }

    /// The types a second look tries when none of [`FileRoles::content_candidates`] matched a file whose
    /// extension some type declares (opening a file, Info; ADR-0034): the other types, by their magic
    /// rules only, so a file with a wrong extension (a PNG named `.txt`) gets its real type. The core's
    /// text rule takes no part: text in a binary format's name (an SVG, an RTF) keeps its type. Empty
    /// when no type declares the extension (the first look already tried every type).
    pub(crate) fn wrong_extension_candidates(
        &self,
        name: &EntryName,
    ) -> Vec<ContentCandidate<&'a str>> {
        let name = lower_case(name);
        let claiming = self.file_types().filter(|known| claims(known, &name));
        let claiming: HashSet<_> = claiming.map(|known| &known.id).collect();
        if claiming.is_empty() {
            return Vec::new();
        }
        let others = self
            .file_types()
            .filter(|known| !claiming.contains(&known.id));
        others
            .filter_map(|known| candidate(known, |rule| rule.magic.is_some()))
            .collect()
    }

    /// Tells sets of enabled plugins apart: a cached probe answer is valid only while it is the same.
    pub(crate) fn fingerprint(&self) -> String {
        let plugins = self.plugins.iter().map(|view| &view.plugin);
        let names = plugins.map(|plugin| format!("{}@{}", plugin.id.as_str(), plugin.version));
        names.collect::<Vec<_>>().join(",")
    }

    fn file_types(&self) -> impl Iterator<Item = &'a PluginFileTypeDeclaration> {
        self.plugins.iter().flat_map(|view| &view.file_types)
    }
}

/// Extensions are declared in lower case.
fn lower_case(name: &EntryName) -> String {
    name.to_text().to_string_lossy().to_lowercase()
}

fn claims(known: &PluginFileTypeDeclaration, name: &str) -> bool {
    has_extension(name, &known.extensions)
}

/// A name that is only the extension (`.png`) does not have it.
fn has_extension(name: &str, extensions: &[String]) -> bool {
    let mut extensions = extensions.iter();
    extensions.any(|extension| name.len() > extension.len() && name.ends_with(extension.as_str()))
}

/// The type with its rules that `takes_part`; `None` when it has none.
fn candidate(
    known: &PluginFileTypeDeclaration,
    takes_part: impl Fn(&ManifestContentRule) -> bool,
) -> Option<ContentCandidate<&str>> {
    let rules = known.content.iter().filter(|rule| takes_part(rule));
    let rules: Vec<_> = rules.filter_map(content_rule).collect();
    let id = known.id.as_str();
    (!rules.is_empty()).then_some(ContentCandidate { id, rules })
}

/// `None` for bytes that are not hex, which the manifest's schema refuses.
fn content_rule(rule: &ManifestContentRule) -> Option<ContentRule> {
    let test = match &rule.magic {
        None => ContentTest::Text,
        Some(parts) => {
            let parts = parts.iter().map(|part| {
                let bytes = hex_bytes(&part.hex)?;
                let offset = part.offset;
                Some(MagicBytes { offset, bytes })
            });
            ContentTest::Magic(parts.collect::<Option<_>>()?)
        }
    };
    let priority = rule.priority;
    Some(ContentRule { priority, test })
}
