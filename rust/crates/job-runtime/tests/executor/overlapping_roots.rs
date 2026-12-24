//! Counterpart of `packages/job-runtime/src/executor/overlapping-roots.test.ts`. `/media` is
//! `/disk/media` mounted once more, so one file has two paths and no rename leads from one to the other
//! (a container with separate bind mounts).

use std::sync::Arc;

use fdash_application::ports::BlockingRoots;
use fdash_application::testing::{FakeClock, InMemoryRootRegistry, InMemoryVfs, test_path};
use fdash_domain::{ConflictPolicy, DomainErrorCode, JobStepStatus, Operation};

use crate::support::{HookedRoots, PlanRun, RunOptions, TRANSFERS, mv, run_on};

struct Overlapping {
    clock: Arc<FakeClock>,
    disk: Arc<InMemoryVfs>,
    media: Arc<InMemoryVfs>,
    roots: Arc<dyn BlockingRoots>,
}

fn setup() -> Overlapping {
    let clock = Arc::new(FakeClock::new(1_000));
    let disk = InMemoryVfs::new(&test_path("/disk"), clock.clone())
        .with_capabilities(|disk| disk.supports_symlinks = true);
    disk.seed_file_at("/media/a.txt", "content", 500)
        .seed_file_at("/media/show/s1/e1.mkv", "episode", 500);
    let media = InMemoryVfs::mount_of(&test_path("/media"), &disk, "/media")
        .with_capabilities(|media| media.supports_symlinks = true);
    let (disk, media) = (Arc::new(disk), Arc::new(media));
    let all = [Arc::clone(&disk), Arc::clone(&media)];
    Overlapping {
        roots: Arc::new(InMemoryRootRegistry::new(all)),
        clock,
        disk,
        media,
    }
}

impl Overlapping {
    fn run(&self, plan: Vec<Operation>, policy: ConflictPolicy) -> PlanRun {
        let options = RunOptions {
            policy,
            ..RunOptions::default()
        };
        run_on(&*self.roots, &*self.clock, plan, options)
    }
}

const POLICIES: [ConflictPolicy; 5] = [
    ConflictPolicy::Overwrite,
    ConflictPolicy::Skip,
    ConflictPolicy::Rename,
    ConflictPolicy::OverwriteIfNewer,
    ConflictPolicy::Ask,
];

#[test]
fn refuses_a_file_onto_itself_and_keeps_it() {
    for policy in POLICIES {
        for transfer in TRANSFERS {
            let env = setup();
            let run = env.run(vec![transfer("/disk/media/a.txt", "/media/a.txt")], policy);
            assert_eq!(run.failure(), Some(DomainErrorCode::Cycle), "{policy:?}");
            assert_eq!(run.questions, []);
            let kept = env.disk.read_text("/media/a.txt");
            assert_eq!(kept.as_deref(), Some("content"));
        }
    }
}

#[test]
fn refuses_a_folder_onto_itself_and_keeps_its_files() {
    for policy in POLICIES {
        for transfer in TRANSFERS {
            let env = setup();
            let run = env.run(vec![transfer("/media/show", "/disk/media/show")], policy);
            assert_eq!(run.failure(), Some(DomainErrorCode::Cycle), "{policy:?}");
            let kept = env.disk.read_text("/media/show/s1/e1.mkv");
            assert_eq!(kept.as_deref(), Some("episode"));
        }
    }
}

#[test]
fn still_moves_a_file_to_another_folder_through_the_other_root() {
    let env = setup();
    let plan = vec![mv("/disk/media/a.txt", "/media/show/a.txt")];
    let run = env.run(plan, ConflictPolicy::Ask);
    assert!(run.succeeded(), "{:?}", run.outcome);
    let moved = env.disk.read_text("/media/show/a.txt");
    assert_eq!(moved.as_deref(), Some("content"));
    assert!(!env.disk.exists("/media/a.txt"));
}

#[test]
fn keeps_the_source_when_the_copy_turns_out_to_be_the_source_itself() {
    let env = setup();
    // The roots cannot tell before (a filesystem that answers late); the last check still holds.
    let roots = HookedRoots::new(Arc::clone(&env.roots), |_| Ok(())).without_same_entry();
    let options = RunOptions {
        policy: ConflictPolicy::Overwrite,
        ..RunOptions::default()
    };
    let plan = vec![mv("/disk/media/a.txt", "/media/a.txt")];
    let run = run_on(&roots, &*env.clock, plan, options);
    assert_ne!(run.failure(), None);
    let kept = env.disk.read_text("/media/a.txt");
    assert_eq!(kept.as_deref(), Some("content"));
}

#[test]
fn refuses_a_folder_into_itself_before_the_target_exists() {
    for transfer in TRANSFERS {
        let env = setup();
        let plan = vec![transfer("/disk/media/show", "/media/show/s1/show")];
        let run = env.run(plan, ConflictPolicy::Ask);
        assert_eq!(run.failure(), Some(DomainErrorCode::Cycle));
        assert_eq!(run.intended, []);
        assert!(!env.media.exists("/show/s1/show"));
    }
}

#[test]
fn refuses_a_folder_into_itself_when_the_target_root_is_a_folder_inside_it() {
    for transfer in TRANSFERS {
        let env = setup();
        // The parents of the root `/media` are not visible, only the walk of `/disk/media` meets it.
        let plan = vec![transfer("/disk/media", "/media/copy")];
        let run = env.run(plan, ConflictPolicy::Ask);
        assert_eq!(run.failure(), Some(DomainErrorCode::Cycle));
        let is_done = |(_, status): &(&str, JobStepStatus)| *status == JobStepStatus::Done;
        assert!(!run.ended().iter().any(is_done));
        assert!(!env.media.exists("/copy"));
        let kept = env.disk.read_text("/media/a.txt");
        assert_eq!(kept.as_deref(), Some("content"));
    }
}
