//! Any edit, cut off anywhere and continued: the file is the old one or the new one, never a third.

use std::sync::Arc;
use std::sync::atomic::AtomicBool;

use fdash_application::testing::test_path;
use fdash_domain::{
    ConflictPolicy, EditPiece, ExpectedFile, FileContent, FileEdit, FilePart, JobResult,
};
use fdash_job_runtime::executor::ExecutionStatus;
use proptest::collection::vec;
use proptest::prelude::*;

use crate::support::{Env, HookedRoots, IntoOperation as _, KillableJob, Retry, kills_of, part_of};

const FILE: &str = "/media/file";
const COVER: &str = "a\0b";
const TIME: i64 = 500;

/// What is put between two bytes of the old file.
#[derive(Debug, Clone)]
enum Added {
    New(String),
    Zeros(usize),
    Cover(usize, usize),
}

#[derive(Debug, Clone)]
struct Change {
    old: String,
    new: String,
    edit: FileEdit,
}

fn added() -> impl Strategy<Value = Option<Added>> {
    // The same few bytes everywhere, so that the new file often looks like the old one.
    let some = prop_oneof![
        "[\0ab]{1,3}".prop_map(Added::New),
        (1..=3_usize).prop_map(Added::Zeros),
        (0..=1_usize, 1..=2_usize).prop_map(|(from, length)| Added::Cover(from, length)),
    ];
    prop_oneof![4 => Just(None), 1 => some.prop_map(Some)]
}

/// Each byte of the old file with whether it stays and what comes before it.
fn any_change() -> impl Strategy<Value = Change> {
    let byte = prop::sample::select(vec!['\0', 'a', 'b']);
    let bytes = vec((byte, prop::bool::weighted(0.7), added()), 1..=14);
    let change = (bytes, added(), any::<bool>());
    change.prop_filter_map(
        "an edit that changes nothing",
        |(bytes, last, keep_time)| {
            let old: String = bytes.iter().map(|(byte, ..)| byte).collect();
            let (mut pieces, mut parts): (Vec<EditPiece>, Vec<FilePart>) = Default::default();
            let (mut new, mut content) = (String::new(), String::new());
            let mut add = |added: Option<Added>, pieces: &mut Vec<EditPiece>, new: &mut String| {
                let (piece, text) = match added {
                    None => return,
                    Some(Added::New(text)) => {
                        content += &text;
                        let length = text.len() as u64;
                        (EditPiece::New { length }, text)
                    }
                    Some(Added::Zeros(length)) => {
                        let text = "\0".repeat(length);
                        let length = length as u64;
                        (EditPiece::Zeros { length }, text)
                    }
                    Some(Added::Cover(from, length)) => {
                        let text: String = COVER.chars().skip(from).take(length).collect();
                        let path = test_path("/backup/cover");
                        let part = part_of(from as u64, &text);
                        (EditPiece::File { path, part }, text)
                    }
                };
                pieces.push(piece);
                *new += &text;
            };
            for (at, (byte, stays, before)) in bytes.into_iter().enumerate() {
                add(before, &mut pieces, &mut new);
                let at = at as u64;
                if !stays {
                    parts.push(part_of(at, &byte.to_string()));
                    continue;
                }
                new.push(byte);
                match pieces.last_mut() {
                    Some(EditPiece::Old { offset, length }) if *offset + *length == at => {
                        *length += 1;
                    }
                    _ => pieces.push(EditPiece::Old {
                        offset: at,
                        length: 1,
                    }),
                }
            }
            add(last, &mut pieces, &mut new);
            let changes_something = !parts.is_empty() || new.len() != old.len();
            changes_something.then(|| {
                let expected = ExpectedFile {
                    size: old.len() as u64,
                    mtime_ms: TIME,
                    parts,
                };
                let content = FileContent::new(content.into_bytes());
                let path = test_path(FILE);
                let edit = FileEdit::new(path, expected, pieces, content, Vec::new(), keep_time);
                Change { old, new, edit }
            })
        },
    )
}

/// A disk that numbers its files, or one that does not (some network shares).
fn place(change: &Change, has_numbers: bool) -> Env {
    let env = Env::new(TIME);
    env.media.seed_file_at("/file", change.old.clone(), TIME);
    env.backup.seed_file_at("/cover", COVER, TIME);
    if has_numbers {
        return env;
    }
    let roots = HookedRoots::new(Arc::clone(&env.roots), |_| Ok(()));
    let nowhere = Arc::new(AtomicBool::new(true));
    env.over(roots.hiding_devices(&nowhere).with_entries(|entry| {
        (entry.identity, entry.born) = (None, None);
        entry.born_uncertain = false;
    }))
}

fn job(env: &Env, change: &Change) -> KillableJob {
    let plan = vec![change.edit.clone().into_operation()];
    KillableJob::new(env, plan, ConflictPolicy::Ask, None)
}

fn text(env: &Env) -> String {
    env.media.read_text("/file").unwrap()
}

/// Kills the job around each of its changes, once and once more, and goes on with `next`.
fn check(change: &Change, has_numbers: bool, next: impl Fn(&mut KillableJob) -> bool) {
    let env = place(change, has_numbers);
    let mut whole = job(&env, change);
    let outcome = whole.run(None).unwrap();
    assert_eq!(outcome.status, ExecutionStatus::Succeeded);
    assert_eq!(outcome.result, JobResult::default());
    assert_eq!(text(&env), change.new);
    let changes = whole.changes();
    for first in kills_of(changes) {
        for second in kills_of(changes).map(Some).chain([None]) {
            let env = place(change, has_numbers);
            let mut job = job(&env, change);
            assert!(job.run(Some(first)).is_none());
            for kill in second.map(Some).into_iter().chain([None]) {
                let now = text(&env);
                assert!(now == change.old || now == change.new, "{first:?}: {now:?}");
                if !next(&mut job) {
                    break;
                }
                if let Some(outcome) = job.run(kill) {
                    assert_eq!(outcome.status, ExecutionStatus::Succeeded);
                    assert_eq!(
                        outcome.result,
                        JobResult::default(),
                        "{first:?}, {second:?}"
                    );
                    break;
                }
            }
            assert_eq!(text(&env), change.new, "{first:?}, {second:?}");
        }
    }
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 48, failure_persistence: None, ..ProptestConfig::default() })]

    #[test]
    fn a_resumed_edit_gives_the_old_or_the_new_file(change in any_change(), has_numbers: bool) {
        check(&change, has_numbers, |_| true);
    }

    #[test]
    fn a_retried_edit_gives_the_old_or_the_new_file(change in any_change(), has_numbers: bool) {
        check(&change, has_numbers, |job| job.retry() == Retry::Started);
    }
}
