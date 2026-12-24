//! Counterpart of `packages/job-runtime/src/executor/repeated-creation-time.test.ts`. As
//! `new_item_old_name`, but the new file under the old name got the creation time of the old one together
//! with its number: both were made in one step of the filesystem's clock, or it is FAT on Windows. Nothing
//! tells the two apart, so what differs from the item that was taken is left alone.

use fdash_application::testing::InMemoryVfs;
use fdash_domain::{ConflictPolicy, Operation};

use crate::support::{
    Env, How, Kill, KillableJob, When, kills_of, left_alone, mv, succeeded, tree,
};

const TIME: i64 = 1_700_000_000_000;
const NUMBER: &str = "1:10";
const JUST_BEFORE: u64 = 1_700_000_099_900_000_001;
const LONG_AGO_ON_FAT: u64 = 1_600_000_000_010_000_000;
const LONG_AGO: u64 = 1_600_000_000_012_345_600;

fn plan() -> Vec<Operation> {
    vec![mv("/media/app.log", "/backup/app.log")]
}

/// `is_apart`: the roots are on two disks, so a move copies.
fn setup(born: u64, is_apart: bool) -> Env {
    let device = if is_apart { "backup" } else { "media" };
    let backup = |vfs: InMemoryVfs| vfs.with_device(device);
    let env = Env::with(TIME + 100_000, |vfs| vfs, backup);
    write_anew(&env, "OLD LOG", born, TIME);
    env
}

/// A new file under the name, with the number and the creation time of the old one.
fn write_anew(env: &Env, content: &'static str, born: u64, mtime_ms: i64) {
    env.media.seed_file_at("/app.log", content, mtime_ms);
    env.media.reuse_identity("/app.log", NUMBER);
    env.media.repeat_born("/app.log", born);
}

/// Runs `check` for every way to go on, creation time and policy that overwrites.
fn for_each_case(check: impl Fn(How, u64, ConflictPolicy, &str)) {
    for how in How::ALL {
        for born in [JUST_BEFORE, LONG_AGO_ON_FAT] {
            for policy in [ConflictPolicy::Overwrite, ConflictPolicy::OverwriteIfNewer] {
                check(how, born, policy, &format!("{how:?}, {born}, {policy:?}"));
            }
        }
    }
}

/// A job killed after its change number `at`.
fn killed(env: &Env, policy: ConflictPolicy, at: usize) -> KillableJob {
    let mut job = KillableJob::new(env, plan(), policy, None);
    let when = When::After;
    job.run(Some(Kill { at, when }));
    job
}

/// The rest of the job leaves both files as they are and says so.
fn check_left_alone(how: How, env: &Env, mut job: KillableJob, files: [&str; 2], at: &str) {
    let outcome = how.go_on(&mut job);
    let warning = left_alone("/media/app.log", "/backup/app.log");
    let expected = succeeded(outcome.result.items_skipped.unwrap_or(0), &[&warning]);
    assert_eq!(outcome, expected, "{at}");
    let [source, copy] = files.map(|content| format!("file {content}"));
    let both = tree(&[("/media/app.log", &source), ("/backup/app.log", &copy)]);
    assert_eq!(env.tree(), both, "{at}");
}

#[test]
fn leaves_a_new_file_alone() {
    let taken = tree(&[("/backup/app.log", "file OLD LOG")]);
    for_each_case(|how, born, policy, at| {
        for (content, mtime_ms) in [
            ("a new log", TIME + 60_000),
            ("NEW LOG", TIME + 60_000),
            ("NEW LOG", TIME),
        ] {
            let env = setup(born, true);
            let job = killed(&env, policy, 3);
            assert_eq!(env.tree(), taken, "{at}");
            write_anew(&env, content, born, mtime_ms);
            check_left_alone(how, &env, job, [content, "OLD LOG"], at);
        }
    });
}

#[test]
fn leaves_a_new_file_alone_when_the_user_edited_the_copy() {
    for_each_case(|how, born, policy, at| {
        let env = setup(born, true);
        let job = killed(&env, policy, 3);
        env.backup.edit_file("/app.log", "OLD LOG and a note");
        write_anew(&env, "a new log", born, TIME + 60_000);
        check_left_alone(how, &env, job, ["a new log", "OLD LOG and a note"], at);
    });
}

#[test]
fn leaves_a_new_file_alone_after_a_rename_on_fat_that_changed_the_number() {
    let taken = tree(&[("/backup/app.log", "file OLD LOG")]);
    for how in How::ALL {
        for policy in [ConflictPolicy::Overwrite, ConflictPolicy::OverwriteIfNewer] {
            let at = &format!("{how:?}, {policy:?}");
            let env = setup(LONG_AGO_ON_FAT, false);
            let job = killed(&env, policy, 1);
            assert_eq!(env.tree(), taken, "{at}");
            env.backup.reuse_identity("/app.log", "1:77");
            write_anew(&env, "a new log", LONG_AGO_ON_FAT, TIME + 60_000);
            check_left_alone(how, &env, job, ["a new log", "OLD LOG"], at);
        }
    }
}

/// As measured on FAT32 on Windows: the target's name was free for less than 15 s, or the rename replaced a
/// file. So the moved file has another number and the creation time of the former one, and the new file
/// under the old name has the creation time of the moved one with a number of its own.
#[test]
fn leaves_both_files_alone_when_the_moved_one_got_the_creation_time_of_the_file_before_it() {
    let formers = [
        None,
        Some(("SOMETHING", TIME - 90_000)),
        Some(("ANOTHER", TIME)),
    ];
    let new_files = [
        ("a new log", TIME + 60_000),
        ("NEW LOG", TIME + 60_000),
        ("NEW LOG", TIME),
    ];
    let policies = [
        ConflictPolicy::Overwrite,
        ConflictPolicy::OverwriteIfNewer,
        ConflictPolicy::Skip,
        ConflictPolicy::Rename,
    ];
    for (former, how, policy) in formers.into_iter().flat_map(|former| {
        let ways = How::ALL.into_iter();
        ways.flat_map(move |how| policies.map(|policy| (former, how, policy)))
    }) {
        for (content, mtime_ms) in new_files {
            let at = &format!("{former:?}, {how:?}, {policy:?}, {content}, {mtime_ms}");
            let env = setup(LONG_AGO_ON_FAT, false);
            if let Some((former, mtime_ms)) = former {
                env.backup.seed_file_at("/app.log", former, mtime_ms);
            }
            let job = killed(&env, policy, 1);
            // The policy kept the file at the target, so nothing was renamed onto it.
            if env.backup.read_text("/app.log").as_deref() != Some("OLD LOG") {
                assert!(former.is_some(), "{at}");
                continue;
            }
            env.backup.reuse_identity("/app.log", "1:77");
            env.backup.repeat_born("/app.log", LONG_AGO);
            write_anew(&env, content, LONG_AGO_ON_FAT, mtime_ms);
            env.media.reuse_identity("/app.log", "1:78");
            check_left_alone(how, &env, job, [content, "OLD LOG"], at);
        }
    }
}

#[test]
fn lets_the_policy_decide_about_a_like_file_that_was_made_in_the_same_step_of_the_clock() {
    let both = tree(&[
        ("/media/app.log", "file OLD LOG"),
        ("/backup/app.log", "file MY LOG!"),
    ]);
    let moved = tree(&[("/backup/app.log", "file OLD LOG")]);
    for how in How::ALL {
        for (policy, skipped, left) in [
            (ConflictPolicy::Skip, 1, &both),
            (ConflictPolicy::Overwrite, 0, &moved),
        ] {
            let env = setup(JUST_BEFORE, true);
            let mut job = killed(&env, policy, 1);
            env.backup.seed_file_at("/app.log", "MY LOG!", TIME);
            env.backup.reuse_identity("/app.log", "2:20");
            env.backup.repeat_born("/app.log", JUST_BEFORE);
            let outcome = how.go_on(&mut job);
            assert_eq!(outcome, succeeded(skipped, &[]), "{how:?}, {policy:?}");
            assert_eq!(&env.tree(), left, "{how:?}, {policy:?}");
        }
    }
}

#[test]
fn compares_an_untouched_source_when_the_target_did_not_keep_the_time_of_the_copy() {
    let moved = tree(&[("/backup/app.log", "file OLD LOG")]);
    for_each_case(|how, born, policy, at| {
        for (content, is_copy) in [("OLD LOG", true), ("EDITED!", false)] {
            let env = setup(born, true);
            let mut job = KillableJob::new(&env, plan(), policy, None);
            let when = When::Before;
            job.run(Some(Kill { at: 3, when }));
            env.backup.edit_file("/app.log", content);
            if is_copy {
                assert_eq!(how.go_on(&mut job), succeeded(0, &[]), "{at}");
                assert_eq!(env.tree(), moved, "{at}");
            } else {
                check_left_alone(how, &env, job, ["OLD LOG", content], at);
            }
        }
    });
}

#[test]
fn removes_the_emptied_folder_of_a_move_into_one_with_the_same_creation_time_after_every_kill() {
    for_each_case(|how, born, policy, at| {
        let start = || {
            let env = setup(born, true);
            env.media.seed_file_at("/d/a", "A", TIME);
            env.backup.seed_file_at("/d/c", "C", TIME);
            env.media.reuse_identity("/d", "1:20");
            env.backup.reuse_identity("/d", "2:20");
            env.media.repeat_born("/d", born);
            env.backup.repeat_born("/d", born);
            // So that the folder shows that its contents went.
            env.clock.advance(100);
            let moves = vec![mv("/media/d", "/backup/d")];
            let job = KillableJob::new(&env, moves, policy, None);
            (env, job)
        };
        let moved = tree(&[
            ("/media/app.log", "file OLD LOG"),
            ("/backup/d", "directory"),
            ("/backup/d/a", "file A"),
            ("/backup/d/c", "file C"),
        ]);
        let (env, mut plain) = start();
        plain.run(None);
        assert_eq!(env.tree(), moved, "{at}");
        for kill in kills_of(plain.changes()) {
            let (env, mut job) = start();
            job.run(Some(kill));
            if how.prepare(&mut job) {
                assert_eq!(job.run(None), Some(succeeded(0, &[])), "{at}, {kill:?}");
            }
            assert_eq!(env.tree(), moved, "{at}, {kill:?}");
        }
    });
}

#[test]
fn moves_a_source_that_was_rewritten_before_its_copy_was_recorded() {
    let moved = tree(&[("/backup/app.log", "file REWRITTEN")]);
    for_each_case(|how, born, policy, at| {
        let env = setup(born, true);
        let mut job = killed(&env, policy, 2);
        env.media
            .edit_file_at("/app.log", "REWRITTEN", TIME + 60_000);
        assert_eq!(how.go_on(&mut job), succeeded(0, &[]), "{at}");
        assert_eq!(env.tree(), moved, "{at}");
    });
}

#[test]
fn takes_an_untouched_source_without_a_warning_after_every_kill() {
    let moved = tree(&[("/backup/app.log", "file OLD LOG")]);
    for_each_case(|how, born, policy, at| {
        let mut plain = KillableJob::new(&setup(born, true), plan(), policy, None);
        plain.run(None);
        for kill in kills_of(plain.changes()) {
            let env = setup(born, true);
            let mut job = KillableJob::new(&env, plan(), policy, None);
            job.run(Some(kill));
            if how.prepare(&mut job) {
                assert_eq!(job.run(None), Some(succeeded(0, &[])), "{at}, {kill:?}");
            }
            assert_eq!(env.tree(), moved, "{at}, {kill:?}");
        }
    });
}

#[test]
fn takes_a_source_made_long_ago_that_was_edited_after_its_copy_was_made() {
    for how in How::ALL {
        let env = setup(LONG_AGO, true);
        let policy = ConflictPolicy::Overwrite;
        let mut job = KillableJob::new(&env, plan(), policy, None);
        let when = When::Before;
        job.run(Some(Kill { at: 3, when }));
        env.media.edit_file_at("/app.log", "EDITED", TIME + 60_000);
        assert_eq!(how.go_on(&mut job), succeeded(0, &[]), "{how:?}");
        let moved = tree(&[("/backup/app.log", "file EDITED")]);
        assert_eq!(env.tree(), moved, "{how:?}");
    }
}
