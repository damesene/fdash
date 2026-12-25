//! Downloads as jobs: what they accept, the name of the file, their plan and their failure.

use fdash_domain::{
    DomainError, DomainErrorCode, DownloadInterruption, DownloadRun, Job, JobKind, JobLabel,
    JobStatus, MountSpec, Operation, PlanOrigin, PluginOperation, UserId, VfsPath,
    create_download_job, download_file_name, download_interrupted, download_plan, transition_job,
};
use fdash_json::Json;

use crate::support::{items, message, name, new_job, path, paths, plan_id, provider_id, reason};

fn run(sources: &[&str]) -> DownloadRun {
    DownloadRun {
        plugin_id: "archive-zip".to_owned(),
        operation_id: "pack".to_owned(),
        sources: paths(sources),
        file_name: name("photos.zip"),
        mime: "application/zip".to_owned(),
    }
}

fn create(sources: &[&str]) -> Result<Job, DomainError> {
    create_download_job(new_job("j1", 7), &run(sources))
}

#[test]
fn are_queued_download_jobs_without_a_plan_labelled_with_the_items_and_the_file_name() {
    let job = create(&["/media/photos"]).expect("a job");
    assert_eq!(
        (job.kind, job.status),
        (JobKind::Download, JobStatus::Queued)
    );
    assert_eq!(job.owner_id, UserId::owner());
    assert_eq!((job.created_at, job.attempt), (7, 1));
    assert_eq!(job.plan, None);
    let label = JobLabel::Download {
        items: items(&["photos"], 1),
        file_name: name("photos.zip"),
    };
    assert_eq!(job.label, label);
    // A queued download starts like any job and can be cancelled before it does.
    assert!(transition_job(&job, JobStatus::Running, 8, None).is_ok());
    assert!(transition_job(&job, JobStatus::Cancelled, 8, None).is_ok());
}

#[test]
fn refuses_no_items_a_root_items_of_different_folders_and_an_item_named_twice() {
    let several_folders = Some("The items of a download must be in one folder");
    let cases: [(&[&str], _); 6] = [
        (&[], Some("A download needs at least one item")),
        (&["/media"], Some("A root cannot be downloaded as one file")),
        (&["/media/a/x", "/media/b/y"], several_folders),
        (&["/media/a/x", "/other/a/x"], several_folders),
        (
            &["/media/a/x", "/media/a/x"],
            Some("A download names an item twice"),
        ),
        (&["/media/a/x", "/media/a/y"], None),
    ];
    for (sources, problem) in cases {
        assert_eq!(message(create(sources)).as_deref(), problem, "{sources:?}");
    }
}

#[test]
fn names_the_file_after_the_one_item_or_after_the_folder_of_several_items() {
    let file_name = |sources: &[VfsPath]| download_file_name(sources, ".zip").expect("a name");
    let photos = name("photos.zip");
    assert_eq!(file_name(&paths(&["/media/photos"])), photos);
    let in_photos = paths(&["/media/photos/a.jpg", "/media/photos/b.jpg"]);
    assert_eq!(file_name(&in_photos), photos);
    // Several items of a root: the root's id.
    assert_eq!(
        file_name(&paths(&["/media/a", "/media/b"])),
        name("media.zip")
    );
    // Several items at the top of an opened archive: the archive's name without its extension.
    let archive = VfsPath::mount_root(MountSpec {
        source: path("/media/backup.zip"),
        provider_id: provider_id("archive-zip.zip"),
    })
    .expect("an archive can be opened");
    let inside = [archive.child(&name("a")), archive.child(&name("b"))];
    assert_eq!(file_name(&inside), name("backup.zip"));
    assert!(download_file_name(&[], ".zip").is_err());
}

#[test]
fn runs_one_plugin_operation_with_the_items_as_inputs_and_no_declared_outputs() {
    let run = run(&["/media/photos/a.jpg", "/media/photos/b.jpg"]);
    let plan = download_plan(plan_id("p1"), &run);
    let origin = PlanOrigin::Plugin {
        plugin_id: "archive-zip".to_owned(),
    };
    assert_eq!(plan.origin, origin);
    let pack = PluginOperation {
        plugin_id: "archive-zip".to_owned(),
        operation_id: "pack".to_owned(),
        input: Json::Null,
        inputs: run.sources,
        declared_outputs: Vec::new(),
    };
    assert_eq!(plan.operations, [Operation::Plugin(pack)]);
}

#[test]
fn fails_an_interrupted_download_with_its_reason() {
    let error = download_interrupted(DownloadInterruption::ServerRestarted);
    assert_eq!(error.code, DomainErrorCode::DownloadInterrupted);
    assert_eq!(reason(&error), Some("serverRestarted"));
    let error = download_interrupted(DownloadInterruption::NotFetched);
    assert_eq!(error.message, "The browser did not fetch the download");
}
