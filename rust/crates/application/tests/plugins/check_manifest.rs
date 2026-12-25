//! The rules of a manifest that a schema cannot state, and the handshake.

use fdash_application::plugins::{
    ColumnType, ManifestColumn, ManifestCommand, ManifestContentRule, ManifestFileType,
    ManifestIcon, ManifestMagic, ManifestOperation, ManifestPage, ManifestRendition,
    ManifestVfsProvider, ManifestViewer, PluginCommandPlacement, PluginDownloadRole,
    PluginHostOffer, PluginManifestInfo, PluginRuntime, check_manifest, incompatibility,
};
use fdash_application::ports::PluginHelloAnswer;
use fdash_application::testing::test_manifest;
use fdash_domain::OutputKind;

use super::setup::offer;

fn problems(change: impl FnOnce(&mut PluginManifestInfo)) -> Vec<String> {
    let mut manifest = test_manifest("acme-zip");
    change(&mut manifest);
    check_manifest(&manifest, &offer(&["commands", "kv.user"]))
}

fn names(names: &[&str]) -> Vec<String> {
    names.iter().map(|name| (*name).to_owned()).collect()
}

fn file_type(id: &str, extensions: &[&str], content: Vec<ManifestContentRule>) -> ManifestFileType {
    ManifestFileType {
        id: id.to_owned(),
        title: id.into(),
        extensions: names(extensions),
        mime_types: Vec::new(),
        icon: ManifestIcon {
            file: "a.svg".to_owned(),
            svg: None,
        },
        badge: None,
        content,
    }
}

#[test]
fn accepts_a_plugin_that_fits_this_fdash() {
    assert_eq!(problems(|_| {}), Vec::<String>::new());
}

#[test]
fn requires_the_plugin_id_as_prefix_of_qualified_ids() {
    let found = problems(|manifest| {
        manifest.contributes.commands = vec![ManifestCommand {
            id: "other.pack".to_owned(),
            title: "Pack".into(),
            placements: vec![PluginCommandPlacement::Palette],
            when: None,
            keys: Vec::new(),
            icon: None,
            variants: Vec::new(),
            category: None,
            page: None,
        }];
        manifest.contributes.columns = vec![ManifestColumn {
            id: "acme-zip.size".to_owned(),
            title: "Size".into(),
            column_type: ColumnType::Number,
        }];
    });
    let expected = ["commands id 'other.pack' must start with 'acme-zip.'"];
    assert_eq!(found, expected);
}

#[test]
fn refuses_ids_declared_twice_and_file_types_that_match_nothing() {
    let provider = ManifestVfsProvider {
        id: "zip".to_owned(),
        label: "Zip".into(),
        extensions: names(&[".zip"]),
        signatures: Vec::new(),
    };
    let found = problems(|manifest| {
        manifest.contributes.vfs_providers = vec![provider.clone(), provider];
        manifest.contributes.file_types = vec![file_type("archive", &[], Vec::new())];
    });
    let expected = [
        "vfsProviders id 'zip' is declared twice",
        "file type 'archive' needs an extension or a MIME type",
    ];
    assert_eq!(found, expected);
}

#[test]
fn needs_every_page_in_a_folder_of_its_own() {
    let at = |page: &str| {
        problems(|manifest| {
            manifest.contributes.viewers = vec![ManifestViewer {
                id: "acme-zip.info".to_owned(),
                title: "Info".into(),
                page: page.to_owned(),
                file_types: Vec::new(),
                extensions: names(&[".zip"]),
                mime_types: Vec::new(),
                mobile: true,
            }];
        })
    };
    assert_eq!(at("ui/info.html"), Vec::<String>::new());
    let expected = ["page 'info.html' of 'acme-zip.info' must be in a folder (such as 'ui/')"];
    assert_eq!(at("info.html"), expected);
}

#[test]
fn takes_pages_with_their_capability_and_commands_that_open_them() {
    let with = |uses: &[&str], page: &str, opens: &str| {
        problems(|manifest| {
            manifest.capabilities.uses = names(uses);
            manifest.contributes.pages = vec![ManifestPage {
                id: "acme-zip.organize".to_owned(),
                title: "Organize".into(),
                page: page.to_owned(),
                mobile: true,
            }];
            manifest.contributes.commands = vec![ManifestCommand {
                id: "acme-zip.open".to_owned(),
                title: "Organize".into(),
                placements: vec![PluginCommandPlacement::Palette],
                when: None,
                keys: Vec::new(),
                icon: None,
                variants: Vec::new(),
                category: None,
                page: Some(opens.to_owned()),
            }];
        })
    };
    let fine = with(&["frame.tab"], "ui/page.html", "acme-zip.organize");
    assert_eq!(fine, Vec::<String>::new());
    let expected = [
        "page 'page.html' of 'acme-zip.organize' must be in a folder (such as 'ui/')",
        "pages are declared without the capability frame.tab",
        "command 'acme-zip.open' opens the page 'acme-zip.other', which is not declared",
    ];
    assert_eq!(with(&[], "page.html", "acme-zip.other"), expected);
}

#[test]
fn gives_the_download_role_only_to_an_operation_writing_one_file() {
    let operation = |id: &str, output| ManifestOperation {
        id: id.to_owned(),
        title: id.into(),
        output,
        form: None,
        download: Some(PluginDownloadRole {
            label: "Zip archive".into(),
            extension: ".zip".to_owned(),
            mime: "application/zip".to_owned(),
        }),
    };
    let with_uses = |uses: &[&str]| {
        problems(|manifest| {
            manifest.capabilities.uses = names(uses);
            manifest.contributes.operations = vec![
                operation("pack", OutputKind::File),
                operation("unpack", OutputKind::Directory),
            ];
        })
    };
    let expected = [
        "operation 'pack' has the download role without the capability operation.download",
        "operation 'unpack' has the download role but does not write one file",
        "operation 'unpack' has the download role without the capability operation.download",
    ];
    assert_eq!(with_uses(&[]), expected);
    let expected = ["operation 'unpack' has the download role but does not write one file"];
    assert_eq!(with_uses(&["operation.download"]), expected);
}

#[test]
fn checks_the_api_range_against_the_implemented_versions() {
    let with = |range: &str| problems(|manifest| range.clone_into(&mut manifest.api));
    let expected = ["requires plugin API ^0.2.0; this fdash implements 0.1.0"];
    assert_eq!(with("^0.2.0"), expected);
    assert_eq!(with("^0.1.0 || ^0.2.0"), Vec::<String>::new());
    assert_eq!(
        with("latest"),
        ["plugin API range 'latest' is not supported"]
    );
    let older = |server: &str, runtime| {
        let mut manifest = test_manifest("a");
        manifest.entry.server = Some(server.to_owned());
        manifest.entry.runtime = runtime;
        let offer = PluginHostOffer {
            api_versions: names(&["0.2.3", "0.1.0"]),
            capabilities: Vec::new(),
        };
        check_manifest(&manifest, &offer)
    };
    assert_eq!(older("p.js", PluginRuntime::Js), Vec::<String>::new());
    // A component is linked with the newest version only.
    let expected = ["requires plugin API ^0.1.0; this fdash implements 0.2.3"];
    assert_eq!(older("p.wasm", PluginRuntime::Wasm), expected);
    let none = check_manifest(&test_manifest("a"), &PluginHostOffer::default());
    let expected = ["requires plugin API ^0.1.0; this fdash implements no version"];
    assert_eq!(none, expected);
}

#[test]
fn names_the_required_capabilities_that_are_missing_and_ignores_optional_ones() {
    let found = problems(|manifest| {
        manifest.capabilities.requires = names(&["commands", "vfs.provider", "archive.write"]);
        manifest.capabilities.uses = names(&["frame.v1"]);
    });
    let expected = ["requires capabilities this fdash does not offer: vfs.provider, archive.write"];
    assert_eq!(found, expected);
}

#[test]
fn matches_the_server_entry_with_the_runtime() {
    let with = |server: Option<&str>, runtime| {
        problems(|manifest| {
            manifest.entry.server = server.map(str::to_owned);
            manifest.entry.runtime = runtime;
        })
    };
    let expected = ["server entry 'p.wasm' does not match runtime 'js'"];
    assert_eq!(with(Some("p.wasm"), PluginRuntime::Js), expected);
    assert_eq!(
        with(Some("p.wasm"), PluginRuntime::Wasm),
        Vec::<String>::new()
    );
    assert_eq!(with(None, PluginRuntime::Js), Vec::<String>::new());
}

#[test]
fn takes_a_content_rule_as_either_magic_or_text_within_the_probed_bytes() {
    let rule = |magic: Option<&[(usize, &str)]>, text| {
        let magic = magic.map(|parts| {
            let part = |(offset, hex): &(usize, &str)| ManifestMagic {
                offset: *offset,
                hex: (*hex).to_owned(),
            };
            parts.iter().map(part).collect()
        });
        ManifestContentRule {
            priority: 10,
            magic,
            text,
        }
    };
    let rules = [
        rule(Some(&[(0, "47"), (188, "47")]), false),
        rule(None, true),
        rule(None, false),
        rule(Some(&[(0, "47")]), true),
        rule(Some(&[(8191, "4747")]), false),
    ];
    let found = problems(|manifest| {
        let types = rules.map(|rule| file_type("video", &[".ts"], vec![rule]));
        manifest.contributes.file_types = types.into();
    });
    let twice = "fileTypes id 'video' is declared twice";
    let unclear =
        "a content rule of file type 'video' needs either magic or text, not both or neither";
    let beyond = "a content rule of file type 'video' reads past the first 8192 bytes";
    let expected = [twice, twice, twice, twice, unclear, unclear, beyond];
    assert_eq!(found, expected);
}

#[test]
fn gives_the_rendition_role_only_to_server_code_naming_the_capability() {
    let with = |change: fn(&mut PluginManifestInfo)| {
        problems(|manifest| {
            manifest.contributes.renditions = vec![ManifestRendition {
                id: "image".to_owned(),
                file_types: names(&["image"]),
                extensions: Vec::new(),
            }];
            change(manifest);
        })
    };
    let expected = ["renditions are declared without the capability renditions"];
    assert_eq!(with(|_| {}), expected);
    let declarative = with(|manifest| {
        manifest.entry.server = None;
        manifest.capabilities.uses = names(&["renditions"]);
    });
    assert_eq!(declarative, ["renditions need server code (entry.server)"]);
}

#[test]
fn accepts_what_was_built_for_the_same_api_line_and_refuses_another_and_a_newer_version() {
    let refusal = |built: &str, implemented: &str| {
        let answer = PluginHelloAnswer {
            api_version: built.to_owned(),
            requires: Vec::new(),
            uses: Vec::new(),
        };
        let offer = PluginHostOffer {
            api_versions: names(&[implemented]),
            capabilities: Vec::new(),
        };
        incompatibility(&answer, &offer)
    };
    assert_eq!(refusal("0.1.0", "0.1.7"), None);
    assert!(refusal("0.1.7", "0.1.0").is_some());
    let expected = "Built for plugin API 0.2.0; this fdash implements 0.1.0";
    assert_eq!(refusal("0.2.0", "0.1.0").as_deref(), Some(expected));
    assert_eq!(refusal("1.0.0", "1.3.0"), None);
    let garbage = refusal("garbage", "0.1.0").unwrap();
    assert!(garbage.contains("Built for plugin API garbage"));
    // Neither line can be told, which is no match.
    assert!(refusal("garbage", "garbage").is_some());
}
