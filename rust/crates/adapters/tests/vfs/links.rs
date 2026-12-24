//! Counterpart of the tests of links in `local-mutations.test.ts` and `local-vfs-provider.test.ts` of
//! `packages/adapters-node/src/vfs`. Links to folders are junctions on Windows; there making any other
//! link needs a right that the tests do not have.

use std::fs;

use fdash_application::ports::{BlockingVfs as _, ListOptions, ReadOptions, WriteOptions};
use fdash_application::testing::test_path;
use fdash_domain::{DomainErrorCode as Code, EntryKind};

use crate::folder::{TestFolder, code, data, link_folder, list, names_of, overwriting};

fn setup() -> TestFolder {
    let folder = TestFolder::new();
    folder.file("outside/secret.txt", "secret");
    link_folder(&folder.path("outside"), &folder.path("root/escape"));
    folder
}

#[test]
fn lists_a_link_that_leaves_the_root_but_never_follows_it() {
    let folder = setup();
    link_folder(&folder.path("root/docs"), &folder.path("root/inside"));
    let vfs = folder.root();
    let entries = list(&vfs, "/media");
    assert_eq!(names_of(&entries), ["docs", "escape", "inside"]);
    let link = |index: usize| {
        let entry = entries.get(index).unwrap();
        assert_eq!((entry.kind, entry.child_count), (EntryKind::Symlink, None));
        entry.symlink.clone().unwrap().target
    };
    assert_eq!(link(1), None);
    assert_eq!(link(2), Some(test_path("/media/docs")));
    let outside = Some(Code::OutsideRoot);
    // It is not told either what exists there.
    for path in ["/media/escape", "/media/escape/missing"] {
        let listed = vfs.list(&test_path(path), &ListOptions::default());
        assert_eq!(code(listed), outside, "{path}");
    }
    for path in ["/media/escape/secret.txt", "/media/escape/missing.txt"] {
        let path = test_path(path);
        assert_eq!(code(vfs.read(&path, ReadOptions::default())), outside);
        assert_eq!(code(vfs.stat(&path)), outside);
    }
    assert_eq!(names_of(&list(&vfs, "/media/inside")), ["a.txt"]);
}

#[test]
fn notices_a_folder_swapped_for_a_link_out_of_the_root_after_it_was_listed() {
    let folder = setup();
    let vfs = folder.root();
    assert_eq!(list(&vfs, "/media/docs").len(), 1);
    fs::remove_dir_all(folder.path("root/docs")).unwrap();
    link_folder(&folder.path("outside"), &folder.path("root/docs"));
    let listed = vfs.list(&test_path("/media/docs"), &ListOptions::default());
    assert_eq!(code(listed), Some(Code::OutsideRoot));
}

#[test]
fn never_writes_through_a_link_that_leads_out_of_the_root() {
    let folder = setup();
    let vfs = folder.root();
    let into = test_path("/media/escape/x");
    let results = [
        vfs.write(&into, &mut data("x"), &overwriting(false)),
        vfs.mkdir(&into, None),
        vfs.remove(&test_path("/media/escape/secret.txt"), false),
    ];
    for result in results {
        assert_eq!(code(result), Some(Code::OutsideRoot));
    }
    assert_eq!(folder.names("outside"), ["secret.txt"]);
}

#[test]
fn keeps_confined_changes_away_from_links_inside_the_confinement() {
    let folder = TestFolder::new();
    folder.folder("root/out/real");
    link_folder(&folder.path("root/docs"), &folder.path("root/out/linked"));
    let vfs = folder.root();
    let out = test_path("/media/out");
    let mkdir = |path| code(vfs.mkdir(&test_path(path), Some(&out)));
    assert_eq!(mkdir("/media/out/real/x"), None);
    assert_eq!(mkdir("/media/out/linked/x"), Some(Code::OutsideRoot));
    assert_eq!(mkdir("/media/docs/x"), Some(Code::OutsideRoot));
    let options = WriteOptions {
        overwrite: true,
        confine_to: Some(out.clone()),
        ..WriteOptions::default()
    };
    let onto_link = vfs.write(&test_path("/media/out/linked"), &mut data("x"), &options);
    assert_eq!(code(onto_link), Some(Code::OutsideRoot));
    assert_eq!(folder.names("root/docs"), ["a.txt"]);
}

#[cfg(unix)]
mod to_files {
    use std::os::unix::fs::symlink;
    use std::path::Path;
    use std::sync::Arc;

    use fdash_adapters::system::SystemClock;

    use super::*;

    #[test]
    fn replaces_a_link_itself_and_not_its_target() {
        let folder = setup();
        let link = folder.path("root/docs/link.txt");
        symlink(folder.path("outside/target.txt"), &link).unwrap();
        let path = test_path("/media/docs/link.txt");
        let vfs = folder.root();
        vfs.write(&path, &mut data("inside"), &overwriting(true))
            .unwrap();
        assert!(fs::symlink_metadata(&link).unwrap().is_file());
        assert_eq!(folder.names("outside"), ["secret.txt"]);
    }

    #[test]
    fn makes_relative_links_to_targets_in_the_same_root_only() {
        let folder = TestFolder::new();
        let vfs = folder.root();
        let link = |path: &str, target: &str| vfs.symlink(&test_path(path), &test_path(target));
        let leads_to = |path| fs::read_link(folder.path(path)).unwrap();
        link("/media/docs/link", "/media/docs/a.txt").unwrap();
        assert_eq!(leads_to("root/docs/link"), Path::new("a.txt"));
        link("/media/docs/up", "/media/other/x").unwrap();
        assert_eq!(leads_to("root/docs/up"), Path::new("../other/x"));
        let elsewhere = link("/media/docs/bad", "/backup");
        assert_eq!(code(elsewhere), Some(Code::OutsideRoot));
        let without =
            folder.root_with(Arc::new(SystemClock), |root| root.supports_symlinks = false);
        let made = without.symlink(&test_path("/media/l"), &test_path("/media/docs"));
        assert_eq!(code(made), Some(Code::Unsupported));
    }

    #[test]
    fn does_not_tell_whether_the_target_of_a_dangling_link_out_of_the_root_exists() {
        let folder = setup();
        let at = |path: &str| folder.path(&format!("root/{path}"));
        let missing = folder.path("outside/missing");
        symlink(&missing, at("dangling-out")).unwrap();
        // Chains: a dangling link through another link that leaves the root.
        symlink(at("dangling-out"), at("chain")).unwrap();
        symlink("escape/missing", at("via-folder")).unwrap();
        symlink("docs/../dangling-out", at("relative-chain")).unwrap();
        symlink(at("docs/missing"), at("dangling-in")).unwrap();
        symlink("docs/nothing", at("inner")).unwrap();
        symlink("inner", at("inner-chain")).unwrap();
        let vfs = folder.root();
        for (path, expected) in [
            ("dangling-out", Code::OutsideRoot),
            ("dangling-out/x", Code::OutsideRoot),
            ("chain", Code::OutsideRoot),
            ("via-folder", Code::OutsideRoot),
            ("relative-chain", Code::OutsideRoot),
            ("dangling-in", Code::NotFound),
            ("inner-chain", Code::NotFound),
        ] {
            let path = test_path(&format!("/media/{path}"));
            let read = vfs.read(&path, ReadOptions::default());
            assert_eq!(code(read), Some(expected), "{path}");
        }
    }
}
