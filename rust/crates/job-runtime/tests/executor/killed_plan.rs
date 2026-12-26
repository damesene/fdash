//! Workers killed around every single change they make: the resumed job must end as if it had never stopped,
//! with the same files under the same names, and so must a retried one.

use fdash_domain::{ConflictPolicy, ConflictResolution, JobResult, Operation};
use fdash_job_runtime::executor::ExecutionStatus;

use crate::support::{
    Env, Kill, KillCase, KillableJob, LocalEnv, Place, Retry, Tree, When, kill_cases, kills_of, mv,
    seed_kill_files, tree_of,
};

fn in_memory(case: &KillCase) -> Box<dyn Place> {
    let settings = |vfs: fdash_application::testing::InMemoryVfs| {
        vfs.with_capabilities(|root| root.case_sensitive = case.case_sensitive)
    };
    seeded(Box::new(Env::with(100_000, settings, settings)))
}

fn on_disk(_: &KillCase) -> Box<dyn Place> {
    seeded(Box::new(LocalEnv::apart()))
}

fn seeded(place: Box<dyn Place>) -> Box<dyn Place> {
    seed_kill_files(&*place);
    place
}

type Setup = fn(&KillCase) -> Box<dyn Place>;

fn job(place: &dyn Place, case: &KillCase) -> KillableJob {
    let mut operations = case.operations.clone();
    for operation in &mut operations {
        // The time that the files of this place got.
        if let Operation::EditFile(edit) = operation {
            let vfs = place.roots().provider(edit.path.root_id()).unwrap();
            edit.expected.mtime_ms = vfs.stat(&edit.path).unwrap().mtime_ms;
        }
    }
    KillableJob::new(place, operations, case.policy, case.answer)
}

/// What an undisturbed job leaves, and how many changes it makes.
fn undisturbed(setup: Setup, case: &KillCase) -> (Tree, usize) {
    let place = setup(case);
    let mut whole = job(&*place, case);
    let outcome = whole.run(None).expect("not killed");
    assert_eq!(outcome.status, ExecutionStatus::Succeeded, "{}", case.name);
    let is_edit = |operation: &Operation| matches!(operation, Operation::EditFile(_));
    if case.operations.iter().any(is_edit) {
        assert_eq!(outcome.result, JobResult::default(), "{}", case.name);
    }
    (tree_of(&*place.roots()), whole.changes())
}

/// Killed once, or once more at the beginning of the next run.
const AGAIN: [Option<Kill>; 3] = {
    let when = When::After;
    [None, Some(Kill { at: 1, when }), Some(Kill { at: 3, when })]
};

fn check_resumed(setup: Setup, case: &KillCase, again: &[Option<Kill>]) {
    let (expected, changes) = undisturbed(setup, case);
    for first in kills_of(changes) {
        for &second in again {
            let at = format!("{}: {first:?}, {second:?}", case.name);
            let place = setup(case);
            let mut job = job(&*place, case);
            job.run(Some(first));
            if second.is_some() {
                job.run(second);
            }
            let outcome = job.run(None).expect("not killed");
            assert_eq!(outcome.status, ExecutionStatus::Succeeded, "{at}");
            assert_eq!(tree_of(&*place.roots()), expected, "{at}");
        }
    }
}

fn check_retried(setup: Setup, case: &KillCase, again: &[Option<Kill>]) {
    let (expected, changes) = undisturbed(setup, case);
    let mut retried = 0;
    for kill in kills_of(changes) {
        for &next in again {
            let place = setup(case);
            retried += usize::from(was_retried(&*place, case, &expected, kill, next));
        }
    }
    assert!(retried > 0, "{}", case.name);
}

/// Retries a job whose worker was killed at `kill` until one attempt
/// ends (`again`: that one is killed too and retried once more) and checks what it leaves. The files
/// are those of an undisturbed run, `expected`, whatever the conflict policy. Answers false when the
/// plan cannot be retried from there.
fn was_retried(
    place: &dyn Place,
    case: &KillCase,
    expected: &Tree,
    kill: Kill,
    again: Option<Kill>,
) -> bool {
    let at = format!("{}: {kill:?}, {again:?}", case.name);
    let roots = place.roots();
    let mut job = job(place, case);
    job.run(Some(kill));
    let attempts = again.map(Some).into_iter().chain([None]);
    for next in attempts {
        let left = tree_of(&*roots);
        match job.retry() {
            Retry::Refused => {
                assert_eq!(tree_of(&*roots), left, "{at}");
                return false;
            }
            Retry::NothingLeft => break,
            Retry::Started => {}
        }
        match job.run(next) {
            Some(outcome) => {
                assert_eq!(outcome.status, ExecutionStatus::Succeeded, "{at}");
                break;
            }
            None => assert!(next.is_some(), "{at}"),
        }
    }
    assert_eq!(&tree_of(&*roots), expected, "{at}");
    true
}

#[test]
fn ends_the_same_after_a_resume() {
    for case in kill_cases() {
        check_resumed(in_memory, &case, &AGAIN);
    }
}

#[test]
fn ends_the_same_after_a_retry() {
    for case in kill_cases() {
        check_retried(in_memory, &case, &AGAIN);
    }
}

/// The real folders in parts that run side by side, each with every fourth case.
macro_rules! on_real_folders {
    ($($part:ident: $first:literal),+) => {$(
        mod $part {
            use super::{check_resumed, check_retried, kill_cases, on_disk};

            #[test]
            fn ends_the_same_after_a_resume_on_real_folders() {
                for case in kill_cases().iter().skip($first).step_by(4) {
                    check_resumed(on_disk, case, &[None]);
                }
            }

            #[test]
            fn ends_the_same_after_a_retry_on_real_folders() {
                for case in kill_cases().iter().skip($first).step_by(4) {
                    check_retried(on_disk, case, &[None]);
                }
            }
        }
    )+};
}

on_real_folders!(part_1: 0, part_2: 1, part_3: 2, part_4: 3);

#[test]
fn asks_again_and_keeps_both_files_when_one_was_changed_before_a_retry() {
    for changed in ["media", "backup"] {
        let place = Env::new(100_000);
        seed_kill_files(&place);
        let plan = vec![mv("/media/one", "/backup/one")];
        let mut job = KillableJob::new(
            &place,
            plan,
            ConflictPolicy::Ask,
            Some(ConflictResolution::Skip),
        );
        // The third change removes the source; the copy was written and renamed into place.
        job.run(Some(Kill {
            at: 3,
            when: When::Before,
        }));
        assert_eq!(place.media.read_text("/one").as_deref(), Some("FIRST"));
        assert_eq!(place.backup.read_text("/one").as_deref(), Some("FIRST"));
        let changed_root = if changed == "media" {
            &place.media
        } else {
            &place.backup
        };
        changed_root.edit_file_at("/one", "newer", 70_000);
        assert_eq!(job.retry(), Retry::Started);
        let outcome = job.run(None).expect("not killed");
        assert_eq!(outcome.status, ExecutionStatus::Succeeded);
        assert_eq!(outcome.result.items_skipped, Some(1));
        let (media, backup) = if changed == "media" {
            ("newer", "FIRST")
        } else {
            ("FIRST", "newer")
        };
        assert_eq!(place.media.read_text("/one").as_deref(), Some(media));
        assert_eq!(place.backup.read_text("/one").as_deref(), Some(backup));
    }
}
