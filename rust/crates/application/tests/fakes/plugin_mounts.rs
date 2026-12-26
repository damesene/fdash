//! Mounts whose plugin the test plays.

use std::collections::HashMap;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, OnceLock};

use async_trait::async_trait;
use fdash_application::mounts::{
    MOUNT_CLOSED_REASON, MountEntryInfo, MountPage, PluginMountFactory, PluginMountFactoryDeps,
    RootResolver, RootResolverOptions,
};
use fdash_application::plugins::{PluginCaller, PluginHosts, PluginLease, VfsProviderDeclaration};
use fdash_application::ports::{
    ByteSource, GuestBytes, ListOptions, OpenMount, PluginGuestAnswer, PluginGuestCall,
    ReadOptions, VfsProvider, byte_source,
};
use fdash_application::testing::{
    FakeClock, FakePluginAdmin, InMemoryRootRegistry, InMemoryVfs, Recording, TestTasks, test_path,
};
use fdash_domain::{
    DirectoryListing, DomainError, DomainErrorCode, EntryKind, EntryName, ProviderId, UserIdentity,
    VfsPath,
};
use fdash_json::Json;
use futures_util::{FutureExt as _, TryStreamExt as _};

use super::files::code;

const ARCHIVE: &str = "/media/a.zip//acme.zip:/";

async fn text_of(bytes: ByteSource) -> String {
    let chunks: Vec<_> = bytes.try_collect().await.unwrap();
    String::from_utf8(chunks.concat()).unwrap()
}

fn failure(message: &str, reason: &str) -> DomainError {
    DomainError::new(DomainErrorCode::PluginError, message)
        .with_details([("reason", reason.into())])
}

/// Names and contents.
type Archive = Vec<(String, String)>;

/// A plugin host whose provider reads archives that are JSON maps of names to contents through
/// `source.read`, as the real plugin reads its source.
#[derive(Debug, Default)]
struct FakeHosts {
    mounts: Mutex<HashMap<u64, Archive>>,
    methods: Recording<&'static str>,
    leases: Arc<AtomicUsize>,
}

impl FakeHosts {
    /// Forgets open mounts.
    fn restart(&self) {
        self.mounts.lock().unwrap().clear();
    }

    async fn open(&self, call: OpenMount) -> Result<PluginGuestAnswer, DomainError> {
        let bytes = call.mount.source.read(0, call.source_size).await?;
        let Ok(Json::Object(items)) = Json::parse(&text_of(bytes).await) else {
            return Err(failure("Not a zip archive", "invalidInput"));
        };
        let text = |content: &Json| content.as_text().unwrap().to_string_lossy().into_owned();
        let items = items.iter();
        let archive = items.map(|(name, content)| (name.to_string_lossy().into(), text(content)));
        let archive = archive.collect();
        self.mounts.lock().unwrap().insert(call.mount.id, archive);
        Ok(PluginGuestAnswer::OpenMount(()))
    }

    fn archive(&self, id: u64) -> Result<Archive, DomainError> {
        let mounts = self.mounts.lock().unwrap();
        let archive = mounts.get(&id).cloned();
        archive.ok_or_else(|| failure("closed", MOUNT_CLOSED_REASON))
    }
}

fn info(name: &str, size: Option<u64>) -> MountEntryInfo {
    MountEntryInfo {
        name: EntryName::parse(name).unwrap(),
        kind: EntryKind::File,
        size,
        mtime_ms: None,
        child_count: None,
    }
}

#[async_trait]
impl PluginHosts for FakeHosts {
    async fn call_export(
        &self,
        _: &str,
        call: PluginGuestCall,
        _: &PluginCaller,
    ) -> Result<PluginGuestAnswer, DomainError> {
        self.methods.push(call.method());
        match call {
            PluginGuestCall::OpenMount(call) => self.open(call).await,
            PluginGuestCall::CloseMount(call) => {
                self.mounts.lock().unwrap().remove(&call.mount.id);
                Ok(PluginGuestAnswer::CloseMount(()))
            }
            PluginGuestCall::ListMount(call) => {
                let archive = self.archive(call.mount.id)?;
                let entries = archive.iter();
                let entries =
                    entries.map(|(name, text)| info(name, u64::try_from(text.len()).ok()));
                Ok(PluginGuestAnswer::ListMount(MountPage {
                    entries: entries.collect(),
                    cursor: None,
                }))
            }
            PluginGuestCall::StatMount(call) => {
                let archive = self.archive(call.mount.id)?;
                let wanted = call.path.first().unwrap().as_str().unwrap();
                let file = archive.iter().find(|(name, _)| name == wanted);
                let size = u64::try_from(file.unwrap().1.len()).ok();
                Ok(PluginGuestAnswer::StatMount(info(wanted, size)))
            }
            PluginGuestCall::ReadMount(call) => {
                let archive = self.archive(call.mount.id)?;
                let wanted = call.path.first().unwrap().as_str().unwrap();
                let file = archive.into_iter().find(|(name, _)| name == wanted);
                let (_, text) = file.unwrap();
                Ok(PluginGuestAnswer::ReadMount(GuestBytes(byte_source(text))))
            }
            _ => Err(failure("no", "unsupported")),
        }
    }

    fn lease(&self, _: &str) -> PluginLease {
        self.leases.fetch_add(1, Ordering::SeqCst);
        let leases = Arc::clone(&self.leases);
        PluginLease::new(move || {
            leases.fetch_sub(1, Ordering::SeqCst);
        })
    }

    async fn stop(&self, _: &str) {}

    async fn recycle(&self, _: &str) {}
}

struct Setup {
    clock: Arc<FakeClock>,
    media: Arc<InMemoryVfs>,
    plugins: Arc<FakePluginAdmin>,
    hosts: Arc<FakeHosts>,
    changed: Recording<VfsPath>,
    tasks: TestTasks,
    resolver: RootResolver,
}

fn setup() -> Setup {
    let clock = Arc::new(FakeClock::default());
    let media = InMemoryVfs::new(&test_path("/media"), clock.clone());
    media
        .seed_file("/a.zip", r#"{"x.txt": "inside", "y.txt": "why"}"#)
        .seed_file("/bad.zip", "garbage");
    let media = Arc::new(media);
    let roots = Arc::new(InMemoryRootRegistry::new([Arc::clone(&media)]));
    let plugins = Arc::new(FakePluginAdmin::default());
    plugins
        .providers
        .lock()
        .unwrap()
        .push(VfsProviderDeclaration {
            provider_id: ProviderId::parse("acme.zip").unwrap(),
            plugin_id: "acme".to_owned(),
            label: "Zip".into(),
            extensions: vec![".zip".to_owned()],
            signatures: Vec::new(),
        });
    let hosts = Arc::new(FakeHosts::default());
    let changed = Recording::default();
    // The resolver needs the factory, which tells the resolver what to close.
    let closing: Arc<OnceLock<RootResolver>> = Arc::default();
    let (seen, closer) = (changed.clone(), Arc::clone(&closing));
    let factory = PluginMountFactory::new(PluginMountFactoryDeps {
        plugins: plugins.clone(),
        hosts: hosts.clone(),
        roots: roots.clone(),
        caller: UserIdentity::owner(),
        on_source_changed: Arc::new(move |root| {
            seen.push(root.clone());
            let resolver = closer.get().unwrap().clone();
            async move { drop(resolver.close(&root).await) }.boxed()
        }),
    });
    let tasks = TestTasks::default();
    let resolver = RootResolver::new(RootResolverOptions {
        registry: roots,
        factory: Arc::new(factory),
        clock: clock.clone(),
        tasks: Arc::new(tasks.clone()),
        idle_grace_ms: 1000,
    });
    closing.set(resolver.clone()).unwrap();
    Setup {
        clock,
        media,
        plugins,
        hosts,
        changed,
        tasks,
        resolver,
    }
}

impl Setup {
    fn provider(&self, path: &str) -> Result<Arc<dyn VfsProvider>, DomainError> {
        self.tasks.run(self.resolver.provider(&test_path(path)))
    }

    fn list(&self) -> Result<DirectoryListing, DomainError> {
        let provider = self.provider(ARCHIVE)?;
        let root = test_path(ARCHIVE);
        self.tasks.run(provider.list(&root, ListOptions::default()))
    }

    fn names(&self) -> Vec<String> {
        let entries = self.list().unwrap().entries.into_iter();
        let names = entries.map(|entry| entry.path.name().unwrap().to_string());
        names.collect()
    }
}

#[test]
fn browses_and_reads_an_archive_through_the_plugin_read_only() {
    let test = setup();
    let provider = test.provider(ARCHIVE).unwrap();
    assert!(!provider.capabilities().writable);
    assert_eq!(test.names(), ["x.txt", "y.txt"]);
    let file = test_path("/media/a.zip//acme.zip:/x.txt");
    let content = provider.read(&file, ReadOptions::default());
    let content = test.tasks.run(content).unwrap();
    assert_eq!(test.hosts.leases.load(Ordering::SeqCst), 1);
    assert_eq!(test.tasks.run(text_of(content.data)), "inside");
    assert_eq!(test.hosts.leases.load(Ordering::SeqCst), 0);
    let new = test_path("/media/a.zip//acme.zip:/new");
    let refused = test.tasks.run(provider.mkdir(&new, None));
    assert_eq!(code(refused), Some(DomainErrorCode::RootReadOnly));
    let elsewhere = test.tasks.run(provider.stat(&test_path("/media/a.zip")));
    assert_eq!(code(elsewhere), Some(DomainErrorCode::OutsideRoot));
}

#[test]
fn opens_the_mount_again_when_the_plugin_host_was_restarted() {
    let test = setup();
    assert_eq!(test.names().len(), 2);
    test.hosts.restart();
    assert_eq!(test.names().len(), 2);
    let methods = test.hosts.methods.all();
    let opens = methods.iter().filter(|method| **method == "vfs.open");
    assert_eq!(opens.count(), 2);
}

#[test]
fn closes_the_mount_when_the_archive_changed_and_says_why() {
    let test = setup();
    assert_eq!(test.names().len(), 2);
    test.clock.advance(1000);
    test.media.seed_file("/a.zip", r#"{"z.txt": "new"}"#);
    let details = test.list().unwrap_err().details.unwrap();
    assert_eq!(details.get("reason"), Some(&"sourceChanged".into()));
    assert_eq!(test.changed.all(), [test_path(ARCHIVE)]);
    assert_eq!(test.names(), ["z.txt"]);
}

#[test]
fn refuses_a_file_the_plugin_cannot_open_and_a_provider_no_enabled_plugin_has() {
    let test = setup();
    let bad = test.provider("/media/bad.zip//acme.zip:/");
    assert_eq!(code(bad), Some(DomainErrorCode::Unsupported));
    test.plugins.providers.lock().unwrap().clear();
    assert_eq!(
        code(test.provider(ARCHIVE)),
        Some(DomainErrorCode::NotFound)
    );
}
