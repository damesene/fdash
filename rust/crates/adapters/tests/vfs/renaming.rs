//! Counterpart of the renames in `packages/adapters-node/src/vfs/local-mutations.test.ts`.

use std::fs;

use fdash_application::ports::{BlockingVfs as _, RenameOptions};
use fdash_application::testing::test_path;
use fdash_domain::DomainErrorCode::{self as Code, AlreadyExists};

use crate::folder::{TestFolder, code};

/// The folder `docs` with the links and files of a test.
struct Docs(TestFolder);

impl Docs {
    fn new() -> Self {
        Self(TestFolder::new())
    }

    fn rename(&self, from: &str, to: &str, overwrite: bool) -> Option<Code> {
        let path = |name| test_path(&format!("/media/docs/{name}"));
        let options = RenameOptions {
            overwrite,
            confine_to: None,
        };
        code(self.0.root().rename(&path(from), &path(to), &options))
    }

    /// A second name for the file `a.txt`, or for `of`.
    fn hard_link(&self, of: &str, name: &str) {
        let docs = self.0.path("root/docs");
        fs::hard_link(docs.join(of), docs.join(name)).unwrap();
    }

    fn names(&self) -> Vec<String> {
        self.0.names("root/docs")
    }

    fn text(&self, name: &str) -> String {
        self.0.text(&format!("root/docs/{name}"))
    }

    fn ignores_case(&self) -> bool {
        self.0.path("root/docs/A.TXT").exists()
    }
}

#[test]
fn renames_without_clobbering_and_in_another_case_and_refuses_cycles_and_folders_as_targets() {
    let docs = Docs::new();
    docs.0.file("root/docs/b.txt", "b");
    assert_eq!(docs.rename("a.txt", "b.txt", false), Some(AlreadyExists));
    assert_eq!(docs.rename("a.txt", "b.txt", true), None);
    assert_eq!(docs.text("b.txt"), "a");
    assert_eq!(docs.rename("b.txt", "B.txt", false), None);
    assert_eq!(docs.names(), ["B.txt"]);
    docs.0.folder("root/docs/other");
    assert_eq!(docs.rename("B.txt", "other", true), Some(AlreadyExists));
    let into_itself = docs.rename("other", "other/inner", false);
    assert_eq!(into_itself, Some(Code::Cycle));
    assert_eq!(docs.rename("missing", "x", false), Some(Code::NotFound));
}

#[test]
fn renames_onto_a_hard_link_of_the_same_file_only_with_overwrite() {
    let docs = Docs::new();
    docs.hard_link("a.txt", "hard.txt");
    assert_eq!(docs.rename("a.txt", "hard.txt", false), Some(AlreadyExists));
    assert_eq!(docs.names(), ["a.txt", "hard.txt"]);
    // Where case counts, a hard link whose name differs only in case is a second entry, not a rename to
    // another case.
    let mut left = vec!["hard.txt"];
    if !docs.ignores_case() {
        docs.hard_link("a.txt", "A.txt");
        assert_eq!(docs.rename("a.txt", "A.txt", false), Some(AlreadyExists));
        left.insert(0, "A.txt");
    }
    assert_eq!(docs.rename("a.txt", "hard.txt", true), None);
    assert_eq!(docs.names(), left);
    assert_eq!(docs.text("hard.txt"), "a");
}

/// `a.txt` renamed to `b.txt` next to its hard link `B.txt`: where case does not count, `b.txt` is that
/// link, a second entry of the same file; elsewhere it is free.
#[test]
fn a_target_that_is_another_hard_link_in_another_case_is_not_a_rename_of_case() {
    let docs = Docs::new();
    docs.hard_link("a.txt", "B.txt");
    if docs.ignores_case() {
        assert_eq!(docs.rename("a.txt", "b.txt", false), Some(AlreadyExists));
        assert_eq!(docs.names(), ["B.txt", "a.txt"]);
        assert_eq!(docs.rename("a.txt", "b.txt", true), None);
        // The source is gone and no temporary name is left; the file stays under the link's name.
        assert_eq!(docs.names(), ["B.txt"]);
        // A real rename of case of a file that has another hard link still works.
        docs.hard_link("B.txt", "other.txt");
        assert_eq!(docs.rename("B.txt", "b.txt", true), None);
        assert_eq!(docs.names(), ["b.txt", "other.txt"]);
    } else {
        assert_eq!(docs.rename("a.txt", "b.txt", false), None);
        assert_eq!(docs.names(), ["B.txt", "b.txt"]);
    }
    assert_eq!(docs.text("b.txt"), "a");
}
