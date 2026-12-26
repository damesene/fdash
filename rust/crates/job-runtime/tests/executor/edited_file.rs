//! The edit of a file: every way in which the old one stays, and the new one when nothing is in the way.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use fdash_application::ports::{CancelSource, NotCarried};
use fdash_application::testing::test_path;
use fdash_domain::{
    ConflictPolicy, DomainError, DomainErrorCode, EditPiece, FileContent, FileEdit, JobStepStatus,
    Operation, RecordedOutcome,
};
use fdash_job_runtime::executor::ExecutionStatus;

use crate::support::{
    Call, Env, HookedRoots, IntoOperation, MOVED, PlanRun, RunOptions, TAGGED, When, copy, delete,
    edit, edit_of, names_in, padded_edits, part_of, run_plan, write,
};

const OLD: &str = "old tag, music";
const NEW: &str = "new, music";
const TIME: i64 = 500;

fn setup() -> Env {
    let env = Env::new(1_000);
    env.media.seed_file_at("/a.mp3", OLD, TIME);
    env.media.seed_file_at("/b.mp3", OLD, TIME);
    env
}

fn retag(path: &str) -> Operation {
    edit(path, OLD, TIME, "old tag".len(), "new")
}

fn run(env: &Env, plan: Vec<Operation>) -> PlanRun {
    run_plan(env, plan, RunOptions::default())
}

fn text(env: &Env, path: &str) -> String {
    env.media.read_text(path).unwrap()
}

/// The first file stays as `left`, with a warning that has `reason`; the second one is edited.
fn assert_left(env: &Env, run: &PlanRun, left: &str, reason: &str) {
    assert!(run.succeeded(), "{:?}", run.outcome);
    assert_eq!(text(env, "/a.mp3"), left);
    assert_eq!(text(env, "/b.mp3"), NEW);
    assert_eq!(run.skipped(), 1);
    assert_eq!(run.warnings.len(), 1, "{:?}", run.warnings);
    let warning = run.warnings.first().unwrap();
    assert!(warning.contains(reason), "{warning}");
    assert_eq!(names_in(&*env.roots, "/media"), ["a.mp3", "b.mp3"]);
}

#[test]
fn makes_the_new_file_from_every_kind_of_piece() {
    let env = setup();
    env.backup.seed_file_at("/cover", "xxPICTUREyy", TIME);
    let plain = edit_of("/media/a.mp3", OLD, TIME, 7, "new");
    let pieces = vec![
        EditPiece::New { length: 2 },
        EditPiece::File {
            path: test_path("/backup/cover"),
            part: part_of(2, "PICTURE"),
        },
        EditPiece::Zeros { length: 3 },
        EditPiece::New { length: 1 },
        EditPiece::Old {
            offset: 7,
            length: 7,
        },
    ];
    let content = FileContent::new(*b"T:.");
    let made = FileEdit::new(
        plain.path,
        plain.expected,
        pieces,
        content,
        Vec::new(),
        false,
    );
    let size = made.new_size();
    let run = run(&env, vec![made.into_operation()]);
    assert!(run.succeeded(), "{:?}", run.outcome);
    assert_eq!(text(&env, "/a.mp3"), "T:PICTURE\0\0\0., music");
    assert_eq!(env.stat("/media/a.mp3").mtime_ms, 1_000);
    assert_eq!(run.ended(), [("0:", JobStepStatus::Done)]);
    let last = run.progress.last().unwrap();
    assert_eq!((last.bytes_done, last.bytes_total), (size, Some(size)));
    assert_eq!(names_in(&*env.roots, "/media"), ["a.mp3", "b.mp3"]);
}

#[test]
fn keeps_the_time_only_when_told() {
    let env = setup();
    let mut kept = edit_of("/media/a.mp3", OLD, TIME, 7, "new");
    kept.keep_time = true;
    assert!(run(&env, vec![kept.into_operation(), retag("/media/b.mp3")]).succeeded());
    assert_eq!(env.stat("/media/a.mp3").mtime_ms, TIME);
    assert_eq!(env.stat("/media/b.mp3").mtime_ms, 1_000);
}

#[test]
fn leaves_a_file_that_is_not_the_expected_one() {
    let other_tag = "OLD tag, music";
    for (content, time) in [
        ("longer than it was", TIME),
        (OLD, TIME + 1),
        (other_tag, TIME),
    ] {
        let env = setup();
        env.media.seed_file_at("/a.mp3", content, time);
        let run = run(&env, vec![retag("/media/a.mp3"), retag("/media/b.mp3")]);
        assert_left(&env, &run, content, "not the file the plan was made for");
    }
}

#[test]
fn leaves_a_file_that_changes_before_the_new_one_takes_its_place() {
    for call in [Call::Write, Call::Rename] {
        let env = setup();
        let media = Arc::clone(&env.media);
        let hooked = env.hooked(move |moment| {
            let is_a = moment.path.to_string().contains("a.mp3") || call == Call::Write;
            if moment.call == call && moment.when == When::Before && is_a {
                let is_old = media.read_text("/a.mp3").as_deref() == Some(OLD);
                if is_old {
                    media.edit_file_at("/a.mp3", "by somebody else", 700);
                }
            }
            Ok(())
        });
        let run = run(&hooked, vec![retag("/media/a.mp3"), retag("/media/b.mp3")]);
        assert_left(&env, &run, "by somebody else", "was changed");
    }
}

#[test]
fn goes_on_after_a_file_that_is_held_or_forbidden() {
    let errors = [
        (DomainErrorCode::IoError, "EBUSY", "another program"),
        (DomainErrorCode::PermissionDenied, "", "does not allow it"),
        (DomainErrorCode::Unsupported, "", "special way"),
    ];
    for (code, reason, told) in errors {
        for call in [Call::Read, Call::Write, Call::Rename] {
            let env = setup();
            let hooked = env.hooked(move |moment| {
                let is_first = moment.path.to_string().ends_with("a.mp3")
                    || moment.path.to_string().ends_with("-1");
                if moment.call == call && moment.when == When::Before && is_first {
                    let error = DomainError::new(code, "Refused");
                    return Err(error.with_details([("reason", reason.into())]));
                }
                Ok(())
            });
            let run = run(&hooked, vec![retag("/media/a.mp3"), retag("/media/b.mp3")]);
            assert_left(&env, &run, OLD, told);
        }
    }
}

#[test]
fn a_disk_that_fails_ends_the_job_and_leaves_the_file() {
    for code in [DomainErrorCode::NoSpace, DomainErrorCode::IoError] {
        for call in [Call::Write, Call::Sync, Call::Rename] {
            let env = setup();
            let hooked = env.hooked(move |moment| {
                if moment.call == call && moment.when == When::Before {
                    return Err(DomainError::new(code, "The disk failed"));
                }
                Ok(())
            });
            let run = run(&hooked, vec![retag("/media/a.mp3"), retag("/media/b.mp3")]);
            assert_eq!(run.failure(), Some(code), "{call:?}");
            assert_eq!(text(&env, "/a.mp3"), OLD);
            assert_eq!(names_in(&*env.roots, "/media"), ["a.mp3", "b.mp3"]);
        }
    }
}

#[test]
fn asks_for_the_space_of_the_largest_new_file_and_not_of_all() {
    let plan = || vec![retag("/media/a.mp3"), retag("/media/b.mp3")];
    let used = 2 * OLD.len() as u64;
    for (spare, is_enough) in [(NEW.len() as u64, true), (NEW.len() as u64 - 1, false)] {
        let env = Env::with(1_000, |vfs| vfs.with_capacity(used + spare), |vfs| vfs);
        env.media.seed_file_at("/a.mp3", OLD, TIME);
        env.media.seed_file_at("/b.mp3", OLD, TIME);
        let run = run(&env, plan());
        let failure = (!is_enough).then_some(DomainErrorCode::NoSpace);
        assert_eq!(run.failure(), failure);
        assert_eq!(text(&env, "/a.mp3"), if is_enough { NEW } else { OLD });
    }
}

#[test]
fn a_cancelled_edit_leaves_the_file() {
    for call in [Call::Write, Call::Sync] {
        let env = setup();
        let cancel = CancelSource::new();
        let cancelled = cancel.clone();
        let hooked = env.hooked(move |moment| {
            if moment.call == call {
                cancelled.cancel();
            }
            Ok(())
        });
        let options = RunOptions {
            cancel,
            ..RunOptions::default()
        };
        let run = run_plan(&hooked, vec![retag("/media/a.mp3")], options);
        assert_eq!(run.outcome.status, ExecutionStatus::Cancelled);
        assert_eq!(text(&env, "/a.mp3"), OLD);
        assert_eq!(names_in(&*env.roots, "/media"), ["a.mp3", "b.mp3"]);
    }
}

#[test]
fn leaves_the_file_when_the_picture_is_another_one_or_gone() {
    for picture in [Some("OTHER"), Some("PIC"), None] {
        let env = setup();
        if let Some(picture) = picture {
            env.backup.seed_file_at("/cover", picture, TIME);
        }
        let plain = edit_of("/media/a.mp3", OLD, TIME, 7, "");
        let mut pieces = plain.pieces;
        pieces.push(EditPiece::File {
            path: test_path("/backup/cover"),
            part: part_of(0, "COVER"),
        });
        let content = FileContent::new(*b"");
        let made = FileEdit::new(
            plain.path,
            plain.expected,
            pieces,
            content,
            Vec::new(),
            false,
        );
        let run = run(&env, vec![made.into_operation(), retag("/media/b.mp3")]);
        assert_left(&env, &run, OLD, "a file it takes something from");
    }
}

#[test]
fn never_goes_through_a_link_and_needs_no_file_that_is_gone() {
    let env = setup();
    env.link("/media/link", "/media/a.mp3");
    let run = run(&env, vec![retag("/media/link"), retag("/media/gone")]);
    assert!(run.succeeded());
    assert_eq!(run.skipped(), 2);
    assert_eq!(text(&env, "/a.mp3"), OLD);
    assert_eq!(names_in(&*env.roots, "/media"), ["a.mp3", "b.mp3", "link"]);
}

#[test]
fn a_file_that_was_not_edited_is_not_deleted_later() {
    let env = setup();
    env.media.seed_file_at("/a.mp3", "changed", TIME);
    let run = run(&env, vec![retag("/media/a.mp3"), delete("/media/a.mp3")]);
    assert_eq!(run.skipped(), 2);
    assert_eq!(text(&env, "/a.mp3"), "changed");
}

/// A plan that puts a picture into a file and deletes the picture: it goes only if the file has it.
#[test]
fn a_picture_that_was_not_taken_stays() {
    for (song, is_taken) in [(OLD, true), ("changed", false)] {
        let env = setup();
        env.media.seed_file_at("/a.mp3", song, TIME);
        env.backup.seed_file_at("/cover", "COVER", TIME);
        let mut made = edit_of("/media/a.mp3", OLD, TIME, 7, "");
        made.pieces.push(EditPiece::File {
            path: test_path("/backup/cover"),
            part: part_of(0, "COVER"),
        });
        let made = FileEdit::new(
            made.path,
            made.expected,
            made.pieces,
            made.content,
            Vec::new(),
            false,
        );
        let run = run(&env, vec![made.into_operation(), delete("/backup/cover")]);
        let picture = env.backup.read_text("/cover");
        assert_eq!(picture.is_none(), is_taken, "{:?}", run.warnings);
        assert_eq!(run.skipped(), if is_taken { 0 } else { 2 });
    }
}

/// The worker ended after the file was replaced, and the report of that was lost.
fn run_twice(change: impl FnOnce(&Env)) -> (Env, PlanRun) {
    let env = setup();
    let lost = |_: &fdash_domain::JobStep| false;
    let options = RunOptions {
        on_ended: &lost,
        ..RunOptions::default()
    };
    let first = run_plan(&env, vec![retag("/media/a.mp3")], options);
    assert_eq!(text(&env, "/a.mp3"), NEW);
    change(&env);
    env.clock.advance(60_000);
    let options = RunOptions {
        recorded: Some(first.recorded),
        ..RunOptions::default()
    };
    let second = run_plan(&env, vec![retag("/media/a.mp3")], options);
    (env, second)
}

#[test]
fn a_resumed_job_knows_the_file_it_replaced() {
    let (env, run) = run_twice(|_| ());
    assert_eq!(run.ended(), [("0:", JobStepStatus::Done)]);
    assert_eq!((run.skipped(), run.warnings.len()), (0, 0));
    assert_eq!(text(&env, "/a.mp3"), NEW);
    assert_eq!(env.stat("/media/a.mp3").mtime_ms, 1_000);
}

/// A share that lets nobody say who may open a file: it was no obstacle to a written file before either.
#[test]
fn a_written_file_replaces_one_whose_permissions_cannot_be_taken_over() {
    for call in [Call::Write, Call::Sync] {
        let env = setup();
        let is_first = AtomicBool::new(true);
        let hooked = env.hooked(move |moment| {
            let is_met = moment.call == call && moment.when == When::Before;
            if is_met && is_first.swap(false, Ordering::Relaxed) {
                return Err(DomainError::new(
                    DomainErrorCode::PermissionDenied,
                    "Refused",
                ));
            }
            Ok(())
        });
        let options = RunOptions {
            policy: ConflictPolicy::Overwrite,
            ..RunOptions::default()
        };
        let run = run_plan(&hooked, vec![write("/media/a.mp3", NEW)], options);
        assert!(run.succeeded(), "{:?}", run.outcome);
        assert_eq!(text(&env, "/a.mp3"), NEW);
        assert_eq!(names_in(&*env.roots, "/media"), ["a.mp3", "b.mp3"]);
        assert_eq!(run.warnings.len(), 1, "{:?}", run.warnings);
        assert!(run.warnings.concat().contains("without the permissions"));
        let last = run.progress.last().unwrap();
        assert_eq!(Some(last.bytes_done), last.bytes_total);
    }
}

/// The new file is there, but the folder could not be written to the disk, so the job failed.
#[test]
fn a_failed_job_that_replaced_the_file_does_not_do_it_again() {
    let env = Env::new(1_000);
    env.media.seed_file_at("/tagged", TAGGED, TIME);
    let hooked = env.hooked(|moment| {
        if moment.call == Call::Rename && moment.when == When::After {
            let error = DomainError::new(DomainErrorCode::IoError, "Not confirmed");
            return Err(error.with_details([("reason", "notSynced".into())]));
        }
        Ok(())
    });
    let [grown, _] = padded_edits("/media/tagged", "/media/moved", TIME);
    let plan = || vec![grown.clone().into_operation()];
    let first = run(&hooked, plan());
    assert_eq!(first.failure(), Some(DomainErrorCode::IoError));
    let options = RunOptions {
        recorded: Some(first.recorded),
        ..RunOptions::default()
    };
    let second = run_plan(&env, plan(), options);
    assert_eq!(text(&env, "/tagged"), "TAG:newa\0\0\0\0\0\0\0music");
    assert_eq!((second.skipped(), second.warnings.len()), (0, 0));
}

/// A program changes the new file so that it has the size, the time and the checked parts of the old one.
#[test]
fn a_resumed_job_leaves_a_new_file_that_was_changed_to_look_expected() {
    let env = Env::new(1_000);
    env.media.seed_file_at("/tagged", TAGGED, TIME);
    env.media.seed_file_at("/moved", MOVED, TIME);
    let plan = || padded_edits("/media/tagged", "/media/moved", TIME).map(FileEdit::into_operation);
    let lost = |_: &fdash_domain::JobStep| false;
    let options = RunOptions {
        on_ended: &lost,
        ..RunOptions::default()
    };
    let first = run_plan(&env, plan().into(), options);
    let theirs = "TAG:mine\0\0\0\0\0\0\0music";
    env.media.edit_file_at("/tagged", theirs, TIME);
    let options = RunOptions {
        recorded: Some(first.recorded),
        ..RunOptions::default()
    };
    let second = run_plan(&env, plan().into(), options);
    assert_eq!(text(&env, "/tagged"), theirs);
    assert_eq!((second.skipped(), second.warnings.len()), (1, 1));
    let warning = second.warnings.first().unwrap();
    assert!(warning.contains("cannot be told"), "{warning}");
}

/// The record of an attempt is there, but nothing can be read from it: that attempt may have done the edit.
#[test]
fn a_resumed_job_leaves_a_file_with_an_unreadable_record() {
    let env = setup();
    let first = run(&env, vec![retag("/media/a.mp3")]);
    let mut recorded = first.recorded;
    for outcome in recorded.values_mut() {
        if let RecordedOutcome::Done { target, intent } = outcome {
            let mut intent = intent.clone().unwrap();
            intent.edit = None;
            let target = target.clone().unwrap();
            *outcome = RecordedOutcome::Started { target, intent };
        }
    }
    env.media.seed_file_at("/a.mp3", OLD, TIME);
    let options = RunOptions {
        recorded: Some(recorded),
        ..RunOptions::default()
    };
    let plan = vec![retag("/media/a.mp3"), retag("/media/b.mp3")];
    let run = run_plan(&env, plan, options);
    assert_left(&env, &run, OLD, "cannot be told");
}

#[test]
fn does_not_edit_what_it_cannot_record() {
    let env = setup();
    let options = RunOptions {
        records_steps: false,
        ..RunOptions::default()
    };
    let run = run_plan(&env, vec![retag("/media/a.mp3")], options);
    assert_eq!(run.failure(), Some(DomainErrorCode::IoError));
    assert_eq!(text(&env, "/a.mp3"), OLD);
    assert_eq!(names_in(&*env.roots, "/media"), ["a.mp3", "b.mp3"]);
}

/// The file was replaced, but nobody can look at it now: the warning must not say that it was not changed.
#[test]
fn a_resumed_job_does_not_say_that_a_file_it_cannot_open_was_not_changed() {
    let errors = [
        (DomainErrorCode::IoError, "EBUSY", "another program"),
        (DomainErrorCode::PermissionDenied, "", "does not allow it"),
        (DomainErrorCode::NotFound, "", "not there any more"),
    ];
    for (code, reason, told) in errors {
        let env = setup();
        let lost = |_: &fdash_domain::JobStep| false;
        let options = RunOptions {
            on_ended: &lost,
            ..RunOptions::default()
        };
        let first = run_plan(&env, vec![retag("/media/a.mp3")], options);
        let hooked = env.hooked(move |moment| {
            if moment.call == Call::Read && moment.when == When::Before {
                let error = DomainError::new(code, "Refused");
                return Err(error.with_details([("reason", reason.into())]));
            }
            Ok(())
        });
        let options = RunOptions {
            recorded: Some(first.recorded),
            ..RunOptions::default()
        };
        let run = run_plan(&hooked, vec![retag("/media/a.mp3")], options);
        assert!(run.succeeded(), "{:?}", run.outcome);
        assert_eq!(text(&env, "/a.mp3"), NEW);
        assert_eq!((run.skipped(), run.warnings.len()), (1, 1));
        let warning = run.warnings.concat();
        assert!(warning.contains("cannot be told"), "{warning}");
        assert!(warning.contains(told), "{warning}");
        assert!(!warning.contains("Not changed"), "{warning}");
    }
}

#[test]
fn a_resumed_job_leaves_what_the_user_made_of_the_file() {
    let same_size_and_time = "NEW, music";
    let (env, run) = run_twice(|env| env.media.edit_file_at("/a.mp3", same_size_and_time, 1_000));
    assert_eq!((run.skipped(), run.warnings.len()), (1, 1));
    assert_eq!(text(&env, "/a.mp3"), same_size_and_time);
}

#[test]
fn tells_once_what_the_new_files_have_not() {
    let env = setup();
    let roots = HookedRoots::new(Arc::clone(&env.roots), |_| Ok(()));
    let env = env.over(roots.losing(NotCarried::Owner));
    let run = run(&env, vec![retag("/media/a.mp3"), retag("/media/b.mp3")]);
    assert!(run.succeeded());
    assert_eq!(run.warnings.len(), 1);
    let warning = run.warnings.first().unwrap();
    assert!(
        warning.contains("the owner of the old one (and 1 more file)"),
        "{warning}"
    );
}

#[test]
fn a_copy_that_is_edited_later_is_not_missed_by_a_resumed_job() {
    let env = setup();
    let plan = || {
        vec![
            copy("/media/a.mp3", "/media/c.mp3"),
            retag("/media/c.mp3"),
            write("/media/d", "d"),
        ]
    };
    let stop = |step: &fdash_domain::JobStep| step.operation_index != 2;
    let options = RunOptions {
        on_ended: &stop,
        ..RunOptions::default()
    };
    let first = run_plan(&env, plan(), options);
    let options = RunOptions {
        recorded: Some(first.recorded),
        ..RunOptions::default()
    };
    let second = run_plan(&env, plan(), options);
    assert!(second.succeeded());
    assert_eq!((second.skipped(), second.warnings.len()), (0, 0));
    assert_eq!(text(&env, "/c.mp3"), NEW);
}
