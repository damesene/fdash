//! Counterpart of `packages/adapters-node/src/plugins/fs-plugin-discovery.test.ts`.

use std::sync::Arc;

use fdash_adapters::plugins::FsPluginDiscovery;
use fdash_application::plugins::{ManifestIcon, PluginManifestInfo};
use fdash_application::ports::{DiscoveredPlugin, LogLevel, PluginDiscovery as _};
use fdash_application::testing::RecordingLogger;
use fdash_domain::PluginSource;
use fdash_json::Json;

use crate::folder::{Folder, run};

struct Setup {
    folder: Folder,
    logger: Arc<RecordingLogger>,
    discovery: FsPluginDiscovery,
}

fn setup() -> Setup {
    let folder = Folder::new();
    let logger = Arc::new(RecordingLogger::default());
    let discovery = FsPluginDiscovery {
        builtin_dir: folder.file("builtin"),
        installed_dir: folder.file("installed"),
        logger: Arc::<RecordingLogger>::clone(&logger),
    };
    Setup {
        folder,
        logger,
        discovery,
    }
}

const ZIP_PROVIDER: &str = r#"{"vfsProviders":[{"id":"zip","label":"Zip","extensions":[".zip"],"signatures":[{"offset":0,"hex":"504b0304"}]}]}"#;

fn manifest(id: &str, version: &str, contributes: &str) -> String {
    format!(
        r#"{{"id":"{id}","name":"{id}","version":"{version}","sdk":"^0.1.0","entry":{{"server":"server.js"}},"contributes":{contributes}}}"#
    )
}

fn svg(content: &str) -> String {
    format!(r#"<svg viewBox="0 0 24 24">{content}</svg>"#)
}

/// What the sanitiser makes of [`svg`].
fn clean_svg(content: &str) -> String {
    format!(r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">{content}</svg>"#)
}

fn drawn(icon: Option<&ManifestIcon>) -> Option<&str> {
    icon?.svg.as_deref()
}

impl Setup {
    /// A plugin's folder with this manifest and its server entry.
    fn write(&self, place: &str, manifest: &str) {
        self.folder
            .write(&format!("{place}/manifest.json"), manifest);
        self.folder
            .write(&format!("{place}/server.js"), "export default {};");
    }

    fn builtin(&self, id: &str, contributes: &str) {
        let manifest = manifest(id, "1.0.0", contributes);
        self.write(&format!("builtin/{id}"), &manifest);
    }

    fn installed(&self, id: &str, contributes: &str) {
        let manifest = manifest(id, "1.0.0", contributes);
        self.write(&format!("installed/{id}/1.0.0"), &manifest);
    }

    fn discover(&self) -> Vec<DiscoveredPlugin> {
        run(self.discovery.discover())
    }

    fn log(&self) -> Vec<(LogLevel, String, String)> {
        let records = self.logger.records.all().into_iter();
        let records = records.map(|record| {
            let fields = Json::Object(record.fields).to_text();
            (record.level, record.message, fields)
        });
        records.collect()
    }
}

fn valid(plugin: &DiscoveredPlugin) -> &PluginManifestInfo {
    plugin.package.as_ref().unwrap()
}

fn problem(plugin: &DiscoveredPlugin) -> &str {
    &plugin.package.as_ref().unwrap_err().problem.message
}

#[test]
fn finds_built_in_plugins_first_and_maps_their_manifests() {
    let setup = setup();
    setup.builtin("text", ZIP_PROVIDER);
    setup.installed("acme-zip", ZIP_PROVIDER);
    let found = setup.discover();
    let places: Vec<_> = found
        .iter()
        .map(|plugin| (plugin.source, &*plugin.location))
        .collect();
    let builtin = setup.folder.text("builtin/text");
    let installed = setup.folder.text("installed/acme-zip/1.0.0");
    assert_eq!(
        places,
        [
            (PluginSource::Builtin, &*builtin),
            (PluginSource::Installed, &*installed)
        ]
    );
    let signature = &valid(&found[1]).contributes.vfs_providers[0].signatures[0];
    assert_eq!(signature.bytes, [0x50, 0x4b, 0x03, 0x04]);
}

#[test]
fn uses_the_newest_version_folder_and_skips_hidden_folders() {
    let setup = setup();
    for (place, version) in [
        ("zip/1.2.0", "1.2.0"),
        ("zip/1.10.0", "1.10.0"),
        (".pending/zip/2.0.0", "2.0.0"),
    ] {
        setup.write(
            &format!("installed/{place}"),
            &manifest("zip", version, "{}"),
        );
    }
    setup.folder.write("installed/state.json", "{}");
    let found = setup.discover();
    assert_eq!(found.len(), 1);
    assert_eq!(valid(&found[0]).version, "1.10.0");
    let message = "Plugin has several version folders; using the newest".to_owned();
    let fields = r#"{"pluginId":"zip","used":"1.10.0","ignored":["1.2.0"]}"#.to_owned();
    assert_eq!(setup.log(), [(LogLevel::Warn, message, fields)]);
}

#[test]
fn reports_unreadable_packages_with_the_reason() {
    let setup = setup();
    setup.write("builtin/no-json", "{ nope");
    let extra = manifest("bad-field", "1.0.0", "{}").replacen('{', r#"{"homepage":"x","#, 1);
    setup.write("builtin/bad-field", &extra);
    setup.write(
        "builtin/other-id",
        &manifest("something-else", "1.0.0", "{}"),
    );
    let newer = manifest("newer", "1.0.0", "{}").replacen('{', r#"{"manifestVersion":3,"#, 1);
    setup.write("builtin/newer", &newer);
    let no_server = manifest("no-server", "1.0.0", "{}");
    setup
        .folder
        .write("builtin/no-server/manifest.json", &no_server);
    setup.folder.make("builtin/empty");
    setup.write("installed/zip/1.0.0", &manifest("zip", "2.0.0", "{}"));
    let found = setup.discover();
    let problems: Vec<_> = found
        .iter()
        .map(|plugin| {
            let package = plugin.package.as_ref().unwrap_err();
            (&*package.folder_id, &*package.problem.message)
        })
        .collect();
    assert_eq!(problems[0].0, "bad-field");
    assert!(
        problems[0].1.contains("manifest.json is invalid"),
        "{}",
        problems[0].1
    );
    assert_eq!(
        problems[1..],
        [
            ("empty", "manifest.json is missing"),
            (
                "newer",
                "manifest.json has manifestVersion 3; this fdash reads version 1"
            ),
            ("no-json", "manifest.json is not valid JSON"),
            ("no-server", "The server entry 'server.js' is missing"),
            (
                "other-id",
                "The manifest id 'something-else' differs from its folder 'other-id'"
            ),
            (
                "zip",
                "The manifest version '2.0.0' differs from its folder '1.0.0'"
            ),
        ]
    );
    let version = &found[6].package.as_ref().unwrap_err().version;
    assert_eq!(version.as_deref(), Some("1.0.0"));
}

#[test]
fn fails_a_when_clause_with_a_syntax_error_and_warns_once_about_unknown_keys() {
    let setup = setup();
    let commands = |first: &str, second: &str| {
        format!(
            r#"{{"commands":[{{"id":"x.a","title":"A","placements":["palette"],"when":"{first}"}},{{"id":"x.b","title":"B","placements":["palette"],"when":"{second}"}}]}}"#
        )
    };
    setup.builtin("broken", &commands("ok", "a &&"));
    setup.builtin(
        "future",
        &commands("fancy && selectionCount > 0", "fancy || newer"),
    );
    setup.builtin(
        "c-variant",
        r#"{"commands":[{"id":"x.a","title":"A","placements":["palette"],"variants":[{"when":"(a","title":"B"}]}]}"#,
    );
    let found = setup.discover();
    assert_eq!(
        problem(&found[0]),
        "manifest.json is invalid: contributes.commands.1.when: when 'a &&': Unexpected end of the clause at position 4"
    );
    assert_eq!(
        problem(&found[1]),
        "manifest.json is invalid: contributes.commands.0.variants.0.when: when '(a': Expected ')' at position 2"
    );
    assert_eq!(valid(&found[2]).id.as_str(), "future");
    let message = "Plugin when clauses read unknown context keys; they count as unset".to_owned();
    let fields = r#"{"pluginId":"future","keys":["fancy","newer"]}"#.to_owned();
    assert_eq!(setup.log(), [(LogLevel::Warn, message, fields)]);
}

#[test]
fn reads_command_icons_as_sanitised_svg_and_fails_an_unsafe_or_missing_one() {
    let setup = setup();
    let contributes = r#"{"commands":[{"id":"x.pack","title":"Pack","placements":["palette"],"icon":"icons/pack.svg","variants":[{"when":"targetCount > 1","title":"Pack all","icon":"icons/many.svg"}]}]}"#;
    for id in ["good", "evil", "lost"] {
        setup.builtin(id, contributes);
    }
    let path = r#"<path d="M0 0h24"/>"#;
    let circle = r#"<circle r="2"/>"#;
    setup
        .folder
        .write("builtin/good/icons/pack.svg", &svg(path));
    setup
        .folder
        .write("builtin/good/icons/many.svg", &svg(circle));
    let unsafe_icon = r#"<svg onload="alert(1)"/>"#;
    setup
        .folder
        .write("builtin/evil/icons/pack.svg", unsafe_icon);
    let found = setup.discover();
    assert_eq!(
        problem(&found[0]),
        "The icon 'icons/pack.svg' of command 'x.pack' uses the attribute onload on <svg>"
    );
    let command = &valid(&found[1]).contributes.commands[0];
    assert_eq!(drawn(command.icon.as_ref()), Some(&*clean_svg(path)));
    let variant = command.variants[0].icon.as_ref();
    assert_eq!(drawn(variant), Some(&*clean_svg(circle)));
    assert_eq!(
        problem(&found[2]),
        "The icon 'icons/pack.svg' of command 'x.pack' is missing"
    );
}

#[test]
fn reads_file_type_icons_as_sanitised_svg_and_needs_every_page_file() {
    let setup = setup();
    let contributes = r#"{"fileTypes":[{"id":"text","title":"Text","extensions":[".txt"],"icon":"icons/text.svg"}],"viewers":[{"id":"viewer.text","title":"Text","page":"ui/index.html","extensions":[".txt"],"mobile":true}]}"#;
    let shape = r#"<rect width="2"/>"#;
    for id in ["complete", "pageless"] {
        setup.builtin(id, contributes);
        setup
            .folder
            .write(&format!("builtin/{id}/icons/text.svg"), &svg(shape));
    }
    setup
        .folder
        .write("builtin/complete/ui/index.html", "<p>text</p>");
    let found = setup.discover();
    let icon = &valid(&found[0]).contributes.file_types[0].icon;
    assert_eq!(drawn(Some(icon)), Some(&*clean_svg(shape)));
    assert_eq!(
        problem(&found[1]),
        "The page 'ui/index.html' of 'viewer.text' is missing"
    );
}

#[test]
fn reads_category_icons_and_warns_about_category_clashes_and_undeclared_ones() {
    let setup = setup();
    let command = |id: &str, category: &str| {
        format!(
            r#""commands":[{{"id":"{id}.run","title":"Run","placements":["contextMenu"],"category":"{category}"}}]"#
        )
    };
    let media = |id: &str, title: &str, icon: &str| {
        let command = command(id, "media");
        format!(r#"{{{command},"categories":[{{"id":"media","title":"{title}"{icon}}}]}}"#)
    };
    setup.builtin(
        "alpha",
        &media("alpha", "Media", r#","icon":"icons/media.svg""#),
    );
    let path = r#"<path d="M0 0h24"/>"#;
    setup
        .folder
        .write("builtin/alpha/icons/media.svg", &svg(path));
    setup.installed("beta", &media("beta", "Beta", ""));
    setup.installed("gamma", &format!("{{{}}}", command("gamma", "my-tools")));
    setup.builtin(
        "broken",
        &media("broken", "Broken", r#","icon":"icons/none.svg""#),
    );
    let found = setup.discover();
    let category = &valid(&found[0]).contributes.categories[0];
    assert_eq!(drawn(category.icon.as_ref()), Some(&*clean_svg(path)));
    assert_eq!(
        problem(&found[1]),
        "The icon 'icons/none.svg' of category 'media' is missing"
    );
    let expected = [
        (
            "Plugin 'beta' declares command category 'media', which plugin 'alpha' declared first; its declaration is ignored",
            r#"{"category":"media","pluginId":"beta","winner":"alpha"}"#,
        ),
        (
            "Command category 'my-tools' is not declared; its title is made from the id (plugins gamma)",
            r#"{"category":"my-tools","pluginIds":["gamma"]}"#,
        ),
    ];
    let expected =
        expected.map(|(message, fields)| (LogLevel::Warn, message.to_owned(), fields.to_owned()));
    assert_eq!(setup.log(), expected);
}

#[test]
fn finds_nothing_when_the_folders_do_not_exist() {
    let setup = setup();
    assert_eq!(setup.discover(), []);
    assert_eq!(setup.log(), []);
}
