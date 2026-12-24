//! No counterpart: the Node core lacks this protection (ADR-0040, 22). A folder was renamed as a whole and
//! its worker killed before it said so; then the user makes a new folder under the old name, with a file of
//! the same name. What the filesystem tells about the two folders differs, but nothing of the new one ever
//! goes into the moved one.

use std::fs;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use fdash_application::testing::{CreationTimes, Identities, InMemoryVfs, test_path};
use fdash_domain::{ConflictPolicy, ConflictResolution, DomainError, DomainErrorCode, Operation};
use fdash_job_runtime::executor::{ExecutionOutcome, ExecutionStatus};

use crate::support::{
    Call, Env, HookedRoots, How, Kill, KillableJob, LocalEnv, Place, Tree, When, copy, delete,
    kills_of, left_alone, mv, rename, succeeded, tree, tree_of,
};

const TIME: i64 = 1_700_000_000_000;
const OLD_BORN: u64 = 1_600_000_000_010_000_000;
const NEW_BORN: u64 = 1_700_000_160_000_000_000;
const OTHER_BORN: u64 = 1_650_000_000_020_000_000;
const OLD_NUMBER: &str = "1:20";

const POLICIES: [(ConflictPolicy, Option<ConflictResolution>); 5] = [
    (ConflictPolicy::Overwrite, None),
    (ConflictPolicy::OverwriteIfNewer, None),
    (ConflictPolicy::Skip, None),
    (ConflictPolicy::Rename, None),
    (ConflictPolicy::Ask, Some(ConflictResolution::Overwrite)),
];

/// What a filesystem says about the folder that was renamed and the new one under its name.
#[derive(Debug, Clone, Copy)]
struct Told {
    by: &'static str,
    times: CreationTimes,
    identities: Identities,
    moved: (&'static str, u64),
    new: (&'static str, u64),
    /// Whether the new folder is certainly another one, as far as the filesystem tells.
    is_certain: bool,
}

const TOLD: [Told; 7] = [
    Told {
        by: "NTFS, ext4: the rename kept the number",
        times: CreationTimes::Certain,
        identities: Identities::Shared,
        moved: (OLD_NUMBER, OLD_BORN),
        new: ("1:30", NEW_BORN),
        is_certain: true,
    },
    Told {
        by: "FAT32 on Windows: the rename changed the number",
        times: CreationTimes::Certain,
        identities: Identities::Shared,
        moved: ("1:77", OLD_BORN),
        new: ("1:30", NEW_BORN),
        is_certain: true,
    },
    Told {
        by: "the new folder got the number of the old one",
        times: CreationTimes::Certain,
        identities: Identities::Shared,
        moved: ("1:77", OLD_BORN),
        new: (OLD_NUMBER, NEW_BORN),
        is_certain: true,
    },
    Told {
        by: "the new folder got the number and the creation time of the old one",
        times: CreationTimes::Certain,
        identities: Identities::Shared,
        moved: ("1:77", OLD_BORN),
        new: (OLD_NUMBER, OLD_BORN),
        is_certain: false,
    },
    Told {
        by: "the rename changed the number and the creation time",
        times: CreationTimes::Certain,
        identities: Identities::Shared,
        moved: ("1:77", OTHER_BORN),
        new: ("1:30", NEW_BORN),
        is_certain: false,
    },
    Told {
        by: "the rename changed the number, and creation times are not kept",
        times: CreationTimes::None,
        identities: Identities::Shared,
        moved: ("1:77", OLD_BORN),
        new: ("1:30", NEW_BORN),
        is_certain: false,
    },
    Told {
        by: "nothing: a network share without numbers and creation times",
        times: CreationTimes::None,
        identities: Identities::None,
        moved: ("1:77", OLD_BORN),
        new: ("1:30", NEW_BORN),
        is_certain: false,
    },
];

/// A plan that renames `/media/<from>` as a whole, and where it goes.
struct Renaming {
    operations: Vec<Operation>,
    from: &'static str,
    to: &'static str,
    /// What the target holds before.
    existing: Option<&'static str>,
}

/// Each with a second step, so there is something left to retry.
fn renamings() -> [Renaming; 3] {
    let last = || mv("/media/z", "/backup/z");
    [
        Renaming {
            operations: vec![mv("/media/d", "/backup/d"), last()],
            from: "/d",
            to: "/backup/d",
            existing: None,
        },
        Renaming {
            operations: vec![rename("/media/d", "e"), last()],
            from: "/d",
            to: "/media/e",
            existing: None,
        },
        Renaming {
            operations: vec![mv("/media/p", "/backup/p"), last()],
            from: "/p/d",
            to: "/backup/p/d",
            existing: Some("/p/there"),
        },
    ]
}

fn setup(told: &Told, renaming: &Renaming) -> Env {
    let told_by = |vfs: InMemoryVfs| {
        let vfs = vfs.with_creation_times(told.times);
        vfs.with_identities(told.identities)
    };
    let one_device = |vfs| told_by(vfs).with_device("media");
    let env = Env::with(TIME + 100_000, told_by, one_device);
    let from = renaming.from;
    env.media
        .seed_file_at(&format!("{from}/a.txt"), "OLD", TIME);
    env.media.seed_file_at("/z", "Z", TIME);
    env.media.reuse_identity(from, OLD_NUMBER);
    env.media.repeat_born(from, OLD_BORN);
    if let Some(existing) = renaming.existing {
        env.backup.seed_file_at(existing, "THERE", TIME);
    }
    env
}

/// The job killed right after the rename, wherever that comes among its changes.
fn killed_after_rename(
    told: &Told,
    renaming: &Renaming,
    policy: ConflictPolicy,
    answer: Option<ConflictResolution>,
) -> (Env, KillableJob) {
    let moved = format!("{}/a.txt", renaming.to);
    let killed = (1..10).map(|at| {
        let env = setup(told, renaming);
        let mut job = KillableJob::new(&env, renaming.operations.clone(), policy, answer);
        let when = When::After;
        job.run(Some(Kill { at, when }));
        (env, job)
    });
    let mut renamed = killed.filter(|(env, _)| env.tree().contains_key(&moved));
    renamed.next().expect("a rename")
}

/// The moved folder and the new one as the filesystem tells of them.
fn tell(env: &Env, told: &Told, renaming: &Renaming) {
    let (root, moved) = match renaming.to.strip_prefix("/backup") {
        Some(moved) => (&env.backup, moved),
        None => (&env.media, renaming.to.strip_prefix("/media").unwrap()),
    };
    root.reuse_identity(moved, told.moved.0);
    root.repeat_born(moved, told.moved.1);
    let from = renaming.from;
    env.media
        .seed_file_at(&format!("{from}/a.txt"), "NEW", TIME + 160_000);
    env.media.reuse_identity(from, told.new.0);
    env.media.repeat_born(from, told.new.1);
}

fn both_folders(renaming: &Renaming) -> Tree {
    let Renaming { from, to, .. } = renaming;
    let mut both = tree(&[
        (&format!("/media{from}"), "directory"),
        (&format!("/media{from}/a.txt"), "file NEW"),
        (to, "directory"),
        (&format!("{to}/a.txt"), "file OLD"),
        ("/backup/z", "file Z"),
    ]);
    if let Some(existing) = renaming.existing {
        both.extend(tree(&[
            ("/media/p", "directory"),
            ("/backup/p", "directory"),
            (&format!("/backup{existing}"), "file THERE"),
        ]));
    }
    both
}

#[test]
fn leaves_a_new_folder_and_the_moved_one_alone() {
    for told in &TOLD {
        for renaming in renamings() {
            for (policy, answer) in POLICIES {
                for how in How::ALL {
                    let at = format!("{}, to {}, {policy:?}, {how:?}", told.by, renaming.to);
                    let (env, mut job) = killed_after_rename(told, &renaming, policy, answer);
                    tell(&env, told, &renaming);
                    let outcome = how.go_on(&mut job);
                    assert_eq!(env.tree(), both_folders(&renaming), "{at}");
                    assert_eq!(outcome, stays(&renaming, 0, &[]), "{at}");
                }
            }
        }
    }
}

fn for_all_kills(changes: usize) -> impl Iterator<Item = (How, Kill)> {
    let kills = move |how| kills_of(changes).map(move |kill| (how, kill));
    How::ALL.into_iter().flat_map(kills)
}

/// Makes a copy or a move from a path to another.
type Take = fn(&str, &str) -> Operation;

/// Where a folder goes item by item, or may.
#[derive(Debug, Clone, Copy)]
struct Way {
    is_one_device: bool,
    /// Whether the target has a folder of the name before.
    is_merged: bool,
    /// Whether a rename changes the number of a file.
    renumbers: bool,
}

const WAYS: [Way; 5] = [
    Way {
        is_one_device: true,
        is_merged: false,
        renumbers: true,
    },
    Way {
        is_one_device: true,
        is_merged: true,
        renumbers: false,
    },
    Way {
        is_one_device: true,
        is_merged: true,
        renumbers: true,
    },
    Way {
        is_one_device: false,
        is_merged: false,
        renumbers: false,
    },
    Way {
        is_one_device: false,
        is_merged: true,
        renumbers: false,
    },
];

/// Takes `/media/d` with `take`, is killed, finds a new folder with a new file there and goes on.
/// `check` gets whether the target had the file when the worker was killed.
fn replaced_after_kill(
    way: Way,
    take: Take,
    (policy, answer): (ConflictPolicy, Option<ConflictResolution>),
    mut check: impl FnMut(&str, bool, &Env),
) {
    let start = || {
        let device = if way.is_one_device { "media" } else { "backup" };
        let env = Env::with(TIME + 100_000, |vfs| vfs, |vfs| vfs.with_device(device));
        env.media.seed_file_at("/d/a.txt", "OLD", TIME);
        env.media.seed_file_at("/z", "Z", TIME);
        if way.is_merged {
            env.backup.seed_file_at("/d/there", "THERE", TIME);
        }
        let operations = vec![take("/media/d", "/backup/d"), take("/media/z", "/backup/z")];
        let job = KillableJob::new(&env, operations, policy, answer);
        (env, job)
    };
    let (_, mut plain) = start();
    plain.run(None);
    for (how, kill) in for_all_kills(plain.changes()) {
        let (env, mut job) = start();
        job.run(Some(kill));
        let was_taken = env.backup.exists("/d/a.txt");
        if way.renumbers && was_taken {
            env.backup.reuse_identity("/d/a.txt", "7:7");
        }
        for left in ["/d/a.txt", "/d"] {
            if env.media.exists(left) {
                env.remove(&format!("/media{left}"));
            }
        }
        env.media.seed_file_at("/d/a.txt", "NEW", TIME + 160_000);
        if how.prepare(&mut job) {
            job.run(None);
        }
        let at = format!("{way:?}, {policy:?}, {how:?}, {kill:?}");
        check(&at, was_taken, &env);
    }
}

#[test]
fn a_move_replaces_nothing_it_already_took_whenever_it_was_killed() {
    for way in WAYS {
        for policy in POLICIES {
            replaced_after_kill(way, mv, policy, |at, was_taken, env| {
                let source = env.media.read_text("/d/a.txt");
                let target = env.backup.read_text("/d/a.txt");
                let numbered = env.backup.read_text("/d/a (2).txt");
                if was_taken {
                    assert_eq!(target.as_deref(), Some("OLD"), "{at}");
                    assert_eq!(source.or(numbered).as_deref(), Some("NEW"), "{at}");
                } else if way.is_one_device {
                    assert_eq!(source.or(target).as_deref(), Some("NEW"), "{at}");
                } else {
                    // Nothing was renamed as a whole, so the job takes what is there now.
                    assert_eq!((source, target.as_deref()), (None, Some("NEW")), "{at}");
                }
            });
        }
    }
}

/// A copy took nothing away, so it goes on with what is at the source now, by the conflict policy.
#[test]
fn a_copy_leaves_the_new_folder_and_keeps_what_the_policy_keeps() {
    let ways = WAYS.into_iter().filter(|way| !way.renumbers);
    for way in ways {
        for policy in POLICIES {
            replaced_after_kill(way, copy, policy, |at, was_taken, env| {
                let source = env.media.read_text("/d/a.txt");
                assert_eq!(source.as_deref(), Some("NEW"), "{at}");
                let target = env.backup.read_text("/d/a.txt");
                let keeps = matches!(policy.0, ConflictPolicy::Skip | ConflictPolicy::Rename);
                if !was_taken {
                    assert_eq!(target.as_deref(), Some("NEW"), "{at}");
                } else if keeps {
                    assert_eq!(target.as_deref(), Some("OLD"), "{at}");
                } else {
                    assert!(matches!(target.as_deref(), Some("OLD" | "NEW")), "{at}");
                }
            });
        }
    }
}

/// A layered filesystem refuses to rename a folder of a lower layer, and gives it another number and
/// creation time when the first item leaves it. That is still the folder of the job, and all of it goes.
#[test]
fn goes_on_with_a_folder_whose_rename_was_refused_after_every_kill() {
    let start = || {
        let env = Env::on_one_device(TIME + 100_000);
        for name in ["a", "b", "c"] {
            env.media.seed_file_at(&format!("/d/{name}"), name, TIME);
        }
        let folder = test_path("/backup/d");
        let refusing = env.hooked(move |moment| {
            let is_folder = *moment.path == folder;
            if moment.call == Call::Rename && moment.when == When::Before && is_folder {
                return Err(DomainError::new(
                    DomainErrorCode::Unsupported,
                    "Another layer",
                ));
            }
            Ok(())
        });
        let operations = vec![mv("/media/d", "/backup/d")];
        let job = KillableJob::new(&refusing, operations, ConflictPolicy::Overwrite, None);
        (env, job)
    };
    let (_, mut plain) = start();
    plain.run(None);
    let moved = tree(&[
        ("/backup/d", "directory"),
        ("/backup/d/a", "file a"),
        ("/backup/d/b", "file b"),
        ("/backup/d/c", "file c"),
    ]);
    for (how, kill) in for_all_kills(plain.changes()) {
        let (env, mut job) = start();
        job.run(Some(kill));
        if env.media.exists("/d") && !env.media.exists("/d/a") {
            env.media.reuse_identity("/d", "9:9");
            env.media.repeat_born("/d", NEW_BORN);
        }
        if how.prepare(&mut job) {
            assert_eq!(job.run(None), Some(succeeded(0, &[])), "{how:?}, {kill:?}");
        }
        assert_eq!(env.tree(), moved, "{how:?}, {kill:?}");
    }
}

/// The job made a folder with a number, because a file has the asked name, and was killed before anything went
/// into it. A copy goes on with the new folder. A move leaves it, also on another device: whether the numbered
/// folder is the renamed one cannot be told.
#[test]
fn a_copy_goes_on_into_its_numbered_folder_and_a_move_does_not() {
    let ways: [(&str, Take); 2] = [("media", copy), ("backup", mv)];
    for (device, take) in ways {
        for how in How::ALL {
            let killed = (1..10).map(|at| {
                let env = Env::with(TIME + 100_000, |vfs| vfs, |vfs| vfs.with_device(device));
                env.media.seed_file_at("/d/a.txt", "OLD", TIME);
                env.backup.seed_file_at("/d", "FILE", TIME);
                let operations = vec![take("/media/d", "/backup/d")];
                let mut job = KillableJob::new(&env, operations, ConflictPolicy::Rename, None);
                let when = When::After;
                job.run(Some(Kill { at, when }));
                (env, job)
            });
            // Right after it made the folder.
            let mut made = killed.filter(|(env, _)| env.backup.exists("/d (2)"));
            let (env, mut job) = made.next().expect("a folder");
            assert!(!env.backup.exists("/d (2)/a.txt"));
            env.remove("/media/d/a.txt");
            env.remove("/media/d");
            env.media.seed_file_at("/d/b.txt", "NEW", TIME + 160_000);
            let outcome = how.go_on(&mut job);
            let mut expected = tree(&[
                ("/media/d", "directory"),
                ("/media/d/b.txt", "file NEW"),
                ("/backup/d", "file FILE"),
                ("/backup/d (2)", "directory"),
            ]);
            if device == "media" {
                assert_eq!(outcome, succeeded(0, &[]), "{how:?}");
                expected.extend(tree(&[("/backup/d (2)/b.txt", "file NEW")]));
            } else {
                let warning = left_alone("/media/d", "/backup/d (2)");
                assert_eq!(outcome, succeeded(0, &[&warning]), "{how:?}");
            }
            assert_eq!(env.tree(), expected, "{device}, {how:?}");
        }
    }
}

/// The same on the disk of this machine, with the answers its filesystem gives.
#[test]
fn leaves_both_folders_alone_on_a_real_disk() {
    for (policy, answer) in POLICIES {
        for how in How::ALL {
            let env = LocalEnv::new();
            let folder = env.path("media", "d");
            let file = folder.join("a.txt");
            fs::create_dir(&folder).unwrap();
            fs::write(&file, "OLD").unwrap();
            fs::write(env.path("media", "z"), "Z").unwrap();
            let operations = vec![mv("/media/d", "/backup/d"), mv("/media/z", "/backup/z")];
            let mut job = KillableJob::new(&env, operations, policy, answer);
            job.run(Some(Kill {
                at: 1,
                when: When::After,
            }));
            assert!(!folder.exists());
            fs::create_dir(&folder).unwrap();
            fs::write(&file, "NEW").unwrap();
            let outcome = how.go_on(&mut job);
            let expected = tree(&[
                ("/media/d", "directory"),
                ("/media/d/a.txt", "file NEW"),
                ("/backup/d", "directory"),
                ("/backup/d/a.txt", "file OLD"),
                ("/backup/z", "file Z"),
            ]);
            assert_eq!(tree_of(&*env.roots()), expected, "{policy:?}, {how:?}");
            let warning = left_alone("/media/d", "/backup/d");
            assert_eq!(outcome, succeeded(0, &[&warning]), "{policy:?}, {how:?}");
        }
    }
}

/// What the outcome says of the folder `/media<from>` that stays, and then `more`.
fn stays(renaming: &Renaming, items_skipped: u64, more: &[&str]) -> ExecutionOutcome {
    let from = format!("/media{}", renaming.from);
    let warning = left_alone(&from, renaming.to);
    let warnings: Vec<&str> = [&[warning.as_str()], more].concat();
    succeeded(items_skipped, &warnings)
}

/// The first attempt took a file into a folder that was there, so its step is recorded; then the user removed
/// that folder, and the second attempt renamed the rest as a whole. The steps of the first say nothing of it.
#[test]
fn leaves_both_folders_alone_when_an_earlier_attempt_took_items_one_by_one() {
    let renaming = Renaming {
        operations: vec![mv("/media/d", "/backup/d"), mv("/media/z", "/backup/z")],
        from: "/d",
        to: "/backup/d",
        existing: None,
    };
    // What cannot be told apart is not covered then (docs/architecture/file-jobs.md, "Still open").
    for told in TOLD.iter().filter(|told| told.is_certain) {
        for how in How::ALL {
            let at = format!("{}, {how:?}", told.by);
            let env = setup(told, &renaming);
            env.media.seed_file_at("/d/0.txt", "FIRST", TIME);
            // Stops the first attempt before it comes to `a.txt`.
            env.media.seed_dir("/d/1");
            env.media.reuse_identity("/d", OLD_NUMBER);
            env.media.repeat_born("/d", OLD_BORN);
            env.backup.seed_file_at("/d/there", "THERE", TIME);
            let is_full = Arc::new(AtomicBool::new(true));
            let fails = Arc::clone(&is_full);
            let refused = test_path("/backup/d/1");
            let hooked = env.hooked(move |moment| {
                let is_refused = *moment.path == refused && moment.when == When::Before;
                if moment.call == Call::Rename && is_refused && fails.load(Ordering::Relaxed) {
                    return Err(DomainError::new(DomainErrorCode::IoError, "No"));
                }
                Ok(())
            });
            let policy = ConflictPolicy::Overwrite;
            let mut job = KillableJob::new(&hooked, renaming.operations.clone(), policy, None);
            let failed = job.run(None).expect("not killed");
            assert!(matches!(failed.status, ExecutionStatus::Failed(_)), "{at}");
            assert!(env.backup.exists("/d/0.txt") && !env.media.exists("/d/0.txt"));
            is_full.store(false, Ordering::Relaxed);
            for path in [
                "/media/d/1",
                "/backup/d/0.txt",
                "/backup/d/there",
                "/backup/d",
            ] {
                env.remove(path);
            }
            assert!(How::Retry.prepare(&mut job), "{at}");
            job.run(Some(Kill {
                at: 1,
                when: When::After,
            }));
            assert!(!env.media.exists("/d"), "{at}");
            tell(&env, told, &renaming);
            let outcome = how.go_on(&mut job);
            assert_eq!(env.tree(), both_folders(&renaming), "{at}");
            assert_eq!(outcome, stays(&renaming, 0, &[]), "{at}");
        }
    }
}

/// A later delete of what the plan emptied does not take the user's new folder along.
#[test]
fn a_later_delete_keeps_the_new_folder() {
    let kept = |path: &str| {
        let message = "Kept, because an earlier step left it or an item in it alone, or its copy was changed or removed";
        format!("{message}: {path}")
    };
    for told in &TOLD {
        for (first, from, to, deleted) in [
            (
                mv("/media/p/d", "/backup/d"),
                "/p/d",
                "/backup/d",
                "/media/p",
            ),
            (
                rename("/media/p/d", "e"),
                "/p/d",
                "/media/p/e",
                "/media/p/d",
            ),
        ] {
            let renaming = Renaming {
                operations: vec![first, delete(deleted)],
                from,
                to,
                existing: None,
            };
            for how in How::ALL {
                let at = format!("{}, to {to}, {how:?}", told.by);
                let policy = ConflictPolicy::Overwrite;
                let (env, mut job) = killed_after_rename(told, &renaming, policy, None);
                tell(&env, told, &renaming);
                if !how.prepare(&mut job) {
                    // Refused: a later step deletes under a name an earlier one gave away.
                    assert_eq!((how, to), (How::Retry, "/media/p/e"), "{at}");
                    continue;
                }
                let outcome = job.run(None).expect("not killed");
                let texts = [&env.media, &env.backup].map(|root| root.read_text("/p/d/a.txt"));
                assert_eq!(texts, [Some("NEW".into()), None], "{at}");
                let tree = env.tree();
                let moved = tree.get(&format!("{to}/a.txt")).map(String::as_str);
                assert_eq!(moved, Some("file OLD"), "{at}");
                let kept = kept(deleted);
                assert_eq!(outcome, stays(&renaming, 1, &[&kept]), "{at}");
            }
        }
    }
}

/// A device number that cannot be read for a moment does not make the target a folder of the job's own.
#[test]
fn leaves_both_folders_alone_when_the_devices_cannot_be_read() {
    let [renaming, ..] = renamings();
    for told in &TOLD {
        for how in How::ALL {
            let at = format!("{}, {how:?}", told.by);
            let env = setup(told, &renaming);
            let hides = Arc::new(AtomicBool::new(false));
            let roots = HookedRoots::new(Arc::clone(&env.roots), |_| Ok(()));
            let hiding = env.over(roots.hiding_devices(&hides));
            let policy = ConflictPolicy::Overwrite;
            let mut job = KillableJob::new(&hiding, renaming.operations.clone(), policy, None);
            job.run(Some(Kill {
                at: 1,
                when: When::After,
            }));
            assert!(!env.media.exists("/d"), "{at}");
            tell(&env, told, &renaming);
            hides.store(true, Ordering::Relaxed);
            let outcome = how.go_on(&mut job);
            assert_eq!(env.tree(), both_folders(&renaming), "{at}");
            assert_eq!(outcome, stays(&renaming, 0, &[]), "{at}");
        }
    }
}
