//! Counterpart of `packages/job-runtime/src/executor/target-names.test.ts`: names the target root cannot
//! store (G45).

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use fdash_application::testing::{FakeClock, InMemoryRootRegistry, InMemoryVfs, test_path};
use fdash_application::{InvalidNameQuestion, Question};
use fdash_domain::{
    ConflictResolution, DomainErrorCode, JobStepStatus, NameCharset, NameProblem, NameRules,
    Operation,
};
use fdash_job_runtime::executor::{ConflictAnswer, ExecutionStatus};

use crate::support::{PlanRun, RunOptions, copy, for_all, mkdir, mv, name, names_in, once, run_on};

const SMB: NameRules = NameRules {
    charset: NameCharset::Windows,
    requires_utf8: true,
    max_length: 255,
};

const POSIX: NameRules = NameRules {
    charset: NameCharset::Posix,
    requires_utf8: false,
    max_length: 255,
};

/// A Linux root with names an SMB share refuses, and a target root with `rules`.
struct Shares {
    clock: Arc<FakeClock>,
    media: Arc<InMemoryVfs>,
    roots: InMemoryRootRegistry,
}

fn setup(rules: NameRules) -> Shares {
    let clock = Arc::new(FakeClock::new(1_000));
    let media = Arc::new(InMemoryVfs::new(&test_path("/media"), clock.clone()));
    media
        .seed_file_at("/docs/ok.txt", "ok", 500)
        .seed_file_at("/docs/what?.txt", "q", 500)
        .seed_file_at("/docs/bad%3Adir/inner.txt", "in", 500)
        .seed_file_at("/docs/CON", "con", 500);
    let share = InMemoryVfs::new(&test_path("/share"), clock.clone())
        .with_capabilities(|share| share.name_rules = Some(rules));
    Shares {
        roots: InMemoryRootRegistry::new([Arc::clone(&media), Arc::new(share)]),
        clock,
        media,
    }
}

impl Shares {
    fn run(&self, plan: Vec<Operation>, answers: Vec<ConflictAnswer>) -> PlanRun {
        let options = RunOptions {
            answers,
            ..RunOptions::default()
        };
        run_on(&self.roots, &*self.clock, plan, options)
    }
}

fn about(source: &str, target: &str, problem: NameProblem, suggested_name: &str) -> Question {
    Question::InvalidName(InvalidNameQuestion {
        source: test_path(source),
        target: test_path(target),
        problem,
        suggested_name: name(suggested_name),
    })
}

#[test]
fn asks_about_each_one_before_any_byte_is_written_and_applies_the_answers() {
    let env = setup(SMB);
    let written = AtomicUsize::new(0);
    let written_at_question = Mutex::new(Vec::new());
    let options = RunOptions {
        answers: vec![
            once(ConflictResolution::Rename),
            once(ConflictResolution::Skip),
            once(ConflictResolution::Rename),
        ],
        on_ended: &|step| {
            let is_done = step.status == JobStepStatus::Done;
            written.fetch_add(usize::from(is_done), Ordering::Relaxed);
            true
        },
        on_asked: &|| {
            let written = written.load(Ordering::Relaxed);
            written_at_question.lock().unwrap().push(written);
        },
        ..RunOptions::default()
    };
    let plan = vec![copy("/media/docs", "/share/docs")];
    let run = run_on(&env.roots, &*env.clock, plan, options);
    assert!(run.succeeded(), "{:?}", run.outcome);
    // In listing order: each item's name is asked about when the scan reaches it.
    let (character, reserved) = (NameProblem::ReservedCharacter, NameProblem::ReservedName);
    let expected = [
        about("/media/docs/CON", "/share/docs/CON", reserved, "_CON"),
        about(
            "/media/docs/bad%3Adir",
            "/share/docs/bad%3Adir",
            character,
            "bad_dir",
        ),
        about(
            "/media/docs/what?.txt",
            "/share/docs/what?.txt",
            character,
            "what_.txt",
        ),
    ];
    assert_eq!(run.questions, expected);
    assert_eq!(written_at_question.into_inner().unwrap(), [0, 0, 0]);
    let names = names_in(&env.roots, "/share/docs");
    assert_eq!(names, ["_CON", "ok.txt", "what_.txt"]);
    // Names are kept as they are on the source and in the step refs; the skipped folder is a step.
    assert!(
        run.ended()
            .contains(&("0:bad%3Adir", JobStepStatus::Skipped))
    );
    let done = run
        .steps
        .iter()
        .filter(|step| step.status == JobStepStatus::Done);
    let targets: Vec<_> = done.filter_map(|step| step.target.clone()).collect();
    for target in [
        "/share/docs/_CON",
        "/share/docs/what_.txt",
        "/share/docs/ok.txt",
    ] {
        assert!(targets.contains(&test_path(target)), "{target}");
    }
}

#[test]
fn answers_all_remaining_names_at_once_with_apply_to_all() {
    let env = setup(SMB);
    let plan = vec![copy("/media/docs", "/share/docs")];
    let run = env.run(plan, vec![for_all(ConflictResolution::Rename)]);
    assert!(run.succeeded(), "{:?}", run.outcome);
    assert_eq!(run.questions.len(), 1);
    let names = names_in(&env.roots, "/share/docs");
    assert_eq!(names, ["_CON", "bad_dir", "ok.txt", "what_.txt"]);
    let inner = names_in(&env.roots, "/share/docs/bad_dir");
    assert_eq!(inner, ["inner.txt"]);
}

#[test]
fn cancels_the_job_without_writing_anything_when_the_question_is_not_answered() {
    let env = setup(SMB);
    let run = env.run(vec![copy("/media/docs", "/share/docs")], Vec::new());
    assert_eq!(run.outcome.status, ExecutionStatus::Cancelled);
    assert_eq!(names_in(&env.roots, "/share"), Vec::<String>::new());
}

#[test]
fn asks_about_the_target_of_a_move_across_devices_and_keeps_a_skipped_source() {
    let env = setup(SMB);
    let plan = vec![mv("/media/docs/what?.txt", "/share/what?.txt")];
    let run = env.run(plan, vec![once(ConflictResolution::Skip)]);
    assert!(run.succeeded(), "{:?}", run.outcome);
    assert_eq!(names_in(&env.roots, "/share"), Vec::<String>::new());
    assert!(env.media.exists("/docs/what?.txt"));
}

#[test]
fn finds_names_that_are_not_utf8_on_a_root_that_requires_it() {
    let env = setup(SMB);
    env.media.seed_file_at("/raw/a%FF", "x", 500);
    let plan = vec![copy("/media/raw", "/share/raw")];
    let run = env.run(plan, vec![once(ConflictResolution::Rename)]);
    let problem = NameProblem::NotUtf8;
    let expected = [about("/media/raw/a%FF", "/share/raw/a%FF", problem, "a_")];
    assert_eq!(run.questions, expected);
    assert_eq!(names_in(&env.roots, "/share/raw"), ["a_"]);
}

#[test]
fn asks_about_no_name_on_a_posix_root() {
    let env = setup(POSIX);
    env.media.seed_file_at("/docs/a%FF", "x", 500);
    let run = env.run(vec![copy("/media/docs", "/share/docs")], Vec::new());
    assert_eq!(run.questions, []);
    assert!(run.succeeded(), "{:?}", run.outcome);
}

#[test]
fn fails_a_name_the_plan_gives_itself_before_writing() {
    let env = setup(SMB);
    let plan = vec![
        copy("/media/docs/ok.txt", "/share/ok.txt"),
        mkdir("/share/a|b"),
    ];
    let run = env.run(plan, Vec::new());
    assert_eq!(run.failure(), Some(DomainErrorCode::InvalidName));
    assert_eq!(names_in(&env.roots, "/share"), Vec::<String>::new());
}
