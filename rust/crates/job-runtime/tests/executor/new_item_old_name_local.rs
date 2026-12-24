//! Counterpart of `packages/job-runtime/src/executor/new-item-old-name-local.test.ts`: `new_item_old_name`
//! on a real disk, with a file number that the filesystem itself gave to the new file (ext4 does so at
//! once, NTFS never). Where it does not, a case proves less than it says; the one in memory proves it.

use std::fs::{self, File};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::{Duration, SystemTime};

use fdash_domain::{ConflictPolicy, Operation};
use fdash_job_runtime::executor::{ExecutionOutcome, ExecutionStatus};

use crate::support::{
    How, Kill, KillableJob, LocalEnv, Place, Tree, When, kills_of, mv, succeeded, tree, tree_of,
};

const OVERWRITING: [ConflictPolicy; 2] =
    [ConflictPolicy::Overwrite, ConflictPolicy::OverwriteIfNewer];

fn plan() -> Vec<Operation> {
    vec![mv("/media/app.log", "/backup/app.log")]
}

/// These tests take turns: the files of another one would take the number that one waits for.
static TURN: Mutex<()> = Mutex::new(());

fn turn() -> MutexGuard<'static, ()> {
    TURN.lock().unwrap_or_else(PoisonError::into_inner)
}

/// The file `/media/app.log` on a real disk.
struct Disk {
    env: LocalEnv,
    file: PathBuf,
}

#[cfg(unix)]
fn number_of(file: &Path) -> u64 {
    use std::os::unix::fs::MetadataExt as _;
    fs::metadata(file).unwrap().ino()
}

/// NTFS never gives a number again, so there is none to wait for.
#[cfg(windows)]
fn number_of(_: &Path) -> u64 {
    0
}

fn set_time(file: &Path, seconds: u64) {
    let time = SystemTime::UNIX_EPOCH + Duration::from_secs(seconds);
    let file = File::options().write(true).open(file).unwrap();
    file.set_modified(time).unwrap();
}

impl Disk {
    fn new() -> Self {
        let env = LocalEnv::apart();
        let file = env.path("media", "app.log");
        Self { env, file }
    }

    /// Writes the file at once, so its creation and change time are equal, or adds to it later.
    fn write(&self, content: &str, grown: bool) {
        if !grown {
            fs::write(&self.file, content).unwrap();
            return;
        }
        let time = || fs::metadata(&self.file).unwrap().modified().unwrap();
        fs::write(&self.file, content.get(..3).unwrap()).unwrap();
        let first = time();
        // File times move in steps of some milliseconds.
        while time() == first {
            thread::sleep(Duration::from_millis(5));
            fs::write(&self.file, content).unwrap();
        }
    }

    /// Writes a new file until it has the number `number`, which a deleted one had.
    fn write_with_number(&self, content: &str, grown: bool, number: u64) {
        self.write(content, grown);
        for attempt in 0..200 {
            if number_of(&self.file) == number {
                return;
            }
            fs::remove_file(&self.file).unwrap();
            // Takes the number the last one had, so that the next one gets another.
            self.fill(&attempt.to_string());
            self.write(content, grown);
        }
    }

    /// Makes a file that only takes a number, and answers its time.
    fn fill(&self, name: &str) -> SystemTime {
        let file = self.file.with_file_name(format!("filler-{name}"));
        // Not empty: Windows keeps the time of an empty file that is written empty again.
        fs::write(&file, "x").unwrap();
        fs::metadata(&file).unwrap().modified().unwrap()
    }

    /// The number of the file, to be used again. File times move in steps of some milliseconds, and the
    /// job may take less than one: only a file made in a later step can be told from this one.
    fn number(&self) -> u64 {
        let now = self.fill("time");
        while self.fill("time") == now {
            thread::sleep(Duration::from_millis(1));
        }
        number_of(&self.file)
    }

    fn job(&self, plan: Vec<Operation>, policy: ConflictPolicy) -> KillableJob {
        KillableJob::new(&self.env, plan, policy, None)
    }

    /// Everything but the files that only took a number.
    fn tree(&self) -> Tree {
        let mut left = tree_of(&*self.env.roots());
        left.retain(|path, _| !path.starts_with("/media/filler-"));
        left
    }
}

/// The third change takes the source.
const SOURCE_GONE: Option<Kill> = Some(Kill {
    at: 3,
    when: When::After,
});

fn assert_left_alone(outcome: &ExecutionOutcome, at: &str) {
    assert_eq!(outcome.status, ExecutionStatus::Succeeded, "{at}");
    let warnings = outcome.result.warnings.as_ref().map_or(0, Vec::len);
    assert_eq!(warnings, 1, "{at}: {outcome:?}");
}

#[test]
fn leaves_a_new_file_with_the_old_number_alone() {
    let _turn = turn();
    for how in How::ALL {
        for policy in OVERWRITING {
            for (old, now) in [(false, false), (false, true), (true, false), (true, true)] {
                let at = format!("{how:?}, {policy:?}, old grew: {old}, new grew: {now}");
                let disk = Disk::new();
                disk.write("OLD LOG", old);
                let number = disk.number();
                let mut job = disk.job(plan(), policy);
                job.run(SOURCE_GONE);
                let copied = tree(&[("/backup/app.log", "file OLD LOG")]);
                assert_eq!(disk.tree(), copied, "{at}");
                disk.write_with_number("a new log", now, number);
                assert_left_alone(&how.go_on(&mut job), &at);
                let both = tree(&[
                    ("/media/app.log", "file a new log"),
                    ("/backup/app.log", "file OLD LOG"),
                ]);
                assert_eq!(disk.tree(), both, "{at}");
            }
        }
    }
}

#[test]
fn leaves_a_new_file_alone_when_the_user_changed_the_copy() {
    let _turn = turn();
    for how in How::ALL {
        for policy in OVERWRITING {
            for is_edited in [false, true] {
                let at = format!("{how:?}, {policy:?}, edited: {is_edited}");
                let disk = Disk::new();
                disk.write("OLD LOG", false);
                let number = disk.number();
                let mut job = disk.job(plan(), policy);
                job.run(SOURCE_GONE);
                let copy = disk.env.path("backup", "app.log");
                let content = if is_edited {
                    fs::write(&copy, "OLD LOG and a note").unwrap();
                    "file OLD LOG and a note"
                } else {
                    set_time(&copy, 1_600_000_000);
                    "file OLD LOG"
                };
                disk.write_with_number("a new log", false, number);
                assert_left_alone(&how.go_on(&mut job), &at);
                let both = tree(&[
                    ("/media/app.log", "file a new log"),
                    ("/backup/app.log", content),
                ]);
                assert_eq!(disk.tree(), both, "{at}");
            }
        }
    }
}

/// A job that moves two files, the first one over a file of the same size and time, and is cancelled
/// right before its third change.
fn cancelled_move(policy: ConflictPolicy) -> (Disk, KillableJob) {
    let disk = Disk::new();
    let target = disk.env.path("backup", "app.log");
    fs::write(&target, "OLD COP").unwrap();
    set_time(&target, 1_600_000_000);
    disk.write("OLD LOG", false);
    set_time(&disk.file, 1_600_000_001);
    fs::write(disk.env.path("media", "b.log"), "SECOND").unwrap();
    let plan = vec![
        mv("/media/app.log", "/backup/app.log"),
        mv("/media/b.log", "/backup/b.log"),
    ];
    let job = disk.job(plan, policy);
    (disk, job)
}

/// The first file is copied, the second one is on its way: the job still removes the first source.
/// Answers whether it had by `kill`.
fn check_cancelled(how: How, policy: ConflictPolicy, kill: Kill, is_new_file: bool) -> bool {
    let at = format!("{how:?}, {policy:?}, {kill:?}, new file: {is_new_file}");
    let (disk, mut job) = cancelled_move(policy);
    let number = disk.number();
    job.run_cancelled(Some(kill), Some(3));
    let is_gone = !disk.file.exists();
    let has_new_file = is_gone && is_new_file;
    if has_new_file {
        disk.write_with_number("a new log", false, number);
    }
    if how.prepare(&mut job) {
        let outcome = job.run(None).expect("not killed");
        assert_eq!(outcome.status, ExecutionStatus::Succeeded, "{at}");
    }
    let mut left = disk.tree();
    // A copy cut off before it was recorded as made may stay at both places, as before.
    let stayed = left
        .get("/media/app.log")
        .is_some_and(|item| item == "file OLD LOG");
    if policy == ConflictPolicy::OverwriteIfNewer && stayed {
        left.remove("/media/app.log");
    }
    let mut expected = tree(&[
        ("/backup/app.log", "file OLD LOG"),
        ("/backup/b.log", "file SECOND"),
    ]);
    if has_new_file {
        expected.insert("/media/app.log".into(), "file a new log".into());
    }
    assert_eq!(left, expected, "{at}");
    is_gone
}

#[test]
fn loses_nothing_of_a_cancelled_move_over_a_file_of_the_same_size() {
    let _turn = turn();
    for how in How::ALL {
        for (policy, is_new_file) in [
            (ConflictPolicy::Overwrite, true),
            (ConflictPolicy::OverwriteIfNewer, true),
            (ConflictPolicy::Overwrite, false),
        ] {
            let (_disk, mut whole) = cancelled_move(policy);
            whole.run_cancelled(None, Some(3));
            let check = |kill| check_cancelled(how, policy, kill, is_new_file);
            let gone = kills_of(whole.changes()).map(check).filter(|&gone| gone);
            assert!(gone.count() > 0, "{how:?}, {policy:?}");
        }
    }
}

#[test]
fn takes_an_untouched_source_written_at_once_without_a_warning_after_every_kill() {
    let _turn = turn();
    for how in How::ALL {
        for policy in [
            ConflictPolicy::Overwrite,
            ConflictPolicy::OverwriteIfNewer,
            ConflictPolicy::Skip,
        ] {
            let disk = Disk::new();
            disk.write("OLD LOG", false);
            let mut whole = disk.job(plan(), policy);
            whole.run(None);
            for kill in kills_of(whole.changes()) {
                let at = format!("{how:?}, {policy:?}, {kill:?}");
                let disk = Disk::new();
                disk.write("OLD LOG", false);
                let mut job = disk.job(plan(), policy);
                job.run(Some(kill));
                if how.prepare(&mut job) {
                    assert_eq!(job.run(None), Some(succeeded(0, &[])), "{at}");
                }
                let moved = tree(&[("/backup/app.log", "file OLD LOG")]);
                assert_eq!(disk.tree(), moved, "{at}");
            }
        }
    }
}
