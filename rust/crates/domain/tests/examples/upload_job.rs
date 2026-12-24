//! Counterpart of `upload-job.test.ts`. The limits are in `tests/limits.rs`.

use fdash_domain::{
    DomainError, DomainErrorCode, Job, JobKind, JobLabel, JobPhase, JobProgress, JobStatus,
    UploadConflictPolicy, UploadFileSpec, UploadInterruption, UploadRun, UserId, create_upload_job,
    transition_job, upload_folders, upload_interrupted,
};

use crate::support::{code, items, names, new_job, path, reason};

/// Files with their sizes, and folders, below `/work/src`.
fn run(files: &[(&[&str], u64)], folders: &[&[&str]]) -> UploadRun {
    let file = |(at, size): &(&[&str], u64)| UploadFileSpec {
        path: names(at),
        size: *size,
    };
    UploadRun {
        target: path("/work/src"),
        files: files.iter().map(file).collect(),
        folders: folders.iter().map(|folder| names(folder)).collect(),
        conflict_policy: UploadConflictPolicy::Ask,
    }
}

fn create(files: &[(&[&str], u64)], folders: &[&[&str]]) -> Result<Job, DomainError> {
    create_upload_job(new_job("j1", 5), &run(files, folders))
}

fn label(shown: &[&str], count: usize) -> JobLabel {
    JobLabel::Upload {
        items: items(shown, count),
        target: path("/work/src"),
    }
}

#[test]
fn are_queued_upload_jobs_whose_totals_count_the_files_bytes_and_the_files() {
    let job = create(&[(&["a.txt"], 3), (&["b.txt"], 4)], &[]).expect("a job");
    assert_eq!((job.kind, job.status), (JobKind::Upload, JobStatus::Queued));
    assert_eq!(job.owner_id, UserId::owner());
    assert_eq!((job.created_at, job.attempt), (5, 1));
    let progress = JobProgress {
        phase: JobPhase::Working,
        waiting: false,
        bytes_done: 0,
        bytes_total: Some(7),
        items_done: 0,
        items_total: Some(2),
        current_item: None,
    };
    assert_eq!(job.progress, progress);
    assert_eq!(job.label, label(&["a.txt", "b.txt"], 2));
}

#[test]
fn label_a_dropped_folder_tree_by_its_top_level_names() {
    let files: [(&[&str], u64); 4] = [
        (&["photos", "2026", "a.jpg"], 1),
        (&["photos", "b.jpg"], 1),
        (&["notes.txt"], 1),
        (&["x.txt"], 1),
    ];
    let job = create(&files, &[&["photos", "empty"]]).expect("a job");
    assert_eq!(job.label, label(&["photos", "notes.txt"], 3));
    assert_eq!(job.progress.items_total, Some(4));
}

#[test]
fn create_every_folder_once_the_listed_ones_and_those_of_the_files_shallow_ones_first() {
    let files: [(&[&str], u64); 2] = [(&["a", "b", "c.txt"], 1), (&["top.txt"], 1)];
    let run = run(&files, &[&["a", "empty"]]);
    let expected = [names(&["a"]), names(&["a", "empty"]), names(&["a", "b"])];
    assert_eq!(upload_folders(&run), expected);
}

#[test]
fn refuse_an_empty_upload_duplicates_a_file_that_is_also_a_folder_and_a_file_without_a_name() {
    let refused = Some(DomainErrorCode::ValidationError);
    assert_eq!(code(create(&[], &[])), refused);
    assert_eq!(code(create(&[], &[&["only-folder"]])), None);
    assert_eq!(code(create(&[(&["a"], 1), (&["a"], 1)], &[])), refused);
    assert_eq!(code(create(&[(&["a"], 1), (&["a", "b"], 1)], &[])), refused);
    assert_eq!(code(create(&[(&[], 1)], &[])), refused);
}

#[test]
fn run_finish_and_fail_through_the_job_state_machine_like_other_jobs() {
    let job = create(&[(&["a"], 1)], &[]).expect("a job");
    let running = transition_job(&job, JobStatus::Running, 6, None).expect("a running job");
    assert_eq!(running.started_at, Some(6));
    let gone = upload_interrupted(UploadInterruption::ClientGone);
    assert_eq!(gone.code, DomainErrorCode::UploadInterrupted);
    assert_eq!(gone.message, "The browser stopped sending the upload");
    assert_eq!(reason(&gone), Some("clientGone"));
    let failed = transition_job(&running, JobStatus::Failed, 7, Some(gone.clone()));
    let failed = failed.expect("a failed job");
    assert_eq!(failed.status, JobStatus::Failed);
    assert_eq!(failed.finished_at, Some(7));
    assert_eq!(failed.error, Some(gone));
}
