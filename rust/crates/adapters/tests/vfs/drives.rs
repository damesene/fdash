//! The drives of the machine as roots (ADR-0044). The drives of these tests are folders.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use fdash_adapters::system::SystemClock;
use fdash_adapters::vfs::{LocalRootRegistry, SystemDrives};
use fdash_application::ports::{
    Clock, DrivePlace, Drives, ListOptions, RenameOptions, RootRegistry, Volume,
};
use fdash_application::testing::test_path;
use fdash_contracts::RootConfig;
use fdash_domain::{DomainError, DomainErrorCode as Code, RootId};

use crate::folder::{TestFolder, code};
#[cfg(windows)]
use crate::folder::{list, names_of};

fn id(id: &str) -> RootId {
    RootId::parse(id).unwrap()
}

fn volume(name: &str) -> Volume {
    Volume {
        name: Some(name.to_owned()),
        ..Volume::default()
    }
}

fn place(letter: &str, os_path: PathBuf) -> DrivePlace {
    DrivePlace {
        id: id(letter),
        os_path,
        label: format!("{}:", letter.to_uppercase()),
    }
}

fn config(id: &str, path: &Path) -> RootConfig {
    RootConfig {
        id: id.to_owned(),
        path: path.to_str().unwrap().into(),
        writable: true,
        label: None,
        windows_names: None,
    }
}

fn open(roots: &[RootConfig], drives: impl Drives + 'static) -> LocalRootRegistry {
    let clock: Arc<dyn Clock> = Arc::new(SystemClock);
    LocalRootRegistry::open_with(roots, Some(Arc::new(drives)), &clock).unwrap()
}

/// The drives `c` and `e` at the folders of these names, which are there as long as the folders are.
fn folders(folder: &TestFolder) -> SystemDrives {
    let places = ["c", "e"].map(|letter| place(letter, folder.path(letter)));
    let there = places.clone();
    let connected = move || {
        let there = there.iter().filter(|place| place.os_path.is_dir());
        there.map(|place| place.id.clone()).collect()
    };
    let ask = |path: &Path| {
        let name = fs::read_to_string(path.join("name")).ok();
        Ok(name.map(|name| volume(&name)))
    };
    SystemDrives::with(places.to_vec(), connected, ask)
}

/// The path and the label of each root, and the name of its volume in brackets.
async fn labels(roots: &LocalRootRegistry) -> Vec<String> {
    let listed = roots.list().await.into_iter();
    let shown = listed.map(|root| {
        let volume = root
            .volume_name
            .map(|name| format!(" ({})", name.to_string_lossy()));
        let label = root.label.to_string_lossy();
        format!("{} {label}{}", root.path, volume.unwrap_or_default())
    });
    shown.collect()
}

async fn names(roots: &LocalRootRegistry, path: &str) -> Result<Vec<String>, DomainError> {
    let path = test_path(path);
    let vfs = roots.provider(path.root_id())?;
    let listed = vfs.list(&path, ListOptions::default()).await?;
    let names = listed.entries.iter();
    Ok(names
        .map(|entry| entry.path.name().unwrap().to_string())
        .collect())
}

#[tokio::test]
async fn shows_the_drives_after_the_configured_roots_and_writes_nothing_to_them() {
    let folder = TestFolder::new();
    folder.file("c/name", "Windows");
    folder.file("e/name", "Stick");
    let before = fs::metadata(folder.path("c")).unwrap().modified().unwrap();
    let roots = open(&[config("home", &folder.path("root"))], folders(&folder));
    assert_eq!(
        labels(&roots).await,
        ["/home home", "/c C: (Windows)", "/e E: (Stick)"]
    );
    let after = fs::metadata(folder.path("c")).unwrap().modified().unwrap();
    assert_eq!(before, after);
    assert!(roots.root(&id("c")).unwrap().capabilities.writable);
}

#[tokio::test]
async fn a_drive_comes_and_goes_and_its_paths_work_again() {
    let folder = TestFolder::new();
    folder.file("c/name", "Windows");
    let roots = open(&[config("home", &folder.path("root"))], folders(&folder));
    assert_eq!(labels(&roots).await, ["/home home", "/c C: (Windows)"]);

    // A tab restored on a drive that is not there.
    let missing = names(&roots, "/e/films").await.unwrap_err();
    assert_eq!(missing.code, Code::IoError);
    let details = missing.details.unwrap();
    let reason = details.get("reason").and_then(|reason| reason.as_text());
    assert_eq!(reason.unwrap().as_str(), Some("rootMissing"));

    folder.file("e/name", "Stick");
    folder.file("e/films/a.mkv", "a");
    // Also before anybody listed the roots again.
    assert_eq!(names(&roots, "/e/films").await.unwrap(), ["a.mkv"]);
    assert_eq!(labels(&roots).await[2], "/e E: (Stick)");

    fs::remove_dir_all(folder.path("e")).unwrap();
    assert_eq!(labels(&roots).await, ["/home home", "/c C: (Windows)"]);
    assert_eq!(roots.root(&id("e")).unwrap().path, test_path("/e"));
    assert!(roots.describe_for_worker(&id("e")).is_some());
}

#[tokio::test]
async fn a_configured_root_stands_for_the_drive_with_its_id_or_its_path() {
    let folder = TestFolder::new();
    folder.file("c/name", "Windows");
    folder.file("e/name", "Stick");
    let mut system = config("system", &folder.path("c"));
    system.writable = false;
    let roots = open(
        &[system, config("e", &folder.path("root"))],
        folders(&folder),
    );
    assert_eq!(labels(&roots).await, ["/system system", "/e e"]);
    assert_eq!(names(&roots, "/e").await.unwrap(), ["docs"]);
    assert_eq!(code(names(&roots, "/c").await), Some(Code::NotFound));
}

#[tokio::test]
async fn leaves_out_an_empty_drive_and_waits_for_none_that_hangs() {
    let folder = TestFolder::new();
    let places = ["a", "c", "z"].map(|letter| place(letter, folder.path(letter)));
    let there: Vec<_> = places.iter().map(|place| place.id.clone()).collect();
    let (answer, answers): (Sender<Volume>, Receiver<Volume>) = channel();
    let (asked, asks) = channel();
    let (answers, asked) = (Mutex::new(answers), Mutex::new(asked));
    let ask = move |path: &Path| match path.file_name().unwrap().to_str().unwrap() {
        "a" => Ok(None),
        "z" => {
            asked.lock().unwrap().send(()).unwrap();
            Ok(answers.lock().unwrap().recv().ok())
        }
        _ => Ok(Some(volume("Windows"))),
    };
    let drives = SystemDrives::with(places.to_vec(), move || there.clone(), ask);
    let roots = open(&[], drives);
    assert_eq!(labels(&roots).await, ["/c C: (Windows)", "/z Z:"]);
    assert_eq!(labels(&roots).await, ["/c C: (Windows)", "/z Z:"]);
    // Asked once: a drive that hangs takes one thread, however often the roots are listed.
    assert_eq!(asks.try_iter().count(), 1);
    answer.send(volume("Share")).unwrap();
    // Asked again when its answer is there.
    while labels(&roots).await[1] != "/z Z: (Share)" {
        answer.send(volume("Share")).unwrap();
    }
}

#[tokio::test]
async fn tells_what_a_drive_cannot_do() {
    let folder = TestFolder::new();
    folder.folder("c");
    let there = vec![id("c")];
    let disc = |_: &Path| {
        Ok(Some(Volume {
            disk: None,
            name: None,
            writable: false,
            stores_links: false,
        }))
    };
    let places = vec![place("c", folder.path("c"))];
    let roots = open(&[], SystemDrives::with(places, move || there.clone(), disc));
    let listed = roots.list().await;
    let capabilities = &listed[0].capabilities;
    assert!(!capabilities.writable && !capabilities.supports_symlinks);
    assert_eq!(roots.root(&id("c")).unwrap(), listed[0]);
    let vfs = roots.provider(&id("c")).unwrap();
    let made = vfs.mkdir(&test_path("/c/new"), None).await;
    assert_eq!(code(made), Some(Code::RootReadOnly));
}

/// The root is the drive of this test itself; only the folder of the test is changed.
#[tokio::test]
async fn a_whole_drive_is_a_root_with_the_paths_of_its_folders() {
    let folder = TestFolder::new();
    let inside = fs::canonicalize(folder.path("root")).unwrap();
    let drive = inside.ancestors().last().unwrap();
    let below = inside.strip_prefix(drive).unwrap();
    let below: Vec<_> = below.iter().map(|name| name.to_str().unwrap()).collect();
    let on_drive = format!("/d/{}", below.join("/"));
    // `D:\`, as the system names it, not `\\?\D:\`.
    let drive = PathBuf::from(drive.to_str().unwrap().trim_start_matches(r"\\?\"));
    let there = vec![id("d")];
    let places = vec![place("d", drive)];
    let ask = |_: &Path| Ok(Some(Volume::default()));
    let home = config("home", &folder.path("root"));
    let roots = open(
        &[home],
        SystemDrives::with(places, move || there.clone(), ask),
    );

    assert_eq!(names(&roots, &on_drive).await.unwrap(), ["docs"]);
    let (a, b) = (
        test_path("/home/docs/a.txt"),
        test_path(&format!("{on_drive}/docs/a.txt")),
    );
    assert!(roots.same_entry(&a, &b).await.unwrap());
    // The home folder lies on the drive: a move between the two is a rename.
    assert!(roots.same_device(&a, &b).await);
    let moved = test_path(&format!("{on_drive}/b.txt"));
    let options = RenameOptions {
        overwrite: false,
        confine_to: None,
    };
    roots
        .rename_across_roots(&a, &moved, options)
        .await
        .unwrap();
    assert_eq!(folder.text("root/b.txt"), "a");
    let vfs = roots.provider(&id("d")).unwrap();
    let made = test_path(&format!("{on_drive}/made"));
    vfs.mkdir(&made, None).await.unwrap();
    assert!(folder.path("root/made").is_dir());
    assert!(vfs.free_space(&made).await.unwrap().unwrap() > 0);
}

/// The plan makes the folder that a file moves into, in another root on the same disk.
#[tokio::test]
async fn a_move_into_a_folder_that_is_not_there_yet_is_a_rename() {
    let folder = TestFolder::new();
    folder.folder("c");
    let roots = open(&[config("home", &folder.path("root"))], folders(&folder));
    let file = test_path("/home/docs/a.txt");
    assert!(
        roots
            .same_device(&file, &test_path("/c/new/more/a.txt"))
            .await
    );
    assert!(!roots.same_device(&file, &test_path("/e/a.txt")).await);
}

#[tokio::test]
async fn waits_once_for_a_drive_that_answers_late_and_then_shows_its_last_answer() {
    let folder = TestFolder::new();
    let (answer, answers) = channel::<Volume>();
    let answers = Mutex::new(answers);
    let ask = move |_: &Path| Ok(answers.lock().unwrap().recv().ok());
    let there = vec![id("z")];
    let places = vec![place("z", folder.path("z"))];
    let roots = open(&[], SystemDrives::with(places, move || there.clone(), ask));
    assert_eq!(labels(&roots).await, ["/z Z:"]);
    answer.send(volume("Share")).unwrap();
    while labels(&roots).await != ["/z Z: (Share)"] {}
    // It owes an answer now, or is asked again: either way nobody waits.
    let started = Instant::now();
    assert_eq!(labels(&roots).await, ["/z Z: (Share)"]);
    assert_eq!(labels(&roots).await, ["/z Z: (Share)"]);
    assert!(started.elapsed() < Duration::from_secs(1));
}

#[tokio::test]
async fn tells_the_number_of_the_disk_that_is_in_a_drive_now() {
    let folder = TestFolder::new();
    folder.file("c/number", "1");
    let places = ["c", "e"].map(|letter| place(letter, folder.path(letter)));
    let there = vec![id("c"), id("e")];
    let ask = |path: &Path| {
        let number = fs::read_to_string(path.join("number")).ok();
        Ok(number.map(|number| Volume {
            disk: number.parse().ok(),
            ..Volume::default()
        }))
    };
    let drives = SystemDrives::with(places.to_vec(), move || there.clone(), ask);
    let roots = open(&[config("home", &folder.path("root"))], drives);
    assert_eq!(roots.disk(&id("c")).await, Some(1));
    // Not what the last listing found.
    folder.file("c/number", "2");
    assert_eq!(roots.disk(&id("c")).await, Some(2));
    assert_eq!(roots.disk(&id("e")).await, None);
    assert_eq!(roots.disk(&id("home")).await, None);
}

/// A drive that answers with the number sent to it, one question after the other.
fn numbered_drive(folder: &TestFolder) -> (Arc<SystemDrives>, PathBuf, Receiver<()>, Sender<u64>) {
    let (answer, answers) = channel::<u64>();
    let (asked, asks) = channel();
    let (answers, asked) = (Mutex::new(answers), Mutex::new(asked));
    let ask = move |_: &Path| {
        asked.lock().unwrap().send(()).unwrap();
        let disk = answers.lock().unwrap().recv().ok();
        Ok(Some(Volume {
            disk,
            ..Volume::default()
        }))
    };
    let path = folder.path("z");
    let places = vec![place("z", path.clone())];
    let drives = SystemDrives::with(places, || vec![id("z")], ask);
    (Arc::new(drives), path, asks, answer)
}

/// A sleeping hard disk or a dead share: the job is made without a number, and the drive is asked once.
#[tokio::test]
async fn tells_no_disk_of_a_drive_that_does_not_answer() {
    let folder = TestFolder::new();
    let (drives, path, asks, answer) = numbered_drive(&folder);
    assert_eq!(drives.disk(&path).await, None);
    assert_eq!(drives.disk(&path).await, None);
    assert_eq!(asks.try_iter().count(), 1);
    drop(answer);
}

/// A card reader keeps its letter. The number of the card before would protect the wrong one.
#[tokio::test]
async fn never_tells_the_disk_that_was_in_the_drive_before() {
    let folder = TestFolder::new();
    let (drives, path, asks, answer) = numbered_drive(&folder);
    answer.send(1).unwrap();
    assert_eq!(drives.disk(&path).await, Some(1));
    // It is late for a listing once, with the first card in it.
    assert_eq!(drives.present().await[0].volume.disk, Some(1));
    assert_eq!(asks.try_iter().count(), 2);
    // The second card comes, and the drive does not answer.
    assert_eq!(drives.disk(&path).await, None);

    // The open question is answered with the first card: it is waited for, and the drive is asked again.
    let asking = Arc::clone(&drives);
    let place = path.clone();
    let disk = tokio::spawn(async move { asking.disk(&place).await });
    tokio::task::yield_now().await;
    answer.send(1).unwrap();
    answer.send(2).unwrap();
    assert_eq!(disk.await.unwrap(), Some(2));

    // Quick again: the next listing that asks it notes so, and the one after waits for its answer.
    for number in [3, 4] {
        answer.send(number).unwrap();
        drives.present().await;
        answer.send(number).unwrap();
        assert_eq!(drives.disk(&path).await, Some(number));
    }
    answer.send(5).unwrap();
    assert_eq!(drives.present().await[0].volume.disk, Some(5));
}

/// The number the server remembers and the one the worker compares with it are one. Only the drive of
/// this test is asked.
#[cfg(windows)]
#[tokio::test]
async fn a_worker_finds_the_number_that_the_server_remembered() {
    let folder = TestFolder::new();
    let inside = fs::canonicalize(folder.path("root")).unwrap();
    let drive = inside.ancestors().last().unwrap().to_str().unwrap();
    let drives = SystemDrives::new().unwrap();
    let remembered = drives.disk(Path::new(drive)).await;
    assert!(remembered.is_some());
    let vfs = folder.root_for_disk(remembered);
    assert_eq!(names_of(&list(&vfs, "/media")), ["docs"]);
}

/// Opens nothing on the drives: only the names of the roots are looked at.
#[cfg(windows)]
#[tokio::test]
async fn a_configured_root_stands_for_a_drive_however_it_writes_it() {
    for written in ["Q:/", r"q:\", r"\\?\Q:\"] {
        let places = vec![place("q", PathBuf::from(r"Q:\"))];
        let ask = |_: &Path| {
            Ok(Some(Volume {
                disk: Some(7),
                ..Volume::default()
            }))
        };
        let drives = SystemDrives::with(places, || vec![id("q")], ask);
        let mut disc = config("disc", Path::new(written));
        disc.writable = false;
        let roots = open(&[disc], drives);
        assert_eq!(labels(&roots).await, ["/disc disc"], "{written}");
        assert_eq!(roots.disk(&id("disc")).await, Some(7), "{written}");
    }
    let places = vec![place("q", PathBuf::from(r"Q:\"))];
    let ask = |_: &Path| Ok(Some(Volume::default()));
    let drives = SystemDrives::with(places, || vec![id("q")], ask);
    let folder = config("media", Path::new(r"\\?\Q:\Media"));
    assert_eq!(
        labels(&open(&[folder], drives)).await,
        ["/media media", "/q Q:"]
    );
}
