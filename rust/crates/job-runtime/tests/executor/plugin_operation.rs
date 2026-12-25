//! Counterpart of `packages/job-runtime/src/executor/plugin-operation.test.ts`.

use std::sync::Arc;

use fdash_application::ports::{ByteReader, BytesReader};
use fdash_application::testing::test_path;
use fdash_domain::{
    ConflictPolicy, DomainError, DomainErrorCode, IntendedStep, JobStepStatus, Operation,
    OutputKind, PluginOperation, RecordedOutcome,
};
use fdash_job_runtime::executor::{
    InputTotals, Mounts, OperationIo, PluginOperationRunner, RecordedSteps,
};
use fdash_json::Json;

use crate::support::{Env, PlanRun, RunOptions, copy, delete, name, names_in, run_plan, succeeded};

/// Gives its text, then fails.
#[derive(Debug)]
struct BreaksOff(BytesReader);

impl ByteReader for BreaksOff {
    fn read(&mut self, buffer: &mut [u8]) -> Result<usize, DomainError> {
        let length = self.0.read(buffer)?;
        if length == 0 {
            let message = "The plugin broke off";
            return Err(DomainError::new(DomainErrorCode::PluginError, message));
        }
        Ok(length)
    }
}

/// A plugin whose `unpack` writes `a.txt` and `sub/b.txt` and whose `pack` writes its file output.
#[derive(Debug, Default)]
struct FakeRunner {
    fails_after_first: bool,
    writes_elsewhere: bool,
}

/// Writes one output; true when the conflict policy lets it.
fn put(
    io: &dyn OperationIo,
    path: &fdash_domain::VfsPath,
    mtime_ms: Option<i64>,
    data: &mut dyn ByteReader,
) -> Result<bool, DomainError> {
    match io.begin(path, mtime_ms)? {
        Some(sink) => sink.write(data).map(|()| true),
        None => Ok(false),
    }
}

impl PluginOperationRunner for FakeRunner {
    fn output_kind(&self, _: &str, operation_id: &str) -> Option<OutputKind> {
        match operation_id {
            "unpack" => Some(OutputKind::Directory),
            "pack" => Some(OutputKind::File),
            _ => None,
        }
    }

    fn run(&self, operation: &PluginOperation, io: &dyn OperationIo) -> Result<(), DomainError> {
        let output = operation.declared_outputs.first().expect("an output");
        if operation.operation_id == "pack" {
            io.input(operation.inputs.first().expect("an input"))?;
            put(io, output, Some(5_000), &mut BytesReader::new("packed"))?;
            return Ok(());
        }
        if self.writes_elsewhere {
            io.begin(&test_path("/media/elsewhere.txt"), None)?;
            return Ok(());
        }
        io.progress(InputTotals {
            items: Some(2),
            bytes: Some(4),
        });
        let sub = output.child(&name("sub"));
        io.mkdir(&sub)?;
        let first = output.child(&name("a.txt"));
        put(io, &first, Some(7_000), &mut BytesReader::new("aa"))?;
        let second = sub.child(&name("b.txt"));
        let text = BytesReader::new("bb");
        if self.fails_after_first {
            put(io, &second, None, &mut BreaksOff(text))?;
        } else {
            put(io, &second, None, &mut { text })?;
        }
        Ok(())
    }
}

fn setup() -> Env {
    let env = Env::new(1_000);
    env.media
        .seed_file("/in.zip", "zip bytes")
        .seed_file_at("/out/a.txt", "old", 500);
    env
}

fn run(
    env: &Env,
    operation: Operation,
    policy: ConflictPolicy,
    plugins: Option<&dyn PluginOperationRunner>,
) -> PlanRun {
    let options = RunOptions {
        policy,
        plugins,
        ..RunOptions::default()
    };
    run_plan(env, vec![operation], options)
}

fn operation(operation_id: &str, output: &str) -> Operation {
    Operation::Plugin(PluginOperation {
        plugin_id: "zip".into(),
        operation_id: operation_id.into(),
        input: Json::Null,
        inputs: vec![test_path("/media/in.zip")],
        declared_outputs: vec![test_path(output)],
    })
}

#[test]
fn writes_the_files_of_a_folder_through_partial_files_with_the_conflict_policy() {
    let env = setup();
    let unpack = operation("unpack", "/media/out");
    let runner = FakeRunner::default();
    let run = run(&env, unpack, ConflictPolicy::Overwrite, Some(&runner));
    assert!(run.succeeded(), "{:?}", run.outcome);
    assert_eq!(env.media.read_text("/out/a.txt").as_deref(), Some("aa"));
    assert_eq!(env.media.read_text("/out/sub/b.txt").as_deref(), Some("bb"));
    let expected = [
        "/media/out/.fdash-partial-job-1-2",
        "/media/out/sub/.fdash-partial-job-1-3",
    ];
    assert_eq!(run.partials, expected.map(test_path));
    let steps = run.steps.iter().map(|step| (step.status, step.bytes));
    let done = JobStepStatus::Done;
    assert_eq!(steps.collect::<Vec<_>>(), [(done, 2), (done, 2), (done, 0)]);
    assert_eq!(env.stat("/media/out/a.txt").mtime_ms, 7_000);
}

#[test]
fn skips_existing_files_with_the_skip_policy() {
    let env = setup();
    let unpack = operation("unpack", "/media/out");
    let runner = FakeRunner::default();
    let run = run(&env, unpack, ConflictPolicy::Skip, Some(&runner));
    assert!(run.succeeded(), "{:?}", run.outcome);
    assert_eq!(env.media.read_text("/out/a.txt").as_deref(), Some("old"));
    assert_eq!(run.steps[0].status, JobStepStatus::Skipped);
}

/// Whatever a plugin operation skips, the later delete leaves what it read: the archive may have the only
/// copy of a file, and one that was not written has none of the originals.
#[test]
fn keeps_what_an_operation_read_when_it_skipped_something() {
    for (operation_id, output, original) in [
        ("unpack", "/media/out", "/out/a.txt"),
        ("pack", "/media/taken.zip", "/taken.zip"),
    ] {
        let env = setup();
        env.media.seed_file("/taken.zip", "old");
        let plan = vec![operation(operation_id, output), delete("/media/in.zip")];
        let options = RunOptions {
            policy: ConflictPolicy::Skip,
            plugins: Some(&FakeRunner::default()),
            ..RunOptions::default()
        };
        let run = run_plan(&env, plan, options);
        assert!(run.succeeded(), "{:?}", run.outcome);
        let text = |path| env.media.read_text(path);
        assert_eq!(text(original).as_deref(), Some("old"), "{operation_id}");
        assert_eq!(text("/in.zip").as_deref(), Some("zip bytes"));
        assert_eq!((run.skipped(), run.warnings.len()), (2, 1));
    }
}

/// The plan that unpacks to a new folder and deletes the archive.
fn unpack_and_delete() -> Vec<Operation> {
    vec![operation("unpack", "/media/new"), delete("/media/in.zip")]
}

/// An archive unpacked to a new folder; the records are those of a job that ended there, or, without
/// the reports, of one that was cut off before it told of its outputs.
fn unpacked(are_reported: bool) -> (Env, RecordedSteps) {
    let env = setup();
    let unpack = operation("unpack", "/media/new");
    let runner = FakeRunner::default();
    let first = run(&env, unpack, ConflictPolicy::Ask, Some(&runner));
    assert!(first.succeeded(), "{:?}", first.outcome);
    if are_reported {
        return (env, first.recorded);
    }
    let begun = |step: IntendedStep| {
        let IntendedStep {
            step_ref,
            target,
            intent,
            ..
        } = step;
        (step_ref, RecordedOutcome::Started { target, intent })
    };
    (env, first.intended.into_iter().map(begun).collect())
}

fn go_on(env: &Env, policy: ConflictPolicy, recorded: RecordedSteps) -> PlanRun {
    let options = RunOptions {
        policy,
        plugins: Some(&FakeRunner::default()),
        recorded: Some(recorded),
        ..RunOptions::default()
    };
    run_plan(env, unpack_and_delete(), options)
}

#[test]
fn takes_outputs_put_in_place_without_a_report_as_done_when_the_plugin_writes_the_same() {
    let (env, recorded) = unpacked(false);
    let before = env.stat("/media/new/a.txt");
    let run = go_on(&env, ConflictPolicy::Rename, recorded);
    assert_eq!(run.outcome, succeeded(0, &[]));
    assert_eq!(names_in(&*env.roots, "/media/new"), ["a.txt", "sub"]);
    assert_eq!(env.stat("/media/new/a.txt").identity, before.identity);
    assert!(!env.media.exists("/in.zip"));
}

#[test]
fn meets_a_file_of_the_users_at_an_output_without_a_report_and_loses_nothing() {
    for (policy, left, second, archive) in [
        // The archive stays when one of its files was skipped.
        (ConflictPolicy::Skip, "UU", None, Some("zip bytes")),
        (ConflictPolicy::Rename, "UU", Some("aa"), None),
        (ConflictPolicy::Overwrite, "aa", None, None),
    ] {
        let (env, recorded) = unpacked(false);
        env.media.seed_file_at("/new/a.txt", "UU", 7_000);
        let run = go_on(&env, policy, recorded);
        assert!(run.succeeded(), "{:?}", run.outcome);
        let text = |path| env.media.read_text(path);
        assert_eq!(text("/new/a.txt").as_deref(), Some(left), "{policy:?}");
        assert_eq!(text("/new/a (2).txt").as_deref(), second, "{policy:?}");
        assert_eq!(text("/in.zip").as_deref(), archive, "{policy:?}");
    }
}

#[test]
fn writes_an_output_that_is_gone_again_before_what_it_was_made_from_is_deleted() {
    let (env, recorded) = unpacked(true);
    env.remove("/media/new/a.txt");
    let run = go_on(&env, ConflictPolicy::Ask, recorded);
    assert_eq!(run.outcome, succeeded(0, &[]));
    assert_eq!(env.media.read_text("/new/a.txt").as_deref(), Some("aa"));
    let refs: Vec<_> = run.ended().into_iter().map(|(step, _)| step).collect();
    assert_eq!(refs, ["0:a.txt", "0:", "1:"]);
    assert!(!env.media.exists("/in.zip"));
}

#[test]
fn keeps_what_an_edited_output_was_made_from() {
    let (env, recorded) = unpacked(true);
    env.media.edit_file_at("/new/a.txt", "MY NOTES", 50_000);
    let run = go_on(&env, ConflictPolicy::Ask, recorded);
    assert!(run.succeeded(), "{:?}", run.outcome);
    assert_eq!(run.skipped(), 1);
    // The plugin does not run again: it would announce its files.
    assert_eq!(run.partials, []);
    let text = env.media.read_text("/new/a.txt");
    assert_eq!(text.as_deref(), Some("MY NOTES"));
    assert_eq!(env.media.read_text("/in.zip").as_deref(), Some("zip bytes"));
}

#[test]
fn removes_the_folders_it_created_when_the_plugin_fails() {
    let env = setup();
    let unpack = operation("unpack", "/media/new");
    let runner = FakeRunner {
        fails_after_first: true,
        ..FakeRunner::default()
    };
    let run = run(&env, unpack, ConflictPolicy::Overwrite, Some(&runner));
    assert_eq!(run.failure(), Some(DomainErrorCode::PluginError));
    assert_eq!(env.media.read_text("/new/a.txt").as_deref(), Some("aa"));
    assert!(!env.media.exists("/new/sub"));
    let is_failed = |(_, status): &&(&str, JobStepStatus)| *status == JobStepStatus::Failed;
    assert_eq!(run.ended().iter().filter(is_failed).count(), 2);
}

#[test]
fn refuses_writes_outside_the_declared_outputs() {
    let env = setup();
    let unpack = operation("unpack", "/media/out");
    let runner = FakeRunner {
        writes_elsewhere: true,
        ..FakeRunner::default()
    };
    let run = run(&env, unpack, ConflictPolicy::Overwrite, Some(&runner));
    assert_eq!(run.failure(), Some(DomainErrorCode::PermissionDenied));
    assert!(!env.media.exists("/elsewhere.txt"));
}

#[test]
fn writes_a_file_output_and_fails_without_a_runner() {
    let env = setup();
    let pack = operation("pack", "/media/new.zip");
    let runner = FakeRunner::default();
    let packed = run(&env, pack.clone(), ConflictPolicy::Overwrite, Some(&runner));
    assert!(packed.succeeded(), "{:?}", packed.outcome);
    assert_eq!(env.media.read_text("/new.zip").as_deref(), Some("packed"));
    let without = run(&setup(), pack, ConflictPolicy::Overwrite, None);
    assert_eq!(without.failure(), Some(DomainErrorCode::Unsupported));
}

#[test]
fn copies_out_of_a_mounted_root_opened_before_the_plan_ran() {
    let env = setup();
    let mounted = test_path("/media/in.zip//zip.zip:/");
    let archive = fdash_application::testing::InMemoryVfs::new(&mounted, env.clock.clone())
        .with_capabilities(|archive| archive.writable = false);
    archive.seed_file("/inside.txt", "from the archive");
    let plan = copy("/media/in.zip//zip.zip:/inside.txt", "/media/inside.txt");
    let missing = run(&env, plan.clone(), ConflictPolicy::Overwrite, None);
    assert_eq!(missing.failure(), Some(DomainErrorCode::Unsupported));
    let mut mounts = Mounts::new();
    mounts.insert(mounted.root_key().clone(), Arc::new(archive));
    let options = RunOptions {
        mounts,
        ..RunOptions::default()
    };
    let copied = run_plan(&env, vec![plan], options);
    assert!(copied.succeeded(), "{:?}", copied.outcome);
    let text = env.media.read_text("/inside.txt");
    assert_eq!(text.as_deref(), Some("from the archive"));
}
