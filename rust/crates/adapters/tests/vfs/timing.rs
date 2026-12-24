//! Counterpart of `local-vfs-provider.perf.test.ts`. `pnpm test:perf` runs it, after everything else
//! and alone.

use std::sync::Arc;
use std::time::{Duration, Instant};

use fdash_adapters::system::SystemClock;
use fdash_adapters::vfs::{LocalVfs, LocalVfsOptions};
use fdash_application::testing::test_path;
use fdash_domain::RootCapabilities;

use crate::folder::list;

#[path = "../support/empty_files.rs"]
mod empty_files;

const MAX_LISTING: Duration = Duration::from_millis(500);

#[test]
#[ignore = "a timing test: `pnpm test:perf` runs it alone"]
fn lists_10_000_entries_quickly() {
    // The root is the folder around it, which is only read.
    let os_path = empty_files::empty_files(10_000);
    let vfs = LocalVfs::new(LocalVfsOptions {
        root: test_path("/media"),
        os_path: os_path.parent().unwrap().to_owned(),
        capabilities: RootCapabilities {
            writable: false,
            case_sensitive: cfg!(unix),
            supports_symlinks: true,
            supports_posix_permissions: cfg!(unix),
            name_rules: None,
        },
        clock: Arc::new(SystemClock),
        calls: Arc::default(),
        expected_disk: None,
    });
    let mut times = [(); 5].map(|()| {
        let begin = Instant::now();
        let entries = list(&vfs, "/media/listing-10000");
        let time = begin.elapsed();
        assert_eq!(entries.len(), 10_000);
        time
    });
    times.sort();
    eprintln!("10,000 entries from the root: {times:.1?}");
    assert!(times[2] < MAX_LISTING, "{times:.1?}");
}
