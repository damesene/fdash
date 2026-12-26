//! Jobs in SQLite, without the formats of the columns (`job_columns.rs`) and the migrations (their unit
//! tests).

use std::slice;

use fdash_adapters::server::{MAX_LOG_LINES_PER_JOB, STEPS_PER_COPY};
use fdash_application::ports::{
    JobListFilter, JobLogEntry, JobOwner, JobRepository, LeftFiles, LogLevel, RecordedStepPage,
    RecordedStepPageRequest,
};
use fdash_domain::{
    ClipboardMode, DomainError, DomainErrorCode, EditMarks, Entry, EntryKind, IntendedStep,
    ItemMark, Job, JobDraft, JobPhase, JobProgress, JobResult, JobStatus, JobStep, JobStepStatus,
    PlanChoices, Proof, RecordedOutcome, RecordedStep, RootId, StepIntent, StepRef, TransferDraft,
    UserId,
};

use crate::folder::code;
use crate::job_database::{JobDatabase, byte_name, id, name, owned_job, path, plan_job};
use crate::run;

fn first_page(limit: usize) -> RecordedStepPageRequest {
    RecordedStepPageRequest {
        whole_operations: false,
        after: None,
        limit,
    }
}

fn step(seq: u64, file: &str, status: JobStepStatus) -> JobStep {
    JobStep {
        seq,
        operation_index: 0,
        step_ref: StepRef::new(0, &[name(file)]),
        source: Some(path(&format!("/media/{file}"))),
        target: Some(path("/backup").child(&byte_name())),
        status,
        bytes: 10,
        error_code: None,
        ending: None,
        made: None,
    }
}

/// The step of the whole operation `index`, about to begin.
fn intended(index: usize) -> IntendedStep {
    IntendedStep {
        operation_index: index,
        step_ref: StepRef::new(index, &[]),
        source: path(&format!("/media/{index}")),
        target: path(&format!("/media/out/{index}")),
        intent: StepIntent {
            source: ItemMark {
                kind: EntryKind::File,
                size: Some(1),
                mtime_ms: 5,
                identity: None,
                born: None,
                born_uncertain: false,
            },
            replaced: false,
            lookalike: false,
            emptied: false,
            copied: false,
            proof: Proof::Strong,
            edit: None,
        },
    }
}

fn finished(id: &str, status: JobStatus, finished_at: i64) -> Job {
    Job {
        status,
        started_at: Some(1),
        finished_at: Some(finished_at),
        ..plan_job(id)
    }
}

#[test]
fn a_job_is_read_back_equal_after_a_reopen_names_that_are_not_utf_8_included() {
    run(async {
        let mut db = JobDatabase::new();
        let error = DomainError::new(DomainErrorCode::NoSpace, "The target is full");
        let job = Job {
            status: JobStatus::Failed,
            started_at: Some(2),
            finished_at: Some(3),
            progress: JobProgress {
                phase: JobPhase::Working,
                waiting: false,
                bytes_done: 5,
                bytes_total: Some(9),
                items_done: 1,
                items_total: None,
                current_item: Some(path("/media/a.txt")),
            },
            error: Some(error.with_details([("needed", 10.into())])),
            result: Some(JobResult {
                plan_id: None,
                report: None,
                items_skipped: Some(2),
                warnings: Some(vec!["a link was skipped".into()]),
            }),
            ..plan_job("j1")
        };
        db.jobs.save(&job).await.unwrap();
        db.reopen();
        assert_eq!(db.jobs.get(&job.id).await.unwrap(), job);
        let plan: String = db.value("SELECT plan_json FROM jobs WHERE id = 'j1'");
        assert!(!plan.contains("\\udc") && !plan.contains("\\uDC"), "{plan}");
    });
}

#[test]
fn it_is_never_stored_that_a_job_waits_for_the_startup_cleanup() {
    run(async {
        let db = JobDatabase::new();
        let progress = JobProgress {
            phase: JobPhase::Scanning,
            waiting: true,
            ..JobProgress::INITIAL
        };
        let job = Job {
            status: JobStatus::Running,
            started_at: Some(2),
            progress: progress.clone(),
            ..plan_job("j1")
        };
        db.jobs.save(&job).await.unwrap();
        let stored = db.jobs.get(&job.id).await.unwrap();
        let waiting = false;
        assert_eq!(
            stored.progress,
            JobProgress {
                waiting,
                ..progress
            }
        );
    });
}

/// As a newer version may have stored it, before the user went back to this one.
#[test]
fn a_job_of_an_unknown_kind_or_status_is_left_out_with_a_warning_and_stays_as_it_is() {
    run(async {
        let db = JobDatabase::new();
        for job in ["kind", "status", "known"] {
            let job = finished(job, JobStatus::Failed, 5);
            db.jobs.save(&job).await.unwrap();
            let left = LeftFiles {
                files: vec![path(&format!("/media/.fdash-partial-{}-1", job.id))],
                job_id: job.id,
            };
            db.jobs.save_left_files(&left).await.unwrap();
            db.jobs.mark_unsearched(&[left.job_id]).await.unwrap();
        }
        db.execute("UPDATE jobs SET kind = 'later' WHERE id = 'kind'");
        db.execute("UPDATE jobs SET status = 'later' WHERE id = 'status'");
        let all = JobListFilter {
            owner: JobOwner::All,
            statuses: None,
            limit: None,
        };
        let failed = JobListFilter {
            statuses: Some(vec![JobStatus::Failed]),
            ..all.clone()
        };
        for filter in [all.clone(), all, failed] {
            let jobs = db.jobs.list(filter).await.unwrap();
            let ids: Vec<_> = jobs.iter().map(|job| job.id.as_str()).collect();
            assert_eq!(ids, ["known"]);
        }
        let warnings = db.logger.records.all().into_iter();
        let mut named: Vec<_> = warnings
            .map(|record| {
                assert_eq!(record.level, LogLevel::Warn);
                let text = |key| record.fields.get(key).unwrap().to_text();
                (text("jobId"), text("reason"))
            })
            .collect();
        named.sort();
        let unknown = |id: &str| (format!("\"{id}\""), format!("\"unknown {id} 'later'\""));
        assert_eq!(named, [unknown("kind"), unknown("status")]);

        // Neither are its files somebody's leftovers, nor is it too old.
        let left = db.jobs.left_files().await.unwrap();
        let owners: Vec<_> = left.iter().map(|left| left.job_id.as_str()).collect();
        assert_eq!(owners, ["known"]);
        let unsearched = db.jobs.unsearched_jobs().await.unwrap();
        assert_eq!(unsearched, [id("known")]);
        assert_eq!(db.jobs.prune(100).await.unwrap(), 1);
        let rows: i64 = db.value("SELECT count(*) FROM jobs WHERE 'later' IN (kind, status)");
        assert_eq!(rows, 2);
    });
}

#[test]
fn files_a_job_left_behind_are_kept_after_the_job_is_removed_until_they_are_forgotten() {
    run(async {
        let db = JobDatabase::new();
        db.jobs.save(&plan_job("j1")).await.unwrap();
        let file = |number| path(&format!("/media/out/.fdash-partial-j1-{number}"));
        let left = |job: &str, files| LeftFiles {
            job_id: id(job),
            files,
        };
        let (first, second) = (
            left("j1", vec![file(1), file(2)]),
            left("j2", vec![file(1)]),
        );
        for left in [&first, &second, &first] {
            db.jobs.save_left_files(left).await.unwrap();
        }
        db.jobs.delete(&id("j1")).await.unwrap();
        assert_eq!(db.jobs.left_files().await.unwrap(), [first, second.clone()]);
        db.jobs.forget_left_files(&[id("j1")]).await.unwrap();
        assert_eq!(db.jobs.left_files().await.unwrap(), [second]);
    });
}

#[test]
fn the_mark_of_a_job_still_to_be_searched_is_kept_until_it_is_cleared_or_the_job_removed() {
    run(async {
        let db = JobDatabase::new();
        let ids = ["j1", "j2", "j3"].map(id);
        for id in &ids {
            db.jobs.save(&plan_job(id.as_str())).await.unwrap();
        }
        let with_unknown = [&ids[..], &[id("unknown")]].concat();
        db.jobs.mark_unsearched(&with_unknown).await.unwrap();
        db.jobs.mark_unsearched(&ids[..1]).await.unwrap();
        // Saving the job again, as when it is resumed and ends, does not lose it.
        db.jobs
            .save(&finished("j1", JobStatus::Failed, 5))
            .await
            .unwrap();
        let mut marked = db.jobs.unsearched_jobs().await.unwrap();
        marked.sort_by(|a, b| a.as_str().cmp(b.as_str()));
        assert_eq!(marked, ids);
        db.jobs.clear_unsearched(&ids[1..2]).await.unwrap();
        db.jobs.delete(&ids[2]).await.unwrap();
        assert_eq!(db.jobs.unsearched_jobs().await.unwrap(), ids[..1]);
    });
}

#[test]
fn a_retry_gets_every_step_a_resume_would_read() {
    run(async {
        let db = JobDatabase::new();
        let (from, to) = (id("j1"), id("j2"));
        db.jobs.save(&plan_job("j1")).await.unwrap();
        let ended = |index: usize, status| JobStep {
            operation_index: index,
            step_ref: StepRef::new(index, &[]),
            source: None,
            target: None,
            ..step(index as u64 + 1, "x", status)
        };
        let intents = [intended(2), intended(3)];
        db.jobs.save_intents(&from, &intents).await.unwrap();
        let ended = [
            ended(0, JobStepStatus::Done),
            ended(1, JobStepStatus::Skipped),
            ended(3, JobStepStatus::Failed),
            // This one failed before its intent was stored, so it did nothing.
            ended(4, JobStepStatus::Failed),
        ];
        db.jobs.save_steps(&from, &ended).await.unwrap();
        // Without the job itself nothing is stored.
        let copied = db.jobs.copy_recorded_steps(&from, &to).await;
        assert_eq!(code(&copied), Some(DomainErrorCode::IoError));
        db.jobs.save(&plan_job("j2")).await.unwrap();
        db.jobs.copy_recorded_steps(&from, &to).await.unwrap();
        let page = db.jobs.recorded_steps(&to, first_page(10)).await.unwrap();
        let of_failed = db.jobs.recorded_steps(&from, first_page(10)).await;
        assert_eq!(page, of_failed.unwrap());
        let begun = |step: &RecordedStep| matches!(step.outcome, RecordedOutcome::Started { .. });
        let begun: Vec<bool> = page.steps.iter().map(begun).collect();
        assert_eq!(begun, [false, false, true, true]);
        // A begun step is no ended one of the new job.
        let steps = db.jobs.steps(&to).await.unwrap();
        assert_eq!(steps, ended[..2]);
    });
}

#[test]
fn a_retry_gets_the_steps_of_a_large_job_in_parts() {
    run(async {
        let db = JobDatabase::new();
        let (from, to) = (id("j1"), id("j2"));
        for id in ["j1", "j2"] {
            db.jobs.save(&plan_job(id)).await.unwrap();
        }
        for count in [STEPS_PER_COPY, STEPS_PER_COPY * 2 + 1] {
            let steps = (0..count as u64).map(|seq| JobStep {
                source: None,
                target: None,
                ..step(seq, &format!("f{seq}"), JobStepStatus::Done)
            });
            let steps: Vec<JobStep> = steps.collect();
            db.jobs.save_steps(&from, &steps).await.unwrap();
            db.jobs.copy_recorded_steps(&from, &to).await.unwrap();
            assert_eq!(db.jobs.steps(&to).await.unwrap(), steps);
            db.jobs.delete(&to).await.unwrap();
            db.jobs.save(&plan_job("j2")).await.unwrap();
        }
    });
}

#[test]
fn a_job_is_updated_in_place_and_lists_are_filtered_newest_first() {
    run(async {
        let db = JobDatabase::new();
        for (id, owner, now) in [("j1", "alice", 1), ("j2", "bob", 2), ("j3", "alice", 3)] {
            db.jobs.save(&owned_job(id, owner, now)).await.unwrap();
        }
        let running = Job {
            status: JobStatus::Running,
            started_at: Some(4),
            ..plan_job("j1")
        };
        db.jobs.save(&running).await.unwrap();
        let ids = async |owner: JobOwner, statuses: Option<Vec<JobStatus>>, limit| {
            let filter = JobListFilter {
                owner,
                statuses,
                limit,
            };
            let jobs = db.jobs.list(filter).await.unwrap();
            jobs.iter()
                .map(|job| job.id.to_string())
                .collect::<Vec<_>>()
        };
        let alice = JobOwner::User(UserId::parse("alice").unwrap());
        assert_eq!(ids(alice, None, None).await, ["j3", "j1"]);
        let running = Some(vec![JobStatus::Running]);
        assert_eq!(ids(JobOwner::All, running, None).await, ["j1"]);
        assert_eq!(ids(JobOwner::All, None, Some(1)).await, ["j3"]);
        let none = ids(JobOwner::All, Some(vec![]), None).await;
        assert_eq!(none, Vec::<String>::new());
        assert_eq!(db.jobs.get(&id("j1")).await.unwrap().started_at, Some(4));
        let missing = db.jobs.get(&id("nope")).await;
        assert_eq!(code(&missing), Some(DomainErrorCode::NotFound));
    });
}

#[test]
fn the_completed_steps_of_a_large_job_are_paged_by_their_ref() {
    run(async {
        let db = JobDatabase::new();
        let job = id("big");
        db.jobs.save(&plan_job("big")).await.unwrap();
        // Every hundredth step failed: it is not completed and never in a page.
        let steps = (0..100_000_u64).map(|seq| JobStep {
            source: None,
            target: None,
            ..match seq % 100 {
                0 => step(seq, &format!("f{seq}"), JobStepStatus::Failed),
                _ => step(seq, &format!("f{seq}"), JobStepStatus::Done),
            }
        });
        let steps: Vec<JobStep> = steps.collect();
        for batch in steps.chunks(10_000) {
            db.jobs.save_steps(&job, batch).await.unwrap();
        }
        let mut refs: Vec<StepRef> = Vec::new();
        loop {
            let request = RecordedStepPageRequest {
                whole_operations: false,
                after: refs.last().cloned(),
                limit: 1000,
            };
            let page = db.jobs.recorded_steps(&job, request).await.unwrap();
            let full = page.steps.len() == 1000;
            refs.extend(page.steps.into_iter().map(|step| step.step_ref));
            if !page.more {
                break;
            }
            assert!(full);
        }
        assert_eq!(refs.len(), 99_000);
        assert!(refs.is_sorted_by(|a, b| a.as_str() < b.as_str()));
    });
}

#[test]
fn steps_are_recorded_once_per_ref_and_the_completed_ones_are_given_to_a_resume() {
    run(async {
        let db = JobDatabase::new();
        let job = id("j1");
        db.jobs.save(&plan_job("j1")).await.unwrap();
        let batches = [
            [
                step(1, "a", JobStepStatus::Failed),
                step(2, "b", JobStepStatus::Done),
            ],
            [
                step(3, "a", JobStepStatus::Done),
                step(4, "c", JobStepStatus::Skipped),
            ],
        ];
        for batch in &batches {
            db.jobs.save_steps(&job, batch).await.unwrap();
        }
        let recorded = |text: &str, outcome| RecordedStep {
            step_ref: StepRef::from_recorded(text.to_owned()),
            outcome,
        };
        let done = RecordedOutcome::Done {
            target: Some(path("/backup").child(&byte_name())),
            intent: None,
        };
        let a = recorded("0:a", done.clone());
        let b = recorded("0:b", done);
        let c = recorded("0:c", RecordedOutcome::Skipped);
        let page = async |after: Option<&RecordedStep>, limit| {
            let after = after.map(|step| step.step_ref.clone());
            let request = RecordedStepPageRequest {
                whole_operations: false,
                after,
                limit,
            };
            db.jobs.recorded_steps(&job, request).await.unwrap()
        };
        let expected = |steps: &[&RecordedStep], more| RecordedStepPage {
            steps: steps.iter().copied().cloned().collect(),
            more,
        };
        assert_eq!(page(None, 10).await, expected(&[&a, &b, &c], false));
        assert_eq!(page(None, 2).await, expected(&[&a, &b], true));
        assert_eq!(page(Some(&b), 2).await, expected(&[&c], false));
        let whole = JobStep {
            operation_index: 1,
            step_ref: StepRef::new(1, &[]),
            source: None,
            target: None,
            ..step(5, "x", JobStepStatus::Done)
        };
        let saved = slice::from_ref(&whole);
        db.jobs.save_steps(&job, saved).await.unwrap();
        let request = RecordedStepPageRequest {
            whole_operations: true,
            ..first_page(1)
        };
        let found = db.jobs.recorded_steps(&job, request).await.unwrap();
        let one = recorded("1:", RecordedOutcome::DONE);
        assert_eq!(found, expected(&[&one], false));
        let steps = db.jobs.steps(&job).await.unwrap();
        let [[_, b], [a, c]] = batches;
        assert_eq!(steps, [b, a, c, whole]);
    });
}

#[test]
fn what_a_step_was_about_to_do_is_kept_until_the_step_ends() {
    run(async {
        let db = JobDatabase::new();
        let job = id("j1");
        db.jobs.save(&plan_job("j1")).await.unwrap();
        let step_ref = StepRef::new(0, &[]);
        let target = path("/backup").child(&byte_name());
        let source = ItemMark {
            kind: EntryKind::File,
            size: Some(10),
            mtime_ms: 5,
            identity: Some("local:1:2".to_owned()),
            born: Some("1734990000123456789".to_owned()),
            born_uncertain: true,
        };
        let intended = IntendedStep {
            operation_index: 0,
            step_ref: step_ref.clone(),
            source: path("/media/a"),
            target: target.clone(),
            intent: StepIntent {
                source: source.clone(),
                replaced: false,
                lookalike: true,
                emptied: false,
                copied: true,
                proof: Proof::Weak,
                edit: Some(EditMarks {
                    result: [0xab; 32],
                    old: source.clone(),
                }),
            },
        };
        let recorded = async || {
            let page = db.jobs.recorded_steps(&job, first_page(10)).await.unwrap();
            assert!(!page.more);
            let [step] = <[_; 1]>::try_from(page.steps).unwrap();
            assert_eq!(step.step_ref, step_ref);
            step.outcome
        };
        db.jobs
            .save_intents(&job, slice::from_ref(&intended))
            .await
            .unwrap();
        let begun = recorded().await;
        let expected = RecordedOutcome::Started {
            target: target.clone(),
            intent: intended.intent.clone(),
        };
        assert_eq!(begun, expected);
        // Not a finished step yet, so the job's steps do not show it.
        assert_eq!(db.jobs.steps(&job).await.unwrap(), []);

        // An intent of another version or a damaged one proves nothing.
        db.execute("UPDATE job_steps SET intent_json = '{}'");
        let RecordedOutcome::Started { intent, .. } = recorded().await else {
            panic!("the step has not begun");
        };
        let same = Entry {
            path: target.clone(),
            kind: source.kind,
            size: source.size,
            mtime_ms: source.mtime_ms,
            mode: None,
            is_hidden: false,
            symlink: None,
            child_count: None,
            identity: source.identity,
            born: source.born,
            born_uncertain: source.born_uncertain,
            links: None,
        };
        assert!(!intent.has_landed(Some(&same), None));

        // A step that failed keeps it for a retry, and shows as failed.
        db.jobs.save_intents(&job, &[intended]).await.unwrap();
        let failed = JobStep {
            seq: 1,
            operation_index: 0,
            step_ref: step_ref.clone(),
            source: None,
            target: Some(target),
            status: JobStepStatus::Failed,
            bytes: 0,
            error_code: Some(DomainErrorCode::PermissionDenied),
            ending: None,
            made: None,
        };
        let ended = slice::from_ref(&failed);
        db.jobs.save_steps(&job, ended).await.unwrap();
        assert_eq!(recorded().await, begun);
        assert_eq!(db.jobs.steps(&job).await.unwrap(), slice::from_ref(&failed));

        let done = JobStep {
            status: JobStepStatus::Done,
            bytes: 10,
            error_code: None,
            ..failed
        };
        let ended = slice::from_ref(&done);
        db.jobs.save_steps(&job, ended).await.unwrap();
        assert!(recorded().await.is_done());
        assert_eq!(db.jobs.steps(&job).await.unwrap(), [done]);
    });
}

#[test]
fn a_resume_reads_what_a_done_step_was_about_to_do_only_when_it_had_no_source() {
    run(async {
        let db = JobDatabase::new();
        let job = id("j1");
        db.jobs.save(&plan_job("j1")).await.unwrap();
        let begun = intended(0);
        for (source, kept) in [
            // Its result can be compared with nothing else later.
            (None, Some(begun.intent.clone())),
            (Some(begun.source.clone()), None),
        ] {
            let intents = slice::from_ref(&begun);
            db.jobs.save_intents(&job, intents).await.unwrap();
            let done = JobStep {
                step_ref: begun.step_ref.clone(),
                source,
                target: Some(begun.target.clone()),
                ..step(1, "x", JobStepStatus::Done)
            };
            db.jobs.save_steps(&job, &[done]).await.unwrap();
            let page = db.jobs.recorded_steps(&job, first_page(10)).await.unwrap();
            let [step] = <[_; 1]>::try_from(page.steps).unwrap();
            let expected = RecordedOutcome::Done {
                target: Some(begun.target.clone()),
                intent: kept,
            };
            assert_eq!(step.outcome, expected);
        }
    });
}

#[test]
fn the_newest_log_lines_of_a_job_are_kept_and_steps_and_logs_go_with_the_job() {
    run(async {
        let db = JobDatabase::new();
        let job = id("j1");
        db.jobs.save(&plan_job("j1")).await.unwrap();
        let entries = (0_i64..)
            .take(MAX_LOG_LINES_PER_JOB + 5)
            .map(|ts| JobLogEntry {
                ts,
                level: LogLevel::Info,
                message: format!("line {ts}").into(),
            });
        let entries: Vec<JobLogEntry> = entries.collect();
        db.jobs.append_logs(&job, &entries).await.unwrap();
        assert_eq!(db.jobs.logs(&job).await.unwrap(), entries[5..]);
        let done = step(1, "a", JobStepStatus::Done);
        db.jobs.save_steps(&job, &[done]).await.unwrap();
        db.jobs.delete(&job).await.unwrap();
        assert_eq!(db.jobs.logs(&job).await.unwrap(), []);
        assert_eq!(db.jobs.steps(&job).await.unwrap(), []);
        let again = db.jobs.delete(&job).await;
        assert_eq!(code(&again), Some(DomainErrorCode::NotFound));
    });
}

#[test]
fn only_old_finished_jobs_are_pruned_never_drafts() {
    run(async {
        let db = JobDatabase::new();
        let mut jobs = vec![
            finished("old", JobStatus::Succeeded, 10),
            finished("new", JobStatus::Failed, 100),
            plan_job("queued"),
            Job {
                status: JobStatus::Draft,
                plan: None,
                draft: Some(
                    JobDraft::Transfer(TransferDraft {
                        mode: ClipboardMode::Copy,
                        sources: vec![path("/media/a.txt")],
                    })
                    .into(),
                ),
                ..plan_job("draft")
            },
        ];
        for status in [
            JobStatus::Running,
            JobStatus::WaitingInput,
            JobStatus::Cancelling,
            JobStatus::Interrupted,
        ] {
            jobs.push(Job {
                status,
                started_at: Some(1),
                ..plan_job(status.as_str())
            });
        }
        for job in &jobs {
            db.jobs.save(job).await.unwrap();
        }
        assert_eq!(db.jobs.prune(50).await, Ok(1));
        let all = JobListFilter {
            owner: JobOwner::All,
            statuses: None,
            limit: None,
        };
        let mut left = db.jobs.list(all).await.unwrap();
        left.sort_by(|a, b| a.id.as_str().cmp(b.id.as_str()));
        let left: Vec<&str> = left.iter().map(|job| job.id.as_str()).collect();
        let expected = "cancelling draft interrupted new queued running waitingInput";
        assert_eq!(left.join(" "), expected);
    });
}

#[test]
fn keeps_the_disks_that_a_plan_is_for_and_what_the_user_chose_in_it() {
    let db = JobDatabase::new();
    let job = Job {
        disks: vec![(RootId::parse("e").unwrap(), u64::from(u32::MAX))],
        choices: PlanChoices {
            excluded: [0, 7].into(),
            separate_links: [3].into(),
        },
        ..plan_job("j1")
    };
    run(async {
        db.jobs.save(&job).await.unwrap();
        assert_eq!(db.jobs.get(&job.id).await.unwrap(), job);
    });
}
