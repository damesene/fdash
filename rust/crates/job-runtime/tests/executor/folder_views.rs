//! Counterpart of `packages/job-runtime/src/executor/folder-views.test.ts`. Two roots that show one
//! folder with other file numbers, or none: an overlay or pooled mount (mergerfs, an Unraid user share)
//! and its member folder, or one share mounted twice. Nothing `stat` says tells that both paths lead to
//! one item.

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use fdash_application::ports::BlockingRoots;
use fdash_application::testing::{
    FakeClock, Identities, InMemoryRootRegistry, InMemoryVfs, test_path,
};
use fdash_domain::{
    ConflictPolicy, ConflictResolution, DomainError, DomainErrorCode, JobId, NameCharset,
    NameRules, Operation, RecordedOutcome, is_partial_file_for,
};

use crate::support::{
    Call, HookedRoots, PlanRun, RunOptions, TRANSFERS, Tree, When, copy, mkdir, mv, once, run_on,
    tree, tree_in,
};

struct Views {
    clock: Arc<FakeClock>,
    disk: Arc<InMemoryVfs>,
    roots: Arc<dyn BlockingRoots>,
}

const IDENTITIES: [Identities; 2] = [Identities::Own, Identities::None];

fn setup(identities: Identities, case_sensitive: bool) -> Views {
    let clock = Arc::new(FakeClock::new(1_000));
    let of_disk = match identities {
        Identities::None => Identities::None,
        _ => Identities::Shared,
    };
    let configured = |vfs: InMemoryVfs| {
        vfs.with_capabilities(|root| {
            root.supports_symlinks = true;
            root.case_sensitive = case_sensitive;
        })
    };
    let disk = configured(InMemoryVfs::new(&test_path("/disk"), clock.clone()));
    let disk = disk.with_identities(of_disk);
    disk.seed_file_at("/a.txt", "content", 500)
        .seed_file_at("/b.txt", "other", 500)
        .seed_file_at("/show/s1/e1.mkv", "episode", 500)
        .seed_dir("/show/s2");
    let pool = configured(InMemoryVfs::mount_of(&test_path("/pool"), &disk, "/"));
    let pool = pool.with_device("pool").with_identities(identities);
    let disk = Arc::new(disk);
    let all = [Arc::clone(&disk), Arc::new(pool)];
    Views {
        roots: Arc::new(InMemoryRootRegistry::new(all)),
        clock,
        disk,
    }
}

impl Views {
    fn run(&self, plan: Vec<Operation>, policy: ConflictPolicy) -> PlanRun {
        let options = RunOptions {
            policy,
            ..RunOptions::default()
        };
        run_on(&*self.roots, &*self.clock, plan, options)
    }

    fn tree(&self) -> Tree {
        tree_in(&*self.roots, &["disk"])
    }
}

const DIRECTIONS: [(&str, &str); 2] = [("/disk", "/pool"), ("/pool", "/disk")];

#[test]
fn a_file_does_not_go_onto_itself() {
    let policies = [
        ConflictPolicy::Overwrite,
        ConflictPolicy::Rename,
        ConflictPolicy::OverwriteIfNewer,
    ];
    for identities in IDENTITIES {
        for transfer in TRANSFERS {
            for (from, to) in DIRECTIONS {
                for policy in policies {
                    let env = setup(identities, true);
                    let before = env.tree();
                    let plan = vec![transfer(&format!("{from}/a.txt"), &format!("{to}/a.txt"))];
                    let run = env.run(plan, policy);
                    // "Newer only" skips it: that loses nothing either.
                    let is_skipped = policy == ConflictPolicy::OverwriteIfNewer;
                    let expected = (!is_skipped).then_some(DomainErrorCode::Cycle);
                    let case = format!("{identities:?}, {from} to {to}, {policy:?}");
                    assert_eq!(run.failure(), expected, "{case}");
                    assert_eq!(env.tree(), before, "{case}");
                }
            }
        }
    }
}

#[test]
fn a_folder_does_not_go_onto_itself_or_into_itself() {
    for identities in IDENTITIES {
        for transfer in TRANSFERS {
            for (from, to) in DIRECTIONS {
                for target in ["/show", "/show/s1/show", "/show/s2/new"] {
                    let env = setup(identities, true);
                    let before = env.tree();
                    let plan = vec![transfer(&format!("{from}/show"), &format!("{to}{target}"))];
                    let run = env.run(plan, ConflictPolicy::Overwrite);
                    let case = format!("{identities:?}, {from} to {to}{target}");
                    assert_eq!(run.failure(), Some(DomainErrorCode::Cycle), "{case}");
                    assert_eq!(run.intended, [], "{case}");
                    assert_eq!(env.tree(), before, "{case}");
                }
            }
        }
    }
}

#[test]
fn stops_a_transfer_into_itself_whose_target_folder_an_earlier_step_made() {
    for identities in IDENTITIES {
        for transfer in TRANSFERS {
            let env = setup(identities, true);
            let plan = vec![
                mkdir("/pool/show/new"),
                transfer("/disk/show", "/pool/show/new/show"),
            ];
            let run = env.run(plan, ConflictPolicy::Ask);
            assert_eq!(run.failure(), Some(DomainErrorCode::Cycle));
            let kept = env.disk.read_text("/show/s1/e1.mkv");
            assert_eq!(kept.as_deref(), Some("episode"));
            assert!(!env.disk.exists("/show/new/show"));
        }
    }
}

#[test]
fn keeps_a_file_moved_to_another_case_of_its_name() {
    for identities in IDENTITIES {
        let env = setup(identities, false);
        let plan = vec![mv("/disk/a.txt", "/pool/A.txt")];
        let run = env.run(plan, ConflictPolicy::Overwrite);
        assert_eq!(run.failure(), Some(DomainErrorCode::Cycle));
        assert_eq!(env.disk.read_text("/a.txt").as_deref(), Some("content"));
    }
}

#[test]
fn still_moves_files_to_other_names_and_folders_of_the_same_view() {
    for identities in IDENTITIES {
        let env = setup(identities, true);
        let plan = vec![
            mv("/disk/a.txt", "/pool/b.txt"),
            copy("/disk/b.txt", "/pool/B.txt"),
            mv("/disk/show/s1", "/pool/show/s2/s1"),
        ];
        let run = env.run(plan, ConflictPolicy::Overwrite);
        assert!(run.succeeded(), "{:?}", run.outcome);
        let expected = tree(&[
            ("/disk/b.txt", "file content"),
            ("/disk/B.txt", "file content"),
            ("/disk/show", "directory"),
            ("/disk/show/s2", "directory"),
            ("/disk/show/s2/s1", "directory"),
            ("/disk/show/s2/s1/e1.mkv", "file episode"),
        ]);
        assert_eq!(env.tree(), expected);
    }
}

#[test]
fn keeps_the_source_of_a_resumed_move_that_finds_it_at_the_target() {
    for identities in IDENTITIES {
        let env = setup(identities, true);
        let options = RunOptions {
            on_intended: &|_| false,
            ..RunOptions::default()
        };
        let plan = vec![mv("/disk/a.txt", "/pool/show/a.txt")];
        let mut recorded = run_on(&*env.roots, &*env.clock, plan, options).recorded;
        // The recorded step names the source itself through the other view.
        for outcome in recorded.values_mut() {
            if let RecordedOutcome::Started { target, .. } = outcome {
                *target = test_path("/pool/a.txt");
            }
        }
        let options = RunOptions {
            recorded: Some(recorded),
            policy: ConflictPolicy::Overwrite,
            ..RunOptions::default()
        };
        let plan = vec![mv("/disk/a.txt", "/pool/a.txt")];
        let run = run_on(&*env.roots, &*env.clock, plan, options);
        assert_eq!(run.failure(), Some(DomainErrorCode::Cycle));
        assert_eq!(env.disk.read_text("/a.txt").as_deref(), Some("content"));
    }
}

#[test]
fn a_file_does_not_go_from_a_pool_to_the_member_that_holds_it_under_the_same_name() {
    // The pool shows both disks: what is written to the member appears beside the source.
    let env = setup(Identities::Own, true);
    env.disk.seed_file_at("/late.txt", "late", 500);
    let roots = HookedRoots::new(Arc::clone(&env.roots), |moment| {
        if moment.call == Call::Stat && moment.path.to_string() == "/disk/late.txt" {
            return Err(DomainError::new(DomainErrorCode::NotFound, "Not there yet"));
        }
        Ok(())
    });
    let plan = vec![mv("/pool/late.txt", "/disk/late.txt")];
    let run = run_on(&roots, &*env.clock, plan, RunOptions::default());
    assert_eq!(run.failure(), Some(DomainErrorCode::Cycle));
    assert_eq!(env.disk.read_text("/late.txt").as_deref(), Some("late"));
}

/// What fdash itself put into the tree.
fn markers_in(roots: &dyn BlockingRoots) -> Vec<String> {
    let paths = tree_in(roots, &["disk"]).into_keys();
    paths.filter(|path| path.contains(".fdash-")).collect()
}

#[test]
fn leaves_no_marker_in_the_target_while_the_job_waits_for_the_user_and_still_checks_after() {
    let env = setup(Identities::Own, true);
    env.disk
        .seed_file_at("/a%3Ab/x.txt", "x", 500)
        .seed_dir("/a%3Ab/sub");
    let windows = InMemoryVfs::mount_of(&test_path("/windows"), &env.disk, "/")
        .with_identities(Identities::Own)
        .with_capabilities(|windows| {
            windows.name_rules = Some(NameRules {
                charset: NameCharset::Windows,
                requires_utf8: true,
                max_length: 255,
            });
        });
    let roots = InMemoryRootRegistry::new([Arc::clone(&env.disk), Arc::new(windows)]);
    let seen = Mutex::new(Vec::new());
    let options = RunOptions {
        answers: vec![once(ConflictResolution::Rename)],
        on_asked: &|| seen.lock().unwrap().extend(markers_in(&roots)),
        ..RunOptions::default()
    };
    let plan = vec![copy("/disk/a%3Ab", "/windows/a%3Ab/sub/a%3Ab")];
    let run = run_on(&roots, &*env.clock, plan, options);
    assert_eq!(run.questions.len(), 1);
    assert_eq!(seen.into_inner().unwrap(), Vec::<String>::new());
    assert_eq!(run.failure(), Some(DomainErrorCode::Cycle));
    assert_eq!(markers_in(&roots), Vec::<String>::new());
}

#[test]
fn costs_an_ordinary_copy_one_lookup_per_folder_and_leaves_nothing_behind() {
    let clock = Arc::new(FakeClock::new(1_000));
    let media = InMemoryVfs::new(&test_path("/media"), clock.clone());
    for index in 0..100 {
        media.seed_file_at(&format!("/in/f{index}"), "x", 500);
    }
    let backup = InMemoryVfs::new(&test_path("/backup"), clock.clone());
    let roots = Arc::new(InMemoryRootRegistry::new([media, backup].map(Arc::new)));
    let lookups = Arc::new(AtomicUsize::new(0));
    let counted = Arc::clone(&lookups);
    let job = JobId::parse("job-1").unwrap();
    let hooked = HookedRoots::new(roots.clone(), move |moment| {
        let is_lookup = moment.call == Call::Stat && moment.when == When::Before;
        let is_in_source = moment.path.root_id().as_str() == "media";
        if is_lookup && is_in_source && is_partial_file_for(moment.path, &job) {
            counted.fetch_add(1, Ordering::Relaxed);
        }
        Ok(())
    });
    let plan = vec![copy("/media/in", "/backup/in")];
    let run = run_on(&hooked, &*clock, plan, RunOptions::default());
    assert!(run.succeeded(), "{:?}", run.outcome);
    // Before anything is made, when the target folder exists, and with the first file.
    assert!(lookups.load(Ordering::Relaxed) <= 3);
    assert_eq!(tree_in(&*roots, &["backup"]).len(), 101);
}
