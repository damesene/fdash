//! Counterpart of `packages/application/src/mounts/root-resolver.test.ts`.

use std::sync::Arc;

use fdash_application::mounts::{MountHolder, RootResolver, RootResolverOptions};
use fdash_application::ports::{ListOptions, PluginVfsProviderFactory};
use fdash_application::testing::{
    FakeArchiveFactory, FakeClock, InMemoryRootRegistry, InMemoryVfs, TestTasks, test_path,
};
use fdash_domain::{JobId, MountSpec, PluginId, ProviderId, VfsPath};
use futures_util::FutureExt as _;
use futures_util::future;

const OUTER: &str = "/media/a.zip//acme-zip.zip:/";
const INNER: &str = "/media/a.zip//acme-zip.zip:/b.zip//acme-zip.zip:/";

struct Setup {
    clock: Arc<FakeClock>,
    factory: Arc<FakeArchiveFactory>,
    tasks: TestTasks,
    resolver: RootResolver,
}

fn setup() -> Setup {
    let clock = Arc::new(FakeClock::default());
    let media = InMemoryVfs::new(&test_path("/media"), clock.clone());
    let archive = r#"{"/dir": null, "/dir/x.txt": "x", "/b.zip": "{\"/y.txt\": \"y\"}"}"#;
    media
        .seed_file("/a.zip", archive)
        .seed_file("/notes.txt", "plain text");
    let factory = Arc::new(FakeArchiveFactory::new(clock.clone()));
    let tasks = TestTasks::default();
    let resolver = RootResolver::new(RootResolverOptions {
        registry: Arc::new(InMemoryRootRegistry::new([Arc::new(media)])),
        factory: Arc::clone(&factory) as Arc<dyn PluginVfsProviderFactory>,
        clock: clock.clone(),
        tasks: Arc::new(tasks.clone()),
        idle_grace_ms: 1000,
    });
    Setup {
        clock,
        factory,
        tasks,
        resolver,
    }
}

impl Setup {
    fn opens(&self, path: &VfsPath) -> bool {
        self.tasks.run(self.resolver.provider(path)).is_ok()
    }

    fn names(&self, path: &str) -> Vec<String> {
        let path = test_path(path);
        let provider = self.tasks.run(self.resolver.provider(&path)).unwrap();
        let listing = self.tasks.run(provider.list(&path, ListOptions::default()));
        let entries = listing.unwrap().entries.into_iter();
        entries
            .map(|entry| entry.path.name().unwrap().as_str().unwrap().to_owned())
            .collect()
    }

    fn sweep(&self) -> Vec<VfsPath> {
        self.tasks.run(self.resolver.sweep())
    }

    fn disposed(&self) -> Vec<String> {
        let keys = self.factory.disposed.all().into_iter();
        keys.map(|key| format!("{key}:/")).collect()
    }
}

#[test]
fn opens_an_archive_as_a_read_only_root_labelled_with_the_file_name() {
    let setup = setup();
    let spec = MountSpec {
        source: test_path("/media/a.zip"),
        provider_id: ProviderId::parse("acme-zip.zip").unwrap(),
    };
    let holder = MountHolder::Client("c1".to_owned());
    let mounted = setup.tasks.run(setup.resolver.mount(spec, holder)).unwrap();
    assert_eq!(mounted.path.to_string(), OUTER);
    assert_eq!(mounted.path.root_id().as_str(), "media");
    assert_eq!(mounted.label, "a.zip");
    assert!(!mounted.capabilities.writable);
    assert_eq!(setup.names(OUTER), ["b.zip", "dir"]);
}

#[test]
fn resolves_a_path_in_nested_archives_that_nobody_mounted() {
    let setup = setup();
    assert_eq!(setup.names(INNER), ["y.txt"]);
    let opened = setup.factory.opened.all().into_iter();
    let opened: Vec<_> = opened.map(|key| format!("{key}:/")).collect();
    assert_eq!(opened, [OUTER, INNER]);
}

#[test]
fn opens_each_mount_once_also_for_requests_at_once() {
    let setup = setup();
    let path = test_path(OUTER);
    let provider = || setup.resolver.provider(&path);
    let opened = setup.tasks.run(future::join(provider(), provider()));
    assert!(opened.0.is_ok() && opened.1.is_ok());
    assert_eq!(setup.factory.opened.len(), 1);
}

#[test]
fn a_mount_opens_to_its_end_when_whoever_asked_went_away() {
    let setup = setup();
    let path = test_path(INNER);
    assert!(setup.resolver.provider(&path).now_or_never().is_none());
    setup.tasks.settle();
    let table = setup.resolver.mount_table();
    assert!(table.entries().any(|entry| entry.root == path));
    setup.clock.advance(1000);
    assert_eq!(setup.sweep(), std::slice::from_ref(&path));
}

#[test]
fn closes_unused_mounts_after_the_grace_period_inner_before_outer() {
    let setup = setup();
    let inner = test_path(INNER);
    let job = MountHolder::Job(JobId::parse("j1").unwrap());
    assert!(setup.opens(&inner));
    setup.resolver.acquire(&inner, job.clone());
    setup.clock.advance(5000);
    assert_eq!(setup.sweep(), []);
    setup.resolver.release(&job);
    setup.clock.advance(999);
    assert_eq!(setup.sweep(), []);
    setup.clock.advance(1);
    assert_eq!(setup.sweep(), [inner]);
    // The outer archive was in use by the inner one until now, so it gets its own grace period.
    setup.clock.advance(1000);
    assert_eq!(setup.sweep(), [test_path(OUTER)]);
    assert_eq!(setup.disposed(), [INNER, OUTER]);
    assert!(setup.resolver.mount_table().is_empty());
}

#[test]
fn follows_the_open_tabs_of_a_client() {
    let setup = setup();
    let outer = test_path(OUTER);
    assert!(setup.opens(&outer));
    let tabs = [
        test_path(&format!("{OUTER}dir")),
        test_path("/media/notes.txt"),
    ];
    setup.resolver.set_client_mounts("c1", &tabs);
    setup.clock.advance(10_000);
    assert_eq!(setup.sweep(), []);
    setup.resolver.set_client_mounts("c1", &[]);
    setup.clock.advance(1000);
    assert_eq!(setup.sweep(), [outer]);
}

#[test]
fn closes_a_held_mount_with_its_nested_ones_on_demand() {
    let by_path = setup();
    let (outer, inner) = (test_path(OUTER), test_path(INNER));
    assert!(by_path.opens(&inner));
    let tabs = std::slice::from_ref(&inner);
    by_path.resolver.set_client_mounts("c1", tabs);
    let closed = by_path.tasks.run(by_path.resolver.close(&outer));
    assert_eq!(closed, [inner.clone(), outer.clone()]);
    assert_eq!(by_path.disposed(), [INNER, OUTER]);

    let by_plugin = setup();
    assert!(by_plugin.opens(&inner));
    let close = |id: &str| {
        let id = PluginId::parse(id).unwrap();
        by_plugin.tasks.run(by_plugin.resolver.close_mounts_of(&id))
    };
    assert_eq!(close("acme"), []);
    assert_eq!(close("acme-zip"), [inner, outer]);
}

#[test]
fn a_file_that_cannot_be_opened_leaves_no_mount() {
    let setup = setup();
    assert!(!setup.opens(&test_path("/media/notes.txt//acme-zip.zip:/")));
    assert!(!setup.opens(&test_path("/media/missing.zip//acme-zip.zip:/")));
    assert!(setup.resolver.mount_table().is_empty());
}

#[test]
fn keeps_outer_mounts_open_while_a_nested_one_is_opening() {
    let setup = setup();
    assert!(setup.opens(&test_path(OUTER)));
    setup.clock.advance(5000);
    let inner = test_path(INNER);
    let mut opening = Box::pin(setup.resolver.provider(&inner));
    assert!(opening.as_mut().now_or_never().is_none());
    assert_eq!(setup.sweep(), []);
    assert!(setup.tasks.run(opening).is_ok());
    assert_eq!(setup.disposed(), [""; 0]);
}

#[test]
fn disposes_every_open_mount_at_the_end() {
    let setup = setup();
    assert!(setup.opens(&test_path(INNER)));
    setup.tasks.run(setup.resolver.dispose());
    assert_eq!(setup.disposed(), [INNER, OUTER]);
}
