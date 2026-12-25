//! The names of temporary files and whose they are.

use fdash_domain::{
    VfsPath, is_partial_file_for, is_upload_temp_file_name, partial_file_name,
    upload_temp_file_name,
};

use crate::support::{job_id, name, path};

fn is_partial(at: &VfsPath) -> bool {
    is_partial_file_for(at, &job_id("job-1"))
}

#[test]
fn names_one_partial_file_per_output_of_a_plugin_operation_step() {
    let partial = partial_file_name(&job_id("job-1"), 3, Some(2));
    assert_eq!(partial, name(".fdash-partial-job-1-3-2"));
    assert!(is_partial(&path("/media/out").child(&partial)));
    for other in [
        "/media/out/.fdash-partial-job-1-3-2-1",
        "/media/out/.fdash-partial-job-1-3-",
    ] {
        assert!(!is_partial(&path(other)), "{other}");
    }
}

#[test]
fn recognises_only_this_jobs_temporary_files() {
    let partial = partial_file_name(&job_id("job-1"), 7, None);
    assert!(is_partial(&path("/media/dir").child(&partial)));
    for other in [
        "/media/dir/.fdash-partial-job-2-7",
        "/media/dir/.fdash-partial-job-1-7x",
        "/media/fdash.db",
        "/media",
    ] {
        assert!(!is_partial(&path(other)), "{other}");
    }
}

#[test]
fn recognises_exactly_the_temporary_file_names_of_uploads() {
    let own = upload_temp_file_name("0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b");
    assert!(is_upload_temp_file_name(&own));
    assert!(is_upload_temp_file_name(".fdash-upload-id_1"));
    let too_long = upload_temp_file_name(&"a".repeat(65));
    for other in [
        ".fdash-upload-",
        ".fdash-upload-a.txt",
        ".fdash-upload-a b",
        "fdash-upload-a",
        "x.fdash-upload-a",
        &too_long,
    ] {
        assert!(!is_upload_temp_file_name(other), "{other}");
    }
}
