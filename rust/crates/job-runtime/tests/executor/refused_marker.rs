//! Counterpart of `packages/job-runtime/src/executor/refused-marker.test.ts`. Merges into folders the
//! job may not write itself, though it may write some below them.

use std::sync::{Arc, Mutex};

use fdash_application::ports::BlockingRoots;
use fdash_application::testing::{
    FakeClock, Identities, InMemoryRootRegistry, InMemoryVfs, test_path,
};
use fdash_domain::{
    ConflictPolicy, ConflictResolution, DomainError, DomainErrorCode, NameCharset, NameRules,
};

use crate::support::{
    HookedRoots, RunOptions, TRANSFERS, Tree, copy, for_all, mv, once, run_on, tree, tree_in,
};

/// Refuses every change of the entries of the folders `closed`, like a mode of 0555.
fn close(
    roots: &Arc<InMemoryRootRegistry>,
    closed: &'static [&'static str],
    code: DomainErrorCode,
) -> HookedRoots {
    HookedRoots::new(roots.clone(), move |moment| {
        let folder = moment.path.parent().map(|folder| folder.to_string());
        let is_closed = folder.is_some_and(|folder| closed.contains(&folder.as_str()));
        if moment.call.changes_files() && is_closed {
            return Err(DomainError::new(code, "Refused by the filesystem"));
        }
        Ok(())
    })
}

struct Merge {
    clock: Arc<FakeClock>,
    media: Arc<InMemoryVfs>,
    target: Arc<InMemoryVfs>,
    roots: Arc<InMemoryRootRegistry>,
}

fn setup(is_one_device: bool) -> Merge {
    let clock = Arc::new(FakeClock::new(1_000));
    let media = InMemoryVfs::new(&test_path("/media"), clock.clone()).with_device("media");
    media
        .seed_file_at("/x/movies/m.mkv", "movie", 500)
        .seed_file_at("/x/shows/s1/e1.mkv", "episode", 500);
    let device = if is_one_device { "media" } else { "other" };
    let target = InMemoryVfs::new(&test_path("/target"), clock.clone()).with_device(device);
    target
        .seed_file_at("/x/movies/old.mkv", "old", 500)
        .seed_dir("/x/shows/s1");
    let (media, target) = (Arc::new(media), Arc::new(target));
    let all = [Arc::clone(&media), Arc::clone(&target)];
    Merge {
        roots: Arc::new(InMemoryRootRegistry::new(all)),
        clock,
        media,
        target,
    }
}

impl Merge {
    fn tree(&self) -> Tree {
        tree_in(&*self.roots, &["media", "target"])
    }
}

fn markers_in(roots: &dyn BlockingRoots, id: &str) -> Vec<String> {
    let paths = tree_in(roots, &[id]).into_keys();
    paths.filter(|path| path.contains(".fdash-")).collect()
}

const REFUSALS: [DomainErrorCode; 2] = [
    DomainErrorCode::PermissionDenied,
    DomainErrorCode::RootReadOnly,
];

#[test]
fn transfers_what_goes_below_a_folder_that_cannot_be_written() {
    for transfer in TRANSFERS {
        for is_one_device in [true, false] {
            for code in REFUSALS {
                let env = setup(is_one_device);
                let closed = close(&env.roots, &["/target/x", "/target/x/shows"], code);
                let plan = vec![transfer("/media/x", "/target/x")];
                let is_copy = plan == [copy("/media/x", "/target/x")];
                let run = run_on(&closed, &*env.clock, plan, RunOptions::default());
                let case = format!("copy: {is_copy}, one device: {is_one_device}, {code:?}");
                assert!(run.succeeded(), "{case}: {:?}", run.outcome);
                let expected = tree(&[
                    ("/target/x", "directory"),
                    ("/target/x/movies", "directory"),
                    ("/target/x/movies/m.mkv", "file movie"),
                    ("/target/x/movies/old.mkv", "file old"),
                    ("/target/x/shows", "directory"),
                    ("/target/x/shows/s1", "directory"),
                    ("/target/x/shows/s1/e1.mkv", "file episode"),
                ]);
                assert_eq!(tree_in(&*env.roots, &["target"]), expected, "{case}");
                assert_eq!(env.media.exists("/x"), is_copy, "{case}");
            }
        }
    }
}

#[test]
fn ends_when_all_files_are_skipped() {
    for transfer in TRANSFERS {
        let env = setup(false);
        env.target
            .seed_file_at("/x/movies/m.mkv", "mine", 500)
            .seed_file_at("/x/shows/s1/e1.mkv", "mine", 500);
        let folders = &[
            "/target/x",
            "/target/x/movies",
            "/target/x/shows",
            "/target/x/shows/s1",
        ];
        let closed = close(&env.roots, folders, DomainErrorCode::PermissionDenied);
        let before = env.tree();
        let options = RunOptions {
            policy: ConflictPolicy::Skip,
            ..RunOptions::default()
        };
        let plan = vec![transfer("/media/x", "/target/x")];
        let run = run_on(&closed, &*env.clock, plan, options);
        assert!(run.succeeded(), "{:?}", run.outcome);
        assert_eq!(run.skipped(), 2);
        assert_eq!(env.tree(), before);
    }
}

#[test]
fn goes_on_after_a_resume_and_after_a_question() {
    for transfer in TRANSFERS {
        let env = setup(false);
        let code = DomainErrorCode::PermissionDenied;
        let closed = close(&env.roots, &["/target/x"], code);
        env.target
            .seed_file_at("/x/movies/m.mkv", "an older one", 1);
        let plan = vec![transfer("/media/x", "/target/x")];
        let seen = Mutex::new(Vec::new());
        let options = RunOptions {
            answers: vec![once(ConflictResolution::Overwrite)],
            on_asked: &|| {
                seen.lock()
                    .unwrap()
                    .extend(markers_in(&*env.roots, "target"));
            },
            on_ended: &|_| false,
            ..RunOptions::default()
        };
        let first = run_on(&closed, &*env.clock, plan.clone(), options);
        let options = RunOptions {
            recorded: Some(first.recorded),
            ..RunOptions::default()
        };
        let second = run_on(&closed, &*env.clock, plan, options);
        assert!(second.succeeded(), "{:?}", second.outcome);
        assert_eq!(seen.into_inner().unwrap(), Vec::<String>::new());
        let text = |path| env.target.read_text(path);
        assert_eq!(text("/x/movies/m.mkv").as_deref(), Some("movie"));
        assert_eq!(text("/x/shows/s1/e1.mkv").as_deref(), Some("episode"));
        assert_eq!(markers_in(&*env.roots, "target"), Vec::<String>::new());
    }
}

#[test]
fn still_fails_when_something_has_to_be_made_in_a_folder_that_cannot_be_written() {
    let env = setup(false);
    env.media.seed_file_at("/x/new.txt", "new", 500);
    let code = DomainErrorCode::PermissionDenied;
    let closed = close(&env.roots, &["/target/x"], code);
    let plan = vec![copy("/media/x", "/target/x")];
    let run = run_on(&closed, &*env.clock, plan, RunOptions::default());
    assert_eq!(run.failure(), Some(code));
}

const IDENTITIES: [Identities; 2] = [Identities::Own, Identities::None];

/// The root `/disk` and the pool `/pool` that shows it, each with identities of its own or none.
fn disk_and_pool(
    clock: &Arc<FakeClock>,
    identities: Identities,
    seed: impl FnOnce(&InMemoryVfs),
    name_rules: Option<NameRules>,
) -> Arc<InMemoryRootRegistry> {
    let disk = InMemoryVfs::new(&test_path("/disk"), clock.clone()).with_identities(identities);
    seed(&disk);
    let pool = InMemoryVfs::mount_of(&test_path("/pool"), &disk, "/")
        .with_device("pool")
        .with_identities(identities)
        .with_capabilities(|pool| pool.name_rules = name_rules);
    Arc::new(InMemoryRootRegistry::new([disk, pool].map(Arc::new)))
}

#[test]
fn a_move_of_folders_alone_keeps_them_when_they_may_be_the_target_itself() {
    for identities in IDENTITIES {
        let clock = Arc::new(FakeClock::new(1_000));
        let seed = |disk: &InMemoryVfs| {
            disk.seed_dir("/x/empty");
        };
        let roots = disk_and_pool(&clock, identities, seed, None);
        let code = DomainErrorCode::RootReadOnly;
        let closed = close(&roots, &["/pool/x", "/pool/x/empty"], code);
        let before = tree_in(&*roots, &["disk"]);
        let plan = vec![mv("/disk/x", "/pool/x")];
        let run = run_on(&closed, &*clock, plan, RunOptions::default());
        assert_eq!(run.failure(), Some(code));
        assert_eq!(tree_in(&*roots, &["disk"]), before);
    }
}

#[test]
fn a_folder_goes_into_the_one_above_it_because_that_ends() {
    let clock = Arc::new(FakeClock::new(1_000));
    let disk = Arc::new(InMemoryVfs::new(&test_path("/disk"), clock.clone()));
    disk.seed_file_at("/top/sub/sub/f.txt", "f", 500)
        .seed_file_at("/top/other/o.txt", "o", 500);
    let roots = Arc::new(InMemoryRootRegistry::new([Arc::clone(&disk)]));
    let closed = close(&roots, &["/disk/top"], DomainErrorCode::PermissionDenied);
    let plan = vec![copy("/disk/top/sub", "/disk/top")];
    let run = run_on(&closed, &*clock, plan, RunOptions::default());
    assert!(run.succeeded(), "{:?}", run.outcome);
    assert_eq!(disk.read_text("/top/sub/f.txt").as_deref(), Some("f"));
}

#[test]
fn refuses_a_folder_into_itself_below_a_folder_that_cannot_be_written() {
    for identities in IDENTITIES {
        for transfer in TRANSFERS {
            for is_asked in [false, true] {
                let clock = Arc::new(FakeClock::new(1_000));
                let seed = |disk: &InMemoryVfs| {
                    let first = if is_asked { "/show/a?b" } else { "/show/a_b" };
                    disk.seed_file_at(first, "asked about", 500)
                        .seed_file_at("/show/s1/e1.mkv", "episode", 500)
                        // The target: it refuses the marker, only `s1` and `deep/in` below it accept one.
                        .seed_dir("/show/into/s1")
                        .seed_file_at("/show/deep/in/f.txt", "f", 500)
                        .seed_dir("/show/into/deep/in");
                };
                let rules = NameRules {
                    charset: NameCharset::Windows,
                    requires_utf8: true,
                    max_length: 255,
                };
                let roots = disk_and_pool(&clock, identities, seed, Some(rules));
                let closed = close(
                    &roots,
                    &["/pool/show/into", "/pool/show/into/deep"],
                    DomainErrorCode::PermissionDenied,
                );
                let before = tree_in(&*roots, &["disk"]);
                let options = RunOptions {
                    policy: ConflictPolicy::Overwrite,
                    answers: vec![for_all(ConflictResolution::Skip)],
                    ..RunOptions::default()
                };
                let plan = vec![transfer("/disk/show", "/pool/show/into")];
                let run = run_on(&closed, &*clock, plan, options);
                let case = format!("{identities:?}, asked: {is_asked}");
                assert_eq!(run.failure(), Some(DomainErrorCode::Cycle), "{case}");
                assert_eq!(run.questions.len(), usize::from(is_asked), "{case}");
                assert_eq!(tree_in(&*roots, &["disk"]), before, "{case}");
            }
        }
    }
}
