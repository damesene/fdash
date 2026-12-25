//! How many file calls a small file takes, and that the job still notices what others change meanwhile.

use std::fs;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use fdash_adapters::vfs::FileCallWatch;
use fdash_domain::{ConflictPolicy, DomainErrorCode, Operation};

use crate::support::{
    Call, Env, LocalEnv, Place as _, RunOptions, When, copy, delete, mv, names_in, run_on,
    run_plan, write,
};

/// How many calls `watch` has seen. One of them follows a path to its folder, or does one thing to an
/// item there.
fn calls_of(watch: &FileCallWatch) -> u64 {
    let last = watch.watched(|| watch.running());
    last.expect("this call runs") / 2
}

/// The difference between a job on 40 files and one on 20.
fn calls_per_file(operation: &Operation) -> u64 {
    let calls = [20, 40].map(|files| {
        let env = LocalEnv::new();
        fs::create_dir(env.path("media", "/in")).unwrap();
        for index in 0..files {
            fs::write(env.path("media", &format!("/in/f{index}")), "content").unwrap();
        }
        let watch = Arc::new(FileCallWatch::default());
        let roots = env.watched_by(&watch);
        let plan = vec![operation.clone()];
        let run = run_on(&roots, &*env.clock(), plan, RunOptions::default());
        assert!(run.succeeded(), "{:?}", run.outcome);
        calls_of(&watch)
    });
    let [few, many] = calls;
    assert!(many > few);
    (many - few).div_ceil(20)
}

#[test]
fn copies_a_small_file_with_at_most_28_calls() {
    let calls = calls_per_file(&copy("/media/in", "/backup/out"));
    assert!(calls <= 28, "{calls}");
}

#[test]
fn deletes_a_small_file_with_at_most_8_calls() {
    let calls = calls_per_file(&delete("/media/in"));
    assert!(calls <= 8, "{calls}");
}

#[test]
fn replaces_a_temporary_file_that_a_killed_attempt_left_under_the_same_name() {
    let env = LocalEnv::new();
    fs::write(env.path("media", "/a.txt"), "new").unwrap();
    fs::write(env.path("backup", "/.fdash-partial-job-1-1"), "half of it").unwrap();
    let plan = vec![
        copy("/media/a.txt", "/backup/a.txt"),
        write("/backup/b.txt", "b"),
    ];
    let run = run_on(&*env.roots(), &*env.clock(), plan, RunOptions::default());
    assert!(run.succeeded(), "{:?}", run.outcome);
    assert_eq!(names_in(&*env.roots(), "/backup"), ["a.txt", "b.txt"]);
    let copied = fs::read_to_string(env.path("backup", "/a.txt")).unwrap();
    assert_eq!(copied, "new");
}

#[test]
fn deletes_nothing_behind_a_folder_that_became_a_link_after_it_was_listed() {
    // The listing says what to delete, but a folder is looked at again before it is entered.
    let env = Env::new(0);
    env.media
        .seed_file("/in/sub/a.txt", "a")
        .seed_file("/keep/precious.txt", "keep");
    let files = env.clone();
    let hooked = env.hooked(move |moment| {
        let listed = moment.call == Call::List && moment.when == When::After;
        if listed && moment.path.to_string() == "/media/in" && files.media.exists("/in/sub/a.txt") {
            files.remove("/media/in/sub/a.txt");
            files.remove("/media/in/sub");
            files.link("/media/in/sub", "/media/keep");
        }
        Ok(())
    });
    run_plan(&hooked, vec![delete("/media/in")], RunOptions::default());
    assert!(env.media.exists("/keep/precious.txt"));
    assert!(!env.media.exists("/in"));
}

/// For the first call: the file `/media/a.txt` is written again after the job looked at it and before
/// it read it.
fn write_again_once(env: &Env) -> impl Fn() + Send + Sync {
    let is_written = AtomicBool::new(false);
    let media = Arc::clone(&env.media);
    move || {
        if !is_written.swap(true, Ordering::Relaxed) {
            media.seed_file_at("/a.txt", "newer content", 50_000);
        }
    }
}

#[test]
fn gives_a_copy_the_time_of_the_file_it_read_and_knows_it_again_after_a_crash() {
    let env = Env::new(100_000);
    env.media.seed_file_at("/a.txt", "old", 10_000);
    env.backup.seed_file_at("/a.txt", "there", 1_000);
    let plan = vec![copy("/media/a.txt", "/backup/a.txt")];
    let write_again = write_again_once(&env);
    let policy = ConflictPolicy::Rename;
    let cut = run_plan(
        &env,
        plan.clone(),
        RunOptions {
            policy,
            on_intended: &|_| {
                write_again();
                true
            },
            on_ended: &|_| false,
            ..RunOptions::default()
        },
    );
    let copied = env.backup.read_text("/a (2).txt");
    assert_eq!(copied.as_deref(), Some("newer content"));
    let recorded = cut.recorded;
    let resumed = run_plan(
        &env,
        plan,
        RunOptions {
            policy,
            recorded: Some(recorded),
            ..RunOptions::default()
        },
    );
    assert!(resumed.succeeded(), "{:?}", resumed.outcome);
    assert!(!env.backup.exists("/a (3).txt"));
}

#[test]
fn keeps_the_source_of_a_move_that_was_written_again_before_it_was_read() {
    let env = Env::new(100_000);
    env.media.seed_file_at("/a.txt", "old", 10_000);
    let write_again = write_again_once(&env);
    let run = run_plan(
        &env,
        vec![mv("/media/a.txt", "/backup/a.txt")],
        RunOptions {
            on_intended: &|_| {
                write_again();
                true
            },
            ..RunOptions::default()
        },
    );
    assert_ne!(run.failure(), None::<DomainErrorCode>);
    assert_eq!(run.failure_reason().as_deref(), Some("sourceChanged"));
    let kept = env.media.read_text("/a.txt");
    assert_eq!(kept.as_deref(), Some("newer content"));
}
