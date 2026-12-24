//! No counterpart: the files of a job that is for one disk (ADR-0044).

use fdash_application::ports::{BlockingVfs as _, ListOptions, RenameOptions};
use fdash_application::testing::test_path;
use fdash_domain::{DomainError, DomainErrorCode as Code};
use fdash_os::fs::Root;

use crate::folder::{TestFolder, data, list, names_of, overwriting, read};

fn assert_refused<T>(answer: Result<T, DomainError>) {
    let error = answer.err().unwrap();
    assert_eq!(error.code, Code::IoError);
    let reason = error.details.unwrap().get("reason").cloned();
    assert_eq!(reason, Some("otherDisk".into()));
}

#[test]
fn works_on_the_expected_disk_and_touches_nothing_on_another() {
    let folder = TestFolder::new();
    let disk = Root::open(&folder.path("root")).unwrap().device().unwrap();
    let own = folder.root_for_disk(Some(disk));
    assert_eq!(names_of(&list(&own, "/media")), ["docs"]);
    assert_eq!(read(&own, "/media/docs/a.txt").unwrap(), "a");

    let other = folder.root_for_disk(Some(disk ^ 1));
    let (docs, file) = (test_path("/media/docs"), test_path("/media/docs/a.txt"));
    let new = test_path("/media/docs/b.txt");
    let options = RenameOptions {
        overwrite: false,
        confine_to: None,
    };
    assert_refused(other.list(&docs, &ListOptions::default()));
    assert_refused(other.stat(&file));
    assert_refused(read(&other, "/media/docs/a.txt"));
    assert_refused(other.mkdir(&new, None));
    assert_refused(other.write(&new, &mut data("b"), &overwriting(true)));
    assert_refused(other.rename(&file, &new, &options));
    assert_refused(other.remove(&docs, true));
    assert_eq!(folder.names("root/docs"), ["a.txt"]);
    assert_eq!(folder.text("root/docs/a.txt"), "a");
}
