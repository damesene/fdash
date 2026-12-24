//! Counterpart of `packages/adapters-node/src/vfs/overlapping-roots.test.ts` and of the changes across
//! roots in `local-mutations.test.ts`. One root shows a folder of the other, so every file below it has
//! two paths.

use std::fs;

use fdash_adapters::vfs::LocalRootRegistry;
use fdash_application::ports::{RenameOptions, RootRegistry as _};
use fdash_application::testing::test_path;
use fdash_domain::{DomainError, DomainErrorCode as Code, Entry};

use crate::folder::{TestFolder, code, link_folder};

struct Overlapping {
    folder: TestFolder,
    roots: LocalRootRegistry,
}

fn setup() -> Overlapping {
    let folder = TestFolder::new();
    let roots = folder.registry(&[
        ("all", "", true),
        ("docs", "root/docs", true),
        ("fixed", "root", false),
    ]);
    folder.folder("root/docs/sub");
    Overlapping { folder, roots }
}

impl Overlapping {
    async fn stat(&self, path: &str) -> Entry {
        let path = test_path(path);
        let vfs = self.roots.provider(path.root_id()).unwrap();
        vfs.stat(&path).await.unwrap()
    }

    async fn is_same(&self, a: &str, b: &str) -> Result<bool, DomainError> {
        self.roots.same_entry(&test_path(a), &test_path(b)).await
    }

    async fn rename(&self, from: &str, to: &str, overwrite: bool) -> Option<Code> {
        let options = RenameOptions {
            overwrite,
            confine_to: None,
        };
        let (from, to) = (test_path(from), test_path(to));
        code(self.roots.rename_across_roots(&from, &to, options).await)
    }

    async fn lineage(&self, path: &str) -> Vec<String> {
        let path = test_path(path);
        let vfs = self.roots.provider(path.root_id()).unwrap();
        vfs.folder_lineage(&path).await.unwrap()
    }

    fn hard_link(&self, link: &str) {
        let file = self.folder.path("root/docs/a.txt");
        fs::hard_link(file, self.folder.path(link)).unwrap();
    }
}

#[tokio::test]
async fn gives_one_item_one_identity_whatever_path_leads_to_it() {
    let env = setup();
    let file = env.stat("/docs/a.txt").await.identity;
    assert!(file.is_some());
    assert_eq!(env.stat("/all/root/docs/a.txt").await.identity, file);
    let sub = env.stat("/docs/sub").await.identity;
    assert_eq!(env.stat("/all/root/docs/sub").await.identity, sub);
    assert_ne!(sub, file);
}

#[tokio::test]
async fn knows_one_entry_under_two_paths_and_two_hard_links_as_two_entries() {
    let env = setup();
    env.hard_link("root/docs/b.txt");
    env.hard_link("root/docs/sub/a.txt");
    let file = "/all/root/docs/a.txt";
    assert!(env.is_same(file, "/docs/a.txt").await.unwrap());
    assert!(
        env.is_same("/all/root/docs/sub", "/docs/sub")
            .await
            .unwrap()
    );
    assert!(!env.is_same(file, "/docs/b.txt").await.unwrap());
    assert!(!env.is_same(file, "/docs/sub/a.txt").await.unwrap());
    let missing = env.is_same(file, "/docs/none").await;
    assert_eq!(code(missing), Some(Code::NotFound));
}

#[tokio::test]
async fn keeps_an_entry_renamed_onto_itself_through_another_root_also_with_hard_links() {
    let env = setup();
    let renamed = env
        .rename("/all/root/docs/a.txt", "/docs/a.txt", true)
        .await;
    assert_eq!(renamed, None);
    assert_eq!(env.folder.text("root/docs/a.txt"), "a");
    env.hard_link("elsewhere.txt");
    let renamed = env
        .rename("/all/root/docs/a.txt", "/docs/a.txt", true)
        .await;
    assert_eq!(renamed, None);
    assert_eq!(env.folder.names("root/docs"), ["a.txt", "sub"]);
    assert_eq!(env.folder.text("root/docs/a.txt"), "a");
}

#[tokio::test]
async fn moves_a_hard_link_onto_another_one_of_its_file_and_only_the_target_name_stays() {
    let env = setup();
    env.hard_link("root/docs/sub/a.txt");
    let (from, to) = ("/all/root/docs/a.txt", "/docs/sub/a.txt");
    assert_eq!(env.rename(from, to, false).await, Some(Code::AlreadyExists));
    assert_eq!(env.rename(from, to, true).await, None);
    assert_eq!(env.folder.names("root/docs"), ["sub"]);
    assert_eq!(env.folder.names("root/docs/sub"), ["a.txt"]);
    assert_eq!(env.folder.text("root/docs/sub/a.txt"), "a");
}

#[tokio::test]
async fn refuses_a_folder_renamed_into_itself_through_the_other_root() {
    let env = setup();
    let renamed = env.rename("/all/root/docs", "/docs/sub/docs", false).await;
    // Windows says that the folder is in use instead.
    let expected = [Code::Cycle, Code::PermissionDenied, Code::IoError];
    assert!(expected.contains(&renamed.unwrap()), "{renamed:?}");
    assert_eq!(env.folder.text("root/docs/a.txt"), "a");
}

#[tokio::test]
async fn lists_a_folder_and_all_above_it_also_above_its_root_and_through_a_link() {
    let env = setup();
    let link = env.folder.path("link");
    link_folder(&env.folder.path("root/docs/sub"), &link);
    let mut expected = Vec::new();
    for path in ["/docs/sub", "/all/root/docs", "/all/root", "/all"] {
        expected.push(env.stat(path).await.identity.unwrap());
    }
    for path in ["/all/link", "/docs/sub"] {
        let lineage = env.lineage(path).await;
        assert!(lineage.starts_with(&expected), "{path}: {lineage:?}");
    }
}

#[tokio::test]
async fn syncs_files_and_folders_to_disk() {
    let env = setup();
    let vfs = env.roots.provider(test_path("/docs").root_id()).unwrap();
    let paths = ["/docs/a.txt", "/docs/sub"].map(test_path);
    vfs.sync(&paths).await.unwrap();
    vfs.sync(&[]).await.unwrap();
    let missing = vfs.sync(&[test_path("/docs/none/a.txt")]).await;
    assert_eq!(code(missing), Some(Code::NotFound));
}

#[tokio::test]
async fn moves_between_two_roots_on_one_device_without_clobbering() {
    let env = setup();
    env.folder.file("f.txt", "f");
    let taken = env.rename("/all/f.txt", "/docs/a.txt", false).await;
    assert_eq!(taken, Some(Code::AlreadyExists));
    let (a, b) = (test_path("/all"), test_path("/docs"));
    assert!(env.roots.same_device(&a, &b).await);
    assert_eq!(env.rename("/all/f.txt", "/docs/f.txt", false).await, None);
    assert_eq!(env.folder.text("root/docs/f.txt"), "f");
    let read_only = env.rename("/docs/f.txt", "/fixed/f.txt", false).await;
    assert_eq!(read_only, Some(Code::RootReadOnly));
}
