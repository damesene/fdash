//! Counterpart of `packages/job-runtime/src/executor/new-item-old-name.test.ts`. A move between two disks
//! took its source and was killed before it said so; then an app writes a new file under the old name (a
//! log begun anew), and the filesystem gives it the number of the old one. It must not go over the only
//! copy. An untouched source must still go, without a word.

use fdash_application::testing::{CreationTimes, InMemoryVfs};
use fdash_domain::{ConflictPolicy, Operation};

use crate::support::{Env, How, Kill, KillableJob, When, kills_of, mv, succeeded, tree};

const TIME: i64 = 1_700_000_000_000;
const TIMES: [CreationTimes; 3] = [
    CreationTimes::Certain,
    CreationTimes::UntilChanged,
    CreationTimes::None,
];

fn plan() -> Vec<Operation> {
    vec![mv("/media/app.log", "/backup/app.log")]
}

/// The old file, written at once or, when it is `grown`, in steps.
fn setup(times: CreationTimes, grown: bool) -> Env {
    let settings = |vfs: InMemoryVfs| vfs.with_creation_times(times);
    let env = Env::with(TIME + 100_000, settings, settings);
    env.media.seed_file_at("/app.log", "OLD LOG", TIME);
    if grown {
        env.media.edit_file_at("/app.log", "OLD LOG", TIME);
    }
    env
}

fn check_new_file(how: How, times: CreationTimes, policy: ConflictPolicy, old: bool, now: bool) {
    let at = format!("{how:?}, {times:?}, {policy:?}, old grew: {old}, new grew: {now}");
    let env = setup(times, old);
    let identity = env.stat("/media/app.log").identity.unwrap();
    let mut job = KillableJob::new(&env, plan(), policy, None);
    job.run(Some(Kill {
        at: 3,
        when: When::After,
    }));
    let copied = tree(&[("/backup/app.log", "file OLD LOG")]);
    assert_eq!(env.tree(), copied, "{at}");
    env.media.seed_file_at("/app.log", "new log", TIME + 60_000);
    if now {
        env.media.edit_file_at("/app.log", "new log", TIME + 60_000);
    }
    env.media.reuse_identity("/app.log", &identity);
    let warning =
        "Left alone, because it may not be the item the job began to move: /media/app.log";
    let outcome = how.go_on(&mut job);
    let expected = succeeded(outcome.result.items_skipped.unwrap_or(0), &[warning]);
    assert_eq!(outcome, expected, "{at}");
    let both = tree(&[
        ("/media/app.log", "file new log"),
        ("/backup/app.log", "file OLD LOG"),
    ]);
    assert_eq!(env.tree(), both, "{at}");
}

#[test]
fn leaves_a_new_file_alone() {
    for how in How::ALL {
        for times in TIMES {
            for policy in [ConflictPolicy::Overwrite, ConflictPolicy::OverwriteIfNewer] {
                for (old, now) in [(false, false), (false, true), (true, false), (true, true)] {
                    check_new_file(how, times, policy, old, now);
                }
            }
        }
    }
}

fn check_untouched(how: How, times: CreationTimes, policy: ConflictPolicy, grown: bool) {
    let mut plain = KillableJob::new(&setup(times, grown), plan(), policy, None);
    plain.run(None);
    for kill in kills_of(plain.changes()) {
        let at = format!("{how:?}, {times:?}, {policy:?}, grown: {grown}, {kill:?}");
        let env = setup(times, grown);
        let mut job = KillableJob::new(&env, plan(), policy, None);
        job.run(Some(kill));
        if how.prepare(&mut job) {
            assert_eq!(job.run(None), Some(succeeded(0, &[])), "{at}");
        }
        let moved = tree(&[("/backup/app.log", "file OLD LOG")]);
        assert_eq!(env.tree(), moved, "{at}");
    }
}

#[test]
fn takes_an_untouched_source_without_a_warning_after_every_kill() {
    for how in How::ALL {
        for times in TIMES {
            for policy in [
                ConflictPolicy::Overwrite,
                ConflictPolicy::OverwriteIfNewer,
                ConflictPolicy::Skip,
            ] {
                for grown in [false, true] {
                    check_untouched(how, times, policy, grown);
                }
            }
        }
    }
}
