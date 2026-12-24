//! Counterpart of `packages/job-runtime/src/executor/step-order.test.ts`. What a move and a copy do in
//! which order, so that nothing is lost when a step fails.

use std::sync::Arc;
use std::sync::atomic::Ordering;

use fdash_application::ports::CancelSource;
use fdash_domain::{ConflictPolicy, DomainError, DomainErrorCode};
use fdash_job_runtime::executor::ExecutionStatus;

use crate::support::{
    Call, Env, HookedRoots, Moment, RunOptions, When, copy, mv, names_in, rename, run_plan,
};

fn setup_with(target_case_sensitive: bool) -> Env {
    let env = Env::with(
        1_000,
        |vfs| vfs,
        |vfs| vfs.with_capabilities(|backup| backup.case_sensitive = target_case_sensitive),
    );
    env.media
        .seed_file_at("/a.txt", "aaaa", 500)
        .seed_file_at("/b.txt", "bb", 500)
        .seed_dir("/in");
    env
}

fn setup() -> Env {
    setup_with(true)
}

fn is(moment: Moment<'_>, call: Call, when: When) -> bool {
    moment.call == call && moment.when == when
}

fn failed_disk() -> Result<(), DomainError> {
    Err(DomainError::new(
        DomainErrorCode::IoError,
        "The disk failed",
    ))
}

#[test]
fn records_steps_before_anything_changes() {
    let env = setup();
    let on_intended = |steps: &[fdash_domain::IntendedStep]| {
        let targets = steps.iter().map(|step| step.target.to_string());
        assert_eq!(targets.collect::<Vec<_>>(), ["/backup/a.txt"]);
        assert!(!env.backup.exists("/a.txt"));
        true
    };
    let options = RunOptions {
        on_intended: &on_intended,
        ..RunOptions::default()
    };
    let run = run_plan(&env, vec![copy("/media/a.txt", "/backup/a.txt")], options);
    assert_eq!(run.intended.len(), 1);
}

#[test]
fn keeps_every_source_when_the_copies_cannot_be_synced_to_disk() {
    let env = setup();
    let hooked = env.hooked(|moment| {
        if is(moment, Call::Sync, When::Before) {
            failed_disk()
        } else {
            Ok(())
        }
    });
    let plan = vec![
        mv("/media/a.txt", "/backup/a.txt"),
        mv("/media/b.txt", "/backup/b.txt"),
    ];
    let run = run_plan(&hooked, plan, RunOptions::default());
    assert_eq!(run.failure(), Some(DomainErrorCode::IoError));
    assert_eq!(env.media.read_text("/a.txt").as_deref(), Some("aaaa"));
    assert_eq!(env.media.read_text("/b.txt").as_deref(), Some("bb"));
}

/// The user cancels when the copies are being synced.
fn cancelled_at_sync(env: &Env) -> (HookedRoots, CancelSource) {
    let cancel = CancelSource::new();
    let source = cancel.clone();
    let hook = move |moment: Moment<'_>| {
        if is(moment, Call::Sync, When::Before) {
            source.cancel();
        }
        Ok(())
    };
    (HookedRoots::new(Arc::clone(&env.roots), hook), cancel)
}

#[test]
fn finishes_the_files_it_copied_when_the_job_is_cancelled_checksums_included() {
    let env = setup();
    let (roots, cancel) = cancelled_at_sync(&env);
    let options = RunOptions {
        verify_checksum: true,
        cancel,
        ..RunOptions::default()
    };
    let plan = vec![
        mv("/media/a.txt", "/backup/a.txt"),
        mv("/media/b.txt", "/backup/b.txt"),
    ];
    let run = run_plan(&env.over(roots), plan, options);
    // Nothing was left to do.
    assert!(run.succeeded(), "{run:?}");
    for (name, text) in [("/a.txt", "aaaa"), ("/b.txt", "bb")] {
        assert_eq!(env.backup.read_text(name).as_deref(), Some(text));
        assert!(!env.media.exists(name));
    }
}

#[test]
fn does_not_wait_for_the_checksum_of_a_large_file_when_the_job_is_cancelled() {
    const LARGE: usize = 8 * 1024 * 1024 + 1;
    let env = setup();
    env.media.seed_file_at("/large", vec![0; LARGE], 500);
    let (roots, cancel) = cancelled_at_sync(&env);
    let bytes_read = Arc::clone(&roots.bytes_read);
    let options = RunOptions {
        verify_checksum: true,
        cancel,
        ..RunOptions::default()
    };
    let plan = vec![mv("/media/large", "/backup/large")];
    let run = run_plan(&env.over(roots), plan, options);
    assert_eq!(run.outcome.status, ExecutionStatus::Cancelled);
    // The copy itself read it once.
    let read_after = bytes_read.load(Ordering::Relaxed) - LARGE as u64;
    assert!(read_after < 1024 * 1024, "{read_after}");
    // Not verified, so both stay.
    assert!(env.media.exists("/large") && env.backup.exists("/large"));
}

#[test]
fn keeps_a_source_that_changed_while_it_was_moved() {
    let env = setup();
    let media = Arc::clone(&env.media);
    let hooked = env.hooked(move |moment| {
        if is(moment, Call::Sync, When::Before) {
            media.seed_file_at("/a.txt", "written meanwhile", 900);
        }
        Ok(())
    });
    let plan = vec![mv("/media/a.txt", "/backup/a.txt")];
    let run = run_plan(&hooked, plan, RunOptions::default());
    assert_eq!(run.failure(), Some(DomainErrorCode::IoError));
    assert_eq!(run.failure_reason().as_deref(), Some("sourceChanged"));
    let left = env.media.read_text("/a.txt");
    assert_eq!(left.as_deref(), Some("written meanwhile"));
}

#[test]
fn finishes_the_files_before_a_failing_one() {
    let env = setup();
    let plan = vec![
        mv("/media/a.txt", "/backup/a.txt"),
        mv("/media/missing.txt", "/backup/missing.txt"),
        mv("/media/b.txt", "/backup/b.txt"),
    ];
    let run = run_plan(&env, plan, RunOptions::default());
    assert_eq!(run.failure(), Some(DomainErrorCode::NotFound));
    assert_eq!(env.backup.read_text("/a.txt").as_deref(), Some("aaaa"));
    assert!(!env.media.exists("/a.txt"));
    assert_eq!(env.media.read_text("/b.txt").as_deref(), Some("bb"));
}

#[test]
fn lets_an_operation_see_the_result_of_the_one_before() {
    let env = setup();
    let plan = vec![
        mv("/media/a.txt", "/media/in/a.txt"),
        rename("/media/in/a.txt", "c.txt"),
        copy("/media/in/c.txt", "/backup/c.txt"),
        mv("/media/b.txt", "/media/a.txt"),
    ];
    let run = run_plan(&env, plan, RunOptions::default());
    assert!(run.succeeded(), "{run:?}");
    assert_eq!(env.media.read_text("/in/c.txt").as_deref(), Some("aaaa"));
    assert_eq!(env.backup.read_text("/c.txt").as_deref(), Some("aaaa"));
    assert_eq!(env.media.read_text("/a.txt").as_deref(), Some("bb"));
}

#[test]
fn numbers_files_that_meet_at_one_target_one_after_the_other() {
    let env = setup_with(false);
    env.media
        .seed_file_at("/in/A.txt", "other", 500)
        .seed_file_at("/in/x/a.txt", "third", 500);
    let options = RunOptions {
        policy: ConflictPolicy::Rename,
        ..RunOptions::default()
    };
    let plan = vec![
        copy("/media/a.txt", "/backup/a.txt"),
        copy("/media/in/A.txt", "/backup/A.txt"),
        copy("/media/in/x/a.txt", "/backup/a.txt"),
    ];
    let run = run_plan(&env, plan, options);
    assert!(run.succeeded(), "{run:?}");
    assert_eq!(env.backup.read_text("/a.txt").as_deref(), Some("aaaa"));
    assert_eq!(env.backup.read_text("/A (2).txt").as_deref(), Some("other"));
    assert_eq!(env.backup.read_text("/a (3).txt").as_deref(), Some("third"));
}

#[test]
fn keeps_the_old_target_when_the_link_replacing_it_cannot_be_put_in_place() {
    let env = setup();
    env.media.seed_file_at("/link", "old", 500);
    env.link("/media/in/link", "/media/a.txt");
    let hooked = env.hooked(|moment| {
        let is_last = moment.path.to_string() == "/media/link";
        if is_last && is(moment, Call::Rename, When::Before) {
            failed_disk()
        } else {
            Ok(())
        }
    });
    let options = RunOptions {
        policy: ConflictPolicy::Overwrite,
        ..RunOptions::default()
    };
    let run = run_plan(
        &hooked,
        vec![copy("/media/in/link", "/media/link")],
        options,
    );
    assert_eq!(run.failure(), Some(DomainErrorCode::IoError));
    assert_eq!(env.media.read_text("/link").as_deref(), Some("old"));
    let names = names_in(&*env.roots, "/media");
    assert!(
        !names.iter().any(|name| name.starts_with(".fdash-")),
        "{names:?}"
    );
}

#[test]
fn renames_and_moves_an_item_to_another_case_of_its_name() {
    for with_identities in [true, false] {
        let env = setup_with(false);
        env.backup
            .seed_file_at("/a.txt", "content", 500)
            .seed_file_at("/Dir/b.txt", "inside", 500);
        let roots = HookedRoots::new(Arc::clone(&env.roots), |_| Ok(()));
        let roots = roots.with_entries(move |entry| {
            if !with_identities {
                entry.identity = None;
            }
        });
        let plan = vec![
            rename("/backup/a.txt", "A.txt"),
            mv("/backup/A.txt", "/backup/A.TXT"),
            mv("/backup/Dir", "/backup/dir"),
        ];
        let run = run_plan(&env.over(roots), plan, RunOptions::default());
        assert!(run.succeeded(), "{run:?}");
        assert_eq!(run.questions, []);
        assert_eq!(names_in(&*env.roots, "/backup"), ["A.TXT", "dir"]);
        assert_eq!(env.backup.read_text("/A.TXT").as_deref(), Some("content"));
        assert_eq!(
            env.backup.read_text("/dir/b.txt").as_deref(),
            Some("inside")
        );
    }
}
