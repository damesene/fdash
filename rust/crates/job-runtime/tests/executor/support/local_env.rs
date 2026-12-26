//! The roots of a test as real folders.

use std::fs::{self, File};
use std::io::ErrorKind;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, SystemTime};

use fdash_adapters::vfs::{FileCallWatch, LocalRoot, LocalRootRegistry, LocalRoots};
use fdash_application::ports::{BlockingRoots, Clock, RootRegistry};
use fdash_application::testing::FakeClock;
use fdash_contracts::RootConfig;
use fdash_domain::RootId;
use tempfile::TempDir;

use super::hooked_roots::HookedRoots;
use super::place::Place;

/// The roots `media` and `backup` as real folders of one disk.
#[derive(Debug)]
pub(crate) struct LocalEnv {
    folder: TempDir,
    clock: Arc<FakeClock>,
    registry: Arc<LocalRootRegistry>,
    are_apart: bool,
}

impl LocalEnv {
    pub(crate) fn new() -> Self {
        // On disk, never in the temporary folder of the system, which may be in memory (AGENTS.md).
        let folder = TempDir::new_in(env!("CARGO_TARGET_TMPDIR")).unwrap();
        let clock = Arc::new(FakeClock::default());
        let configs = ["media", "backup"].map(|id| {
            let path = folder.path().join(id);
            fs::create_dir(&path).unwrap();
            RootConfig {
                id: id.to_owned(),
                path: path.to_str().unwrap().into(),
                writable: true,
                label: None,
                windows_names: None,
            }
        });
        let registry = LocalRootRegistry::open(&configs, &(clock.clone() as Arc<dyn Clock>));
        Self {
            registry: Arc::new(registry.unwrap()),
            folder,
            clock,
            are_apart: false,
        }
    }

    /// The two answer like roots on two disks.
    pub(crate) fn apart() -> Self {
        let are_apart = true;
        Self {
            are_apart,
            ..Self::new()
        }
    }

    pub(crate) fn path(&self, root: &str, path: &str) -> PathBuf {
        let names = path.split('/').filter(|name| !name.is_empty());
        let folder = self.folder.path().join(root);
        names.fold(folder, |folder, name| folder.join(name))
    }

    /// Makes a link to a folder; on Windows a junction, which needs no privilege.
    pub(crate) fn link_folder(&self, link: &str, target: &str) {
        let [link, target] = [link, target].map(|path| self.path("", path));
        #[cfg(unix)]
        std::os::unix::fs::symlink(target, link).unwrap();
        #[cfg(windows)]
        {
            let made = std::process::Command::new("cmd")
                .args(["/d", "/c", "mklink", "/J"])
                .args([link, target].map(|path| path.to_str().unwrap().replace('/', "\\")))
                .output()
                .unwrap();
            assert!(made.status.success());
        }
    }

    /// The roots with every call on the disk counted by `calls`.
    pub(crate) fn watched_by(&self, calls: &Arc<FileCallWatch>) -> LocalRoots {
        let roots = ["media", "backup"].map(|id| {
            let root = self.registry.root(&RootId::parse(id).unwrap()).unwrap();
            LocalRoot {
                id: root.path.root_id().clone(),
                os_path: self.path(id, ""),
                capabilities: root.capabilities,
                disk: None,
            }
        });
        LocalRoots::new(roots, &self.clock(), calls)
    }
}

impl Place for LocalEnv {
    fn roots(&self) -> Arc<dyn BlockingRoots> {
        let roots = Arc::new(self.watched_by(&Arc::default()));
        if self.are_apart {
            let roots = HookedRoots::new(roots, |_| Ok(()));
            Arc::new(roots.apart().without_disk_sync())
        } else {
            roots
        }
    }

    fn registry(&self) -> Arc<dyn RootRegistry> {
        self.registry.clone()
    }

    fn clock(&self) -> Arc<dyn Clock> {
        self.clock.clone()
    }

    /// Its time lies just below that millisecond, as programs that count in floating point seconds
    /// set it.
    fn put(&self, root: &str, path: &str, content: &str, mtime_ms: i64) {
        let file = self.path(root, path);
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        // A new file, as a program that saves by replacing makes it.
        if let Err(error) = fs::remove_file(&file) {
            assert_eq!(error.kind(), ErrorKind::NotFound);
        }
        fs::write(&file, content).unwrap();
        self.touch(
            &format!("{root}/{}", path.trim_start_matches('/')),
            mtime_ms,
        );
    }

    fn put_folder(&self, root: &str, path: &str) {
        fs::create_dir_all(self.path(root, path)).unwrap();
    }
}

impl LocalEnv {
    /// Gives a file, by its path with the root, the time that [`Place::put`] would.
    pub(crate) fn touch(&self, path: &str, mtime_ms: i64) {
        let after_epoch = Duration::from_millis(mtime_ms.unsigned_abs());
        let time = if mtime_ms < 0 {
            SystemTime::UNIX_EPOCH - after_epoch
        } else {
            SystemTime::UNIX_EPOCH + after_epoch
        };
        let time = time - Duration::from_nanos(100);
        let file = File::options()
            .write(true)
            .open(self.path("", path))
            .unwrap();
        file.set_modified(time).unwrap();
    }
}
