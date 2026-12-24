//! Counterpart of `packages/job-runtime/src/executor/folder-order.test.ts`. Files wait in a group
//! (`StepWindow`) while a later operation takes a folder on their way: they go first, under whatever
//! path the folder is named. Plans across devices, where a moved file still has to leave its source after
//! the copy; `killed_plan` has more of them, killed at every change.

use std::fs;
use std::sync::{Arc, Mutex};

use fdash_application::testing::{
    FakeClock, Identities, InMemoryRootRegistry, InMemoryVfs, test_path,
};
use fdash_domain::{ConflictPolicy, IntendedStep, Operation};

use crate::support::{
    Call, Env, KillableJob, LocalEnv, Place, PlanRun, RunOptions, When, copy, kills_of, mv, rename,
    run_on, run_plan, succeeded, tree, tree_of,
};

fn setup(identities: Identities) -> Env {
    let settings = |vfs: InMemoryVfs| vfs.with_identities(identities);
    let env = Env::with(100_000, settings, settings);
    env.media.seed_file_at("/in/a.txt", "a", 500);
    env.backup.seed_dir("/out").seed_dir("/deep");
    env
}

#[test]
fn a_folder_goes_after_files_in_it() {
    let cases = [
        (
            rename("/backup/out", "done"),
            "/backup/done/a.txt",
            "/media/in",
        ),
        (
            mv("/backup/out", "/backup/deep/x"),
            "/backup/deep/x/a.txt",
            "/media/in",
        ),
        (
            rename("/media/in", "old"),
            "/backup/out/a.txt",
            "/media/old",
        ),
        (
            mv("/media/in", "/media/old"),
            "/backup/out/a.txt",
            "/media/old",
        ),
    ];
    for (last, file, source) in cases {
        let env = setup(Identities::Shared);
        let at = format!("{last:?}");
        let plan = vec![mv("/media/in/a.txt", "/backup/out/a.txt"), last];
        let run = run_plan(&env, plan, RunOptions::default());
        assert_eq!(run.outcome, succeeded(0, &[]), "{at}");
        let left = env.tree();
        assert_eq!(left[file], "file a", "{at}");
        assert_eq!(left[source], "directory", "{at}");
        assert_eq!(left.values().filter(|item| *item == "file a").count(), 1);
    }
}

#[test]
fn a_folder_goes_after_files_put_into_it_through_another_root() {
    let clock = Arc::new(FakeClock::new(100_000));
    let root = |path| InMemoryVfs::new(&test_path(path), clock.clone());
    let disk = root("/disk");
    disk.seed_dir("/shows/new");
    let shows = Arc::new(InMemoryVfs::mount_of(&test_path("/shows"), &disk, "/shows"));
    let media = Arc::new(root("/media"));
    media.seed_file_at("/a.txt", "a", 500);
    let all = [Arc::new(disk), Arc::clone(&shows), Arc::clone(&media)];
    let roots = InMemoryRootRegistry::new(all);
    let plan = vec![
        mv("/media/a.txt", "/shows/new/a.txt"),
        rename("/disk/shows/new", "seen"),
    ];
    let run = run_on(&roots, &*clock, plan, RunOptions::default());
    assert!(run.succeeded(), "{run:?}");
    assert_eq!(shows.read_text("/seen/a.txt").as_deref(), Some("a"));
    assert!(!media.exists("/a.txt"));
}

/// Without identities a renamed folder is known by its time, which the files put into it change.
#[test]
fn a_folder_is_found_again_by_the_time_the_files_gave_it() {
    // Each file written to `backup` takes a minute.
    let aging = || {
        let env = setup(Identities::None);
        let clock = Arc::clone(&env.clock);
        env.hooked(move |moment| {
            let is_backup = moment.path.root_id().as_str() == "backup";
            if moment.call == Call::Write && moment.when == When::Before && is_backup {
                clock.advance(60_000);
            }
            Ok(())
        })
    };
    let moves: [fn() -> Operation; 2] = [
        || rename("/backup/out", "done"),
        || mv("/backup/out", "/backup/deep/x"),
    ];
    for last in moves {
        let plan = || vec![copy("/media/in/a.txt", "/backup/out/a.txt"), last()];
        let undisturbed = aging();
        let mut whole = KillableJob::new(&undisturbed, plan(), ConflictPolicy::Ask, None);
        assert_eq!(whole.run(None), Some(succeeded(0, &[])));
        for kill in kills_of(whole.changes()) {
            let at = format!("{:?}, {kill:?}", last());
            let env = aging();
            let mut job = KillableJob::new(&env, plan(), ConflictPolicy::Ask, None);
            job.run(Some(kill));
            assert_eq!(job.run(None), Some(succeeded(0, &[])), "{at}");
            assert_eq!(env.tree(), undisturbed.tree(), "{at}");
        }
    }
}

/// `/backup/link` leads to `/backup/out`.
fn linked() -> LocalEnv {
    let env = LocalEnv::apart();
    for name in ["a.txt", "b.txt"] {
        fs::write(env.path("media", name), name).unwrap();
    }
    env.put_folder("backup", "/out");
    env.link_folder("/backup/link", "/backup/out");
    env
}

fn run_linked(env: &LocalEnv, plan: Vec<Operation>, policy: ConflictPolicy) -> PlanRun {
    let options = RunOptions {
        policy,
        ..RunOptions::default()
    };
    run_on(&*env.roots(), &*env.clock(), plan, options)
}

#[test]
fn a_link_to_a_folder_goes_after_files_behind_it() {
    for last in [
        rename("/backup/link", "other"),
        mv("/backup/link", "/backup/other"),
    ] {
        let env = linked();
        let plan = vec![
            mv("/media/a.txt", "/backup/link/a.txt"),
            last,
            mv("/media/b.txt", "/backup/other/b.txt"),
        ];
        let run = run_linked(&env, plan, ConflictPolicy::Ask);
        assert_eq!(run.outcome, succeeded(0, &[]));
        let left = tree(&[
            ("/backup/other", "symlink"),
            ("/backup/out", "directory"),
            ("/backup/out/a.txt", "file a.txt"),
            ("/backup/out/b.txt", "file b.txt"),
        ]);
        assert_eq!(tree_of(&*env.roots()), left);
    }
}

/// Windows replaces no junction by a rename.
#[cfg(unix)]
#[test]
fn a_link_to_a_folder_is_replaced_after_files_behind_it() {
    let env = linked();
    let plan = vec![
        mv("/media/a.txt", "/backup/link/a.txt"),
        mv("/media/b.txt", "/backup/link"),
    ];
    let run = run_linked(&env, plan, ConflictPolicy::Overwrite);
    assert_eq!(run.outcome, succeeded(0, &[]));
    let left = tree(&[
        ("/backup/link", "file b.txt"),
        ("/backup/out", "directory"),
        ("/backup/out/a.txt", "file a.txt"),
    ]);
    assert_eq!(tree_of(&*env.roots()), left);
}

#[test]
fn still_renames_many_files_in_groups() {
    let env = Env::new(100_000);
    let names: Vec<_> = (0..100).map(|index| format!("f{index}")).collect();
    for name in &names {
        env.media.seed_file_at(&format!("/{name}"), "x", 500);
    }
    let groups = Mutex::new(Vec::new());
    let options = RunOptions {
        on_intended: &|steps: &[IntendedStep]| {
            groups.lock().unwrap().push(steps.len());
            true
        },
        ..RunOptions::default()
    };
    let one = |name| rename(&format!("/media/{name}"), &format!("new-{name}"));
    let run = run_plan(&env, names.iter().map(one).collect(), options);
    assert!(run.succeeded(), "{run:?}");
    assert_eq!(*groups.lock().unwrap(), [64, 36]);
}
