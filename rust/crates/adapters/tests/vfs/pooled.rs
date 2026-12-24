//! No counterpart: how the server's calls reach the disk through threads.

use std::sync::Arc;
use std::time::Duration;

use bytes::Bytes;
use fdash_application::ports::{
    ByteSource, OpenedContent, ReadOptions, RootRegistry as _, VfsProvider, WriteOptions,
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

#[tokio::test]
async fn answers_more_calls_at_once_than_it_has_threads() {
    let (_folder, vfs) = setup();
    let path = test_path("/media/docs/a.txt");
    let stats = future::join_all((0..100).map(|_| vfs.stat(&path))).await;
    assert!(stats.iter().all(Result::is_ok));
}
