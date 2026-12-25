//! Today's plugin host, in a process of its own under Node's permission model.

use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use async_trait::async_trait;
use fdash_adapters::plugins::ChildPluginHostPool;
use fdash_adapters::process::ChildProcessLauncher;
use fdash_application::mounts::{MountHandle, MountSource};
use fdash_application::plugins::PluginAction;
use fdash_application::ports::{
    ByteSource, OpenMount, PluginHostEvent, PluginHostExitReason, PluginHostPool, PluginHostSpec,
    ReadMount,
};
use fdash_application::testing::RecordingLogger;
use fdash_domain::{DomainError, EntryName, UserIdentity};
use futures_util::stream::FuturesUnordered;
use futures_util::{StreamExt as _, stream};

use super::harness::{Store, call, call_within, command, listen, options, reason, spec};
use crate::fake_process::run_alone;
use crate::node_build::{assert_built, repository};

const CHUNK: usize = 1 << 20;
const CHUNKS: usize = 8;

/// A file of [`CHUNKS`] chunks, each full of its number.
#[derive(Debug)]
struct Chunks;

#[async_trait]
impl MountSource for Chunks {
    async fn read(&self, _: u64, _: u64) -> Result<ByteSource, DomainError> {
        let chunk = |index: usize| vec![u8::try_from(index).expect("few chunks"); CHUNK];
        Ok(stream::iter((0..CHUNKS).map(move |index| Ok(chunk(index).into()))).boxed())
    }
}

fn text(path: &Path) -> String {
    path.to_str().expect("a readable path").to_owned()
}

pub(super) fn pool() -> (ChildPluginHostPool, Store) {
    pool_with_heap(128)
}

fn pool_with_heap(megabytes: usize) -> (ChildPluginHostPool, Store) {
    assert_built(&["packages/contracts", "apps/plugin-host"]);
    let repository = repository();
    let launcher = ChildProcessLauncher::new("node".into(), std::env::vars_os().collect());
    let store = Store::default();
    let logger = Arc::new(RecordingLogger::default());
    let mut options = options(Arc::new(launcher), store.clone(), logger);
    options.host_entry = text(&repository.join("apps/plugin-host/dist/main.js"));
    options.host_read_paths = vec![text(&repository)];
    options.runtime_args = vec![format!("--max-old-space-size={megabytes}")];
    options.hello.capabilities = vec!["commands".to_owned(), "vfs.provider".to_owned()];
    options.handshake_timeout = Duration::from_secs(60);
    (ChildPluginHostPool::new(options), store)
}

pub(super) fn mirror() -> PluginHostSpec {
    fixture("echo", "mirror-plugin")
}

/// A plugin in `tests/fixtures`.
pub(super) fn fixture(plugin_id: &str, folder: &str) -> PluginHostSpec {
    let fixtures = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures");
    PluginHostSpec {
        server_entry: "server.js".to_owned(),
        ..spec(plugin_id, &text(&fixtures.join(folder)))
    }
}

#[tokio::test]
async fn a_plugin_is_loaded_called_and_released() {
    let (pool, store) = pool();
    let events = listen(&pool);
    let answer = pool.activate(&mirror()).await.expect("it starts");
    assert_eq!(answer.requires, ["vfs.provider"]);
    let memory = pool.memory_usage("echo").await;
    assert!(memory.is_some_and(|bytes| bytes > 1 << 20), "{memory:?}");

    // It reads its stored data, and Node itself refuses to let it write a file.
    let shown = call(&pool, command("write")).await.expect("an answer");
    let PluginAction::ShowMessage { text, .. } = shown else {
        panic!("{shown:?}");
    };
    let expected = r#"{"n":1} ERR_ACCESS_DENIED"#;
    assert_eq!(text.to_string_lossy(), expected);
    assert_eq!(store.0.len(), 1);

    let mount = MountHandle {
        id: 7,
        source: Arc::new(Chunks),
    };
    let open = OpenMount {
        mount: mount.clone(),
        provider_id: "mirror".to_owned(),
        source_name: EntryName::parse("a").expect("a name"),
        source_size: u64::try_from(CHUNK * CHUNKS).expect("a size"),
    };
    call(&pool, open).await.expect("it opens");
    let read = ReadMount {
        mount,
        path: Vec::new(),
        range: None,
    };
    let mut copy = call(&pool, read).await.expect("bytes").0;
    let mut count = 0;
    while let Some(chunk) = copy.next().await {
        for byte in chunk.expect("the stream goes on") {
            assert_eq!(usize::from(byte), count / CHUNK);
            count += 1;
        }
    }
    assert_eq!(count, CHUNK * CHUNKS);

    pool.release("echo").await;
    let stopped = PluginHostEvent::Exited {
        plugin_ids: vec!["echo".to_owned()],
        reason: PluginHostExitReason::Stopped,
    };
    assert_eq!(events.all(), [stopped]);
}

/// The largest selection, between folders six deep and eight deep, with the heap a plugin has by default.
#[tokio::test]
async fn a_plan_that_is_too_large_for_the_link_is_refused_with_that_reason() {
    let (pool, _) = pool_with_heap(256);
    pool.activate(&mirror()).await.expect("it starts");
    // Not a test of speed: a debug build reads this plan for seconds on a small machine.
    let patient = Duration::from_secs(60);
    let answer = call_within(&pool, command("large-plan"), patient).await;
    let Ok(PluginAction::SubmitPlan(plan)) = answer else {
        panic!("{:?}", answer.map(|_| "another action"));
    };
    assert_eq!(plan.operations.len(), 50_000);

    let refused = call_within(&pool, command("too-large-plan"), patient).await;
    let error = refused.expect_err("it is too large");
    for part in ["is too large", ": select fewer items"] {
        assert!(error.message.contains(part), "{}", error.message);
    }
    pool.activate(&mirror()).await.expect("it starts again");
    call(&pool, command("write")).await.expect("an answer");
}

/// Downloads that wait for their readers must not count as an attack on the memory of the core: more of them than
/// a link may keep unread wait for each other.
#[test]
fn many_slow_readers_do_not_end_the_host() {
    let output = run_alone("plugin_hosts::real_host::many_slow_readers");
    let errors = String::from_utf8_lossy(&output.stderr);
    assert!(output.status.success(), "{errors}");
}

#[tokio::test]
#[ignore = "what the test above runs, because others measure the memory of their process, not a test"]
async fn many_slow_readers() {
    const READERS: usize = 140;
    /// As many as a process may have open.
    const TOGETHER: usize = 100;
    let (pool, _) = pool();
    pool.activate(&mirror()).await.expect("it starts");
    let mount = MountHandle {
        id: 7,
        source: Arc::new(Chunks),
    };
    let open = OpenMount {
        mount: mount.clone(),
        provider_id: "mirror".to_owned(),
        source_name: EntryName::parse("a").expect("a name"),
        source_size: u64::try_from(CHUNK * CHUNKS).expect("a size"),
    };
    call(&pool, open).await.expect("it opens");
    let waiting: &(dyn PluginHostPool + 'static) = &pool;
    let reads = (0..READERS).map(|_| {
        let read = ReadMount {
            mount: mount.clone(),
            path: Vec::new(),
            range: None,
        };
        waiting.call("echo", read, UserIdentity::owner(), Duration::from_secs(60))
    });
    let mut opened: FuturesUnordered<_> = reads.collect();
    let mut slow = Vec::new();
    while slow.len() < TOGETHER {
        slow.push(opened.next().await.expect("a read").expect("bytes").0);
    }
    let mut done = 0;
    loop {
        while let Some(mut copy) = slow.pop() {
            let mut count = 0;
            while let Some(chunk) = copy.next().await {
                count += chunk.expect("the stream goes on").len();
            }
            assert_eq!(count, CHUNK * CHUNKS);
            done += 1;
        }
        let Some(read) = opened.next().await else {
            break;
        };
        slow.push(read.expect("bytes").0);
    }
    assert_eq!(done, READERS);
}

#[tokio::test]
async fn a_plugin_that_ends_its_process_fails_the_call() {
    let (pool, _) = pool();
    pool.activate(&mirror()).await.expect("it starts");
    // Not a test of speed: on a busy machine the process may take seconds to end.
    let ended = call_within(&pool, command("exit"), Duration::from_secs(60)).await;
    assert_eq!(reason(ended), "crashed");
}
