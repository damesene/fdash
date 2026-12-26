//! What a job records for a later undo (ADR-0055), and that it is enough to take the job back, also when its
//! worker was killed on the way.

use std::sync::Arc;

use fdash_application::ports::{BlockingRoots, RenameOptions};
use fdash_application::testing::test_path;
use fdash_domain::{
    ConflictPolicy, DomainErrorCode, EntryKind, FolderChange, IntendedStep, ItemMark, JobFolder,
    JobStep, JobStepStatus, Operation, StepEnding, StepIntent, VfsPath,
};

use fdash_job_runtime::executor::{ExecutionOutcome, ExecutionStatus};

use crate::support::{
    Call, Env, Kill, KillCase, KillableJob, LocalEnv, Place, PlanRun, Retry, RunOptions, Tree,
    When, copy, kill_cases, kills_of, mkdir, mv, rename, run_plan, seed_kill_files, tree_of, write,
};

type Endings<'r> = Vec<(&'r str, Option<StepEnding>, bool)>;

/// Ref, ending and whether the made item is known, of every done step.
fn endings(run: &PlanRun) -> Endings<'_> {
    let done = run.steps.iter();
    let done = done.filter(|step| step.status == JobStepStatus::Done);
    done.map(|step| (step.step_ref.as_str(), step.ending, step.made.is_some()))
        .collect()
}

fn folders(run: &PlanRun) -> Vec<(usize, String, bool)> {
    let folders = run.folders.iter();
    folders
        .map(|folder| {
            let is_made = matches!(folder.change, FolderChange::Made(_));
            (folder.operation_index, folder.path.to_string(), is_made)
        })
        .collect()
}

fn run(env: &Env, policy: ConflictPolicy, operations: Vec<Operation>) -> PlanRun {
    let options = RunOptions {
        policy,
        ..RunOptions::default()
    };
    let run = run_plan(env, operations, options);
    assert!(run.succeeded(), "{:?}", run.outcome);
    run
}

#[test]
fn a_move_between_disks_records_its_copies_and_the_folders_it_made_and_removed() {
    let env = Env::new(100_000);
    env.media
        .seed_file("/in/a.txt", "a")
        .seed_file("/in/sub/b.txt", "b");
    env.backup.seed_file("/out/old.txt", "old");
    let run = run(
        &env,
        ConflictPolicy::Ask,
        vec![mv("/media/in", "/backup/out")],
    );
    let expected = [
        ("0:a.txt", Some(StepEnding::Copied), true),
        ("0:sub/b.txt", Some(StepEnding::Copied), true),
        ("0:", Some(StepEnding::Walked), false),
    ];
    assert_eq!(endings(&run), expected);
    // The folder that was there before is none of the job's.
    let expected = [
        (0, "/backup/out/sub".to_owned(), true),
        (0, "/media/in/sub".to_owned(), false),
        (0, "/media/in".to_owned(), false),
    ];
    assert_eq!(folders(&run), expected);
    let made = ItemMark::of(&env.stat("/backup/out/a.txt"));
    let first = run.steps.iter().find(|step| step.made.is_some());
    assert_eq!(first.and_then(|step| step.made.clone()), Some(made));
}

#[test]
fn a_rename_on_one_disk_is_told_from_a_copy_and_leaves_no_folders() {
    let env = Env::on_one_device(100_000);
    env.media
        .seed_file("/in/a.txt", "a")
        .seed_file("/b.txt", "b");
    let plan = vec![
        mv("/media/in", "/backup/out"),
        rename("/media/b.txt", "c.txt"),
        copy("/media/c.txt", "/backup/c.txt"),
    ];
    let run = run(&env, ConflictPolicy::Ask, plan);
    let expected = [
        ("0:", Some(StepEnding::Renamed), false),
        ("1:", Some(StepEnding::Renamed), false),
        ("2:", Some(StepEnding::Copied), false),
    ];
    assert_eq!(endings(&run), expected);
    assert_eq!(folders(&run), []);
}

#[test]
fn only_a_step_that_replaces_another_item_says_so() {
    let env = Env::with(
        100_000,
        |vfs| vfs.with_capabilities(|root| root.case_sensitive = false),
        |vfs| vfs,
    );
    env.media
        .seed_file("/a.txt", "a")
        .seed_file("/b.txt", "b")
        .seed_file("/c.txt", "c");
    env.backup.seed_file("/a.txt", "older");
    let plan = vec![
        mv("/media/a.txt", "/backup/a.txt"),
        mv("/media/b.txt", "/backup/b.txt"),
        // Nothing is lost by another case of the own name.
        rename("/media/c.txt", "C.txt"),
        write("/backup/a.txt", "written"),
    ];
    let run = run(&env, ConflictPolicy::Overwrite, plan);
    let replaced = run.intended.iter().map(|step| step.intent.replaced);
    assert_eq!(replaced.collect::<Vec<_>>(), [true, false, false, true]);
}

#[test]
fn a_new_folder_and_a_written_file_are_recorded_as_they_are_found() {
    let env = Env::new(100_000);
    env.media.seed_file("/there/x", "x");
    let plan = vec![
        mkdir("/media/there"),
        mkdir("/media/new"),
        write("/media/new/a.nfo", "text"),
    ];
    let run = run(&env, ConflictPolicy::Ask, plan);
    let expected = JobFolder {
        operation_index: 1,
        path: test_path("/media/new"),
        change: FolderChange::Made(ItemMark::of(&env.stat("/media/new"))),
    };
    let same = |folder: &JobFolder| match (&folder.change, &expected.change) {
        (FolderChange::Made(made), FolderChange::Made(now)) => made.identity == now.identity,
        _ => false,
    };
    assert_eq!(folders(&run), [(1, "/media/new".to_owned(), true)]);
    assert!(run.folders.iter().all(same));
    let written = run.steps.last().and_then(|step| step.made.clone());
    assert_eq!(written, Some(ItemMark::of(&env.stat("/media/new/a.nfo"))));
}

/// Takes a job back with nothing but its records, the last operation first, as an undo will. The files it
/// needs are those the job left: nobody changed them since.
fn take_back(place: &dyn Place, records: &Records) {
    let roots = place.roots();
    for (index, operation) in records.operations.iter().enumerate().rev() {
        let folders = records.folders.iter();
        let mut folders: Vec<_> = folders
            .filter(|folder| folder.operation_index == index)
            .collect();
        folders.sort_by_key(|folder| folder.path.to_string());
        for folder in &folders {
            if folder.change == FolderChange::Removed {
                provider(&*roots, &folder.path)
                    .mkdir(&folder.path, None)
                    .unwrap();
            }
        }
        for (step, intent) in &records.steps {
            if step.operation_index == index && step.status == JobStepStatus::Done {
                take_step_back(place, operation, step, intent.as_ref());
            }
        }
        for folder in folders.iter().rev() {
            if let FolderChange::Made(mark) = &folder.change {
                let vfs = provider(&*roots, &folder.path);
                let now = vfs.stat(&folder.path).unwrap();
                assert!(!mark.may_be_other_item(&now), "{}", folder.path);
                // It stays when it holds something: a folder that a killed worker could not tell of.
                let _removed = vfs.remove(&folder.path, false);
            }
        }
    }
}

fn provider(
    roots: &dyn BlockingRoots,
    path: &VfsPath,
) -> std::sync::Arc<dyn fdash_application::ports::BlockingVfs> {
    roots.provider(path.root_id()).unwrap()
}

fn take_step_back(
    place: &dyn Place,
    operation: &Operation,
    step: &JobStep,
    intent: Option<&StepIntent>,
) {
    let roots = place.roots();
    if matches!(operation, Operation::Mkdir { .. }) || step.ending == Some(StepEnding::Walked) {
        return;
    }
    let target = step.target.as_ref().expect("it left something");
    let intent = intent.expect("what it took is kept");
    let there = provider(&*roots, target);
    let now = there.stat(target).unwrap();
    let mark = step.made.as_ref().unwrap_or(&intent.source);
    assert!(mark.looks_like(&now), "{target}");
    if matches!(
        operation,
        Operation::Copy { .. } | Operation::WriteFile { .. }
    ) {
        return there.remove(target, false).unwrap();
    }
    // A copy that a killed worker could not report is known only by what it was made from.
    let is_known = step.made.is_some() || step.ending == Some(StepEnding::Renamed);
    assert!(!is_known || !mark.may_be_other_item(&now), "{target}");
    let source = step.source.as_ref().expect("it took something");
    if step.ending == Some(StepEnding::Copied) {
        let text = tree_of(&*roots).remove(&target.to_string()).unwrap();
        let text = text.strip_prefix("file ").unwrap();
        place.put_at(&source.to_string(), text, now.mtime_ms);
        return there.remove(target, false).unwrap();
    }
    let options = RenameOptions {
        overwrite: false,
        confine_to: None,
    };
    let mut back = there.rename(target, source, &options);
    if back
        .as_ref()
        .is_err_and(|error| error.code == DomainErrorCode::AlreadyExists)
    {
        // An empty folder that a killed worker made and could not tell of. An undo leaves both; here the user
        // removes it. It never holds anything, or this fails.
        there.remove(source, false).unwrap();
        back = there.rename(target, source, &options);
    }
    back.unwrap();
}

struct Records {
    operations: Vec<Operation>,
    steps: Vec<(JobStep, Option<StepIntent>)>,
    folders: Vec<JobFolder>,
}

/// A step that no worker could report, when what it recorded before shows that its item went to the target. The
/// next worker does not meet it again when it was in a folder: nothing is left there.
fn landed(roots: &dyn BlockingRoots, step: IntendedStep) -> Option<(JobStep, Option<StepIntent>)> {
    if provider(roots, &step.source).stat(&step.source).is_ok() {
        return None;
    }
    let found = provider(roots, &step.target).stat(&step.target).ok()?;
    if found.kind == EntryKind::Directory || !step.intent.has_landed(Some(&found), None) {
        return None;
    }
    let ending = if step.intent.was_renamed(&found, None) {
        StepEnding::Renamed
    } else {
        StepEnding::Copied
    };
    let ended = JobStep {
        seq: 0,
        operation_index: step.operation_index,
        step_ref: step.step_ref,
        source: Some(step.source),
        target: Some(step.target),
        status: JobStepStatus::Done,
        bytes: 0,
        error_code: None,
        ending: Some(ending),
        made: None,
    };
    Some((ended, Some(step.intent)))
}

impl Records {
    fn of(place: &dyn Place, job: &KillableJob, case: &KillCase) -> Self {
        let roots = place.roots();
        let begun = job.begun_steps().into_iter();
        let begun = begun.filter_map(|step| landed(&*roots, step));
        Self {
            operations: case.operations.clone(),
            steps: job.ended_steps().into_iter().chain(begun).collect(),
            folders: job.folders(),
        }
    }

    /// Places whose first item was replaced for good.
    fn lost(&self) -> Vec<String> {
        let steps = self.steps.iter();
        let replaced = steps.filter(|(_, intent)| intent.as_ref().is_some_and(|it| it.replaced));
        replaced
            .filter_map(|(step, _)| step.target.as_ref().map(ToString::to_string))
            .collect()
    }
}

/// Plans without a delete and an edit, which leave nothing to go back from.
fn cases() -> Vec<KillCase> {
    let mut cases = kill_cases();
    cases.retain(|case| {
        let mut operations = case.operations.iter();
        !operations.any(|it| matches!(it, Operation::Delete { .. } | Operation::EditFile(_)))
    });
    cases.push(KillCase::new(
        "new folders and files",
        vec![
            mkdir("/media/new"),
            write("/media/new/a.nfo", "text"),
            mv("/media/Docs", "/media/new/Docs"),
        ],
    ));
    cases
}

type Setup = fn(&KillCase) -> Box<dyn Place>;

fn in_memory(case: &KillCase) -> Box<dyn Place> {
    let settings = |vfs: fdash_application::testing::InMemoryVfs| {
        vfs.with_capabilities(|root| root.case_sensitive = case.case_sensitive)
    };
    Box::new(Env::with(100_000, settings, settings))
}

fn on_disk(_: &KillCase) -> Box<dyn Place> {
    Box::new(LocalEnv::apart())
}

fn started(place: &dyn Place, case: &KillCase) -> (KillableJob, Tree) {
    seed_kill_files(place);
    let before = tree_of(&*place.roots());
    let operations = case.operations.clone();
    let job = KillableJob::new(place, operations, case.policy, case.answer);
    (job, before)
}

fn without(mut tree: Tree, lost: &[String], only_files: bool) -> Tree {
    tree.retain(|path, item| !lost.contains(path) && (!only_files || item.as_str() != "directory"));
    tree
}

/// Every plan, taken back after it ran through; answers how many changes each made.
fn check_undisturbed(setup: Setup) -> Vec<(KillCase, usize)> {
    let checked = cases().into_iter().map(|case| {
        let place = setup(&case);
        let (mut job, before) = started(&*place, &case);
        job.run(None).expect("not killed");
        let records = Records::of(&*place, &job, &case);
        take_back(&*place, &records);
        let lost = records.lost();
        let now = without(tree_of(&*place.roots()), &lost, false);
        assert_eq!(now, without(before, &lost, false), "{}", case.name);
        (case, job.changes())
    });
    checked.collect()
}

#[test]
fn the_records_are_enough_to_take_a_job_back() {
    check_undisturbed(in_memory);
}

#[test]
fn the_records_are_enough_to_take_a_job_back_on_real_folders() {
    check_undisturbed(on_disk);
}

/// Folders a killed worker could not tell of may stay behind or be missing; every file goes back.
fn check_killed(case: &KillCase, kill: Kill, retries: bool) {
    let at = format!("{}: {kill:?}, retried: {retries}", case.name);
    let place = in_memory(case);
    let (mut job, before) = started(&*place, case);
    job.run(Some(kill));
    let goes_on = !retries || job.retry() == Retry::Started;
    if goes_on {
        job.run(None).expect("not killed");
    } else {
        return;
    }
    let records = Records::of(&*place, &job, case);
    for folder in &records.folders {
        let was_there = before.contains_key(&folder.path.to_string());
        let is_made = matches!(folder.change, FolderChange::Made(_));
        assert_eq!(is_made, !was_there || is_reused(case, folder), "{at}");
    }
    take_back(&*place, &records);
    let lost = records.lost();
    let now = without(tree_of(&*place.roots()), &lost, true);
    assert_eq!(now, without(before, &lost, true), "{at}");
}

/// The plan itself made the name free before.
fn is_reused(case: &KillCase, folder: &JobFolder) -> bool {
    let earlier = case.operations.iter().take(folder.operation_index);
    let mut sources = earlier.flat_map(Operation::sources);
    sources.any(|source| *source == folder.path)
}

#[test]
fn the_records_of_a_killed_job_that_went_on_are_enough_too() {
    for (case, changes) in check_undisturbed(in_memory) {
        for kill in kills_of(changes) {
            check_killed(&case, kill, false);
            check_killed(&case, kill, true);
        }
    }
}

/// The folders come first, so only steps can be missing, which the job meets again. This proves that the order is
/// enough, with the test's own reporter; that the worker keeps to it is proven by `tells_of_the_folders_before_the_steps`
/// (`worker_runtime/plans.rs`).
#[test]
fn a_server_that_ends_between_the_reports_of_folders_and_steps_loses_no_folder() {
    let mut cuts = 0;
    for case in cases() {
        for cut_at in 1.. {
            let place = in_memory(&case);
            let (mut job, before) = started(&*place, &case);
            if job.run_cut(cut_at).is_some() {
                break;
            }
            cuts += 1;
            job.run(None).expect("not killed");
            let records = Records::of(&*place, &job, &case);
            take_back(&*place, &records);
            let lost = records.lost();
            let now = without(tree_of(&*place.roots()), &lost, false);
            let before = without(before, &lost, false);
            assert_eq!(now, before, "{}: {cut_at}", case.name);
        }
    }
    assert!(cuts > 5, "{cuts}");
}

const FIRST_CHANGE: Kill = Kill {
    at: 1,
    when: When::Before,
};

fn reason_of(outcome: &ExecutionOutcome) -> Option<&str> {
    let ExecutionStatus::Failed(error) = &outcome.status else {
        return None;
    };
    error.details.as_ref()?.get("reason")?.as_text()?.as_str()
}

/// The first attempt began to put its item at a free name. Then the user puts a file there, which the second one
/// replaces: were its record lost, the old one would say that nothing was.
#[test]
fn a_step_never_ends_with_the_record_of_an_earlier_attempt() {
    let plans = [
        mv("/media/a.txt", "/backup/a.txt"),
        copy("/media/a.txt", "/backup/a.txt"),
        write("/backup/a.txt", "written"),
    ];
    for operation in plans {
        let at = format!("{operation:?}");
        let env = Env::new(100_000);
        env.media.seed_file("/a.txt", "a");
        let mut job = KillableJob::new(&env, vec![operation], ConflictPolicy::Overwrite, None);
        assert!(job.run(Some(FIRST_CHANGE)).is_none());
        assert!(!job.begun_steps()[0].intent.replaced, "{at}");
        env.backup.seed_file("/a.txt", "the user's");
        let theirs = tree_of(&*Place::roots(&env));

        job.store_intents(false);
        let refused = job.run(None).expect("not killed");
        assert_eq!(reason_of(&refused), Some("notRecorded"), "{at}");
        assert_eq!(tree_of(&*Place::roots(&env)), theirs, "{at}");
        assert_eq!(job.ended_steps(), [], "{at}");

        job.store_intents(true);
        job.run(None).expect("not killed");
        let [(step, intent)] = <[_; 1]>::try_from(job.ended_steps()).unwrap();
        assert_eq!(step.status, JobStepStatus::Done, "{at}");
        assert!(intent.is_some_and(|intent| intent.replaced), "{at}");
    }
}

/// The record of the file that was looked up is stored, the one of the file that was opened is not.
#[test]
fn a_step_never_goes_on_with_the_record_of_a_source_that_changed() {
    for take in [mv, copy] {
        let disks = Env::new(100_000);
        disks.media.seed_file_at("/a.txt", "a", 500);
        let media = Arc::clone(&disks.media);
        let env = disks.hooked(move |moment| {
            if moment.call == Call::Read && moment.when == When::Before {
                media.seed_file_at("/a.txt", "changed", 900);
            }
            Ok(())
        });
        let plan = vec![take("/media/a.txt", "/backup/a.txt")];
        let mut job = KillableJob::new(&env, plan, ConflictPolicy::Ask, None);
        let refused = job.run_refused(2).expect("not killed");
        assert_eq!(reason_of(&refused), Some("notRecorded"));
        assert!(disks.media.exists("/a.txt") && !disks.backup.exists("/a.txt"));
        assert_eq!(job.ended_steps(), []);

        job.run(None).expect("not killed");
        let [(step, intent)] = <[_; 1]>::try_from(job.ended_steps()).unwrap();
        assert_eq!(step.status, JobStepStatus::Done);
        let size = intent.and_then(|intent| intent.source.size);
        assert_eq!(size, Some("changed".len() as u64));
    }
}

/// Nothing is recorded that could be wrong.
#[test]
fn a_job_whose_steps_were_never_recorded_goes_on_without_marks() {
    let env = Env::new(100_000);
    env.media.seed_file("/a.txt", "a");
    let plan = vec![mv("/media/a.txt", "/backup/a.txt")];
    let mut job = KillableJob::new(&env, plan, ConflictPolicy::Ask, None);
    job.store_intents(false);
    job.run(None).expect("not killed");
    let [(step, intent)] = <[_; 1]>::try_from(job.ended_steps()).unwrap();
    assert_eq!((step.status, intent), (JobStepStatus::Done, None));
}

#[test]
fn a_copy_whose_source_the_user_renamed_to_its_target_is_no_rename() {
    for has_new_source in [false, true] {
        let env = Env::on_one_device(100_000);
        env.media.seed_file("/a.txt", "aaa");
        let plan = vec![copy("/media/a.txt", "/media/b.txt")];
        let mut job = KillableJob::new(&env, plan, ConflictPolicy::Ask, None);
        assert!(job.run(Some(FIRST_CHANGE)).is_none());
        let (from, to) = (test_path("/media/a.txt"), test_path("/media/b.txt"));
        let options = RenameOptions {
            overwrite: false,
            confine_to: None,
        };
        let media = provider(&*Place::roots(&env), &from);
        media.rename(&from, &to, &options).unwrap();
        if has_new_source {
            env.media.seed_file("/a.txt", "something else");
        }
        job.run(None).expect("not killed");
        let [(step, _)] = <[_; 1]>::try_from(job.ended_steps()).unwrap();
        assert_eq!(step.status, JobStepStatus::Done);
        assert_eq!(step.ending, None, "a new source: {has_new_source}");
    }
}

/// Whether the file at the target is the job's copy or was moved there by the user cannot be told.
#[test]
fn a_copy_to_another_disk_whose_source_is_gone_has_no_ending() {
    let env = Env::new(100_000);
    env.media.seed_file("/a.txt", "a");
    let plan = || vec![copy("/media/a.txt", "/backup/a.txt")];
    let mut whole = KillableJob::new(&env, plan(), ConflictPolicy::Ask, None);
    whole.run(None).expect("not killed");
    env.remove("/backup/a.txt");

    let mut job = KillableJob::new(&env, plan(), ConflictPolicy::Ask, None);
    let last = Kill {
        at: whole.changes(),
        when: When::After,
    };
    assert!(job.run(Some(last)).is_none());
    env.remove("/media/a.txt");
    job.run(None).expect("not killed");
    let [(step, _)] = <[_; 1]>::try_from(job.ended_steps()).unwrap();
    assert_eq!((step.status, step.ending), (JobStepStatus::Done, None));
}
