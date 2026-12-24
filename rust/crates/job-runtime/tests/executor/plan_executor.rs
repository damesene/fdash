//! Counterpart of `packages/job-runtime/src/executor/plan-executor.test.ts`.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};

use fdash_application::Question;
use fdash_application::ports::CancelSource;
use fdash_application::testing::{InMemoryVfs, test_path};
use fdash_domain::{
    ConflictPolicy, ConflictResolution, DomainError, DomainErrorCode, EntryKind, JobPhase,
    RecordedOutcome, StepRef,
};
use fdash_job_runtime::executor::ExecutionStatus;

use crate::support::{
    Call, Env, HookedRoots, RunOptions, When, copy, delete, for_all, mkdir, mv, name, names_in,
    rename, run_plan, write,
};

fn with(backup: impl FnOnce(InMemoryVfs) -> InMemoryVfs) -> Env {
    let env = Env::with(1_000, |vfs| vfs, backup);
    env.media
        .seed_file_at("/docs/a.txt", "aaaa", 500)
        .seed_file_at("/docs/sub/b.txt", "bb", 500)
        .seed_dir("/empty");
    env
}

fn setup() -> Env {
    with(|vfs| vfs)
}

fn on_one_device() -> Env {
    with(|vfs| vfs.with_device("media"))
}

fn policy<'a>(policy: ConflictPolicy) -> RunOptions<'a> {
    RunOptions {
        policy,
        ..RunOptions::default()
    }
}

#[test]
fn copies_a_folder_tree_to_another_root_through_partial_files_preserving_mtime() {
    let env = setup();
    let plan = vec![copy("/media/docs", "/backup/docs")];
    let run = run_plan(&env, plan, RunOptions::default());
    assert!(run.succeeded(), "{run:?}");
    assert_eq!(env.backup.read_text("/docs/a.txt").as_deref(), Some("aaaa"));
    assert_eq!(
        env.backup.read_text("/docs/sub/b.txt").as_deref(),
        Some("bb")
    );
    assert_eq!(env.stat("/backup/docs/a.txt").mtime_ms, 500);
    assert_eq!(env.media.read_text("/docs/a.txt").as_deref(), Some("aaaa"));
    let partials: Vec<_> = run.partials.iter().map(ToString::to_string).collect();
    let expected = [
        // Two markers show whether the target is inside the source, then the files come.
        "/backup/.fdash-partial-job-1-1",
        "/backup/docs/.fdash-partial-job-1-2",
        "/backup/docs/.fdash-partial-job-1-3",
        "/backup/docs/sub/.fdash-partial-job-1-4",
    ];
    assert_eq!(partials, expected);
    let steps = run.steps.iter();
    let steps: Vec<_> = steps
        .map(|step| (step.step_ref.as_str(), step.status.as_str(), step.bytes))
        .collect();
    let expected = [
        ("0:a.txt", "done", 4),
        ("0:sub/b.txt", "done", 2),
        ("0:", "done", 0),
    ];
    assert_eq!(steps, expected);
    let last = run.progress.last().unwrap();
    assert_eq!(last.phase, JobPhase::Working);
    assert_eq!((last.bytes_done, last.bytes_total), (6, Some(6)));
    assert_eq!((last.items_done, last.items_total), (4, Some(4)));
    assert_eq!(names_in(&*env.roots, "/backup/docs"), ["a.txt", "sub"]);
}

#[test]
fn moves_across_devices_file_by_file_verifying_before_the_source_is_deleted() {
    let env = setup();
    let options = RunOptions {
        verify_checksum: true,
        ..RunOptions::default()
    };
    let run = run_plan(&env, vec![mv("/media/docs", "/backup/docs")], options);
    assert!(run.succeeded(), "{run:?}");
    assert_eq!(
        env.backup.read_text("/docs/sub/b.txt").as_deref(),
        Some("bb")
    );
    assert!(!env.media.exists("/docs"));
}

#[test]
fn moves_on_one_device_with_a_single_rename() {
    let env = on_one_device();
    let plan = vec![mv("/media/docs", "/backup/moved")];
    let run = run_plan(&env, plan, RunOptions::default());
    assert!(run.succeeded(), "{run:?}");
    let refs: Vec<_> = run
        .steps
        .iter()
        .map(|step| step.step_ref.as_str())
        .collect();
    assert_eq!(refs, ["0:"]);
    assert_eq!(
        env.backup.read_text("/moved/sub/b.txt").as_deref(),
        Some("bb")
    );
    assert!(!env.media.exists("/docs"));
}

#[test]
fn merges_a_moved_folder_into_an_existing_one_and_keeps_sources_it_skipped() {
    let env = on_one_device();
    env.backup.seed_file("/docs/a.txt", "old");
    let plan = vec![mv("/media/docs", "/backup/docs")];
    let run = run_plan(&env, plan, policy(ConflictPolicy::Skip));
    assert!(run.succeeded(), "{run:?}");
    assert_eq!(run.skipped(), 1);
    assert_eq!(env.backup.read_text("/docs/a.txt").as_deref(), Some("old"));
    assert_eq!(
        env.backup.read_text("/docs/sub/b.txt").as_deref(),
        Some("bb")
    );
    assert_eq!(env.media.read_text("/docs/a.txt").as_deref(), Some("aaaa"));
    assert!(!env.media.exists("/docs/sub"));
}

#[test]
fn asks_about_conflicts_and_applies_an_answer_to_all_the_remaining_ones() {
    let env = setup();
    env.backup
        .seed_file("/docs/a.txt", "old-a")
        .seed_file("/docs/sub/b.txt", "old-b");
    let options = RunOptions {
        answers: vec![for_all(ConflictResolution::Rename)],
        ..RunOptions::default()
    };
    let run = run_plan(&env, vec![copy("/media/docs", "/backup/docs")], options);
    assert!(run.succeeded(), "{run:?}");
    let [Question::Conflict(question)] = run.questions.as_slice() else {
        panic!("not one question: {:?}", run.questions);
    };
    assert_eq!(question.source, test_path("/media/docs/a.txt"));
    let sizes = (question.source_size, question.target_size);
    assert_eq!(sizes, (Some(4), Some(5)));
    let numbered = env.backup.read_text("/docs/a (2).txt");
    assert_eq!(numbered.as_deref(), Some("aaaa"));
    let numbered = env.backup.read_text("/docs/sub/b (2).txt");
    assert_eq!(numbered.as_deref(), Some("bb"));
    assert_eq!(
        env.backup.read_text("/docs/a.txt").as_deref(),
        Some("old-a")
    );
}

#[test]
fn overwrites_only_older_targets_with_overwrite_if_newer() {
    let env = setup();
    env.backup
        .seed_file_at("/docs/a.txt", "newer", 900)
        .seed_file_at("/docs/sub/b.txt", "older", 100);
    let plan = vec![copy("/media/docs", "/backup/docs")];
    let run = run_plan(&env, plan, policy(ConflictPolicy::OverwriteIfNewer));
    assert!(run.succeeded(), "{run:?}");
    assert_eq!(run.skipped(), 1);
    assert_eq!(
        env.backup.read_text("/docs/a.txt").as_deref(),
        Some("newer")
    );
    assert_eq!(
        env.backup.read_text("/docs/sub/b.txt").as_deref(),
        Some("bb")
    );
}

#[test]
fn is_cancelled_while_waiting_for_an_answer_and_between_items() {
    let env = setup();
    env.backup.seed_file("/docs/a.txt", "old");
    let options = RunOptions {
        ..RunOptions::default()
    };
    let asked = run_plan(&env, vec![copy("/media/docs", "/backup/docs")], options);
    assert_eq!(asked.outcome.status, ExecutionStatus::Cancelled);

    let cancel = CancelSource::new();
    cancel.cancel();
    let options = RunOptions {
        cancel,
        ..RunOptions::default()
    };
    let stopped = run_plan(&setup(), vec![delete("/media/docs")], options);
    assert_eq!(stopped.outcome.status, ExecutionStatus::Cancelled);
}

#[test]
fn skips_steps_completed_in_an_earlier_attempt() {
    let env = setup();
    let done = StepRef::new(0, &[name("a.txt")]);
    let options = RunOptions {
        recorded: Some(HashMap::from([(done, RecordedOutcome::DONE)])),
        ..RunOptions::default()
    };
    let run = run_plan(&env, vec![copy("/media/docs", "/backup/docs")], options);
    assert!(run.succeeded(), "{run:?}");
    let refs: Vec<_> = run
        .steps
        .iter()
        .map(|step| step.step_ref.as_str())
        .collect();
    assert_eq!(refs, ["0:sub/b.txt", "0:"]);
    assert!(!env.backup.exists("/docs/a.txt"));
}

#[test]
fn fails_early_when_the_target_root_has_too_little_space() {
    let env = with(|vfs| vfs.with_capacity(3));
    let plan = vec![copy("/media/docs", "/backup/docs")];
    let run = run_plan(&env, plan, RunOptions::default());
    assert_eq!(run.failure(), Some(DomainErrorCode::NoSpace));
    assert_eq!(run.steps, []);
}

#[test]
fn asks_for_free_space_only_when_bytes_are_written() {
    for (env, expected) in [(on_one_device(), 0), (setup(), 1)] {
        let asked = Arc::new(AtomicU32::new(0));
        let count = Arc::clone(&asked);
        let roots = HookedRoots::new(Arc::clone(&env.roots), move |moment| {
            if (moment.call, moment.when) != (Call::FreeSpace, When::Before) {
                return Ok(());
            }
            count.fetch_add(1, Ordering::Relaxed);
            // A disk that cannot tell must not stop a move that needs no space.
            Err(DomainError::new(DomainErrorCode::IoError, "Simulated"))
        });
        let plan = vec![mv("/media/docs", "/backup/docs")];
        let run = run_plan(&env.over(roots), plan, RunOptions::default());
        assert_eq!(asked.load(Ordering::Relaxed), expected);
        assert_eq!(run.succeeded(), expected == 0, "{run:?}");
    }
}

#[test]
fn asks_for_the_free_space_of_the_folder_that_gets_the_bytes() {
    let env = setup();
    let asked = Arc::new(Mutex::new(Vec::new()));
    let folders = Arc::clone(&asked);
    let roots = HookedRoots::new(Arc::clone(&env.roots), move |moment| {
        if (moment.call, moment.when) != (Call::FreeSpace, When::Before) {
            return Ok(());
        }
        folders.lock().unwrap().push(moment.path.to_string());
        // The plan makes this folder first.
        if moment.path.to_string() == "/backup/new" {
            return Err(DomainError::new(DomainErrorCode::NotFound, "Simulated"));
        }
        Ok(())
    });
    let plan = vec![
        mkdir("/backup/new"),
        copy("/media/docs", "/backup/new/docs"),
    ];
    let run = run_plan(&env.over(roots), plan, RunOptions::default());
    assert!(run.succeeded(), "{run:?}");
    assert_eq!(*asked.lock().unwrap(), ["/backup/new", "/backup"]);
}

#[test]
fn deletes_a_tree_creates_folders_renames_and_writes_small_files() {
    let env = setup();
    let plan = vec![
        delete("/media/docs"),
        mkdir("/media/new"),
        rename("/media/empty", "renamed"),
        write("/media/new/info.nfo", "nfo"),
    ];
    let run = run_plan(&env, plan, RunOptions::default());
    assert!(run.succeeded(), "{run:?}");
    assert!(!env.media.exists("/docs"));
    assert_eq!(env.stat("/media/renamed").kind, EntryKind::Directory);
    assert_eq!(env.media.read_text("/new/info.nfo").as_deref(), Some("nfo"));
}

#[test]
fn recreates_links_inside_the_targets_root_and_skips_the_others_with_a_warning() {
    let env = setup();
    env.link("/media/docs/link", "/media/docs/a.txt");
    let plan = vec![copy("/media/docs", "/media/copy")];
    let within = run_plan(&env, plan, RunOptions::default());
    assert!(within.succeeded(), "{within:?}");
    assert_eq!(env.stat("/media/copy/link").kind, EntryKind::Symlink);
    let plan = vec![copy("/media/docs", "/backup/docs")];
    let across = run_plan(&env, plan, RunOptions::default());
    assert!(across.succeeded(), "{across:?}");
    assert_eq!(across.skipped(), 1);
    assert_eq!(across.warnings.len(), 1);
}

#[test]
fn stops_at_the_first_failing_step_and_records_it() {
    let env = setup();
    env.backup
        .seed_file("/docs", "a file where a folder should go");
    let plan = vec![copy("/media/docs", "/backup/docs")];
    let run = run_plan(&env, plan, policy(ConflictPolicy::Overwrite));
    assert_eq!(run.failure(), Some(DomainErrorCode::AlreadyExists));
    assert_eq!(run.steps, []);
}
