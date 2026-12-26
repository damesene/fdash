//! What the job database keeps for a later undo (ADR-0055), beside what a resume reads.

use fdash_application::ports::{JobRepository as _, RecordedStepPageRequest};
use fdash_domain::{
    DomainErrorCode, EntryKind, FolderChange, IntendedStep, ItemMark, Job, JobFolder, JobStep,
    JobStepStatus, Proof, RecordedOutcome, StepEnding, StepIntent, StepRef,
};

use crate::job_database::{JobDatabase, id, path, plan_job};
use crate::run;

fn mark(kind: EntryKind, number: u64) -> ItemMark {
    ItemMark {
        kind,
        size: (kind == EntryKind::File).then_some(number),
        mtime_ms: 5,
        identity: Some(format!("local:1:{number}")),
        born: Some("1734990000123456789".to_owned()),
        born_uncertain: false,
    }
}

fn intended(index: usize) -> IntendedStep {
    IntendedStep {
        operation_index: index,
        step_ref: StepRef::new(index, &[]),
        source: path(&format!("/media/{index}")),
        target: path(&format!("/backup/{index}")),
        intent: StepIntent {
            source: mark(EntryKind::File, 1),
            replaced: true,
            lookalike: false,
            emptied: false,
            copied: false,
            proof: Proof::Strong,
            edit: None,
        },
    }
}

/// The end of [`intended`].
fn ended(index: usize, status: JobStepStatus) -> JobStep {
    let IntendedStep {
        operation_index,
        step_ref,
        source,
        target,
        ..
    } = intended(index);
    let is_done = status == JobStepStatus::Done;
    JobStep {
        seq: index as u64 + 1,
        operation_index,
        step_ref,
        source: Some(source),
        target: Some(target),
        status,
        bytes: 1,
        error_code: (status == JobStepStatus::Failed).then_some(DomainErrorCode::NoSpace),
        ending: is_done.then_some(StepEnding::Copied),
        made: is_done.then(|| mark(EntryKind::File, 2)),
    }
}

fn folders() -> Vec<JobFolder> {
    let folder = |index, name: &str, change| JobFolder {
        operation_index: index,
        path: path(name),
        change,
    };
    let made = |number| FolderChange::Made(mark(EntryKind::Directory, number));
    vec![
        folder(0, "/backup/a", made(3)),
        folder(0, "/media/a", FolderChange::Removed),
        folder(2, "/backup/a", FolderChange::Removed),
    ]
}

#[test]
fn a_done_step_keeps_its_mark_and_only_a_resume_does_not_see_it() {
    run(async {
        let mut db = JobDatabase::new();
        let job = id("j1");
        db.jobs.save(&plan_job("j1")).await.unwrap();
        let begun = [0, 1, 2].map(intended);
        db.jobs.save_intents(&job, &begun).await.unwrap();
        let steps = [
            ended(0, JobStepStatus::Done),
            ended(1, JobStepStatus::Skipped),
            // A delete leaves no place to look for the item.
            JobStep {
                target: None,
                ending: None,
                made: None,
                ..ended(2, JobStepStatus::Done)
            },
        ];
        db.jobs.save_steps(&job, &steps).await.unwrap();
        db.jobs.save_folders(&job, &folders()).await.unwrap();
        db.reopen();

        let intent = Some(begun[0].intent.clone());
        let [moved, skipped, deleted] = steps;
        let kept = [(moved, intent), (skipped, None), (deleted, None)];
        assert_eq!(db.jobs.ended_steps(&job).await.unwrap(), kept);
        assert_eq!(db.jobs.folders(&job).await.unwrap(), folders());
        let page = RecordedStepPageRequest {
            whole_operations: false,
            after: None,
            limit: 10,
        };
        let recorded = db.jobs.recorded_steps(&job, page).await.unwrap().steps;
        let expected = RecordedOutcome::Done {
            target: Some(begun[0].target.clone()),
            intent: None,
        };
        assert_eq!(recorded[0].outcome, expected);
    });
}

#[test]
fn a_step_that_begins_again_forgets_how_it_ended_and_a_folder_is_recorded_anew() {
    run(async {
        let db = JobDatabase::new();
        let job = id("j1");
        db.jobs.save(&plan_job("j1")).await.unwrap();
        let begun = [intended(0)];
        db.jobs.save_intents(&job, &begun).await.unwrap();
        let done = [ended(0, JobStepStatus::Done)];
        db.jobs.save_steps(&job, &done).await.unwrap();
        db.jobs.save_intents(&job, &begun).await.unwrap();
        let count = "SELECT count(*) FROM job_steps WHERE ending IS NULL AND made_json IS NULL";
        assert_eq!(db.value::<i64>(count), 1);

        db.jobs.save_folders(&job, &folders()).await.unwrap();
        let mut anew = folders();
        anew[0].change = FolderChange::Made(mark(EntryKind::Directory, 9));
        db.jobs.save_folders(&job, &anew[..1]).await.unwrap();
        assert_eq!(db.jobs.folders(&job).await.unwrap(), anew);
        db.jobs.delete(&job).await.unwrap();
        assert_eq!(
            db.value::<i64>("SELECT count(*) FROM job_folders"),
            0,
            "they go with the job"
        );
    });
}

#[test]
fn a_retry_gets_the_marks_and_the_folders_of_the_failed_job_in_parts() {
    run(async {
        let db = JobDatabase::new();
        let (from, to) = (id("j1"), id("j2"));
        for name in ["j1", "j2"] {
            db.jobs.save(&plan_job(name)).await.unwrap();
        }
        db.jobs.save_intents(&from, &[intended(0)]).await.unwrap();
        let done = [ended(0, JobStepStatus::Done)];
        db.jobs.save_steps(&from, &done).await.unwrap();
        let many = (0..fdash_adapters::server::STEPS_PER_COPY * 2).map(|index| JobFolder {
            operation_index: 1,
            path: path(&format!("/backup/{index:06}")),
            change: FolderChange::Removed,
        });
        let many: Vec<_> = many.collect();
        db.jobs.save_folders(&from, &many).await.unwrap();
        db.jobs.copy_recorded_steps(&from, &to).await.unwrap();
        let of_failed = db.jobs.ended_steps(&from).await.unwrap();
        assert!(of_failed[0].1.is_some());
        assert_eq!(db.jobs.ended_steps(&to).await.unwrap(), of_failed);
        assert_eq!(db.jobs.folders(&to).await.unwrap(), many);
    });
}

#[test]
fn a_job_keeps_what_it_undoes_and_whether_its_steps_have_marks() {
    run(async {
        let mut db = JobDatabase::new();
        let undo = Job {
            undoes: Some(id("j0")),
            ..plan_job("j1")
        };
        assert!(undo.keeps_marks);
        let old = Job {
            keeps_marks: false,
            ..plan_job("j2")
        };
        for job in [&undo, &old] {
            db.jobs.save(job).await.unwrap();
        }
        db.reopen();
        for job in [undo, old] {
            assert_eq!(db.jobs.get(&job.id).await.unwrap(), job);
        }
    });
}
