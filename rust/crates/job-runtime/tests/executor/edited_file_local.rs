//! The edit of a file on a real disk: what of the file goes along, and who may stop it.

use std::fs;

use fdash_domain::{EditPiece, EntryName, FileEdit, Operation};

use crate::support::{
    Call, HookedRoots, IntoOperation as _, LocalEnv, Place as _, PlanRun, RunOptions, When,
    edit_of, names_in, run_on, write,
};

const OLD: &str = "old tag, music";
const NEW: &str = "new, music";
const TIME: i64 = 1_700_000_000_123;

fn setup() -> LocalEnv {
    let env = LocalEnv::new();
    env.put("media", "/a.mp3", OLD, TIME);
    env
}

/// What `stat` says about its time, which `put` sets a little before the millisecond.
fn retag() -> FileEdit {
    edit_of("/media/a.mp3", OLD, TIME - 1, 7, "new")
}

fn run(env: &LocalEnv, operation: Operation) -> PlanRun {
    let options = RunOptions {
        policy: fdash_domain::ConflictPolicy::Overwrite,
        ..RunOptions::default()
    };
    let run = run_on(&*env.roots(), &*env.clock(), vec![operation], options);
    assert!(run.succeeded(), "{:?}", run.outcome);
    run
}

fn text(env: &LocalEnv) -> String {
    fs::read_to_string(env.path("media", "a.mp3")).unwrap()
}

fn assert_left(env: &LocalEnv, run: &PlanRun, reason: &str) {
    assert_eq!(text(env), OLD);
    assert_eq!(run.skipped(), 1);
    let warning = run.warnings.first().unwrap();
    assert!(warning.contains(reason), "{warning}");
    let names = names_in(&*env.roots(), "/media");
    assert!(
        !names.iter().any(|name| name.contains("partial")),
        "{names:?}"
    );
}

#[test]
fn replaces_a_file() {
    let env = setup();
    let run = run(&env, retag().into_operation());
    assert_eq!(text(&env), NEW);
    assert_eq!(run.warnings, [""; 0]);
    assert_eq!(names_in(&*env.roots(), "/media"), ["a.mp3"]);
}

#[test]
fn keeps_the_time_to_the_last_digit_when_told() {
    let env = setup();
    let time = || {
        let found = fs::metadata(env.path("media", "a.mp3")).unwrap();
        found.modified().unwrap()
    };
    let before = time();
    let mut kept = retag();
    kept.keep_time = true;
    run(&env, kept.into_operation());
    assert_eq!((text(&env).as_str(), time()), (NEW, before));
}

#[test]
fn moves_the_content_of_a_large_file() {
    let env = LocalEnv::new();
    let music: String =
        (100_000..700_000).fold(String::new(), |text, n: u32| text + &n.to_string());
    let old = format!("tag{music}");
    env.put("media", "/a.mp3", &old, TIME);
    let mut edit = edit_of("/media/a.mp3", &old, TIME - 1, 3, "a longer tag");
    let zeros = EditPiece::Zeros { length: 3_000_000 };
    edit.pieces.insert(1, zeros);
    run(&env, edit.into_operation());
    let new = fs::read(env.path("media", "a.mp3")).unwrap();
    let (tag, rest) = new.split_at(12);
    let (zeros, kept) = rest.split_at(3_000_000);
    assert_eq!(tag, b"a longer tag");
    assert!(zeros.iter().all(|byte| *byte == 0));
    assert!(kept == music.as_bytes());
}

#[test]
fn separates_a_file_from_its_other_names_only_when_told() {
    let env = setup();
    let other = env.path("media", "other.mp3");
    fs::hard_link(env.path("media", "a.mp3"), &other).unwrap();
    assert_left(&env, &run(&env, retag().into_operation()), "hard links");
    let mut agreed = retag();
    agreed.may_separate_links = true;
    run(&env, agreed.into_operation());
    assert_eq!(text(&env), NEW);
    assert_eq!(fs::read_to_string(other).unwrap(), OLD);
}

#[test]
fn leaves_a_read_only_file() {
    let env = setup();
    let path = env.path("media", "a.mp3");
    let before = fs::metadata(&path).unwrap().permissions();
    let mut read_only = before.clone();
    read_only.set_readonly(true);
    fs::set_permissions(&path, read_only).unwrap();
    assert_left(&env, &run(&env, retag().into_operation()), "read-only");
    fs::set_permissions(&path, before).unwrap();
}

/// A file that this user may read but not write, in a folder where they may do all. `false` for the superuser,
/// who may write everything.
fn forbid_writing(env: &LocalEnv) -> bool {
    let path = env.path("media", "a.mp3");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt as _;
        // The group may write, the owner may not.
        fs::set_permissions(&path, fs::Permissions::from_mode(0o424)).unwrap();
    }
    #[cfg(windows)]
    {
        let mut icacls = std::process::Command::new("icacls");
        let denied = icacls.arg(&path).args(["/deny", "*S-1-1-0:(WD)"]).output();
        assert!(denied.unwrap().status.success());
    }
    fs::OpenOptions::new().append(true).open(&path).is_err()
}

#[test]
fn leaves_a_file_that_this_user_may_not_write() {
    let env = setup();
    if !forbid_writing(&env) {
        return;
    }
    assert_left(
        &env,
        &run(&env, retag().into_operation()),
        "does not allow it",
    );
    // One that is written anew goes, as the user decided, and what forbids it stays.
    run(&env, write("/media/a.mp3", NEW));
    assert_eq!(text(&env), NEW);
    let path = env.path("media", "a.mp3");
    assert!(fs::OpenOptions::new().append(true).open(path).is_err());
}

#[cfg(windows)]
#[test]
fn a_file_keeps_its_name_when_the_plan_writes_it_in_another_case() {
    for write_anew in [false, true] {
        let env = setup();
        let edited = edit_of("/media/A.MP3", OLD, TIME - 1, 7, "new").into_operation();
        run(
            &env,
            if write_anew {
                write("/media/A.MP3", NEW)
            } else {
                edited
            },
        );
        assert_eq!(text(&env), NEW);
        assert_eq!(names_in(&*env.roots(), "/media"), ["a.mp3"]);
    }
}

#[test]
fn leaves_a_file_that_a_program_writes() {
    let env = setup();
    let writer = fs::OpenOptions::new()
        .append(true)
        .open(env.path("media", "a.mp3"))
        .unwrap();
    let run = run(&env, retag().into_operation());
    drop(writer);
    assert_left(&env, &run, "another program uses it");
}

#[test]
fn edits_a_file_whose_name_is_no_text() {
    let env = setup();
    #[cfg(unix)]
    let name = EntryName::from_bytes(b"\xff.mp3").unwrap();
    #[cfg(windows)]
    let name = EntryName::parse("\u{10D}\u{1F3B5}.mp3").unwrap();
    let mut edit = retag();
    let named = edit.path.parent().unwrap().child(&name);
    let roots = env.roots();
    let vfs = roots.provider(named.root_id()).unwrap();
    vfs.rename(
        &edit.path,
        &named,
        &fdash_application::ports::RenameOptions::default(),
    )
    .unwrap();
    edit = FileEdit::new(
        named.clone(),
        edit.expected,
        edit.pieces,
        edit.content,
        edit.changes,
        false,
    );
    let run = run(&env, edit.into_operation());
    assert_eq!(run.skipped(), 0, "{:?}", run.warnings);
    assert_eq!(vfs.stat(&named).unwrap().size, Some(NEW.len() as u64));
}

#[cfg(windows)]
#[test]
fn leaves_a_file_that_a_program_does_not_let_go() {
    use std::os::windows::fs::OpenOptionsExt as _;
    // Reads it, and lets others read, but not replace it.
    let env = setup();
    let reader = fs::OpenOptions::new()
        .read(true)
        .share_mode(1)
        .open(env.path("media", "a.mp3"))
        .unwrap();
    let run = run(&env, retag().into_operation());
    drop(reader);
    assert_left(&env, &run, "another program uses it");
}

/// It reads the file and lets nobody write to it, but lets it be replaced.
#[cfg(windows)]
#[test]
fn replaces_a_file_that_a_program_only_reads() {
    use std::os::windows::fs::OpenOptionsExt as _;
    for operation in both_ways() {
        let env = setup();
        let stream = env.path("media", "a.mp3:note");
        fs::write(&stream, "a note").unwrap();
        env.touch("media/a.mp3", TIME);
        // FILE_SHARE_READ and FILE_SHARE_DELETE.
        let reader = fs::OpenOptions::new()
            .read(true)
            .share_mode(1 | 4)
            .open(env.path("media", "a.mp3"))
            .unwrap();
        let run = run(&env, operation);
        drop(reader);
        assert_eq!((text(&env).as_str(), run.warnings), (NEW, Vec::new()));
        assert_eq!(fs::read_to_string(&stream).unwrap(), "a note");
    }
}

/// An edit and a written file both take the place of a file that has more than its content.
fn both_ways() -> [Operation; 2] {
    [retag().into_operation(), write("/media/a.mp3", NEW)]
}

#[cfg(windows)]
#[test]
fn what_belongs_to_a_file_on_windows_goes_along() {
    use std::os::windows::fs::MetadataExt as _;
    for operation in both_ways() {
        let env = setup();
        let path = env.path("media", "a.mp3");
        let stream = env.path("media", "a.mp3:note");
        fs::write(&stream, "a note").unwrap();
        env.touch("media/a.mp3", TIME);
        let created = fs::metadata(&path).unwrap().creation_time();
        let run = run(&env, operation);
        assert_eq!((text(&env).as_str(), run.warnings.len()), (NEW, 0));
        assert_eq!(fs::read_to_string(&stream).unwrap(), "a note");
        assert_eq!(fs::metadata(&path).unwrap().creation_time(), created);
    }
}

#[cfg(unix)]
#[test]
fn the_mode_of_a_file_goes_along() {
    use std::os::unix::fs::PermissionsExt as _;
    for operation in both_ways() {
        let env = setup();
        let path = env.path("media", "a.mp3");
        fs::set_permissions(&path, fs::Permissions::from_mode(0o640)).unwrap();
        run(&env, operation);
        let mode = fs::metadata(&path).unwrap().permissions().mode();
        assert_eq!((text(&env).as_str(), mode & 0o7777), (NEW, 0o640));
    }
}

/// Another program saves the file by replacing it, right before the new version would.
#[test]
fn leaves_a_file_that_another_program_replaced_meanwhile() {
    let env = setup();
    env.put("media", "/saved", OLD, TIME);
    let [file, saved] = ["a.mp3", "saved"].map(|name| env.path("media", name));
    let expected = fs::metadata(&saved).unwrap().modified().unwrap();
    let hooked = HookedRoots::new(env.roots(), move |moment| {
        if moment.call == Call::Rename && moment.when == When::Before && saved.exists() {
            // Same size and time, but it is another file.
            fs::rename(&saved, &file).unwrap();
        }
        Ok(())
    });
    let plan = vec![retag().into_operation()];
    let run = run_on(&hooked, &*env.clock(), plan, RunOptions::default());
    assert!(run.succeeded());
    assert_left(&env, &run, "was changed");
    let found = fs::metadata(env.path("media", "a.mp3")).unwrap();
    assert_eq!(found.modified().unwrap(), expected);
}

/// Two jobs that want one file: the second one finds it held.
#[test]
fn a_file_is_edited_by_one_job_at_a_time() {
    let env = setup();
    let roots = env.roots();
    let path = retag().path;
    let first = roots
        .provider(path.root_id())
        .unwrap()
        .open_to_replace(&path);
    let second = run(&env, retag().into_operation());
    assert_left(&env, &second, "another program uses it");
    drop(first.unwrap());
    run(&env, retag().into_operation());
    assert_eq!(text(&env), NEW);
}
