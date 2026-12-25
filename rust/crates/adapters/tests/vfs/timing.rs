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

/// Brief section 16, M1, with HTTP on top; far more than it takes.
const MAX_LISTING: Duration = Duration::from_millis(500);
/// Longest time relative to a plain reading of the folder. In quiet about 0.7 on Linux and 0.1 on
/// Windows, where a listing reads the data of many files at once; one more look at every file by its
/// path, three times over, makes it 8 and 10. No fixed time notices that on both systems.
const MAX_SLOWDOWN: f64 = 3.0;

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
    let mut plain = Duration::MAX;
    let mut times = [(); 5].map(|()| {
        plain = plain.min(empty_files::read_plainly(&os_path));
        let begin = Instant::now();
        let entries = list(&vfs, "/media/listing-10000");
        let time = begin.elapsed();
        assert_eq!(entries.len(), 10_000);
        time
    });
    times.sort();
    let slowdown = times[0].as_secs_f64() / plain.as_secs_f64();
    let measured = format!("{times:.1?}, plain {plain:.1?}: {slowdown:.2} times");
    eprintln!("10,000 entries from the root: {measured}");
    assert!(times[2] < MAX_LISTING, "{measured}");
    assert!(slowdown < MAX_SLOWDOWN, "{measured}");
}
