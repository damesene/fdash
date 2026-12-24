//! Counterpart of `packages/job-runtime/src/executor/resumed-plan.test.ts`. Jobs cut off at a chosen
//! point and run again with what they had recorded.

use fdash_domain::{
    ConflictPolicy, ConflictResolution, DomainErrorCode, IntendedStep, JobStep, JobStepStatus,
    Operation,
};
use fdash_job_runtime::executor::{ExecutionStatus, RecordedSteps};

use crate::support::{Env, PlanRun, RunOptions, copy, mv, names_in, once, rename, run_plan, write};

fn setup(is_same_device: bool) -> Env {
    let env = if is_same_device {
        Env::on_one_device(100_000)
    } else {
        Env::new(100_000)
    };
    env.media
        .seed_file_at("/docs/a.txt", "aaaa", 10_000)
        .seed_file_at("/docs/b.txt", "bb", 20_000)
        .seed_file_at("/docs/sub/c.txt", "c", 30_000);
    env
}

fn move_docs() -> Vec<Operation> {
    vec![mv("/media/docs", "/backup/docs")]
}

fn move_file() -> Vec<Operation> {
    vec![mv("/media/docs/a.txt", "/backup/a.txt")]
}

fn copy_file() -> Vec<Operation> {
    vec![copy("/media/docs/a.txt", "/backup/a.txt")]
}

/// Cut off before the report of the step `last`, or of the first one.
fn cut_after(
    env: &Env,
    plan: Vec<Operation>,
    policy: ConflictPolicy,
    last: Option<&str>,
) -> PlanRun {
    let on_ended = |step: &JobStep| last.is_some_and(|last| step.step_ref.as_str() != last);
    let options = RunOptions {
        policy,
        on_ended: &on_ended,
        ..RunOptions::default()
    };
    run_plan(env, plan, options)
}

/// Cut off when the first steps are recorded and nothing of them is done.
fn cut_before(env: &Env, plan: Vec<Operation>, policy: ConflictPolicy) -> PlanRun {
    let options = RunOptions {
        policy,
        on_intended: &|_: &[IntendedStep]| false,
        ..RunOptions::default()
    };
    run_plan(env, plan, options)
}

fn resume(
    env: &Env,
    plan: Vec<Operation>,
    policy: ConflictPolicy,
    recorded: RecordedSteps,
) -> PlanRun {
    let options = RunOptions {
        policy,
        recorded: Some(recorded),
        ..RunOptions::default()
    };
    run_plan(env, plan, options)
}

#[test]
fn accepts_a_file_it_moved_without_having_reported_it() {
    for is_same_device in [true, false] {
        let env = setup(is_same_device);
        let first = cut_after(&env, move_file(), ConflictPolicy::Ask, None);
        assert!(!env.media.exists("/docs/a.txt"));
        let second = resume(&env, move_file(), ConflictPolicy::Ask, first.recorded);
        assert!(second.succeeded(), "{second:?}");
        assert_eq!(second.ended(), [("0:", JobStepStatus::Done)]);
        assert_eq!(env.backup.read_text("/a.txt").as_deref(), Some("aaaa"));
    }
}

#[test]
fn accepts_a_folder_it_moved_without_having_reported_it() {
    for is_same_device in [true, false] {
        let env = setup(is_same_device);
        let first = cut_after(&env, move_docs(), ConflictPolicy::Ask, Some("0:"));
        assert!(!env.media.exists("/docs"));
        let second = resume(&env, move_docs(), ConflictPolicy::Ask, first.recorded);
        assert!(second.succeeded(), "{second:?}");
        assert_eq!(
            env.backup.read_text("/docs/sub/c.txt").as_deref(),
            Some("c")
        );
    }
}

#[test]
fn does_not_take_a_lost_file_for_a_moved_one() {
    for is_same_device in [true, false] {
        let env = setup(is_same_device);
        let first = cut_before(&env, move_file(), ConflictPolicy::Ask);
        env.remove("/media/docs/a.txt");
        env.backup.seed_file_at("/a.txt", "another", 10_000);
        let second = resume(&env, move_file(), ConflictPolicy::Ask, first.recorded);
        assert_eq!(second.failure(), Some(DomainErrorCode::NotFound));
    }
}

#[test]
fn does_not_take_a_new_file_with_the_lost_ones_number_for_a_moved_one() {
    for (is_same_device, content) in [
        (true, "another"),
        (true, "aaaa"),
        (false, "another"),
        (false, "aaaa"),
    ] {
        let env = setup(is_same_device);
        let lost = env.stat("/media/docs/a.txt").identity.unwrap();
        let first = cut_before(&env, move_file(), ConflictPolicy::Ask);
        env.remove("/media/docs/a.txt");
        env.backup.seed_file_at("/a.txt", content, 50_000);
        env.backup.reuse_identity("/a.txt", &lost);
        let second = resume(&env, move_file(), ConflictPolicy::Ask, first.recorded);
        assert_eq!(second.failure(), Some(DomainErrorCode::NotFound));
    }
}

#[test]
fn does_not_take_what_was_at_the_target_before_for_the_moved_file() {
    for is_same_device in [true, false] {
        let env = setup(is_same_device);
        // Same size and time as the source: it proves nothing.
        env.backup.seed_file_at("/a.txt", "AAAA", 10_000);
        let first = cut_before(&env, move_file(), ConflictPolicy::Overwrite);
        env.remove("/media/docs/a.txt");
        let policy = ConflictPolicy::Overwrite;
        let second = resume(&env, move_file(), policy, first.recorded);
        assert_eq!(second.failure(), Some(DomainErrorCode::NotFound));
        assert_eq!(env.backup.read_text("/a.txt").as_deref(), Some("AAAA"));
    }
}

#[test]
fn fails_when_a_source_is_missing_that_no_attempt_recorded() {
    let env = setup(false);
    env.backup.seed_file_at("/a.txt", "aaaa", 10_000);
    env.remove("/media/docs/a.txt");
    let run = run_plan(&env, move_file(), RunOptions::default());
    assert_eq!(run.failure(), Some(DomainErrorCode::NotFound));
}

#[test]
fn removes_the_source_of_a_file_it_had_copied_completely_without_copying_it_again() {
    let env = setup(false);
    env.backup.seed_file_at("/a.txt", "aaaa", 10_000);
    let before = cut_before(&setup(false), move_file(), ConflictPolicy::Ask);
    let run = resume(&env, move_file(), ConflictPolicy::Ask, before.recorded);
    assert!(run.succeeded(), "{run:?}");
    assert_eq!(run.questions, []);
    assert!(!env.media.exists("/docs/a.txt"));
}

#[test]
fn copies_again_when_the_source_changed_since() {
    let env = setup(false);
    let before = cut_before(&env, move_file(), ConflictPolicy::Ask);
    env.backup.seed_file_at("/a.txt", "aaaa", 10_000);
    env.media.edit_file_at("/docs/a.txt", "newer", 90_000);
    let policy = ConflictPolicy::Overwrite;
    let run = resume(&env, move_file(), policy, before.recorded);
    assert!(run.succeeded(), "{run:?}");
    assert_eq!(env.backup.read_text("/a.txt").as_deref(), Some("newer"));
}

#[test]
fn leaves_no_second_numbered_copy_with_policy_rename() {
    let env = setup(false);
    env.backup
        .seed_file_at("/docs/a.txt", "old", 1)
        .seed_file_at("/docs/b.txt", "old", 1);
    let plan = || vec![copy("/media/docs", "/backup/docs")];
    let first = cut_after(&env, plan(), ConflictPolicy::Rename, None);
    let numbered = env.backup.read_text("/docs/a (2).txt");
    assert_eq!(numbered.as_deref(), Some("aaaa"));
    let second = resume(&env, plan(), ConflictPolicy::Rename, first.recorded);
    assert!(second.succeeded(), "{second:?}");
    assert_eq!(
        names_in(&*env.roots, "/backup/docs"),
        ["a (2).txt", "a.txt", "b (2).txt", "b.txt", "sub"]
    );
}

#[test]
fn does_not_ask_again_about_a_step_it_finished() {
    let env = setup(false);
    env.backup.seed_file_at("/a.txt", "old", 1);
    let options = RunOptions {
        answers: vec![once(ConflictResolution::Overwrite)],
        on_ended: &|_| false,
        ..RunOptions::default()
    };
    let first = run_plan(&env, copy_file(), options);
    assert_eq!(first.questions.len(), 1);
    let second = resume(&env, copy_file(), ConflictPolicy::Ask, first.recorded);
    assert_eq!(second.questions, []);
    assert!(second.succeeded(), "{second:?}");
}

#[test]
fn keeps_a_moved_folder_whose_item_was_skipped_before_and_counts_it_again() {
    for is_same_device in [true, false] {
        let env = setup(is_same_device);
        env.backup.seed_file_at("/docs/a.txt", "old", 1);
        let first = cut_after(&env, move_docs(), ConflictPolicy::Skip, Some("0:b.txt"));
        assert_eq!(first.outcome.status, ExecutionStatus::Cancelled);
        let second = resume(&env, move_docs(), ConflictPolicy::Skip, first.recorded);
        assert!(second.succeeded(), "{second:?}");
        assert_eq!(second.skipped(), 1);
        assert_eq!(env.media.read_text("/docs/a.txt").as_deref(), Some("aaaa"));
        assert!(!env.media.exists("/docs/b.txt"));
        assert_eq!(env.backup.read_text("/docs/a.txt").as_deref(), Some("old"));
        assert_eq!(
            env.backup.read_text("/docs/sub/c.txt").as_deref(),
            Some("c")
        );
    }
}

#[test]
fn does_not_repeat_a_rename_or_a_written_file_it_had_done() {
    let plan = || {
        vec![
            rename("/media/docs/a.txt", "z.txt"),
            write("/media/new.txt", "new"),
        ]
    };
    for last in ["0:", "1:"] {
        let env = setup(false);
        let first = cut_after(&env, plan(), ConflictPolicy::Rename, Some(last));
        env.clock.advance(60_000);
        let second = resume(&env, plan(), ConflictPolicy::Rename, first.recorded);
        assert!(second.succeeded(), "{second:?}");
        assert_eq!(env.media.read_text("/docs/z.txt").as_deref(), Some("aaaa"));
        assert_eq!(env.media.read_text("/new.txt").as_deref(), Some("new"));
        assert!(!env.media.exists("/new (2).txt"));
    }
}
