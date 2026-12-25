//! Counterpart of `read-now.test.ts` and the reads of `local-vfs-provider.test.ts` in
//! `packages/adapters-node/src/vfs`.

use std::fs;

use fdash_application::ports::{BlockingVfs as _, ByteRange, ReadOptions};
use fdash_application::testing::test_path;
use fdash_domain::DomainErrorCode as Code;

use crate::folder::{TestFolder, code, collect, read};

const NOW: ReadOptions = ReadOptions {
    range: None,
    now: true,
};

fn setup() -> TestFolder {
    let folder = TestFolder::new();
    folder.file("root/a", "0123456789");
    folder
}

#[test]
fn reads_a_whole_file_and_byte_ranges() {
    let folder = setup();
    let vfs = folder.root();
    let path = test_path("/media/a");
    let part = |start, end| {
        let options = ReadOptions {
            range: Some(ByteRange { start, end }),
            now: false,
        };
        let content = vfs.read(&path, options)?;
        collect(content.data)
    };
    assert_eq!(read(&vfs, "/media/a").unwrap(), "0123456789");
    assert_eq!(part(2, Some(5)).unwrap(), b"234");
    assert_eq!(part(8, None).unwrap(), b"89");
    assert_eq!(part(3, Some(3)).unwrap(), b"");
    assert_eq!(code(part(5, Some(2))), Some(Code::ValidationError));
    let of_folder = vfs.read(&test_path("/media/docs"), ReadOptions::default());
    assert_eq!(code(of_folder), Some(Code::ValidationError));
}

#[test]
fn fails_a_read_whose_file_shrank_instead_of_giving_fewer_bytes_than_announced() {
    let folder = setup();
    let vfs = folder.root();
    let options = ReadOptions::between(0, 10);
    let content = vfs.read(&test_path("/media/a"), options).unwrap();
    let file = fs::File::options().write(true).open(folder.path("root/a"));
    file.unwrap().set_len(4).unwrap();
    let error = collect(content.data).unwrap_err();
    assert_eq!(error.code, Code::IoError);
    let reason = error.details.unwrap().get("reason").cloned();
    assert_eq!(reason, Some("changed".into()));
}

/// Node opens a file only when its data is wanted and refuses one that was replaced since; here it stays
/// open from the first look at it.
#[test]
fn reads_the_file_it_looked_at_also_when_it_was_replaced_since() {
    let folder = setup();
    let vfs = folder.root();
    let content = vfs.read(&test_path("/media/a"), ReadOptions::default());
    let content = content.unwrap();
    folder.file("root/new", "other");
    fs::rename(folder.path("root/new"), folder.path("root/a")).unwrap();
    assert_eq!(content.opened.unwrap().size, 10);
    assert_eq!(collect(content.data).unwrap(), b"0123456789");
    assert_eq!(read(&vfs, "/media/a").unwrap(), "other");
}

#[test]
fn reads_small_and_large_files_at_once_and_tells_their_size_and_time() {
    const CHUNK: usize = 256 * 1024;
    let folder = setup();
    let vfs = folder.root();
    for size in [0, 5, CHUNK - 1, CHUNK, 3 * CHUNK + 1] {
        folder.file("root/a", &"x".repeat(size));
        let path = test_path("/media/a");
        let content = vfs.read(&path, NOW).unwrap();
        let opened = content.opened.unwrap();
        assert_eq!(opened.size, size as u64);
        assert_eq!(opened.mtime_ms, vfs.stat(&path).unwrap().mtime_ms);
        assert_eq!(collect(content.data).unwrap().len(), size);
    }
}

/// The files of `/proc` say that they are empty, like one that grew after the look at it.
#[cfg(target_os = "linux")]
#[test]
fn reads_all_of_a_file_that_holds_more_than_its_size_says() {
    use std::path::PathBuf;
    use std::sync::Arc;

    use fdash_adapters::system::SystemClock;
    use fdash_adapters::vfs::{LocalVfs, LocalVfsOptions};

    let vfs = LocalVfs::new(LocalVfsOptions {
        root: test_path("/media"),
        os_path: PathBuf::from("/proc/sys/kernel"),
        capabilities: setup().root().capabilities().clone(),
        expected_disk: None,
        clock: Arc::new(SystemClock),
        calls: Arc::default(),
    });
    let content = vfs.read(&test_path("/media/ostype"), NOW).unwrap();
    assert_eq!(content.opened.unwrap().size, 0);
    assert_eq!(collect(content.data).unwrap(), b"Linux\n");
}

/// Windows has no such files.
#[cfg(unix)]
#[test]
fn refuses_a_fifo_without_blocking() {
    let folder = setup();
    let pipe = folder.path("root/pipe");
    let made = std::process::Command::new("mkfifo").arg(pipe).status();
    assert!(made.unwrap().success());
    let read = folder.root().read(&test_path("/media/pipe"), NOW);
    assert_eq!(code(read), Some(Code::ValidationError));
}
