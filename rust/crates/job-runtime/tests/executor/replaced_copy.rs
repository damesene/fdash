//! Counterpart of `packages/job-runtime/src/executor/replaced-copy.test.ts`. A worker was killed during a
//! step, and before the job goes on the user puts a file of their own at the step's target, with the
//! size and the time of the source: it must never pass for the copy.

use std::sync::Arc;

use fdash_application::testing::test_path;
use fdash_domain::{
    ConflictPolicy, DomainErrorCode, EntryKind, IntendedStep, JobStepStatus, Operation,
};
use fdash_job_runtime::executor::ExecutionStatus;

use crate::support::{
    Call, Env, HookedRoots, Kill, KillableJob, LocalEnv, Place, PlanRun, Retry, RunOptions, Tree,
    When, copy, mv, run_plan, tree, tree_of, write,
};

const TIME: i64 = 1_700_000_000_000;

const PLACES: [fn() -> Box<dyn Place>; 2] = [
    || Box::new(Env::new(TIME + 100_000)),
    || Box::new(LocalEnv::apart()),
];

fn move_file() -> Vec<Operation> {
    vec![mv("/media/a.txt", "/backup/a.txt")]
}

fn both() -> Tree {
    tree(&[
        ("/media/a.txt", "file ORIGINAL"),
        ("/backup/a.txt", "file USERFILE"),
    ])
}

/// What the job leaves: a retry skips where the job itself would give a new name.
fn left_by(policy: ConflictPolicy, is_retry: bool) -> Tree {
    match policy {
        ConflictPolicy::Overwrite => tree(&[("/backup/a.txt", "file ORIGINAL")]),
        ConflictPolicy::Rename if !is_retry => tree(&[
            ("/backup/a.txt", "file USERFILE"),
            ("/backup/a (2).txt", "file ORIGINAL"),
        ]),
        _ => both(),
    }
}

/// The user's file comes after the worker was killed after its change `at`: the first writes the
/// copy, the second puts it in place.
fn check(place: &dyn Place, at: usize, is_retry: bool, policy: ConflictPolicy, later: i64) {
    let case = format!("{at}, retry: {is_retry}, {policy:?}, +{later} ms");
    place.put("media", "/a.txt", "ORIGINAL", TIME);
    let mut job = KillableJob::new(place, move_file(), policy, None);
    let when = When::After;
    assert_eq!(job.run(Some(Kill { at, when })), None, "{case}");
    place.put("backup", "/a.txt", "USERFILE", TIME + later);
    if is_retry {
        assert_eq!(job.retry(), Retry::Started, "{case}");
    }
    let outcome = job.run(None).expect("not killed");
    assert_eq!(outcome.status, ExecutionStatus::Succeeded, "{case}");
    let left = left_by(policy, is_retry);
    assert_eq!(tree_of(&*place.roots()), left, "{case}");
    let skipped = outcome.result.items_skipped.unwrap_or(0);
    assert_eq!(skipped, u64::from(left == both()), "{case}");
}

#[test]
fn a_file_of_the_users_at_the_target_is_met_as_an_existing_item() {
    for place in PLACES {
        for at in [1, 2] {
            for is_retry in [false, true] {
                for policy in [
                    ConflictPolicy::Skip,
                    ConflictPolicy::Rename,
                    ConflictPolicy::Overwrite,
                ] {
                    for later in [0, 1_000] {
                        check(&*place(), at, is_retry, policy, later);
                    }
                }
            }
        }
    }
}

#[test]
fn ends_the_move_when_the_users_file_holds_the_same() {
    for place in PLACES {
        for is_retry in [false, true] {
            let place = place();
            place.put("media", "/a.txt", "ORIGINAL", TIME);
            let mut job = KillableJob::new(&*place, move_file(), ConflictPolicy::Skip, None);
            let when = When::After;
            job.run(Some(Kill { at: 1, when }));
            place.put("backup", "/a.txt", "ORIGINAL", TIME);
            if is_retry {
                assert_eq!(job.retry(), Retry::Started);
            }
            let outcome = job.run(None).expect("not killed");
            assert_eq!(outcome.result.items_skipped, None);
            let expected = tree(&[("/backup/a.txt", "file ORIGINAL")]);
            assert_eq!(tree_of(&*place.roots()), expected);
        }
    }
}

/// Runs the plan until its first steps are recorded, lets the user `put` something, and resumes it.
fn resumed(env: &Env, plan: &[Operation], put: impl FnOnce()) -> PlanRun {
    let options = RunOptions {
        policy: ConflictPolicy::Skip,
        on_intended: &|_: &[IntendedStep]| false,
        ..RunOptions::default()
    };
    let first = run_plan(env, plan.to_vec(), options);
    put();
    let options = RunOptions {
        policy: ConflictPolicy::Skip,
        recorded: first.recorded,
        ..RunOptions::default()
    };
    run_plan(env, plan.to_vec(), options)
}

fn setup() -> Env {
    Env::new(TIME + 100_000)
}

#[test]
fn keeps_the_source_of_a_move_on_one_device() {
    let env = Env::on_one_device(TIME + 100_000);
    env.put("media", "/a.txt", "ORIGINAL", TIME);
    resumed(&env, &move_file(), || {
        env.put("backup", "/a.txt", "USERFILE", TIME);
    });
    assert_eq!(env.tree(), both());
}

#[test]
fn does_not_take_the_users_file_for_a_finished_copy() {
    let env = setup();
    env.put("media", "/a.txt", "ORIGINAL", TIME);
    let run = resumed(&env, &[copy("/media/a.txt", "/backup/a.txt")], || {
        env.put("backup", "/a.txt", "USERFILE", TIME);
    });
    assert!(run.succeeded(), "{run:?}");
    assert_eq!(run.skipped(), 1);
}

#[test]
fn does_not_take_the_users_file_for_a_written_one() {
    let env = setup();
    let run = resumed(&env, &[write("/backup/a.txt", "ORIGINAL")], || {
        env.put("backup", "/a.txt", "USERFILE", TIME + 100_000);
    });
    assert_eq!(run.ended(), [("0:", JobStepStatus::Skipped)]);
    assert_eq!(env.tree(), tree(&[("/backup/a.txt", "file USERFILE")]));
}

#[test]
fn removes_a_link_only_when_the_one_at_the_target_leads_to_the_same() {
    for (leads_to, is_kept) in [("/backup/two", true), ("/backup/one", false)] {
        let env = setup();
        env.put("backup", "/one", "1", TIME);
        env.put("backup", "/two", "2", TIME);
        env.put("media", "/one", "1", TIME);
        env.link("/media/a.txt", "/media/one");
        // Only a root with several mounts has such a link; here it is one that leads to the other root.
        let roots = HookedRoots::new(Arc::clone(&env.roots), |_| Ok(()));
        let roots = roots.with_entries(|entry| {
            if entry.kind == EntryKind::Symlink
                && entry.path.root_id().as_str() == "media"
                && let Some(link) = &mut entry.symlink
            {
                link.target = Some(test_path("/backup/one"));
            }
        });
        resumed(&env.over(roots), &move_file(), || {
            env.link("/backup/a.txt", leads_to);
        });
        assert_eq!(env.media.exists("/a.txt"), is_kept, "{leads_to}");
    }
}

#[test]
fn keeps_the_source_when_the_copy_is_replaced_after_it_was_compared() {
    let env = setup();
    env.put("media", "/a.txt", "ORIGINAL", TIME);
    let below = env.clone();
    let hooked = env.hooked(move |moment| {
        if moment.call == Call::Sync && moment.when == When::Before {
            below.remove("/backup/a.txt");
            below.put("backup", "/a.txt", "USERFILE", TIME);
        }
        Ok(())
    });
    let run = resumed(&hooked, &move_file(), || {
        env.put("backup", "/a.txt", "ORIGINAL", TIME);
    });
    assert_eq!(run.failure(), Some(DomainErrorCode::IoError));
    assert_eq!(env.tree(), both());
}
