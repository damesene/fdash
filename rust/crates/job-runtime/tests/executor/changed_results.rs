//! Counterpart of `packages/job-runtime/src/executor/changed-results.test.ts`. Between two attempts the
//! user removes, moves or edits what the first one had finished. A continued job must see it: it neither
//! reports a copy that is gone, nor removes the last original of one.

use std::collections::BTreeSet;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use fdash_domain::{ConflictPolicy, DomainError, DomainErrorCode, Operation};
use fdash_job_runtime::executor::{ExecutionOutcome, ExecutionStatus};

use crate::support::{
    Call, Env, How, Kill, KillCase, KillableJob, Place, When, copy, delete, kept, kill_cases,
    kills_of, mkdir, mv, rename, seed_kill_files, succeeded, tree, write,
};

const TIME: i64 = 1_700_000_000_000;

fn setup(files: &[(&str, &str)]) -> Env {
    let env = Env::new(TIME + 100_000);
    for (path, content) in files {
        env.put_at(path, content, TIME);
    }
    env
}

fn job(env: &Env, plan: Vec<Operation>, policy: ConflictPolicy) -> KillableJob {
    KillableJob::new(env, plan, policy, None)
}

/// Runs a worker that is killed after its change `at`.
fn kill_after(job: &mut KillableJob, at: usize) {
    let when = When::After;
    assert_eq!(job.run(Some(Kill { at, when })), None);
}

/// Checks that the job succeeded, and answers how many items it skipped.
fn skipped_by(outcome: &ExecutionOutcome) -> u64 {
    assert_eq!(outcome.status, ExecutionStatus::Succeeded);
    outcome.result.items_skipped.unwrap_or(0)
}

/// Copies 30 files, by one operation or by one for each, and fails at the last one.
fn check_ordinary_failure(how: How, is_one_operation: bool) {
    let names: Vec<_> = (0..30).map(|n| format!("f{n:02}.txt")).collect();
    let content = |name: &str| format!("content of {name}");
    let env = setup(&[]);
    for name in &names {
        env.put_at(&format!("/media/docs/{name}"), &content(name), TIME);
    }
    env.put_folder("backup", "/docs");
    // As a disk or a program that holds the file does.
    let is_held = Arc::new(AtomicBool::new(true));
    let holds = Arc::clone(&is_held);
    let worker = env.hooked(move |moment| {
        let is_last = moment.path.to_string() == "/media/docs/f29.txt";
        if moment.call == Call::Read && is_last && holds.load(Ordering::SeqCst) {
            return Err(DomainError::new(DomainErrorCode::PermissionDenied, "Held"));
        }
        Ok(())
    });
    let mut plan = if is_one_operation {
        vec![copy("/media/docs", "/backup/docs")]
    } else {
        let one = |name| {
            copy(
                &format!("/media/docs/{name}"),
                &format!("/backup/docs/{name}"),
            )
        };
        names.iter().map(one).collect()
    };
    plan.push(delete("/media/docs"));
    let mut job = job(&worker, plan, ConflictPolicy::Skip);
    let failed = job.run(None).expect("not killed").status;
    assert!(matches!(failed, ExecutionStatus::Failed(_)), "{failed:?}");
    for name in names.iter().take(28) {
        env.remove(&format!("/backup/docs/{name}"));
    }
    is_held.store(false, Ordering::SeqCst);
    assert_eq!(how.go_on(&mut job), succeeded(0, &[]));
    for name in &names {
        let text = env.backup.read_text(&format!("/docs/{name}"));
        assert_eq!(text, Some(content(name)));
    }
    assert!(!env.media.exists("/docs/f00.txt"));
}

#[test]
fn copies_what_is_gone_again_after_an_ordinary_failure() {
    for how in How::ALL {
        for is_one_operation in [true, false] {
            check_ordinary_failure(how, is_one_operation);
        }
    }
}

/// Killed while it deletes `/media/junk`, after the copy was made and reported.
fn stopped_after_a_copy() -> (Env, KillableJob) {
    let env = setup(&[
        ("/media/a.txt", "ORIGINAL"),
        ("/media/junk/x", "x"),
        ("/backup/b", "b"),
    ]);
    let plan = vec![
        copy("/media/a.txt", "/backup/a.txt"),
        delete("/media/junk"),
        delete("/media/a.txt"),
    ];
    let mut job = job(&env, plan, ConflictPolicy::Overwrite);
    kill_after(&mut job, 3);
    assert!(!env.media.exists("/junk/x"));
    (env, job)
}

#[test]
fn copies_again_before_the_original_is_deleted() {
    for how in How::ALL {
        let (env, mut job) = stopped_after_a_copy();
        env.remove("/backup/a.txt");
        assert_eq!(how.go_on(&mut job), succeeded(0, &[]));
        let left = tree(&[("/backup/b", "file b"), ("/backup/a.txt", "file ORIGINAL")]);
        assert_eq!(env.tree(), left);
    }
}

#[test]
fn leaves_an_edited_copy_alone_and_keeps_the_original() {
    for how in How::ALL {
        let (env, mut job) = stopped_after_a_copy();
        env.backup.edit_file_at("/a.txt", "MY NOTES", TIME + 60_000);
        let expected = succeeded(1, &[&kept("/media/a.txt")]);
        assert_eq!(how.go_on(&mut job), expected);
        let left = env.tree();
        assert_eq!(left["/media/a.txt"], "file ORIGINAL");
        assert_eq!(left["/backup/a.txt"], "file MY NOTES");
    }
}

#[test]
fn makes_a_folder_and_a_written_file_again() {
    for how in How::ALL {
        let env = setup(&[("/media/junk/x", "x"), ("/media/junk/y", "y")]);
        let plan = vec![
            mkdir("/backup/new"),
            write("/backup/new/note", "note"),
            delete("/media/junk"),
        ];
        let mut job = job(&env, plan, ConflictPolicy::Ask);
        kill_after(&mut job, 4);
        env.remove("/backup/new/note");
        env.remove("/backup/new");
        assert_eq!(how.go_on(&mut job), succeeded(0, &[]));
        let left = tree(&[
            ("/backup/new", "directory"),
            ("/backup/new/note", "file note"),
        ]);
        assert_eq!(env.tree(), left);
    }
}

fn setup_with_junk() -> Env {
    setup(&[
        ("/media/a.txt", "ORIGINAL"),
        ("/media/junk/x", "x"),
        ("/media/junk/y", "y"),
    ])
}

#[test]
fn follows_a_copy_that_a_later_step_moved_on() {
    for how in How::ALL {
        let env = setup_with_junk();
        let plan = vec![
            copy("/media/a.txt", "/media/b.txt"),
            mv("/media/b.txt", "/backup/b.txt"),
            delete("/media/junk"),
            delete("/media/a.txt"),
        ];
        let mut job = job(&env, plan, ConflictPolicy::Ask);
        // Two changes make the copy, three move it on, the next one deletes.
        kill_after(&mut job, 6);
        env.remove("/backup/b.txt");
        assert_eq!(skipped_by(&how.go_on(&mut job)), 1);
        assert_eq!(env.tree(), tree(&[("/media/a.txt", "file ORIGINAL")]));
    }
}

/// A plan whose copy is removed and cannot be made again.
struct Lost {
    name: &'static str,
    plan: Vec<Operation>,
    /// Two changes make each copy, one renames, the next one deletes the first file of the folder.
    at: usize,
    removed: &'static [&'static str],
    kept: &'static [&'static str],
    left: &'static [(&'static str, &'static str)],
}

/// Two copies, the second one of the first, and the rest.
fn copied_twice(rest: impl IntoIterator<Item = Operation>) -> Vec<Operation> {
    let copies = [
        copy("/media/a.txt", "/backup/b.txt"),
        copy("/backup/b.txt", "/backup/c.txt"),
    ];
    copies.into_iter().chain(rest).collect()
}

fn renamed_after_the_copy() -> Vec<Operation> {
    vec![
        copy("/media/a.txt", "/backup/c.txt"),
        rename("/media/a.txt", "z.txt"),
        delete("/media/junk"),
        delete("/media/z.txt"),
    ]
}

fn lost_copies() -> [Lost; 4] {
    [
        Lost {
            name: "a copy of a copy, both removed",
            plan: copied_twice([delete("/media/junk")]),
            at: 5,
            removed: &["/backup/b.txt", "/backup/c.txt"],
            kept: &[],
            left: &[
                ("/media/a.txt", "file ORIGINAL"),
                ("/backup/b.txt", "file ORIGINAL"),
            ],
        },
        Lost {
            name: "a copy of a copy, both removed, both sources to be deleted",
            plan: copied_twice([
                delete("/media/junk"),
                delete("/media/a.txt"),
                delete("/backup/b.txt"),
            ]),
            at: 5,
            removed: &["/backup/b.txt", "/backup/c.txt"],
            kept: &["/backup/b.txt"],
            left: &[("/backup/b.txt", "file ORIGINAL")],
        },
        Lost {
            name: "a copy of a copy that the plan has deleted, the first source to be deleted",
            plan: copied_twice([
                delete("/backup/b.txt"),
                delete("/media/junk"),
                delete("/media/a.txt"),
            ]),
            at: 6,
            removed: &["/backup/c.txt"],
            kept: &["/media/a.txt"],
            left: &[("/media/a.txt", "file ORIGINAL")],
        },
        Lost {
            name: "a copy whose source was renamed and is to be deleted",
            plan: renamed_after_the_copy(),
            at: 4,
            removed: &["/backup/c.txt"],
            kept: &["/media/z.txt"],
            left: &[("/media/z.txt", "file ORIGINAL")],
        },
    ]
}

#[test]
fn keeps_the_source_of_a_copy_that_is_gone_and_cannot_be_made_again() {
    for how in How::ALL {
        for case in lost_copies() {
            let env = setup_with_junk();
            let mut job = job(&env, case.plan, ConflictPolicy::Ask);
            kill_after(&mut job, case.at);
            assert!(!env.media.exists("/junk/x"));
            for path in case.removed {
                env.remove(path);
            }
            let outcome = how.go_on(&mut job);
            let gone = "Made before, but gone now, and cannot be made again: /backup/c.txt";
            let mut warnings = vec![gone.to_owned()];
            warnings.extend(case.kept.iter().map(|path| kept(path)));
            let warnings: Vec<_> = warnings.iter().map(String::as_str).collect();
            let expected = succeeded(skipped_by(&outcome), &warnings);
            assert_eq!(outcome, expected, "{}: {how:?}", case.name);
            assert_eq!(env.tree(), tree(case.left), "{}: {how:?}", case.name);
        }
    }
}

#[test]
fn keeps_a_renamed_source_whose_copy_was_edited() {
    for how in How::ALL {
        let env = setup_with_junk();
        let mut job = job(&env, renamed_after_the_copy(), ConflictPolicy::Ask);
        kill_after(&mut job, 4);
        env.backup.edit_file_at("/c.txt", "MY NOTES", TIME + 60_000);
        assert_eq!(skipped_by(&how.go_on(&mut job)), 1);
        let left = tree(&[
            ("/media/z.txt", "file ORIGINAL"),
            ("/backup/c.txt", "file MY NOTES"),
        ]);
        assert_eq!(env.tree(), left);
    }
}

#[test]
fn does_not_move_a_new_file_over_the_only_copy_of_the_one_it_follows() {
    for how in How::ALL {
        for policy in [ConflictPolicy::Overwrite, ConflictPolicy::OverwriteIfNewer] {
            let env = setup(&[("/media/app.log", "OLD LOG")]);
            let mut job = job(&env, vec![mv("/media/app.log", "/backup/app.log")], policy);
            // The source was removed, and nobody heard of it.
            kill_after(&mut job, 3);
            env.put_at("/media/app.log", "new log", TIME + 60_000);
            let outcome = how.go_on(&mut job);
            assert_eq!(outcome.status, ExecutionStatus::Succeeded);
            let left = tree(&[
                ("/media/app.log", "file new log"),
                ("/backup/app.log", "file OLD LOG"),
            ]);
            assert_eq!(env.tree(), left, "{how:?}, {policy:?}");
        }
    }
}

#[test]
fn knows_a_skip_that_was_reported_right_before_a_delete() {
    for how in How::ALL {
        let env = setup(&[("/media/a.txt", "ORIGINAL"), ("/backup/a.txt", "taken")]);
        let plan = vec![
            mv("/media/a.txt", "/backup/a.txt"),
            delete("/media/missing"),
            delete("/backup/a.txt"),
        ];
        let mut job = job(&env, plan, ConflictPolicy::Skip);
        kill_after(&mut job, 1);
        let left = tree(&[("/media/a.txt", "file ORIGINAL")]);
        assert_eq!(env.tree(), left);
        // In a retry every step may have an end that shows, so that there is nothing to do.
        if how.prepare(&mut job) {
            assert_eq!(skipped_by(&job.run(None).expect("not killed")), 1);
        } else {
            assert_eq!(how, How::Retry);
        }
        assert_eq!(env.tree(), left);
    }
}

#[test]
fn goes_on_after_a_folder_that_kept_a_skipped_item_was_deleted() {
    let files = [
        ("/media/docs/a.txt", "ORIGINAL"),
        ("/media/docs/b.txt", "b"),
        ("/backup/docs/a.txt", "taken"),
        ("/media/junk/x", "x"),
        ("/media/junk/y", "y"),
    ];
    let plan = || {
        vec![
            mv("/media/docs", "/backup/docs"),
            delete("/media/docs"),
            delete("/media/junk"),
        ]
    };
    for how in How::ALL {
        let undisturbed = setup(&files);
        let mut whole = job(&undisturbed, plan(), ConflictPolicy::Skip);
        skipped_by(&whole.run(None).expect("not killed"));
        let env = setup(&files);
        let mut job = job(&env, plan(), ConflictPolicy::Skip);
        kill_after(&mut job, whole.changes() - 1);
        assert_eq!(how.go_on(&mut job), succeeded(1, &[]));
        assert_eq!(env.tree(), undisturbed.tree());
    }
}

/// What the user does to one item the job made.
#[derive(Debug, Clone, Copy)]
enum Act {
    Remove,
    Move,
    Edit,
}

impl Act {
    fn on(self, env: &Env, path: &str) {
        let (vfs, root) = if path.starts_with("/media/") {
            (&env.media, "/media")
        } else {
            (&env.backup, "/backup")
        };
        match self {
            Self::Remove => env.remove(path),
            Self::Move => env.rename(path, &format!("{root}/elsewhere")),
            Self::Edit => {
                let in_root = path.strip_prefix(root).expect("a path in the root");
                vfs.edit_file_at(in_root, "EDITED", TIME + 90_000);
            }
        }
    }
}

fn relying_cases() -> [KillCase; 3] {
    [
        KillCase::new(
            "a copied folder deleted",
            vec![copy("/media/Docs", "/backup/new"), delete("/media/Docs")],
        ),
        KillCase::new(
            "copies, then the originals replaced and deleted",
            vec![
                copy("/media/one", "/backup/one"),
                copy("/media/two", "/backup/two"),
                mv("/media/Docs/a.txt", "/media/one"),
                delete("/media/two"),
                delete("/media/Docs"),
            ],
        )
        .with(ConflictPolicy::Overwrite),
        KillCase::new(
            "a copy of a copy, then the original deleted",
            vec![
                copy("/media/one", "/media/other/one"),
                copy("/media/other/one", "/backup/one"),
                delete("/media/one"),
            ],
        ),
    ]
}

/// A job of the kill matrix, ended or killed there.
fn run_case(case: &KillCase, kill: Option<Kill>) -> (Env, KillableJob) {
    let env = Env::new(TIME + 100_000);
    seed_kill_files(&env);
    let mut job = KillableJob::new(&env, case.operations.clone(), case.policy, case.answer);
    job.run(kill);
    (env, job)
}

fn files_of(env: &Env) -> BTreeSet<String> {
    let items = env.tree().into_values();
    items.filter(|item| item.starts_with("file ")).collect()
}

/// Kills the job at `kill` and lets the user change each file it made by then, one in each run. Answers
/// how many there were.
fn check_changed(
    case: &KillCase,
    act: Act,
    how: How,
    kill: Kill,
    wanted: &BTreeSet<String>,
) -> usize {
    let before = Env::new(TIME + 100_000);
    seed_kill_files(&before);
    let before = before.tree();
    let (stopped, _) = run_case(case, Some(kill));
    let is_made = |(path, item): &(String, String)| {
        item.starts_with("file ") && before.get(path) != Some(item)
    };
    let made: Vec<_> = stopped.tree().into_iter().filter(is_made).collect();
    for (path, _) in &made {
        let (env, mut job) = run_case(case, Some(kill));
        act.on(&env, path);
        let there = files_of(&env);
        if !how.prepare(&mut job) {
            continue;
        }
        let outcome = job.run(None);
        let left = files_of(&env);
        let lost: Vec<_> = wanted
            .intersection(&there)
            .filter(|item| !left.contains(*item))
            .collect();
        let at = format!(
            "{}: {how:?}, {kill:?}, {act:?} {path}, {outcome:?}",
            case.name
        );
        assert_eq!(lost, Vec::<&String>::new(), "{at}");
    }
    made.len()
}

fn check_nothing_is_lost(act: Act) {
    for case in relying_cases().into_iter().chain(kill_cases()) {
        let (env, whole) = run_case(&case, None);
        let wanted = files_of(&env);
        let mut changed = 0;
        for how in How::ALL {
            for kill in kills_of(whole.changes()) {
                changed += check_changed(&case, act, how, kill, &wanted);
            }
        }
        assert!(changed > 0, "{}", case.name);
    }
}

#[test]
fn a_killed_job_loses_nothing_when_the_user_removes_a_result() {
    check_nothing_is_lost(Act::Remove);
}

#[test]
fn a_killed_job_loses_nothing_when_the_user_moves_a_result() {
    check_nothing_is_lost(Act::Move);
}

#[test]
fn a_killed_job_loses_nothing_when_the_user_edits_a_result() {
    check_nothing_is_lost(Act::Edit);
}
