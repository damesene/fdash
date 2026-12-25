//! Counterpart of `packages/adapters-node/src/plugins/builtin-manifests.test.ts`. What the when
//! clauses of the commands answer is tested there: the core never evaluates one.

#![expect(clippy::disallowed_methods, reason = "a test reads the plugins")]

use std::fs;
use std::path::{Path, PathBuf};

use fdash_application::plugins::{ManifestIcon, PluginManifestInfo};
use fdash_contracts::{CategorySource, command_category_warnings};
use fdash_domain::{
    ContentCandidate, ContentRule, ContentTest, MagicBytes, hex_bytes, probe_content,
};
use fdash_json::Json;

use super::manifest::{manifest_from_json, unknown_when_keys};
use super::svg_icon::sanitize_svg_icon;

/// The folders of the built-in plugins with their manifests (brief 8.3).
fn builtin_plugins() -> Vec<(PathBuf, PluginManifestInfo)> {
    let plugins = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../plugins");
    let folders = fs::read_dir(plugins)
        .unwrap()
        .map(|entry| entry.unwrap().path());
    let folders = folders.filter(|folder| folder.is_dir() && !folder.ends_with(".cargo"));
    let read = |folder: PathBuf| {
        let manifest = fs::read_to_string(folder.join("manifest.json")).unwrap();
        let manifest = manifest_from_json(Json::parse(&manifest).unwrap());
        (folder, manifest.unwrap())
    };
    let plugins: Vec<_> = folders.map(read).collect();
    assert!(plugins.len() > 1);
    plugins
}

/// No command of a built-in plugin is hidden by a typo (ADR-0025), and none asks where the core runs.
#[test]
fn built_in_plugins_read_only_known_context_keys_and_none_of_the_deployment() {
    for (_, manifest) in builtin_plugins() {
        assert_eq!(unknown_when_keys(&manifest), [""; 0], "{}", manifest.id);
        for command in &manifest.contributes.commands {
            let variants = command.variants.iter().map(|variant| &variant.when);
            for clause in command.when.iter().chain(variants) {
                let words = clause.split(|char: char| !char.is_ascii_alphanumeric());
                for word in words {
                    assert!(
                        word != "host" && !word.starts_with("can"),
                        "{}: {clause}",
                        command.id
                    );
                }
            }
        }
    }
}

/// Every command and file type has an icon the sanitiser accepts (ADR-0026, OQ-7).
#[test]
fn commands_and_file_types_of_built_in_plugins_have_safe_icons() {
    for (folder, manifest) in builtin_plugins() {
        let commands = manifest.contributes.commands.iter();
        let commands = commands.map(|command| command.icon.as_ref().unwrap());
        let file_types = manifest
            .contributes
            .file_types
            .iter()
            .map(|kind| &kind.icon);
        for ManifestIcon { file, .. } in commands.chain(file_types) {
            let icon = fs::read(folder.join(file)).unwrap();
            assert!(sanitize_svg_icon(&icon).is_ok(), "{file}");
        }
    }
}

/// Their categories are fdash's well-known ones, so they draw with translated titles.
#[test]
fn categories_of_built_in_plugins_are_well_known() {
    for (_, manifest) in builtin_plugins() {
        let commands = manifest.contributes.commands.iter();
        let used = commands.filter_map(|command| command.category.as_deref());
        let source = CategorySource {
            plugin_id: manifest.id.as_str(),
            declared: Vec::new(),
            used: used.collect(),
        };
        assert_eq!(command_category_warnings(&[source]), []);
    }
}

/// The type of a file as the core finds it: of the types that declare the extension, else of all.
fn probe(extension: &str, head: &[u8]) -> Option<String> {
    let plugins = builtin_plugins();
    let (_, manifest) = plugins
        .iter()
        .find(|(_, manifest)| manifest.id.as_str() == "file-types")?;
    let types = &manifest.contributes.file_types;
    let declares = |extensions: &[String]| extensions.iter().any(|own| own == extension);
    let is_declared = types.iter().any(|kind| declares(&kind.extensions));
    let candidates = types
        .iter()
        .filter(|kind| !is_declared || declares(&kind.extensions));
    let candidates = candidates.map(|kind| ContentCandidate {
        id: kind.id.clone(),
        rules: kind
            .content
            .iter()
            .map(|rule| ContentRule {
                priority: rule.priority,
                test: rule.magic.as_ref().map_or(ContentTest::Text, |magic| {
                    let magic = magic.iter().map(|part| MagicBytes {
                        offset: part.offset,
                        bytes: hex_bytes(&part.hex).unwrap(),
                    });
                    ContentTest::Magic(magic.collect())
                }),
            })
            .collect(),
    });
    probe_content(head, &candidates.collect::<Vec<_>>()).cloned()
}

/// Bytes at a place in a file.
type Part<'a> = (usize, &'a [u8]);

fn head(parts: &[Part]) -> Vec<u8> {
    let mut head = vec![0; 600];
    for (at, bytes) in parts {
        head[*at..at + bytes.len()].copy_from_slice(bytes);
    }
    head
}

/// The default file types' content rules (ADR-0034).
#[test]
fn tells_a_transport_stream_from_typescript_and_types_files_without_an_extension() {
    let stream = head(&[(0, b"\x47"), (188, b"\x47"), (376, b"\x47")]);
    assert_eq!(probe(".ts", &stream).as_deref(), Some("video"));
    let source = b"export const answer = 42;\n";
    assert_eq!(probe(".ts", source).as_deref(), Some("text"));
    assert_eq!(probe("", b"Read me first.\n").as_deref(), Some("text"));
    let known: [(&[Part], &str); 4] = [
        (&[(0, b"\xff\xd8\xff")], "image"),
        (&[(0, b"%PDF")], "document"),
        (&[(0, b"PK\x03\x04")], "archive"),
        (&[(0, b"RIFF"), (8, b"WEBP")], "image"),
    ];
    for (parts, kind) in known {
        assert_eq!(probe("", &head(parts)).as_deref(), Some(kind));
    }
    assert_eq!(probe("", &head(&[])), None);
}
