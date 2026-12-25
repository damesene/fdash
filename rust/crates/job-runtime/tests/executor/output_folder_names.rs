//! No counterpart: the Node core fails such a folder (ADR-0040). Folders a plugin operation makes whose
//! names the target root cannot store (G45), or that meet a file.

use fdash_application::ports::BytesReader;
use fdash_application::testing::test_path;
use fdash_application::{InvalidNameQuestion, Question};
use fdash_domain::{
    ConflictPolicy, ConflictResolution, DomainError, DomainErrorCode, EntryName, JobStepStatus,
    NameCharset, NameProblem, NameRules, Operation, OutputKind, PluginOperation, VfsPath,
};
use fdash_job_runtime::executor::{ConflictAnswer, OperationIo, PluginOperationRunner};
use fdash_json::Json;

use crate::support::{Env, PlanRun, RunOptions, delete, for_all, name, names_in, once, run_on};
#[cfg(windows)]
use crate::support::{LocalEnv, Place as _};

const SMB: NameRules = NameRules {
    charset: NameCharset::Windows,
    requires_utf8: true,
    max_length: 255,
};

/// Unpacks an archive with these files, each folder before what is in it, like the ZIP plugin.
#[derive(Debug)]
struct Archive {
    files: &'static [&'static str],
    /// Breaks off before this file, once its folders are made.
    breaks_at: Option<&'static str>,
}

const SEASONS: Archive = Archive {
    files: &[
        "Season 1: Pilot/a.txt",
        "Season 1: Pilot/more?/b.txt",
        "Season 1: Pilot/more?/c.txt",
        "z.txt",
    ],
    breaks_at: None,
};

impl PluginOperationRunner for Archive {
    fn output_kind(&self, _: &str, _: &str) -> Option<OutputKind> {
        Some(OutputKind::Directory)
    }

    fn run(&self, operation: &PluginOperation, io: &dyn OperationIo) -> Result<(), DomainError> {
        for file in self.files {
            let breaks = self.breaks_at == Some(file);
            let mut path = operation
                .declared_outputs
                .first()
                .expect("an output")
                .clone();
            let (folders, file) = file.rsplit_once('/').unwrap_or(("", file));
            for folder in folders.split('/').filter(|folder| !folder.is_empty()) {
                path = path.child(&EntryName::parse(folder)?);
                io.mkdir(&path)?;
            }
            if breaks {
                return Err(DomainError::new(DomainErrorCode::PluginError, "Broke off"));
            }
            if let Some(sink) = io.begin(&path.child(&EntryName::parse(file)?), Some(7_000))? {
                sink.write(&mut BytesReader::new("text"))?;
            }
        }
        Ok(())
    }
}

fn setup() -> Env {
    let env = Env::with(
        1_000,
        |media| media.with_capabilities(|media| media.name_rules = Some(SMB)),
        |backup| backup,
    );
    env.media.seed_file("/in.zip", "zip bytes");
    env
}

fn unpack(output: &str) -> Operation {
    Operation::Plugin(PluginOperation {
        plugin_id: "zip".into(),
        operation_id: "unpack".into(),
        input: Json::Null,
        inputs: vec![test_path("/media/in.zip")],
        declared_outputs: vec![test_path(output)],
    })
}

fn options(archive: &Archive, answers: Vec<ConflictAnswer>) -> RunOptions<'_> {
    RunOptions {
        policy: ConflictPolicy::Overwrite,
        plugins: Some(archive),
        answers,
        ..RunOptions::default()
    }
}

fn run(env: &Env, options: RunOptions<'_>) -> PlanRun {
    let plan = vec![unpack("/media/new"), delete("/media/in.zip")];
    run_on(&*env.roots, &*env.clock, plan, options)
}

fn about(source: &VfsPath, target: &VfsPath, problem: NameProblem, suggested: &str) -> Question {
    Question::InvalidName(InvalidNameQuestion {
        source: source.clone(),
        target: target.clone(),
        problem,
        suggested_name: name(suggested),
    })
}

/// The path of names below `/media/new` as they are.
fn below(names: &[&str]) -> VfsPath {
    let names = names.iter().map(|part| name(part));
    names.fold(test_path("/media/new"), |path, name| path.child(&name))
}

fn names(env: &Env, path: &VfsPath) -> Vec<String> {
    names_in(&*env.roots, &path.to_string())
}

#[test]
fn a_folder_is_asked_about_once_and_what_is_below_goes_into_the_renamed_one() {
    let env = setup();
    let rename = || once(ConflictResolution::Rename);
    let run = run(&env, options(&SEASONS, vec![rename(), rename()]));
    assert!(run.succeeded(), "{:?}", run.outcome);
    let problem = NameProblem::ReservedCharacter;
    let (season, more) = (below(&["Season 1: Pilot"]), ["Season 1: Pilot", "more?"]);
    let renamed = below(&["Season 1_ Pilot", "more?"]);
    let expected = [
        about(&season, &season, problem, "Season 1_ Pilot"),
        about(&below(&more), &renamed, problem, "more_"),
    ];
    assert_eq!(run.questions, expected);
    assert_eq!(names(&env, &below(&[])), ["Season 1_ Pilot", "z.txt"]);
    let season = below(&["Season 1_ Pilot"]);
    assert_eq!(names(&env, &season), ["a.txt", "more_"]);
    assert_eq!(
        names(&env, &season.child(&name("more_"))),
        ["b.txt", "c.txt"]
    );
    assert!(!env.media.exists("/in.zip"));
}

#[test]
fn nothing_below_a_skipped_folder_is_written_or_asked_about() {
    let env = setup();
    let skip = vec![once(ConflictResolution::Skip)];
    let run = run(&env, options(&SEASONS, skip));
    assert!(run.succeeded(), "{:?}", run.outcome);
    // The folder, and the delete of the archive, which has the only copy of it.
    assert_eq!((run.questions.len(), run.skipped()), (1, 2));
    assert_eq!(names(&env, &below(&[])), ["z.txt"]);
    let ended = run.ended().into_iter();
    let skipped = ended.filter(|(_, status)| *status == JobStepStatus::Skipped);
    assert_eq!(skipped.count(), 2);
    assert!(env.media.exists("/in.zip"));
}

#[test]
fn one_answer_for_all_covers_folders_and_files() {
    let env = setup();
    let archive = Archive {
        files: &["aux/a?.txt", "Notes./b.txt"],
        breaks_at: None,
    };
    let all = vec![for_all(ConflictResolution::Rename)];
    let run = run(&env, options(&archive, all));
    assert!(run.succeeded(), "{:?}", run.outcome);
    assert_eq!(run.questions.len(), 1);
    assert_eq!(names(&env, &below(&[])), ["Notes_", "_aux"]);
    assert_eq!(names(&env, &below(&["_aux"])), ["a_.txt"]);
}

#[test]
fn a_continued_job_keeps_the_answers_about_folders() {
    let renamed: &[&str] = &["Season 1_ Pilot", "z.txt"];
    for (resolution, left, archive_stays) in [
        (ConflictResolution::Rename, renamed, false),
        (ConflictResolution::Skip, &["z.txt"], true),
    ] {
        // Before any file was written, and after some.
        for breaks_at in ["Season 1: Pilot/a.txt", "Season 1: Pilot/more?/c.txt"] {
            let env = setup();
            let archive = Archive {
                breaks_at: Some(breaks_at),
                ..SEASONS
            };
            let first = run(&env, options(&archive, vec![for_all(resolution)]));
            assert_eq!(first.failure(), Some(DomainErrorCode::PluginError));
            // Only a name that was not reached yet is asked about.
            let later = usize::from(left == renamed && breaks_at.ends_with("a.txt"));
            let options = RunOptions {
                recorded: Some(first.recorded),
                ..options(&SEASONS, vec![once(resolution); later])
            };
            let second = run(&env, options);
            assert!(second.succeeded(), "{:?}", second.outcome);
            assert_eq!(second.questions.len(), later, "{breaks_at} {resolution:?}");
            assert_eq!(names(&env, &below(&[])), left);
            assert_eq!(env.media.exists("/in.zip"), archive_stays);
        }
    }
}

#[test]
fn a_folder_that_meets_a_file_follows_the_conflict_policy() {
    let archive = Archive {
        files: &["a?/x.txt"],
        breaks_at: None,
    };
    for (policy, left, failure) in [
        (ConflictPolicy::Skip, vec!["a_"], None),
        (ConflictPolicy::Rename, vec!["a_", "a_ (2)"], None),
        // A folder never replaces a file.
        (
            ConflictPolicy::Overwrite,
            vec!["a_"],
            Some(DomainErrorCode::AlreadyExists),
        ),
    ] {
        let env = setup();
        env.media.seed_file("/new/a_", "MY NOTES");
        let options = RunOptions {
            policy,
            ..options(&archive, vec![once(ConflictResolution::Rename)])
        };
        let run = run(&env, options);
        assert_eq!(run.failure(), failure, "{policy:?}");
        assert_eq!(names(&env, &below(&[])), left, "{policy:?}");
        let text = env.media.read_text("/new/a_");
        assert_eq!(text.as_deref(), Some("MY NOTES"), "{policy:?}");
        let is_unpacked = policy == ConflictPolicy::Rename;
        assert_eq!(env.media.exists("/in.zip"), !is_unpacked, "{policy:?}");
        if is_unpacked {
            assert_eq!(names(&env, &below(&["a_ (2)"])), ["x.txt"]);
        }
    }
}

/// The names as Windows itself refuses or changes them, on a real disk.
#[cfg(windows)]
#[test]
fn folders_of_other_systems_are_unpacked_on_windows() {
    let env = LocalEnv::new();
    env.put("media", "in.zip", "zip bytes", 5_000);
    let archive = Archive {
        files: &["Season 1: Pilot/a.txt", "aux/b.txt", "Notes./c.txt"],
        breaks_at: None,
    };
    let all = vec![for_all(ConflictResolution::Rename)];
    let plan = vec![unpack("/media/new")];
    let roots = env.roots();
    let run = run_on(&*roots, &*env.clock(), plan, options(&archive, all));
    assert!(run.succeeded(), "{:?}", run.outcome);
    let folders = names_in(&*roots, "/media/new");
    assert_eq!(folders, ["Notes_", "Season 1_ Pilot", "_aux"]);
    assert_eq!(names_in(&*roots, "/media/new/_aux"), ["b.txt"]);
}
