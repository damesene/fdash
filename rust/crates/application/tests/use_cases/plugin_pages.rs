//! The files of plugin pages and the URLs for a user's file.

use std::sync::Arc;

use fdash_application::plugins::{ManifestViewer, PluginFileAccess, PluginManifestInfo};
use fdash_application::ports::{PluginAsset, UrlSigner as _};
use fdash_application::testing::{
    FakeUrlSigner, FixedAccessPolicy, InMemoryPluginAssetReader, TestCore, test_manifest,
    test_path as p,
};
use fdash_application::use_cases::{ContentRange, FILE_URL_SECONDS, FileContent, FileUrlGrant};
use fdash_domain::{DomainError, DomainErrorCode};

use super::plugin_core::{PluginCore, builtin, bytes_of, code};

pub(crate) fn viewer(id: &str, fs: PluginFileAccess) -> PluginManifestInfo {
    let mut manifest = test_manifest(id);
    manifest.permissions.fs = fs;
    manifest.contributes.viewers = vec![ManifestViewer {
        id: format!("{id}.view"),
        title: "View".into(),
        page: "dist/ui/index.html".to_owned(),
        file_types: Vec::new(),
        extensions: vec![".txt".to_owned()],
        mime_types: Vec::new(),
        mobile: true,
    }];
    manifest
}

fn setup() -> PluginCore {
    let mut core = TestCore::new(FixedAccessPolicy::allow());
    core.media.seed_file("/docs/a.txt", "hello world");
    let assets = InMemoryPluginAssetReader::default();
    let files = [
        ("dist/ui/index.html", "<p>page</p>"),
        ("dist/ui/app.js", "run()"),
        ("assets/logo.svg", "<svg/>"),
        ("dist/server.js", "secret()"),
        ("manifest.json", "{}"),
    ];
    for (file, text) in files {
        assets.seed("/plugins/text", file, text);
    }
    core.plugin_assets = Arc::new(assets);
    let packages = [
        viewer("text", PluginFileAccess::Read),
        viewer("blind", PluginFileAccess::None),
        test_manifest("pageless"),
    ];
    PluginCore::with(core, packages.map(builtin), |_| {})
}

impl PluginCore {
    fn asset(&self, plugin: &str, version: &str, file: &str) -> Result<PluginAsset, DomainError> {
        let read = &self.use_cases.read_plugin_asset;
        self.run(read.execute(&self.owner, plugin, version, file))
    }

    fn file_url(&self, plugin_id: &str, path: &str) -> Result<FileUrlGrant, DomainError> {
        let create = &self.use_cases.create_file_url;
        self.run(create.execute(&self.owner, plugin_id, &p(path)))
    }

    fn read_file(
        &self,
        token: &str,
        range: Option<ContentRange>,
    ) -> Result<FileContent, DomainError> {
        let read = &self.use_cases.read_content_by_capability;
        self.run(read.execute(token, &|_| Ok(range)))
    }
}

#[test]
fn serves_files_below_a_pages_folder_and_assets_of_the_current_version_only() {
    let test = setup();
    let script = test.asset("text", "1.0.0", "dist/ui/app.js").unwrap();
    assert_eq!(bytes_of(script.data), b"run()");
    test.asset("text", "1.0.0", "assets/logo.svg").unwrap();
    let refused = [
        ("text", "1.0.0", "dist/server.js"),
        ("text", "1.0.0", "manifest.json"),
        ("text", "1.0.0", "dist/ui/../server.js"),
        ("text", "1.0.0", "dist/ui//app.js"),
        ("text", "0.9.0", "dist/ui/app.js"),
        ("pageless", "1.0.0", "assets/x.js"),
    ];
    for (plugin_id, version, file) in refused {
        let asset = test.asset(plugin_id, version, file);
        assert_eq!(code(&asset), Some(DomainErrorCode::NotFound), "{file}");
    }
    test.disable("text");
    let disabled = test.asset("text", "1.0.0", "dist/ui/app.js");
    assert_eq!(code(&disabled), Some(DomainErrorCode::NotFound));
}

#[test]
fn gives_a_file_url_that_reads_the_file_until_it_expires() {
    let test = setup();
    let grant = test.file_url("text", "/media/docs/a.txt").unwrap();
    assert_eq!(grant.expires_in_seconds, FILE_URL_SECONDS);
    let whole = test.read_file(&grant.token, None).unwrap();
    assert_eq!(bytes_of(whole.data), b"hello world");
    let range = ContentRange { start: 6, end: 11 };
    let part = test.read_file(&grant.token, Some(range)).unwrap();
    assert_eq!(bytes_of(part.data), b"world");
    test.core.clock.advance(i64::from(FILE_URL_SECONDS) * 1000);
    let expired = test.read_file(&grant.token, None);
    assert_eq!(code(&expired), Some(DomainErrorCode::PermissionDenied));
}

#[test]
fn refuses_file_urls_to_plugins_without_file_access_and_for_folders() {
    let test = setup();
    let refusal = |plugin_id, path| code(&test.file_url(plugin_id, path));
    let blind = refusal("blind", "/media/docs/a.txt");
    assert_eq!(blind, Some(DomainErrorCode::PermissionDenied));
    let folder = refusal("text", "/media/docs");
    assert_eq!(folder, Some(DomainErrorCode::ValidationError));
    let missing = refusal("text", "/media/docs/none.txt");
    assert_eq!(missing, Some(DomainErrorCode::NotFound));
}

#[test]
fn refuses_tokens_it_did_not_sign_changed_ones_and_those_of_a_disabled_plugin() {
    let test = setup();
    let token = test.file_url("text", "/media/docs/a.txt").unwrap().token;
    let payload = FakeUrlSigner::default().verify(&token).unwrap();
    let foreign = FakeUrlSigner { key: "other" }.sign(&payload);
    let changed = token.replacen("22", "00", 1);
    let refused = Some(DomainErrorCode::PermissionDenied);
    for token in [&foreign, &changed, "nonsense.test", ""] {
        assert_eq!(code(&test.read_file(token, None)), refused);
    }
    test.disable("text");
    assert_eq!(code(&test.read_file(&token, None)), refused);
}
