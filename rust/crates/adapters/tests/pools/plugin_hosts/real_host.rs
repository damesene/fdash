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
    ByteSource, OpenMount, PluginHostEvent, PluginHostExitReason, PluginHostPool as _,
    PluginHostSpec, ReadMount,
};
use fdash_application::testing::RecordingLogger;
use fdash_domain::{DomainError, EntryName};
use futures_util::{StreamExt as _, stream};

use super::harness::{Store, call, command, listen, options, reason, spec};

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

fn pool() -> (ChildPluginHostPool, Store) {
    let repository = Path::new(env!("CARGO_MANIFEST_DIR"));
    let repository = repository.ancestors().nth(3).expect("the repository");
    let launcher = ChildProcessLauncher::new("node".into(), std::env::vars_os().collect());
    let store = Store::default();
    let logger = Arc::new(RecordingLogger::default());
    let mut options = options(Arc::new(launcher), store.clone(), logger);
    options.host_entry = text(&repository.join("apps/plugin-host/dist/main.js"));
    options.host_read_paths = vec![text(repository)];
    options.runtime_args = vec!["--max-old-space-size=128".to_owned()];
    options.hello.capabilities = vec!["commands".to_owned(), "vfs.provider".to_owned()];
    options.handshake_timeout = Duration::from_secs(60);
    (ChildPluginHostPool::new(options), store)
}

fn mirror() -> PluginHostSpec {
    let folder = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/mirror-plugin");
    PluginHostSpec {
        server_entry: "server.js".to_owned(),
        ..spec("echo", &text(&folder))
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

#[tokio::test]
async fn a_plugin_that_ends_its_process_fails_the_call() {
    let (pool, _) = pool();
    pool.activate(&mirror()).await.expect("it starts");
    assert_eq!(reason(call(&pool, command("exit")).await), "crashed");
}
