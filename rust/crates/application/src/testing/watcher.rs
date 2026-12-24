//! Counterpart of `FakeFileWatcher` in `fake-job-control.ts`.

use std::fmt;
use std::sync::{Arc, Mutex};

use fdash_domain::VfsPath;

use super::recording::lock;
use crate::ports::{FileWatcher, Watch, WatchListener};

/// Records watches; `trigger` simulates a change in a watched directory.
#[derive(Default)]
pub struct FakeFileWatcher(Arc<Mutex<Vec<Watched>>>);

struct Watched {
    dir: VfsPath,
    /// Its address tells one watch of a directory from another.
    on_change: Arc<WatchListener>,
}

impl FakeFileWatcher {
    /// The watched directories, each once.
    pub fn watched(&self) -> Vec<VfsPath> {
        let mut dirs: Vec<VfsPath> = Vec::new();
        for watched in lock(&self.0).iter() {
            if !dirs.contains(&watched.dir) {
                dirs.push(watched.dir.clone());
            }
        }
        dirs
    }

    pub fn trigger(&self, dir: &VfsPath) {
        let watches = lock(&self.0);
        let of_dir = watches.iter().filter(|watched| watched.dir == *dir);
        let listeners: Vec<_> = of_dir
            .map(|watched| Arc::clone(&watched.on_change))
            .collect();
        drop(watches);
        for listener in listeners {
            listener(dir);
        }
    }
}

impl FileWatcher for FakeFileWatcher {
    fn watch(&self, dir: &VfsPath, on_change: WatchListener) -> Watch {
        let on_change = Arc::new(on_change);
        lock(&self.0).push(Watched {
            dir: dir.clone(),
            on_change: Arc::clone(&on_change),
        });
        let watches = Arc::clone(&self.0);
        Watch::new(move || {
            lock(&watches).retain(|watched| !Arc::ptr_eq(&watched.on_change, &on_change));
        })
    }
}

impl fmt::Debug for FakeFileWatcher {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.debug_list().entries(self.watched()).finish()
    }
}
