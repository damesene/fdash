//! Counterpart of `packages/adapters-node/src/plugins/fs-plugin-asset-reader.test.ts`.

use fdash_adapters::plugins::FsPluginAssetReader;
use fdash_application::ports::PluginAssetReader as _;
use fdash_domain::DomainErrorCode;
use futures_util::TryStreamExt as _;

use crate::folder::{Folder, run};

fn plugin() -> Folder {
    let folder = Folder::new();
    folder.write("plugin/ui/index.html", "<p>page</p>");
    folder.write("secret.txt", "secret");
    // Its path begins as the plugin's.
    folder.write("plugin-other/a.js", "other");
    #[cfg(unix)]
    {
        use std::os::unix::fs::symlink;
        symlink("../../secret.txt", folder.file("plugin/ui/escape.txt")).unwrap();
        symlink("index.html", folder.file("plugin/ui/alias.html")).unwrap();
    }
    folder
}

fn segments(names: &[&str]) -> Vec<String> {
    names.iter().map(|name| (*name).to_owned()).collect()
}

#[test]
fn reads_a_file_of_the_plugin_folder_also_through_a_link_inside_it() {
    let folder = plugin();
    let names: &[&str] = if cfg!(unix) {
        &["index.html", "alias.html"]
    } else {
        &["index.html"]
    };
    for name in names {
        let content = run(async {
            let file = segments(&["ui", name]);
            let plugin = folder.text("plugin");
            let asset = FsPluginAssetReader.read(&plugin, &file);
            let asset = asset.await.unwrap();
            assert_eq!(asset.size, 11);
            assert!(asset.mtime_ms > 0);
            asset.data.try_collect::<Vec<_>>().await.unwrap().concat()
        });
        assert_eq!(content, b"<p>page</p>");
    }
}

#[test]
fn refuses_links_out_of_the_plugin_folder_folders_and_missing_files() {
    let folder = plugin();
    let refused: &[&[&str]] = &[
        // On Windows it does not exist, which is the same answer.
        &["ui", "escape.txt"],
        &["ui"],
        &[],
        &["ui", "none.js"],
        &["..", "secret.txt"],
        &["..", "plugin-other", "a.js"],
    ];
    for file in refused {
        let read = run(FsPluginAssetReader.read(&folder.text("plugin"), &segments(file)));
        let code = read.err().map(|error| error.code);
        assert_eq!(code, Some(DomainErrorCode::NotFound), "{file:?}");
    }
}

#[test]
fn a_file_removed_before_its_body_is_read_fails_the_body() {
    let folder = plugin();
    let read = run(async {
        let file = segments(&["ui", "index.html"]);
        let plugin = folder.text("plugin");
        let asset = FsPluginAssetReader.read(&plugin, &file);
        let asset = asset.await.unwrap();
        std::fs::remove_file(folder.file("plugin/ui/index.html")).unwrap();
        asset.data.try_collect::<Vec<_>>().await
    });
    assert_eq!(read.unwrap_err().code, DomainErrorCode::IoError);
}
