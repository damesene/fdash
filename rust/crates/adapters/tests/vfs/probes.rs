//! Counterpart of `probe-name-rules.test.ts` and the probes in `local-mutations.test.ts` and
//! `local-vfs-provider.test.ts` of `packages/adapters-node/src/vfs`.

use fdash_application::ports::RootRegistry as _;
use fdash_domain::{NameCharset, NameRules, RootCapabilities};

use crate::folder::TestFolder;

fn probed(folder: &TestFolder, path: &str, writable: bool) -> RootCapabilities {
    let registry = folder.registry(&[("media", path, writable)]);
    let root = registry.list().first().unwrap();
    root.capabilities.clone()
}

#[test]
fn finds_out_what_a_writable_root_can_do_and_leaves_nothing_behind() {
    let folder = TestFolder::new();
    let found = probed(&folder, "root", true);
    assert!(found.writable);
    // On Windows links depend on the rights of the user.
    assert!(found.supports_symlinks || cfg!(windows));
    assert_eq!(found.supports_posix_permissions, cfg!(unix));
    let ignores_case = folder.path("ROOT").exists();
    assert_eq!(found.case_sensitive, !ignores_case);
    let charset = if cfg!(windows) {
        NameCharset::Windows
    } else {
        NameCharset::Posix
    };
    let rules = NameRules {
        charset,
        requires_utf8: cfg!(windows),
        max_length: 255,
    };
    assert_eq!(found.name_rules, Some(rules));
    assert_eq!(folder.names("root"), ["docs"]);
}

#[test]
fn finds_out_whether_case_counts_only_by_looking_when_it_may_not_write() {
    let folder = TestFolder::new();
    let ignores_case = folder.path("ROOT").exists();
    assert_eq!(probed(&folder, "root", false).case_sensitive, !ignores_case);
    // Without letters to look at, and without the root, it is what the platform usually does.
    folder.folder("digits/123");
    for path in ["digits", "missing"] {
        assert_eq!(probed(&folder, path, false).case_sensitive, cfg!(unix));
    }
}
