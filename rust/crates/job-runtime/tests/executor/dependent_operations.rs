//! Counterpart of `packages/job-runtime/src/executor/dependent-operations.test.ts`. Plans whose later
//! operation deletes or replaces what an earlier one was to copy or move away first. Killed anywhere
//! and continued, with files of the user's put at a target meanwhile: no content may be lost that an
//! undisturbed run keeps.

use fdash_domain::{ConflictPolicy, Operation};
use fdash_job_runtime::executor::{ExecutionOutcome, ExecutionStatus};

use crate::support::{
    Env, How, Kill, KillableJob, Place, TRANSFERS, When, copy, delete, kept, kills_of, mv,
    succeeded, tree,
};

const TIME: i64 = 1_700_000_000_000;

type Files<'a> = &'a [(&'a str, &'a str)];

fn put(env: &Env, path: &str, content: &str) {
    let later = if content == "new" { 10_000 } else { 0 };
    env.put_at(path, content, TIME + later);
}

fn setup(files: Files<'_>) -> Env {
    let env = Env::new(TIME + 100_000);
    for (path, content) in files {
        put(&env, path, content);
    }
    env
}

struct Case {
    name: &'static str,
    files: Files<'static>,
    operations: Vec<Operation>,
    policies: &'static [ConflictPolicy],
    /// What the user puts somewhere while the job is stopped.
    put: Option<(&'static str, &'static str)>,
    /// Contents that must be somewhere at the end.
    kept: &'static [&'static str],
}

fn cases_of_one_plan() -> [Case; 3] {
    [
        Case {
            name: "a copy under a taken name, then the original deleted",
            files: &[("/media/a.txt", "ORIGINAL"), ("/media/keep/a.txt", "taken")],
            operations: vec![
                copy("/media/a.txt", "/media/keep/a.txt"),
                delete("/media/a.txt"),
            ],
            policies: &[ConflictPolicy::Rename],
            put: None,
            kept: &["ORIGINAL", "taken"],
        },
        Case {
            name: "a move under a taken name, then its folder deleted",
            files: &[
                ("/media/in/a.txt", "ORIGINAL"),
                ("/media/in/junk", "junk"),
                ("/backup/a.txt", "taken"),
            ],
            operations: vec![mv("/media/in/a.txt", "/backup/a.txt"), delete("/media/in")],
            policies: &[ConflictPolicy::Rename],
            put: None,
            kept: &["ORIGINAL", "taken"],
        },
        Case {
            name: "a backup, then the original replaced",
            files: &[
                ("/media/a.txt", "ORIGINAL"),
                ("/media/new.txt", "new"),
                ("/media/junk/x", "1"),
                ("/media/junk/y", "2"),
            ],
            operations: vec![
                copy("/media/a.txt", "/media/a.bak"),
                mv("/media/new.txt", "/media/a.txt"),
                delete("/media/junk"),
            ],
            policies: &[ConflictPolicy::Overwrite, ConflictPolicy::OverwriteIfNewer],
            put: None,
            kept: &["ORIGINAL"],
        },
    ]
}

fn cases_with_a_file_of_the_users() -> [Case; 3] {
    const NOT_OVERWRITING: &[ConflictPolicy] = &[
        ConflictPolicy::Skip,
        ConflictPolicy::Rename,
        ConflictPolicy::OverwriteIfNewer,
    ];
    [
        Case {
            name: "at the target of a copy, then the original deleted",
            files: &[("/media/a.txt", "ORIGINAL"), ("/backup/b", "b")],
            operations: vec![
                copy("/media/a.txt", "/backup/a.txt"),
                delete("/media/a.txt"),
            ],
            policies: NOT_OVERWRITING,
            put: Some(("/backup/a.txt", "USERFILE")),
            kept: &["ORIGINAL", "USERFILE"],
        },
        Case {
            name: "in the target of a copied folder, then the folder's parent deleted",
            files: &[
                ("/media/in/docs/a.txt", "ORIGINAL"),
                ("/media/in/docs/b.txt", "second"),
                ("/backup/b", "b"),
            ],
            operations: vec![copy("/media/in/docs", "/backup/docs"), delete("/media/in")],
            policies: NOT_OVERWRITING,
            put: Some(("/backup/docs/a.txt", "USERFILE")),
            kept: &["ORIGINAL", "USERFILE", "second"],
        },
        Case {
            name: "at the target of a backup, then the original replaced",
            files: &[("/media/a.txt", "ORIGINAL"), ("/media/new/a.txt", "new")],
            operations: vec![
                copy("/media/a.txt", "/media/a.bak"),
                mv("/media/new/a.txt", "/media/a.txt"),
            ],
            policies: &[ConflictPolicy::OverwriteIfNewer],
            put: Some(("/media/a.bak", "USERFILE")),
            kept: &["ORIGINAL", "USERFILE"],
        },
    ]
}

/// Kills the job at `kill`, and where `second` says so the next one too.
fn check(case: &Case, policy: ConflictPolicy, how: How, kill: Kill, second: Option<Kill>) {
    let at = format!("{}: {policy:?}, {how:?}, {kill:?}, {second:?}", case.name);
    let env = setup(case.files);
    let mut job = KillableJob::new(&env, case.operations.clone(), policy, None);
    job.run(Some(kill));
    // Where the copy was made already, the user keeps it.
    let is_taken = |path: &str| env.tree().contains_key(path);
    let not_put = case.put.filter(|(path, _)| is_taken(path));
    if let Some((path, content)) = case.put
        && not_put.is_none()
    {
        put(&env, path, content);
    }
    for next in second.map(Some).into_iter().chain([None]) {
        if !how.prepare(&mut job) {
            break;
        }
        if let Some(outcome) = job.run(next) {
            assert_eq!(outcome.status, ExecutionStatus::Succeeded, "{at}");
            break;
        }
    }
    let left = env.tree();
    for content in case.kept {
        if not_put.is_none_or(|(_, not_put)| not_put != *content) {
            let wanted = format!("file {content}");
            assert!(left.values().any(|item| *item == wanted), "{at}: {left:?}");
        }
    }
}

fn check_all(cases: impl IntoIterator<Item = Case>) {
    let when = When::After;
    let again = [None, Some(Kill { at: 1, when }), Some(Kill { at: 2, when })];
    for case in cases {
        for &policy in case.policies {
            let env = setup(case.files);
            let mut plain = KillableJob::new(&env, case.operations.clone(), policy, None);
            let outcome = plain.run(None).expect("not killed");
            assert_eq!(outcome.status, ExecutionStatus::Succeeded, "{}", case.name);
            for how in How::ALL {
                for kill in kills_of(plain.changes()) {
                    for second in again {
                        check(&case, policy, how, kill, second);
                    }
                }
            }
        }
    }
}

#[test]
fn lose_nothing_when_a_worker_is_killed() {
    check_all(cases_of_one_plan());
}

#[test]
fn lose_nothing_when_the_user_puts_a_file_in_the_way() {
    check_all(cases_with_a_file_of_the_users());
}

#[test]
fn tell_what_they_kept() {
    for how in How::ALL {
        let env = setup(&[("/media/a.txt", "ORIGINAL")]);
        let plan = vec![
            copy("/media/a.txt", "/backup/a.txt"),
            delete("/media/a.txt"),
        ];
        let mut job = KillableJob::new(&env, plan, ConflictPolicy::Skip, None);
        job.run(Some(Kill {
            at: 1,
            when: When::Before,
        }));
        put(&env, "/backup/a.txt", "USERFILE");
        let expected = succeeded(2, &[&kept("/media/a.txt")]);
        assert_eq!(how.go_on(&mut job), expected, "{how:?}");
    }
}

/// With a link that leads nowhere on the other root, so it is skipped with a warning.
fn with_link(files: Files<'_>, link: &str) -> Env {
    let env = setup(files);
    env.link(link, "/media/real");
    env
}

fn skipped(path: &str) -> String {
    format!("Skipped a link whose target is outside the target's root: {path}")
}

fn undisturbed(env: &Env, plan: Vec<Operation>) -> ExecutionOutcome {
    let mut job = KillableJob::new(env, plan, ConflictPolicy::Overwrite, None);
    job.run(None).expect("not killed")
}

#[test]
fn an_item_the_job_could_not_take_is_not_deleted_later() {
    for transfer in TRANSFERS {
        let env = with_link(&[("/media/real", "r")], "/media/link");
        let plan = vec![
            transfer("/media/link", "/backup/link"),
            delete("/media/link"),
        ];
        let warnings = [skipped("/media/link"), kept("/media/link")];
        let expected = succeeded(2, &warnings.each_ref().map(String::as_str));
        assert_eq!(undisturbed(&env, plan), expected);
        let left = tree(&[("/media/link", "symlink"), ("/media/real", "file r")]);
        assert_eq!(env.tree(), left);
    }
}

#[test]
fn an_item_the_job_could_not_take_stays_with_its_folder_when_that_is_deleted() {
    let files = [("/media/real", "r"), ("/media/in/docs/a.txt", "a")];
    let env = with_link(&files, "/media/in/docs/link");
    let plan = vec![copy("/media/in/docs", "/backup/docs"), delete("/media/in")];
    let outcome = undisturbed(&env, plan);
    let expected = [skipped("/media/in/docs/link"), kept("/media/in")];
    let expected = expected.map(|text| text.as_str().into()).to_vec();
    assert_eq!(outcome.result.warnings, Some(expected));
    let left = tree(&[
        ("/media/real", "file r"),
        ("/media/in", "directory"),
        ("/media/in/docs", "directory"),
        ("/media/in/docs/link", "symlink"),
        ("/media/in/docs/a.txt", "file a"),
        ("/backup/docs", "directory"),
        ("/backup/docs/a.txt", "file a"),
    ]);
    assert_eq!(env.tree(), left);
}

#[test]
fn an_item_the_job_could_not_take_is_not_replaced_and_its_replacement_is_not_deleted() {
    let files = [("/media/real", "r"), ("/media/new/link", "new")];
    let env = with_link(&files, "/media/link");
    let plan = vec![
        copy("/media/link", "/backup/link"),
        mv("/media/new/link", "/media/link"),
        delete("/media/new"),
    ];
    let warnings = [
        skipped("/media/link"),
        kept("/media/link"),
        kept("/media/new"),
    ];
    let expected = succeeded(3, &warnings.each_ref().map(String::as_str));
    assert_eq!(undisturbed(&env, plan), expected);
    let left = env.tree();
    assert_eq!(left["/media/link"], "symlink");
    assert_eq!(left["/media/new/link"], "file new");
}

#[test]
fn deletes_an_item_the_conflict_policy_skipped_in_an_undisturbed_run() {
    // Because the plan says so.
    let env = setup(&[("/media/a.txt", "ORIGINAL"), ("/backup/a.txt", "taken")]);
    let plan = vec![
        copy("/media/a.txt", "/backup/a.txt"),
        delete("/media/a.txt"),
    ];
    let mut job = KillableJob::new(&env, plan, ConflictPolicy::Skip, None);
    let outcome = job.run(None).expect("not killed");
    assert_eq!(outcome.status, ExecutionStatus::Succeeded);
    assert_eq!(env.tree(), tree(&[("/backup/a.txt", "file taken")]));
}
