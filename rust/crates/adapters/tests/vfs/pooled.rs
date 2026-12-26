//! How the server's calls reach the disk through threads.

use std::sync::Arc;
use std::time::Duration;

use bytes::Bytes;
use fdash_application::ports::{
    ByteSource, CancelSource, ListOptions, OpenedContent, ReadOptions, RootRegistry as _,
    VfsProvider, WriteOptions,
};
use fdash_application::testing::test_path;
use fdash_domain::{DomainError, DomainErrorCode as Code};
use futures_util::{StreamExt as _, TryStreamExt as _, future, stream};

use crate::folder::{TestFolder, code};

fn setup() -> (TestFolder, Arc<dyn VfsProvider>) {
    let folder = TestFolder::new();
    let registry = folder.registry(&[("media", "root", true)]);
    let vfs = registry.provider(test_path("/media").root_id()).unwrap();
    (folder, vfs)
}

fn source(chunks: Vec<Result<Bytes, DomainError>>) -> ByteSource {
    stream::iter(chunks).boxed()
}

#[tokio::test]
async fn writes_and_reads_a_large_file_in_pieces() {
    let (_folder, vfs) = setup();
    let path = test_path("/media/large");
    let chunks = (0..40_u8).map(|index| Ok(Bytes::from(vec![index; 100_000])));
    let mut data = source(chunks.collect());
    let written = vfs.write(&path, &mut data, WriteOptions::default()).await;
    written.unwrap();
    let OpenedContent { data, opened } = vfs.read(&path, ReadOptions::default()).await.unwrap();
    assert_eq!(opened.unwrap().size, 4_000_000);
    let pieces: Vec<Bytes> = data.try_collect().await.unwrap();
    assert!(pieces.len() > 1);
    let content = pieces.concat();
    let expected: Vec<_> = (0..40_u8).flat_map(|index| vec![index; 100_000]).collect();
    assert!(content == expected);
}

/// More items than a part has.
#[tokio::test]
async fn a_listing_in_parts_has_the_items_of_one_in_a_piece() {
    let (folder, vfs) = setup();
    folder.folder("root/many");
    for index in 0..4_200 {
        std::fs::write(folder.path("root/many").join(format!("{index}")), "x").unwrap();
    }
    folder.folder("root/many/7 sub");
    folder.file("root/many/.hidden", "");
    let dir = test_path("/media/many");
    let options = ListOptions::default();
    let parts = vfs.list_in_parts(&dir, options.clone()).unwrap();
    let parts: Vec<_> = parts.try_collect().await.unwrap();
    assert_eq!(parts.iter().map(Vec::len).collect::<Vec<_>>(), [4_096, 106]);
    let whole = vfs.list(&dir, options).await.unwrap();
    assert_eq!(parts.concat(), whole.entries);
}

#[tokio::test]
async fn an_item_that_goes_between_two_parts_is_left_out() {
    let (folder, vfs) = setup();
    folder.folder("root/many");
    for index in 10_000..14_200 {
        std::fs::write(folder.path("root/many").join(format!("{index}")), "").unwrap();
    }
    let dir = test_path("/media/many");
    let mut parts = vfs.list_in_parts(&dir, ListOptions::default()).unwrap();
    assert_eq!(parts.next().await.unwrap().unwrap().len(), 4_096);
    std::fs::remove_file(folder.path("root/many/14199")).unwrap();
    assert_eq!(parts.next().await.unwrap().unwrap().len(), 103);
    assert!(parts.next().await.is_none());
}

/// On Windows an open folder keeps those above it from being renamed; elsewhere only the error tells.
#[tokio::test(start_paused = true)]
async fn a_listing_nobody_reads_on_is_closed_after_a_while() {
    let (folder, vfs) = setup();
    folder.folder("root/above/many");
    for index in 0..4_200 {
        std::fs::write(folder.path("root/above/many").join(format!("{index}")), "").unwrap();
    }
    let dir = test_path("/media/above/many");
    let begun = async || {
        let mut parts = vfs.list_in_parts(&dir, ListOptions::default()).unwrap();
        assert_eq!(parts.next().await.unwrap().unwrap().len(), 4_096);
        parts
    };
    let mut slow = begun().await;
    tokio::time::sleep(Duration::from_secs(29)).await;
    assert_eq!(slow.next().await.unwrap().unwrap().len(), 104);

    let mut stopped = begun().await;
    tokio::time::sleep(Duration::from_secs(61)).await;
    let renamed = async {
        let (from, to) = (folder.path("root/above"), folder.path("root/moved"));
        while std::fs::rename(&from, &to).is_err() {
            tokio::time::sleep(Duration::from_millis(1)).await;
        }
    };
    let limit = Duration::from_secs(1);
    tokio::time::timeout(limit, renamed).await.unwrap();
    assert_eq!(code(stopped.next().await.unwrap()), Some(Code::Cancelled));
    assert!(stopped.next().await.is_none());
}

#[tokio::test]
async fn a_listing_in_parts_of_a_missing_folder_fails_with_its_first_part() {
    let (_folder, vfs) = setup();
    let missing = test_path("/media/nope");
    let mut parts = vfs.list_in_parts(&missing, ListOptions::default()).unwrap();
    let failed = parts.next().await.unwrap();
    assert_eq!(code(failed), Some(Code::NotFound));
    assert!(parts.next().await.is_none());
}

#[tokio::test]
async fn fails_with_the_error_of_the_data_and_leaves_nothing_behind() {
    let (folder, vfs) = setup();
    let vanished = DomainError::new(Code::IoError, "Source vanished");
    let mut data = source(vec![Ok(Bytes::from_static(b"part")), Err(vanished.clone())]);
    let path = test_path("/media/new");
    let written = vfs.write(&path, &mut data, WriteOptions::default()).await;
    assert_eq!(written, Err(vanished));
    assert_eq!(folder.names("root"), ["docs"]);
}

#[tokio::test]
async fn reads_nothing_of_the_data_when_the_file_exists() {
    let (_folder, vfs) = setup();
    let mut data = stream::poll_fn(|_| panic!("read")).boxed();
    let path = test_path("/media/docs/a.txt");
    let written = vfs.write(&path, &mut data, WriteOptions::default()).await;
    assert_eq!(code(written), Some(Code::AlreadyExists));
}

/// As when the connection of an upload is lost.
#[tokio::test]
async fn a_write_that_nobody_waits_for_any_more_removes_its_part() {
    let (folder, vfs) = setup();
    let first = stream::iter([Ok(Bytes::from_static(b"part"))]);
    let mut data = first.chain(stream::pending()).boxed();
    let path = test_path("/media/new");
    let write = vfs.write(&path, &mut data, WriteOptions::default());
    let begun = async {
        while folder.names("root").len() < 2 {
            tokio::time::sleep(Duration::from_millis(1)).await;
        }
    };
    tokio::select! {
        written = write => assert!(written.is_err(), "ended"),
        () = begun => {}
    }
    let removed = async {
        while folder.names("root").len() > 1 {
            tokio::time::sleep(Duration::from_millis(1)).await;
        }
    };
    let limit = Duration::from_secs(20);
    tokio::time::timeout(limit, removed).await.unwrap();
}

/// Data that begins and then neither goes on nor ends.
fn stalled() -> ByteSource {
    let first = stream::iter([Ok(Bytes::from_static(b"part"))]);
    first.chain(stream::pending()).boxed()
}

/// Waits until the root holds so many items.
async fn until_items(folder: &TestFolder, count: usize) {
    let reached = async {
        while folder.names("root").len() != count {
            tokio::time::sleep(Duration::from_millis(1)).await;
        }
    };
    let limit = Duration::from_secs(20);
    tokio::time::timeout(limit, reached).await.unwrap();
}

/// More than the root has threads.
const MANY: usize = 40;

#[tokio::test]
async fn clients_that_send_nothing_more_hold_up_nobody_else() {
    let (folder, vfs) = setup();
    let uploads: Vec<_> = (0..MANY)
        .map(|index| {
            let vfs = Arc::clone(&vfs);
            tokio::spawn(async move {
                let path = test_path(&format!("/media/{index}"));
                vfs.write(&path, &mut stalled(), WriteOptions::default())
                    .await
            })
        })
        .collect();
    until_items(&folder, MANY + 1).await;
    let mut data = source(vec![Ok(Bytes::from_static(b"new"))]);
    let path = test_path("/media/docs/new");
    let others = async {
        vfs.write(&path, &mut data, WriteOptions::default()).await?;
        vfs.stat(&path).await
    };
    let limit = Duration::from_secs(20);
    let written = tokio::time::timeout(limit, others).await.unwrap();
    assert_eq!(written.unwrap().size, Some(3));
    for upload in uploads {
        upload.abort();
    }
    until_items(&folder, 1).await;
}

#[tokio::test]
async fn clients_that_read_nothing_more_hold_up_nobody_else() {
    let (folder, vfs) = setup();
    folder.file("root/large", &"x".repeat(1_000_000));
    let path = test_path("/media/large");
    let mut downloads = Vec::new();
    for _ in 0..MANY {
        let content = vfs.read(&path, ReadOptions::default()).await.unwrap();
        let mut data = content.data;
        data.next().await.unwrap().unwrap();
        downloads.push(data);
    }
    let limit = Duration::from_secs(20);
    let stat = tokio::time::timeout(limit, vfs.stat(&path)).await.unwrap();
    assert_eq!(stat.unwrap().size, Some(1_000_000));
}

#[tokio::test]
async fn a_cancelled_write_waits_for_no_more_data_and_leaves_nothing_behind() {
    let (folder, vfs) = setup();
    let source = CancelSource::new();
    let options = WriteOptions {
        signal: Some(source.signal()),
        ..WriteOptions::default()
    };
    let path = test_path("/media/new");
    let mut data = stalled();
    let cancel = async {
        until_items(&folder, 2).await;
        source.cancel();
    };
    let both = future::join(vfs.write(&path, &mut data, options), cancel);
    let limit = Duration::from_secs(20);
    let (written, ()) = tokio::time::timeout(limit, both).await.unwrap();
    assert_eq!(code(written), Some(Code::Cancelled));
    assert_eq!(folder.names("root"), ["docs"]);
}

#[test]
fn a_shutdown_removes_the_part_of_a_write() {
    let (folder, vfs) = setup();
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_time()
        .build()
        .unwrap();
    runtime.spawn(async move {
        let path = test_path("/media/new");
        vfs.write(&path, &mut stalled(), WriteOptions::default())
            .await
    });
    runtime.block_on(until_items(&folder, 2));
    drop(runtime);
    assert_eq!(folder.names("root"), ["docs"]);
}

#[tokio::test]
async fn answers_more_calls_at_once_than_it_has_threads() {
    let (_folder, vfs) = setup();
    let path = test_path("/media/docs/a.txt");
    let stats = future::join_all((0..100).map(|_| vfs.stat(&path))).await;
    assert!(stats.iter().all(Result::is_ok));
}
