//! Where partial files are searched, and which of them are removed.

use std::sync::Arc;

use fdash_adapters::process::{
    PartialFilePlace, RemovedPartials, partial_file_places, remove_exact_partial_files,
    remove_partial_files,
};
use fdash_application::ports::{BlockingRoots, BlockingVfs, RenameOptions};
use fdash_application::testing::{FakeClock, InMemoryRootRegistry, InMemoryVfs, test_path};
use fdash_domain::{
    DomainError, JobId, NameCharset, NameRules, Operation, PluginOperation, RootId,
    VfsPath,
};

use super::harness::plan_job;

fn memory() -> InMemoryVfs {
    InMemoryVfs::new(&test_path("/media"), Arc::new(FakeClock::new(1)))
}

fn place(dir: &str, deep: bool) -> PartialFilePlace {
    let dir = test_path(dir);
    PartialFilePlace { dir, deep }
}

fn remove(media: &Arc<InMemoryVfs>, places: &[PartialFilePlace]) -> RemovedPartials {
    let roots = InMemoryRootRegistry::new([Arc::clone(media)]);
    let job = JobId::parse("job-1").expect("an id");
    remove_partial_files(&roots, &job, places, None)
}

const fn removed(removed: usize) -> RemovedPartials {
    let complete = true;
    RemovedPartials { removed, complete }
}

#[test]
fn a_folder_that_receives_many_items_is_named_once() {
    let operations = ["a", "b"].map(|name| Operation::Move {
        from: test_path(&format!("/media/in/{name}")),
        to: test_path(&format!("/media/out/{name}")),
    });
    let places = partial_file_places(&plan_job("job-1", operations.to_vec()));
    let expected = [
        place("/media/out", false),
        place("/media/out/a", true),
        place("/media/out/b", true),
    ];
    assert_eq!(places, expected);
}

#[test]
fn a_copied_folder_is_found_under_the_name_it_got() {
    let media = Arc::new(memory().with_capabilities(|capabilities| {
        capabilities.name_rules = Some(NameRules {
            charset: NameCharset::Windows,
            requires_utf8: true,
            max_length: 255,
        });
    }));
    media
        .seed_file("/out/a_b/.fdash-partial-job-1-1", "replaced name")
        .seed_file("/out/show (3)/sub/.fdash-partial-job-1-2", "numbered name")
        .seed_file("/out/show (2)", "a file")
        .seed_file("/out/shown/.fdash-partial-job-1-3", "not searched");
    let places = [
        place("/media/out/a%3Ab", true),
        place("/media/out/show", true),
    ];
    assert_eq!(remove(&media, &places), removed(2));
    assert!(media.exists("/out/shown/.fdash-partial-job-1-3"));
}

#[test]
fn only_partial_files_of_the_job_are_removed() {
    let media = Arc::new(memory().with_capabilities(|capabilities| {
        capabilities.supports_symlinks = true;
    }));
    media
        .seed_file("/out/.fdash-partial-job-1-7", "x")
        .seed_file("/out/.fdash-partial-job-2-7", "other job")
        .seed_file("/out/keep.txt", "k")
        .seed_file("/out/tree/deep/.fdash-partial-job-1-9", "y")
        .seed_file("/elsewhere/.fdash-partial-job-1-3", "not searched");
    // A link being copied has a partial name too; what it points to stays.
    let link = test_path("/media/out/.fdash-partial-job-1-8");
    media
        .symlink(&link, &test_path("/media/out/keep.txt"))
        .expect("a link");
    let places = [place("/media/out", false), place("/media/out/tree", true)];
    assert_eq!(remove(&media, &places), removed(3));
    for kept in [
        "/out/.fdash-partial-job-2-7",
        "/out/keep.txt",
        "/out/tree/deep",
    ] {
        assert!(media.exists(kept), "{kept}");
    }
    assert!(media.exists("/elsewhere/.fdash-partial-job-1-3"));
}

#[test]
fn a_folder_that_is_gone_is_clean_and_one_out_of_reach_is_not() {
    let media = Arc::new(memory());
    media.seed_dir("/out");
    assert_eq!(remove(&media, &[place("/media/gone", false)]), removed(0));
    assert!(!remove(&media, &[place("/usb/out", false)]).complete);
}

/// One folder tree for every root id, which refuses the paths of other roots: a disk that is there and
/// cannot be read.
#[derive(Debug)]
struct Unreadable(InMemoryRootRegistry);

impl BlockingRoots for Unreadable {
    fn provider(&self, _: &RootId) -> Result<Arc<dyn BlockingVfs>, DomainError> {
        self.0.provider(test_path("/media").root_id())
    }

    fn same_device(&self, a: &VfsPath, b: &VfsPath) -> bool {
        self.0.same_device(a, b)
    }

    fn same_entry(&self, a: &VfsPath, b: &VfsPath) -> Result<bool, DomainError> {
        self.0.same_entry(a, b)
    }

    fn rename_across_roots(
        &self,
        from: &VfsPath,
        to: &VfsPath,
        options: &RenameOptions,
    ) -> Result<(), DomainError> {
        self.0.rename_across_roots(from, to, options)
    }
}

#[test]
fn a_folder_that_cannot_be_read_and_a_file_that_cannot_be_removed_are_told() {
    let roots = Unreadable(InMemoryRootRegistry::new([Arc::new(memory())]));
    let job = JobId::parse("job-1").expect("an id");
    let left = remove_partial_files(&roots, &job, &[place("/usb/out", false)], None);
    let complete = false;
    let removed = 0;
    assert_eq!(left, RemovedPartials { removed, complete });

    let media = Arc::new(memory().with_capabilities(|capabilities| capabilities.writable = false));
    media.seed_file("/out/.fdash-partial-job-1-1", "x");
    let left = remove(&media, &[place("/media/out", false)]);
    assert_eq!(left, RemovedPartials { removed, complete });
}

#[test]
fn every_page_of_the_listing_of_a_folder_is_searched() {
    let media = Arc::new(memory().with_page_size(2));
    media
        .seed_file("/up/.a", "x")
        .seed_file("/up/.b", "x")
        .seed_file("/up/.fdash-partial-job-1-0", "half")
        .seed_file("/up/z/.fdash-partial-job-1-0", "half");
    assert_eq!(remove(&media, &[place("/media/up", true)]), removed(2));
}

#[test]
fn the_outputs_of_a_plugin_operation_are_searched_like_copied_folders() {
    let operation = Operation::Plugin(PluginOperation {
        plugin_id: "packer".to_owned(),
        operation_id: "pack".to_owned(),
        input: fdash_json::Json::Null,
        inputs: Vec::new(),
        declared_outputs: vec![test_path("/media/out/a.zip")],
    });
    let places = partial_file_places(&plan_job("job-1", vec![operation]));
    let expected = [place("/media/out", false), place("/media/out/a.zip", true)];
    assert_eq!(places, expected);
}

#[test]
fn a_search_ends_at_its_limit_and_says_so() {
    let media = Arc::new(memory());
    media
        .seed_file("/out/a", "x")
        .seed_file("/out/b", "x")
        .seed_file("/out/c/.fdash-partial-job-1-1", "x");
    let roots = InMemoryRootRegistry::new([Arc::clone(&media)]);
    let job = JobId::parse("job-1").expect("an id");
    let places = [place("/media/out", true)];
    let found = remove_partial_files(&roots, &job, &places, Some(3));
    let complete = false;
    let nothing = RemovedPartials {
        removed: 0,
        complete,
    };
    assert_eq!(found, nothing);
    assert_eq!(
        remove_partial_files(&roots, &job, &places, Some(4)),
        removed(1)
    );
}

#[test]
fn known_files_are_removed_without_a_search() {
    let media = Arc::new(memory());
    media
        .seed_file("/out/.fdash-partial-job-1-1", "x")
        .seed_file("/out/.fdash-partial-job-1-2", "not named")
        .seed_file("/out/.fdash-partial-job-2-1", "other job")
        .seed_file("/out/keep.txt", "k")
        .seed_file("/file", "f")
        .seed_dir("/out/.fdash-partial-job-1-3");
    let roots = InMemoryRootRegistry::new([Arc::clone(&media)]);
    let job = JobId::parse("job-1").expect("an id");
    let files = [
        "/media/out/.fdash-partial-job-1-1",
        "/media/out/.fdash-partial-job-2-1",
        "/media/out/.fdash-partial-job-1-3",
        "/media/out/.fdash-partial-job-1-4",
        "/media/out/keep.txt",
        "/media/file/.fdash-partial-job-1-1",
    ];
    let done = remove_exact_partial_files(&roots, &job, &files.map(test_path));
    assert_eq!(done, removed(1));
    for kept in [
        "/out/.fdash-partial-job-1-2",
        "/out/.fdash-partial-job-2-1",
        "/out/.fdash-partial-job-1-3",
        "/out/keep.txt",
    ] {
        assert!(media.exists(kept), "{kept}");
    }
    let away = [test_path("/usb/.fdash-partial-job-1-1")];
    assert!(!remove_exact_partial_files(&roots, &job, &away).complete);
}
